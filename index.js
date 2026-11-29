/**
 * dsh-token-budget-live — Host half.
 *
 * Owns one derived ledger of token spend AND its money cost per Session,
 * folded from the committed `assistant/message` usage records of the session
 * log, plus the account wallet balances. The Client half only renders: it
 * polls one JSON route registered on the Host's own Web carrier, so the page
 * never folds session events itself.
 *
 * Cost is priced per event, not per read: DeepSeek bills peak and off-peak
 * hours differently, so a request made at 21:00 is charged at the off-peak
 * rate even when this page is opened the next morning.
 *
 * Nothing here appends to a session log and nothing is written outside the
 * plugin's own config row, so the ledger is a pure derived cache: dropping it
 * only costs a rescan.
 */
export const inject = ['webServer']

/** Route prefix owned by this plugin on the Host Web carrier. */
const PREFIX = '/dsh-token-budget'
/** Largest accepted request body for the settings form. */
const MAX_BODY = 8 * 1024
/** How long one wallet reading is trusted before a background refresh. */
const BALANCE_TTL = 60_000
/** How long a completed session scan is trusted before a rescan. */
const SCAN_TTL = 10 * 60_000
/** Sessions created earlier than this many days are left out of a scan. */
const LOOKBACK_DAYS = 62
/** Concurrent `readSession` calls during one scan. */
const SCAN_CONCURRENCY = 3
/** Rolling window the burn-rate check looks at. */
const BURN_WINDOW_MINUTES = 5
/** How much history the baseline compares against. */
const BURN_BASELINE_MINUTES = 60
/** A spike below this much money is not worth a warning. */
const BURN_MIN_COST = 0.2
/** How many times the usual rate counts as "too fast". */
const BURN_FACTOR = 20
/** No new spend for this long means the burst is over: the warning clears. */
const BURN_IDLE_MINUTES = 2
/** Default low-balance warning, in CNY. */
const DEFAULT_LOW_BALANCE = 3

/**
 * DeepSeek's published model prices, in CNY per one million tokens.
 * Peak hours are Beijing time 09:00-12:00 and 14:00-18:00 on weekdays;
 * every other hour (weekends included) is off-peak at half the peak price.
 */
const PRICE_BOOK = {
  'deepseek-flash': {
    peak: { hit: 0.04, miss: 2, out: 8 },
    off: { hit: 0.02, miss: 1, out: 4 },
  },
  'deepseek-v4-pro': {
    peak: { hit: 0.3, miss: 9, out: 27 },
    off: { hit: 0.15, miss: 4.5, out: 13.5 },
  },
}

/** Decommissioned or experimental ids that bill at another model's rate. */
const PRICE_ALIASES = {
  'deepseek-v4-flash': 'deepseek-flash',
  'deepseek-v4-flash-vision-exp': 'deepseek-flash',
  'deepseek-chat': 'deepseek-flash',
  'deepseek-reasoner': 'deepseek-v4-pro',
}

/** Rate used for a model this build has no published row for. */
const FALLBACK_PRICE_KEY = 'deepseek-flash'

/** Where the numbers above come from, shown beside them in the panel. */
const PRICE_SOURCE = {
  label: 'DeepSeek 官方价格页',
  url: 'https://api-docs.deepseek.com/zh-cn/quick_start/pricing/',
  updated: '2026-10-17',
}

export function apply(ctx, config) {
  const webServer = ctx.webServer
  const state = {
    config: normalizeConfig(config),
    /** sessionId -> ledger record */
    sessions: new Map(),
    /** sessionId -> live events observed while that session was being scanned */
    buffers: new Map(),
    scan: { running: false, total: 0, done: 0, startedAt: 0, finishedAt: 0, error: null },
    balance: { at: 0, inflight: false, value: { status: 'idle' } },
    links: { topUpUrl: null, usageUrl: null },
    qr: null,
    /** minute index -> { cost, tokens } for the burn-rate check */
    burn: new Map(),
    timer: 0,
  }

  // ── ledger ──────────────────────────────────────────────────────────────

  function newRecord(header) {
    const id = String(header && header.id ? header.id : '')
    return {
      id,
      cwd: typeof header.cwd === 'string' ? header.cwd : '',
      title: null,
      createdAt: Number(header.createdAt) || 0,
      live: false,
      status: 'partial',
      lastSeq: -1,
      lastTime: 0,
      totals: zero(),
      days: Object.create(null),
      cost: 0,
      costDays: Object.create(null),
      byModel: Object.create(null),
    }
  }

  /** Fold one committed event into a record; idempotent per (session, seq). */
  function fold(record, event) {
    if (!record || !event) return
    if (event.type !== 'assistant/message') return
    const seq = Number(event.seq)
    if (Number.isFinite(seq) && seq <= record.lastSeq) return
    if (Number.isFinite(seq)) record.lastSeq = seq
    const usage = event.data && event.data.usage
    if (!usage) return
    const key = dayKey(event.time)
    addUsage(record.totals, usage)
    let bucket = record.days[key]
    if (!bucket) {
      bucket = zero()
      record.days[key] = bucket
    }
    addUsage(bucket, usage)

    const source = event.data && event.data.message && event.data.message.source
    const model = source && typeof source.model === 'string' && source.model !== '' ? source.model : 'unknown'
    const cost = costOf(usage, model, event.time)
    record.cost += cost
    record.costDays[key] = (record.costDays[key] || 0) + cost
    const minute = Math.floor((Number(event.time) || Date.now()) / 60_000)
    let burn = state.burn.get(minute)
    if (!burn) {
      burn = { cost: 0, tokens: 0 }
      state.burn.set(minute, burn)
    }
    burn.cost += cost
    burn.tokens += usageTotal(usage)
    let modelRow = record.byModel[model]
    if (!modelRow) {
      modelRow = { model, input: 0, output: 0, cacheRead: 0, total: 0, cost: 0, calls: 0 }
      record.byModel[model] = modelRow
    }
    modelRow.input += number(usage.inputTokens)
    modelRow.output += number(usage.outputTokens)
    modelRow.cacheRead += number(usage.cacheReadTokens)
    modelRow.total += usageTotal(usage)
    modelRow.cost += cost
    modelRow.calls += 1

    const at = Number(event.time) || 0
    if (at > record.lastTime) record.lastTime = at
  }

  // ── scan ────────────────────────────────────────────────────────────────

  function ensureScan(force) {
    const stale = !state.scan.finishedAt || Date.now() - state.scan.finishedAt > SCAN_TTL
    if (state.scan.running) return
    if (!force && !stale) return
    runScan().catch(error => {
      state.scan.running = false
      state.scan.finishedAt = Date.now()
      state.scan.error = messageOf(error)
    })
  }

  async function runScan() {
    const query = ctx.get('sessionQuery')
    if (!query || typeof query.listSessions !== 'function') {
      state.scan.error = 'sessionQuery unavailable'
      state.scan.finishedAt = Date.now()
      return
    }
    state.scan.running = true
    state.scan.error = null
    state.scan.startedAt = Date.now()
    state.scan.done = 0
    state.scan.total = 0
    try {
      const records = await query.listSessions()
      const cutoff = monthStart(Date.now()) - LOOKBACK_DAYS * 86_400_000
      const targets = []
      for (const record of Array.isArray(records) ? records : []) {
        const header = record && record.header
        if (!header || !header.id) continue
        const known = state.sessions.get(String(header.id))
        if (known && known.status === 'ready') continue
        const created = Number(header.createdAt) || 0
        if (created < cutoff && !record.live) continue
        targets.push(record)
      }
      state.scan.total = targets.length
      const titles = await collectTitles(query, targets)
      await pool(targets, SCAN_CONCURRENCY, async record => {
        try {
          await loadSession(query, record.header, titles.get(String(record.header.id)))
        } catch (error) {
          state.scan.error = 'read failed: ' + messageOf(error)
        }
        state.scan.done += 1
      })
    } finally {
      state.scan.running = false
      state.scan.finishedAt = Date.now()
    }
  }

  async function collectTitles(query, records) {
    const ids = records.map(record => String(record.header.id))
    const titles = new Map()
    if (ids.length === 0 || typeof query.readTitleSnapshots !== 'function') return titles
    try {
      const results = await query.readTitleSnapshots(ids)
      for (const result of Array.isArray(results) ? results : []) {
        if (!result || result.status !== 'fulfilled') continue
        const title = result.value && result.value.title
        if (title && typeof title.title === 'string') titles.set(String(result.sessionId), title.title)
      }
    } catch {
      // Titles are cosmetic; a failed batch leaves every row on its id.
    }
    return titles
  }

  async function loadSession(query, header, title) {
    const id = String(header.id)
    const buffer = []
    state.buffers.set(id, buffer)
    try {
      const snapshot = await query.readSession(id)
      const record = newRecord(snapshot && snapshot.session ? snapshot.session : header)
      record.status = 'ready'
      const agents = ctx.get('agents')
      record.live = agents && typeof agents.get === 'function' ? Boolean(agents.get(id)) : false
      if (typeof title === 'string') record.title = title
      const events = snapshot && Array.isArray(snapshot.events) ? snapshot.events : []
      const inherited = Number(snapshot && snapshot.inheritedEventCount) || 0
      for (let index = inherited; index < events.length; index += 1) fold(record, events[index])
      for (const event of buffer) fold(record, event)
      state.sessions.set(id, record)
    } finally {
      state.buffers.delete(id)
    }
  }

  // ── wallets ─────────────────────────────────────────────────────────────

  function ensureBalance(force) {
    const account = ctx.get('deepseekAccount')
    if (!account || typeof account.getBalance !== 'function') {
      state.balance.value = { status: 'unavailable' }
      return
    }
    if (state.balance.inflight) return
    if (!force && state.balance.at && Date.now() - state.balance.at < BALANCE_TTL) return
    state.balance.inflight = true
    const client = {
      version: '1.0.0',
      locale: 'zh',
      timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
    }
    Promise.resolve()
      .then(() => account.getBalance(client))
      .then(result => {
        state.balance.at = Date.now()
        if (result === null) {
          state.balance.value = { status: 'signed-out', at: state.balance.at }
          return
        }
        if (result && result.status === 'ready') {
          state.balance.value = {
            status: 'ready',
            at: state.balance.at,
            wallets: toWallets(result.value),
            bonusWallets: toWallets(result.bonusWallets),
          }
          return
        }
        state.balance.value = { status: 'failed', at: state.balance.at }
      })
      .catch(error => {
        state.balance.at = Date.now()
        state.balance.value = { status: 'error', at: state.balance.at, message: messageOf(error) }
      })
      .finally(() => {
        state.balance.inflight = false
        void refreshLinks()
      })
  }

  /** Read the account links the platform hands back, and encode the top-up page. */
  async function refreshLinks() {
    const account = ctx.get('deepseekAccount')
    if (!account || typeof account.getState !== 'function') return
    try {
      const view = await account.getState()
      const links = view && view.links
      if (!links) return
      if (typeof links.usageUrl === 'string') state.links.usageUrl = links.usageUrl
      if (typeof links.topUpUrl === 'string' && links.topUpUrl !== '' && links.topUpUrl !== state.links.topUpUrl) {
        state.links.topUpUrl = links.topUpUrl
        await buildQr(links.topUpUrl)
      }
    } catch {
      // Without a top-up link the panel still shows the low-balance warning.
    }
  }

  /**
   * Encode one URL as a module matrix. The payment page lives on the phone after
   * scanning; this plugin cannot mint a provider order, so the QR carries the
   * Platform top-up page rather than a wallet charge.
   */
  async function buildQr(url) {
    try {
      // Vendored so this package needs no dependency install on the target machine.
      const module = await import('./vendor/qrcode.mjs')
      const factory = module.default || module
      const code = factory(0, 'M')
      code.addData(url)
      code.make()
      const size = code.getModuleCount()
      const rows = []
      for (let row = 0; row < size; row += 1) {
        let bits = ''
        for (let column = 0; column < size; column += 1) bits += code.isDark(row, column) ? '1' : '0'
        rows.push(bits)
      }
      state.qr = { url, size, rows }
    } catch (error) {
      state.qr = { url, error: messageOf(error) }
    }
  }

  /** Total money the account can still spend, wallet plus bonus. */
  function availableBalance() {
    const value = state.balance.value
    if (!value || value.status !== 'ready') return null
    return sumWallets(value.wallets) + sumWallets(value.bonusWallets)
  }

  function lowBalanceState() {
    const threshold = state.config.lowBalance
    const available = availableBalance()
    const active = threshold > 0 && available !== null && available <= threshold
    return {
      threshold,
      value: available,
      active,
      topUpUrl: state.links.topUpUrl,
      qr: active ? state.qr : null,
    }
  }

  /** Prune the minute buckets the burn-rate check no longer needs. */
  function pruneBurn(now) {
    const floor = Math.floor((Number(now) || Date.now()) / 60_000) - BURN_BASELINE_MINUTES - BURN_WINDOW_MINUTES
    for (const minute of state.burn.keys()) {
      if (minute < floor) state.burn.delete(minute)
    }
  }

  /**
   * Compare the last few minutes against the previous hour. A warning needs a
   * baseline: with no earlier spend there is nothing to call abnormal yet. It
   * also needs an ongoing burst: once spend has stopped for `BURN_IDLE_MINUTES`
   * there is no "too fast" left to warn about, so the warning puts itself out
   * instead of blinking until the old spend ages out of the window.
   */
  function burnStats(now) {
    pruneBurn(now)
    const current = Math.floor(now / 60_000)
    let recentCost = 0
    let recentTokens = 0
    let baseCost = 0
    let lastSpend = null
    for (const [minute, bucket] of state.burn) {
      if (bucket.cost <= 0 && bucket.tokens <= 0) continue
      if (lastSpend === null || minute > lastSpend) lastSpend = minute
      const age = current - minute
      if (age < BURN_WINDOW_MINUTES) {
        recentCost += bucket.cost
        recentTokens += bucket.tokens
      } else if (age < BURN_BASELINE_MINUTES) {
        baseCost += bucket.cost
      }
    }
    const basePerWindow = baseCost / (BURN_BASELINE_MINUTES / BURN_WINDOW_MINUTES)
    const idleMinutes = lastSpend === null ? null : Math.max(0, current - lastSpend)
    const burning = idleMinutes !== null && idleMinutes < BURN_IDLE_MINUTES
    const active =
      burning && recentCost >= BURN_MIN_COST && basePerWindow > 0 && recentCost >= basePerWindow * BURN_FACTOR
    return {
      active,
      recentCost,
      recentTokens,
      baselineCost: basePerWindow,
      factor: BURN_FACTOR,
      minCost: BURN_MIN_COST,
      windowMinutes: BURN_WINDOW_MINUTES,
      idleMinutes,
      idleGraceMinutes: BURN_IDLE_MINUTES,
    }
  }

  // ── snapshot ────────────────────────────────────────────────────────────

  function snapshot(sessionId) {
    ensureScan(false)
    ensureBalance(false)
    const now = Date.now()
    const key = dayKey(now)
    const prefix = key.slice(0, 7)
    const today = zero()
    const month = zero()
    const lifetime = zero()
    const cost = { today: 0, month: 0, lifetime: 0 }
    const models = new Map()
    const spaces = new Map()
    const rows = []
    for (const record of state.sessions.values()) {
      const recordToday = record.days[key]
      if (recordToday) addTotals(today, recordToday)
      const recordMonth = sumMonth(record.days, prefix)
      addTotals(month, recordMonth)
      addTotals(lifetime, record.totals)
      const costToday = record.costDays[key] || 0
      const costMonth = sumCost(record.costDays, prefix)
      cost.today += costToday
      cost.month += costMonth
      cost.lifetime += record.cost
      for (const modelRow of Object.values(record.byModel)) {
        let aggregate = models.get(modelRow.model)
        if (!aggregate) {
          aggregate = { model: modelRow.model, input: 0, output: 0, cacheRead: 0, total: 0, cost: 0, calls: 0 }
          models.set(modelRow.model, aggregate)
        }
        aggregate.input += modelRow.input
        aggregate.output += modelRow.output
        aggregate.cacheRead += modelRow.cacheRead
        aggregate.total += modelRow.total
        aggregate.cost += modelRow.cost
        aggregate.calls += modelRow.calls
      }
      const hasSpend = recordMonth.total > 0 || (recordToday && recordToday.total > 0)
      if (!hasSpend && String(record.id) !== String(sessionId || '')) continue
      const cwd = normalizeCwd(record.cwd)
      let space = spaces.get(cwd)
      if (!space) {
        space = {
          cwd,
          name: baseName(cwd),
          today: zero(),
          month: zero(),
          lifetime: zero(),
          cost: { today: 0, month: 0, lifetime: 0 },
          sessions: 0,
        }
        spaces.set(cwd, space)
      }
      if (recordToday) addTotals(space.today, recordToday)
      addTotals(space.month, recordMonth)
      addTotals(space.lifetime, record.totals)
      space.cost.today += costToday
      space.cost.month += costMonth
      space.cost.lifetime += record.cost
      space.sessions += 1
      rows.push({
        id: record.id,
        title: record.title,
        cwd,
        workspace: space.name,
        createdAt: record.createdAt,
        live: record.live === true,
        partial: record.status !== 'ready',
        lastTime: record.lastTime,
        today: recordToday || zero(),
        month: recordMonth,
        totals: record.totals,
        cost: { today: costToday, month: costMonth, lifetime: record.cost },
      })
    }
    rows.sort((a, b) => b.cost.month - a.cost.month || b.month.total - a.month.total)
    const workspaces = Array.from(spaces.values()).sort((a, b) => b.cost.month - a.cost.month)
    const current = sessionId ? state.sessions.get(String(sessionId)) : undefined
    let currentView = null
    if (current) {
      const todayCost = current.costDays[key] || 0
      const monthCost = sumCost(current.costDays, prefix)
      currentView = {
        id: current.id,
        title: current.title,
        live: current.live === true,
        partial: current.status !== 'ready',
        today: current.days[key] || zero(),
        month: sumMonth(current.days, prefix),
        totals: current.totals,
        cost: { today: todayCost, month: monthCost, lifetime: current.cost },
        models: Object.values(current.byModel)
          .slice()
          .sort((a, b) => b.total - a.total)
          .slice(0, 4),
      }
    }
    const nowPeak = isPeak(now)
    const modelList = Array.from(models.values()).sort((a, b) => b.cost - a.cost)
    const focusModel = currentModelOf(current) || (modelList.length > 0 ? modelList[0].model : FALLBACK_PRICE_KEY)
    return {
      ok: true,
      now,
      day: key,
      today,
      month,
      lifetime,
      cost,
      budgets: viewBudgets(state.config),
      balance: state.balance.value,
      session: currentView,
      workspaces,
      sessions: rows.slice(0, 200),
      sessionCount: rows.length,
      models: modelList.map(row => ({
        ...row,
        price: priceView(row.model),
      })),
      pricing: {
        peak: nowPeak,
        focus: priceView(focusModel),
        source: PRICE_SOURCE,
        peakHours: '周一至周五 09:00-12:00、14:00-18:00（北京时间）',
      },
      lowBalance: lowBalanceState(),
      alert: burnStats(now),
      scan: {
        running: state.scan.running,
        total: state.scan.total,
        done: state.scan.done,
        finishedAt: state.scan.finishedAt,
        error: state.scan.error,
        tracked: state.sessions.size,
      },
    }
  }

  // ── budgets ─────────────────────────────────────────────────────────────

  async function saveSettings(payload) {
    const next = {
      dailyTokenBudget: clampNumber(payload && payload.daily),
      monthlyTokenBudget: clampNumber(payload && payload.monthly),
      dailyCostBudget: clampMoney(payload && payload.dailyCost),
      monthlyCostBudget: clampMoney(payload && payload.monthlyCost),
      lowBalance:
        Number.isFinite(Number(payload && payload.lowBalance)) && Number(payload.lowBalance) >= 0
          ? Math.min(Number(payload.lowBalance), 100_000)
          : state.config.lowBalance,
    }
    const entry = ctx.fiber ? ctx.fiber.entry : undefined
    const editor = ctx.get('configEditor')
    if (!entry || !editor || typeof editor.edit !== 'function') {
      return { ok: false, error: 'config-editor-unavailable', budgets: viewBudgets(state.config) }
    }
    try {
      await editor.edit(entry, current => ({
        ...(current && typeof current === 'object' ? current : {}),
        ...next,
      }))
    } catch (error) {
      return { ok: false, error: messageOf(error), budgets: viewBudgets(state.config) }
    }
    state.config = next
    return { ok: true, budgets: viewBudgets(state.config) }
  }

  // ── transport ───────────────────────────────────────────────────────────

  async function handle(req, res) {
    const url = new URL(typeof req.url === 'string' ? req.url : '/', 'http://dsh.internal')
    try {
      if (req.method === 'GET' && url.pathname === PREFIX + '/snapshot') {
        sendJson(res, 200, snapshot(url.searchParams.get('sessionId')))
        return
      }
      if (req.method === 'POST' && (url.pathname === PREFIX + '/settings' || url.pathname === PREFIX + '/budgets')) {
        const payload = await readJson(req)
        const result = await saveSettings(payload)
        sendJson(res, result.ok ? 200 : 409, result)
        return
      }
      if (req.method === 'POST' && url.pathname === PREFIX + '/refresh') {
        ensureScan(true)
        ensureBalance(true)
        sendJson(res, 200, { ok: true })
        return
      }
      sendJson(res, 404, { ok: false, error: 'not-found' })
    } catch (error) {
      sendJson(res, 500, { ok: false, error: messageOf(error) })
    }
  }

  ctx.effect(
    () =>
      webServer.register({
        kind: 'prefix',
        path: PREFIX,
        handler: (req, res) => {
          Promise.resolve(handle(req, res)).catch(error => {
            try {
              sendJson(res, 500, { ok: false, error: messageOf(error) })
            } catch {
              // The socket is already gone; nothing left to report to.
            }
          })
        },
      }),
    'dsh-token-budget: json route',
  )

  ctx.effect(
    () =>
      ctx.on('session/event', (session, event) => {
        const id = session && session.id ? String(session.id) : ''
        if (!id || !event) return
        const buffer = state.buffers.get(id)
        if (buffer) {
          buffer.push(event)
          return
        }
        let record = state.sessions.get(id)
        if (!record) {
          record = newRecord(session.header || { id })
          record.live = true
          state.sessions.set(id, record)
        }
        fold(record, event)
      }),
    'dsh-token-budget: live usage fold',
  )

  // A slow background refresh keeps a long-open page accurate for sessions that
  // were created elsewhere (another window, a schedule, a subagent tree).
  state.timer = setInterval(() => {
    pruneBurn(Date.now())
    if (state.scan.running) return
    if (Date.now() - state.scan.finishedAt > SCAN_TTL) ensureScan(false)
  }, 60_000)
  if (typeof state.timer.unref === 'function') state.timer.unref()
  ctx.effect(() => () => clearInterval(state.timer), 'dsh-token-budget: scan timer')
}

// ── pricing ───────────────────────────────────────────────────────────────

/** Resolve the published price row a model id bills at. */
function priceRow(model) {
  const id = String(model || '')
  const mapped = PRICE_ALIASES[id] || id
  const known = Object.prototype.hasOwnProperty.call(PRICE_BOOK, mapped)
  return { key: known ? mapped : FALLBACK_PRICE_KEY, known }
}

/** Whether one instant falls in DeepSeek's peak-price window (Beijing time). */
function isPeak(time) {
  const beijing = new Date((Number(time) || Date.now()) + 8 * 3_600_000)
  const day = beijing.getUTCDay()
  if (day === 0 || day === 6) return false
  const minutes = beijing.getUTCHours() * 60 + beijing.getUTCMinutes()
  const morning = minutes >= 9 * 60 && minutes < 12 * 60
  const afternoon = minutes >= 14 * 60 && minutes < 18 * 60
  return morning || afternoon
}

/** Money for one usage record, priced at the hour it was actually spent. */
function costOf(usage, model, time) {
  const row = PRICE_BOOK[priceRow(model).key]
  if (!row) return 0
  const rate = isPeak(time) ? row.peak : row.off
  const miss = number(usage.inputTokens) + number(usage.cacheWriteTokens)
  return (miss * rate.miss + number(usage.cacheReadTokens) * rate.hit + number(usage.outputTokens) * rate.out) / 1e6
}

/** The rate table row a model bills at, for display. */
function priceView(model) {
  const resolved = priceRow(model)
  const row = PRICE_BOOK[resolved.key]
  return {
    model: String(model || ''),
    key: resolved.key,
    known: resolved.known,
    peak: { ...row.peak },
    off: { ...row.off },
  }
}

/** The model a session spent most tokens on, if any. */
function currentModelOf(record) {
  if (!record) return undefined
  const models = Object.values(record.byModel).sort((a, b) => b.total - a.total)
  return models.length > 0 ? models[0].model : undefined
}

// ── shared helpers ────────────────────────────────────────────────────────

function zero() {
  return { input: 0, output: 0, total: 0, cacheRead: 0, cacheWrite: 0, reasoning: 0 }
}

function usageTotal(usage) {
  return number(usage.totalTokens) || number(usage.inputTokens) + number(usage.outputTokens) + number(usage.cacheReadTokens)
}

function addUsage(target, usage) {
  const input = number(usage.inputTokens)
  const output = number(usage.outputTokens)
  target.input += input
  target.output += output
  target.total += usageTotal(usage)
  target.cacheRead += number(usage.cacheReadTokens)
  target.cacheWrite += number(usage.cacheWriteTokens)
  target.reasoning += number(usage.reasoningTokens)
}

function addTotals(target, source) {
  if (!source) return target
  target.input += number(source.input)
  target.output += number(source.output)
  target.total += number(source.total)
  target.cacheRead += number(source.cacheRead)
  target.cacheWrite += number(source.cacheWrite)
  target.reasoning += number(source.reasoning)
  return target
}

function sumMonth(days, prefix) {
  const total = zero()
  for (const key of Object.keys(days)) {
    if (key.startsWith(prefix)) addTotals(total, days[key])
  }
  return total
}

function sumCost(costs, prefix) {
  let total = 0
  for (const key of Object.keys(costs)) {
    if (key.startsWith(prefix)) total += number(costs[key])
  }
  return total
}

function number(value) {
  const parsed = Number(value)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

function dayKey(time) {
  const date = new Date(Number(time) || Date.now())
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return date.getFullYear() + '-' + month + '-' + day
}

function monthStart(time) {
  const date = new Date(Number(time) || Date.now())
  date.setDate(1)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

function normalizeCwd(cwd) {
  const text = typeof cwd === 'string' ? cwd.trim() : ''
  return text === '' ? '' : text
}

function baseName(path) {
  if (!path) return '—'
  const parts = String(path).split(/[\\/]+/).filter(Boolean)
  return parts.length > 0 ? parts[parts.length - 1] : String(path)
}

function normalizeConfig(config) {
  const source = config && typeof config === 'object' ? config : {}
  const lowBalance = Number(source.lowBalance)
  return {
    dailyTokenBudget: clampNumber(source.dailyTokenBudget),
    monthlyTokenBudget: clampNumber(source.monthlyTokenBudget),
    dailyCostBudget: clampMoney(source.dailyCostBudget),
    monthlyCostBudget: clampMoney(source.monthlyCostBudget),
    lowBalance: Number.isFinite(lowBalance) && lowBalance >= 0 ? Math.min(lowBalance, 100_000) : DEFAULT_LOW_BALANCE,
  }
}

function viewBudgets(config) {
  return {
    daily: config.dailyTokenBudget,
    monthly: config.monthlyTokenBudget,
    dailyCost: config.dailyCostBudget,
    monthlyCost: config.monthlyCostBudget,
    lowBalance: config.lowBalance,
  }
}

function clampNumber(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  return Math.min(Math.round(parsed), 1_000_000_000_000)
}

function clampMoney(value) {
  const parsed = Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return 0
  return Math.min(Math.round(parsed * 100) / 100, 100_000_000)
}

function toWallets(list) {
  if (!Array.isArray(list)) return []
  const wallets = []
  for (const wallet of list) {
    if (!wallet || typeof wallet.currency !== 'string') continue
    wallets.push({ currency: wallet.currency, balance: String(wallet.balance == null ? '' : wallet.balance) })
  }
  return wallets
}

function sumWallets(list) {
  if (!Array.isArray(list)) return 0
  let total = 0
  for (const wallet of list) {
    const value = Number(wallet && wallet.balance)
    if (Number.isFinite(value)) total += value
  }
  return total
}

function messageOf(error) {
  if (error instanceof Error) return error.message
  if (typeof error === 'string') return error
  try {
    return JSON.stringify(error)
  } catch {
    return 'unknown error'
  }
}

async function pool(items, limit, run) {
  let cursor = 0
  const workers = []
  const size = Math.max(1, Math.min(limit, items.length))
  for (let index = 0; index < size; index += 1) {
    workers.push(
      (async () => {
        for (;;) {
          const position = cursor
          cursor += 1
          if (position >= items.length) return
          await run(items[position])
        }
      })(),
    )
  }
  await Promise.all(workers)
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    req.on('data', chunk => {
      size += chunk.length
      if (size > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      const text = Buffer.concat(chunks).toString('utf8').trim()
      if (text === '') {
        resolve({})
        return
      }
      try {
        const parsed = JSON.parse(text)
        resolve(parsed && typeof parsed === 'object' ? parsed : {})
      } catch (error) {
        reject(error)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res, status, body) {
  let text
  try {
    text = JSON.stringify(body)
  } catch {
    status = 500
    text = '{"ok":false,"error":"serialize"}'
  }
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
  })
  res.end(text)
}
