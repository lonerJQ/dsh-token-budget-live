/**
 * dsh-token-budget-live — Client half.
 *
 * One ambient strip under the composer plus an inline panel: today and month
 * spend against the configured budgets — in tokens and in money at the price
 * that actually applied when each request ran — the account wallet balance,
 * the per-workspace / per-session breakdown, and the price sheet in effect.
 * All numbers come from the Host route `/dsh-token-budget/snapshot`; this
 * module only formats them.
 */
window.__ModuleLoader__.load({
  id: 'dsh-token-budget-live',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useState } = React

    /** Route prefix owned by the Host half. Resolved against the page base so a
     * reverse-proxy directory keeps working. */
    const ROUTE = 'dsh-token-budget/'
    const POLL_MS = 4000

    const ZH = {
      today: '今日',
      month: '本月',
      balance: '余额',
      session: '本会话',
      open: '查看 token 用量、实时价格、花费与预算',
      overview: '概览',
      workspaces: '工作区',
      sessions: '会话',
      prices: '价格',
      budget: '预算',
      daily: '每日 token 预算',
      monthly: '每月 token 预算',
      dailyCost: '每日金额预算',
      monthlyCost: '每月金额预算',
      save: '保存',
      saved: '已保存',
      saving: '保存中…',
      refresh: '刷新',
      refreshing: '统计中…',
      loading: '读取中…',
      unavailable: '不可用',
      signedOut: '未登录',
      balanceFailed: '余额获取失败',
      noBudget: '未设置',
      overBudget: '已超',
      left: '剩余',
      tokens: 'tokens',
      input: '输入',
      output: '输出',
      cache: '缓存命中',
      workspace: '工作区',
      title: '会话',
      model: '模型',
      spend: '累计花费',
      calls: '次调用',
      scanDone: '已统计 {count} 个会话',
      scanRunning: '正在统计会话… {done}/{total}',
      noRows: '这段时间还没有用量记录',
      hint: 'token 预算按输入 + 输出 + 缓存命中计，金额预算按元计；留空或 0 表示不设预算。',
      displayOnly: '这些数字只用于显示：超额只会标红，不会限制会话、任务或模型请求。',
      lowBalanceField: '余额提醒阈值',
      lowBalanceTitle: '余额即将不足',
      lowBalanceBody: '可用余额 {amount}，已低于提醒阈值 {threshold}。',
      scanToPay: '扫码充值',
      topUp: '打开充值页',
      dismiss: '知道了',
      burnTitle: '消耗异常',
      burnBody: '最近 {window} 分钟花费 {recent}，是之前每小时平均水平的 {factor} 倍以上（平时约 {baseline}／{window} 分钟）。',
      burnShort: '消耗过快',
      burnIdle: '停止消耗满 {grace} 分钟后自动熄灭，不会一直闪烁。',
      qrAlt: '充值页二维码',
      qrHint: '二维码就是 DeepSeek 充值页地址：手机扫码后在平台完成支付。',
      qrFailed: '二维码生成失败，请用下面的链接。',
      error: '出错了',
      budgetError: '保存失败',
      peak: '高峰时段',
      off: '空闲时段',
      nowPrice: '当前价格',
      priceSource: '价格来源',
      priceHit: '缓存命中',
      priceMiss: '输入未命中',
      priceOut: '输出',
      peakOff: '峰/闲',
      priceNote: '单位：元 / 百万 tokens。高峰价适用于北京时间周一至周五 09:00-12:00、14:00-18:00；其余时段按半价结算（法定节假日未能自动识别，按高峰计）。',
      assumed: '未收录，按 {model} 估价',
      bonus: '赠送',
      costToday: '今日花费',
      costMonth: '本月花费',
      perMillion: '/M',
    }

    const EN = {
      today: 'Today',
      month: 'This month',
      balance: 'Balance',
      session: 'This session',
      open: 'Token spend, live prices, cost and budgets',
      overview: 'Overview',
      workspaces: 'Workspaces',
      sessions: 'Sessions',
      prices: 'Prices',
      budget: 'Budgets',
      daily: 'Daily token budget',
      monthly: 'Monthly token budget',
      dailyCost: 'Daily cost budget',
      monthlyCost: 'Monthly cost budget',
      save: 'Save',
      saved: 'Saved',
      saving: 'Saving…',
      refresh: 'Refresh',
      refreshing: 'Scanning…',
      loading: 'Loading…',
      unavailable: 'unavailable',
      signedOut: 'Not signed in',
      balanceFailed: 'Balance unavailable',
      noBudget: 'not set',
      overBudget: 'over',
      left: 'left',
      tokens: 'tokens',
      input: 'In',
      output: 'Out',
      cache: 'Cache hit',
      workspace: 'Workspace',
      title: 'Session',
      model: 'Model',
      spend: 'Spent',
      calls: 'calls',
      scanDone: '{count} sessions counted',
      scanRunning: 'Counting sessions… {done}/{total}',
      noRows: 'No usage recorded in this period',
      hint: 'Token budgets count input + output + cache hits; cost budgets count money. Empty or 0 means no budget.',
      displayOnly: 'Display only: going over turns the numbers red and never limits a session, task or model request.',
      lowBalanceField: 'Low-balance warning',
      lowBalanceTitle: 'Balance running low',
      lowBalanceBody: 'Available balance {amount} is below the {threshold} warning threshold.',
      scanToPay: 'Scan to top up',
      topUp: 'Open top-up page',
      dismiss: 'Got it',
      burnTitle: 'Unusual spend',
      burnBody: 'The last {window} minutes cost {recent}, at least {factor}× the earlier hourly average (about {baseline} per {window} minutes).',
      burnShort: 'fast spend',
      burnIdle: 'Clears itself after {grace} minutes without new spend.',
      qrAlt: 'Top-up page QR code',
      qrHint: 'The code is the DeepSeek top-up page: scan it and pay on the platform.',
      qrFailed: 'Could not draw the QR code; use the link below.',
      error: 'Something went wrong',
      budgetError: 'Save failed',
      peak: 'Peak hours',
      off: 'Off-peak',
      nowPrice: 'Current price',
      priceSource: 'Price source',
      priceHit: 'Cache hit',
      priceMiss: 'Input miss',
      priceOut: 'Output',
      peakOff: 'peak / off',
      priceNote: 'CNY per million tokens. Peak rates apply Beijing time Mon-Fri 09:00-12:00 and 14:00-18:00; every other hour is billed at half. Public holidays are not detected and are priced as peak.',
      assumed: 'not listed, priced as {model}',
      bonus: 'bonus',
      costToday: 'Today cost',
      costMonth: 'Month cost',
      perMillion: '/M',
    }

    const CSS = [
      '.tb-wrap{display:flex;flex-direction:column;gap:0;width:100%;font-size:11px;line-height:1.45;color:var(--dsw-alias-label-secondary)}',
      '.tb-strip{display:flex;align-items:center;gap:10px;width:100%;min-width:0;padding:2px 6px;border:0;border-radius:6px;background:transparent;color:inherit;font:inherit;cursor:pointer;text-align:left}',
      '.tb-strip:hover{background:var(--dsw-alias-bg-layer-1)}',
      '.tb-dot{flex:0 0 auto;width:7px;height:7px;border-radius:50%;background:var(--dsw-alias-brand-primary);opacity:.85}',
      '.tb-badge{flex:0 0 auto;padding:0 5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);font-size:10px;line-height:15px}',
      '.tb-badge.tb-peak{color:var(--dsw-alias-state-warn-primary)}',
      '.tb-badge.tb-off{color:var(--dsw-alias-state-success-primary)}',
      '.tb-seg{display:inline-flex;align-items:baseline;gap:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
      '.tb-k{opacity:.72}',
      '.tb-v{color:var(--dsw-alias-label-primary);font-variant-numeric:tabular-nums}',
      '.tb-warn{color:var(--dsw-alias-state-warn-primary)}',
      '.tb-over{color:var(--dsw-alias-state-error-primary)}',
      '.tb-grow{flex:1 1 auto;min-width:0}',
      '.tb-caret{flex:0 0 auto;opacity:.6}',
      '.tb-panel{margin-top:6px;padding:10px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);max-height:34vh;overflow:auto;overscroll-behavior:contain}',
      '.tb-tabs{display:flex;align-items:center;gap:4px;margin-bottom:8px;flex-wrap:wrap}',
      '.tb-tab{padding:2px 9px;border:1px solid transparent;border-radius:999px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}',
      '.tb-tab:hover{background:var(--dsw-alias-bg-layer-2)}',
      '.tb-tab[data-active="true"]{background:var(--dsw-alias-bg-layer-2);border-color:var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary)}',
      '.tb-ghost{margin-left:auto;padding:2px 8px;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:transparent;color:var(--dsw-alias-label-secondary);font:inherit;cursor:pointer}',
      '.tb-ghost:hover{color:var(--dsw-alias-label-primary);border-color:var(--dsw-alias-border-l2)}',
      '.tb-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:8px}',
      '.tb-card{padding:8px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-base)}',
      '.tb-card h4{margin:0 0 4px;font-size:11px;font-weight:500;color:var(--dsw-alias-label-secondary)}',
      '.tb-big{font-size:16px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--dsw-alias-label-primary)}',
      '.tb-big small{font-size:11px;font-weight:400;opacity:.72}',
      '.tb-sub{font-size:10.5px;opacity:.78}',
      '.tb-bar{position:relative;height:4px;margin-top:5px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);overflow:hidden}',
      '.tb-bar span{position:absolute;inset:0 auto 0 0;border-radius:999px;background:var(--dsw-alias-brand-primary)}',
      '.tb-table{margin-top:8px;max-height:22vh;overflow:auto}',
      '.tb-row{display:grid;grid-template-columns:minmax(0,1fr) 70px 70px 76px;gap:8px;padding:4px 2px;border-top:1px solid var(--dsw-alias-border-l1);align-items:baseline}',
      '.tb-row:first-child{border-top:0}',
      '.tb-row.tb-head{color:var(--dsw-alias-label-secondary);opacity:.75;font-size:10.5px}',
      '.tb-row.tb-price-row{grid-template-columns:minmax(0,1fr) 104px 104px 104px 76px}',
      '.tb-row.tb-price-row.tb-head{grid-template-columns:minmax(0,1fr) 104px 104px 104px 76px}',
      '.tb-cell{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums}',
      '.tb-cell.tb-num{text-align:right}',
      '.tb-name{color:var(--dsw-alias-label-primary)}',
      '.tb-meta{font-size:10.5px;opacity:.7}',
      '.tb-form{display:grid;grid-template-columns:auto minmax(0,132px) auto minmax(0,132px);gap:6px 10px;align-items:center}',
      '.tb-form label{color:var(--dsw-alias-label-secondary)}',
      '.tb-input{padding:3px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:6px;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font:inherit;width:100%}',
      '.tb-actions{grid-column:1/-1;display:flex;align-items:center;gap:8px;margin-top:4px}',
      '.tb-save{padding:3px 12px;border:1px solid var(--dsw-alias-brand-primary);border-radius:6px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font:inherit;cursor:pointer}',
      '.tb-save[disabled]{opacity:.55;cursor:default}',
      '.tb-note{margin-top:8px;font-size:10.5px;opacity:.72}',
      '.tb-form .tb-note{grid-column:1/-1;margin-top:2px}',
      '.tb-bad{color:var(--dsw-alias-state-error-primary)}',
      '.tb-blur{animation:tb-blink 1.1s steps(2,start) infinite}',
      '@keyframes tb-blink{0%,100%{opacity:1}50%{opacity:.28}}',
      '@media (prefers-reduced-motion: reduce){.tb-blur{animation:none}}',
      '.tb-dot.tb-hot{background:var(--dsw-alias-state-error-primary)}',
      '.tb-alert{margin-bottom:8px;padding:7px 9px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;background:var(--dsw-alias-bg-base)}',
      '.tb-alert h5{margin:0 0 2px;font-size:11px;font-weight:600;color:var(--dsw-alias-state-error-primary)}',
      '.tb-alert p{margin:0;font-size:10.5px;color:var(--dsw-alias-label-secondary);line-height:1.5}',
      '.tb-low{display:flex;gap:12px;align-items:flex-start;margin-bottom:8px;padding:8px 9px;border:1px solid var(--dsw-alias-state-error-primary);border-radius:8px;background:var(--dsw-alias-bg-base)}',
      '.tb-low-main{flex:1 1 auto;min-width:0}',
      '.tb-low h5{margin:0 0 2px;font-size:11px;font-weight:600;color:var(--dsw-alias-state-error-primary)}',
      '.tb-low p{margin:0 0 4px;font-size:10.5px;color:var(--dsw-alias-label-secondary);line-height:1.5}',
      '.tb-qr{flex:0 0 auto;padding:5px;border-radius:6px;background:#fff;box-shadow:0 0 0 1px var(--dsw-alias-border-l1)}',
      '.tb-qr svg{display:block;width:124px;height:124px}',
      '.tb-link{color:var(--dsw-alias-brand-primary);text-decoration:none;font-size:10.5px}',
      '.tb-link:hover{text-decoration:underline}',
      '.tb-actions2{display:flex;align-items:center;gap:8px;margin-top:2px}',
      '.tb-price-line{display:flex;flex-wrap:wrap;gap:8px;align-items:baseline;margin-top:8px;font-size:10.5px}',
    ].join('')

    // ── locale ─────────────────────────────────────────────────────────────

    function detectLang(ctx) {
      try {
        const locale = ctx.get('locale')
        const snapshot =
          (locale && typeof locale.getSnapshot === 'function' && locale.getSnapshot()) ||
          (locale && typeof locale.getLocale === 'function' && locale.getLocale())
        const id =
          typeof snapshot === 'string'
            ? snapshot
            : snapshot && typeof snapshot === 'object'
              ? snapshot.id || snapshot.locale || snapshot.current || snapshot.preference
              : null
        if (typeof id === 'string' && id !== '') return id.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
      } catch {
        // Fall through to the browser language.
      }
      const nav = typeof navigator !== 'undefined' && navigator.language ? String(navigator.language) : 'en'
      return nav.toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
    }

    function translate(lang) {
      const dict = lang === 'zh' ? ZH : EN
      return (key, values) => {
        const text = dict[key] || EN[key] || key
        if (!values) return text
        return text.replace(/\{(\w+)\}/g, (match, name) =>
          Object.prototype.hasOwnProperty.call(values, name) ? String(values[name]) : match,
        )
      }
    }

    // ── formatting ─────────────────────────────────────────────────────────

    function compact(value) {
      const number = Number(value) || 0
      if (number < 1000) return String(Math.round(number))
      if (number < 1e6) return trim(number / 1e3) + 'k'
      if (number < 1e9) return trim(number / 1e6) + 'M'
      return trim(number / 1e9) + 'B'
    }

    function trim(value) {
      const rounded = Math.round(value * 10) / 10
      return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(1)
    }

    function cny(value) {
      const number = Number(value) || 0
      if (number <= 0) return '¥0'
      if (number >= 0.01) return '¥' + number.toFixed(2)
      return '¥' + number.toFixed(4)
    }

    /** Unit prices keep two decimals, so a column of rates lines up. */
    function rate(value) {
      return '¥' + (Number(value) || 0).toFixed(2)
    }

    function money(value) {
      const number = Number(value)
      if (!Number.isFinite(number)) return String(value)
      return number.toFixed(2)
    }

    function balanceText(balance) {
      if (!balance || balance.status !== 'ready') return null
      const wallets = Array.isArray(balance.wallets) ? balance.wallets : []
      if (wallets.length === 0) return null
      return wallets
        .map(wallet => {
          const symbol = wallet.currency === 'CNY' ? '¥' : wallet.currency === 'USD' ? '$' : wallet.currency + ' '
          return symbol + money(wallet.balance)
        })
        .join(' / ')
    }

    function level(used, budget) {
      if (!budget || budget <= 0) return ''
      if (used > budget) return ' tb-over'
      if (used >= budget * 0.8) return ' tb-warn'
      return ''
    }

    function usageText(totals, budget) {
      if (!totals) return '…'
      return compact(totals.total) + (budget > 0 ? ' / ' + compact(budget) : '')
    }

    function pricePair(peak, off) {
      return rate(peak) + ' / ' + rate(off)
    }

    // ── transport ──────────────────────────────────────────────────────────

    function routeUrl(path) {
      const base = typeof document !== 'undefined' && document.baseURI ? document.baseURI : 'http://localhost/'
      return new URL(ROUTE + path, base).href
    }

    async function request(path, init) {
      const options = Object.assign({ cache: 'no-store' }, init || {})
      options.headers = Object.assign(
        { accept: 'application/json' },
        options.body === undefined ? {} : { 'content-type': 'application/json' },
        options.headers || {},
      )
      const response = await fetch(routeUrl(path), options)
      const text = await response.text()
      let body = null
      if (text) {
        try {
          body = JSON.parse(text)
        } catch {
          body = null
        }
      }
      if (!response.ok) {
        const detail = body && (body.error || body.message)
        const error = new Error(String(detail || 'HTTP ' + response.status))
        error.status = response.status
        throw error
      }
      return body
    }

    function useSnapshot(sessionId) {
      const [state, setState] = useState({ data: null, error: null, at: 0 })
      const [nonce, setNonce] = useState(0)
      useEffect(() => {
        let alive = true
        let timer = 0
        const query = sessionId ? '?sessionId=' + encodeURIComponent(sessionId) : ''
        const tick = async () => {
          try {
            const data = await request('snapshot' + query)
            if (alive) setState({ data, error: null, at: Date.now() })
          } catch (error) {
            if (alive) setState(previous => ({ data: previous.data, error: String(error && error.message), at: previous.at }))
          }
          if (alive) timer = setTimeout(tick, POLL_MS)
        }
        tick()
        return () => {
          alive = false
          clearTimeout(timer)
        }
      }, [sessionId, nonce])
      const reload = () => setNonce(value => value + 1)
      return [state, reload]
    }

    // ── views ──────────────────────────────────────────────────────────────

    function Bar(props) {
      if (!props.budget || props.budget <= 0) return null
      const ratio = Math.max(0, Math.min(1, props.used / props.budget))
      const over = props.used > props.budget
      return h(
        'div',
        { className: 'tb-bar', role: 'presentation' },
        h('span', {
          style: {
            width: Math.max(2, Math.round(ratio * 100)) + '%',
            background: over
              ? 'var(--dsw-alias-state-error-primary)'
              : props.used >= props.budget * 0.8
                ? 'var(--dsw-alias-state-warn-primary)'
                : 'var(--dsw-alias-brand-primary)',
          },
        }),
      )
    }

    function UsageCard(props) {
      const t = props.t
      const used = props.used || 0
      const budget = props.budget || 0
      const cost = props.cost || 0
      const costBudget = props.costBudget || 0
      const barUsed = costBudget > 0 ? cost : used
      const barBudget = costBudget > 0 ? costBudget : budget
      return h(
        'div',
        { className: 'tb-card' },
        h('h4', null, props.title),
        h(
          'div',
          { className: 'tb-big' + level(cost, costBudget) },
          cny(cost),
          costBudget > 0 ? h('small', null, ' / ' + cny(costBudget)) : null,
        ),
        h(
          'div',
          { className: 'tb-sub' + level(used, budget) },
          compact(used) + (budget > 0 ? ' / ' + compact(budget) : '') + ' ' + t('tokens'),
        ),
        h(Bar, { used: barUsed, budget: barBudget }),
        h(
          'div',
          { className: 'tb-sub' },
          t('input') + ' ' + compact(props.totals && props.totals.input) + ' · ' +
            t('output') + ' ' + compact(props.totals && props.totals.output) + ' · ' +
            t('cache') + ' ' + compact(props.totals && props.totals.cacheRead),
        ),
        budget > 0 && costBudget > 0
          ? h('div', { className: 'tb-sub' }, t('left') + ' ' + compact(Math.max(0, budget - used)) + ' tokens')
          : null,
      )
    }

    function priceLine(t, pricing) {
      if (!pricing || !pricing.focus) return null
      const focus = pricing.focus
      const rates = pricing.peak ? focus.peak : focus.off
      return h(
        'div',
        { className: 'tb-price-line' },
        h('span', { className: 'tb-k' }, t('nowPrice')),
        h(
          'span',
          { className: 'tb-badge ' + (pricing.peak ? 'tb-peak' : 'tb-off') },
          pricing.peak ? t('peak') : t('off'),
        ),
        h('span', { className: 'tb-name' }, focus.key),
        h(
          'span',
          { className: 'tb-meta' },
          t('priceHit') + ' ' + rate(rates.hit) + ' · ' +
            t('priceMiss') + ' ' + rate(rates.miss) + ' · ' +
            t('priceOut') + ' ' + rate(rates.out) + ' ' + t('perMillion'),
        ),
      )
    }

    /** One QR module matrix as a crisp SVG; black on white regardless of theme. */
    function QrCode(props) {
      const qr = props.qr
      const cells = []
      for (let row = 0; row < qr.size; row += 1) {
        const bits = qr.rows[row] || ''
        for (let column = 0; column < bits.length; column += 1) {
          if (bits.charAt(column) === '1') cells.push(h('rect', { key: row + ':' + column, x: column, y: row, width: 1, height: 1 }))
        }
      }
      const span = qr.size + 4
      return h(
        'svg',
        { viewBox: '-2 -2 ' + span + ' ' + span, role: 'img', 'aria-label': props.label, shapeRendering: 'crispEdges' },
        h('rect', { x: -2, y: -2, width: span, height: span, fill: '#ffffff' }),
        h('g', { fill: '#000000' }, cells),
      )
    }

    function LowBalanceBlock(props) {
      const t = props.t
      const low = props.low
      const qr = low.qr && Array.isArray(low.qr.rows) ? low.qr : null
      return h(
        'div',
        { className: 'tb-low' },
        h(
          'div',
          { className: 'tb-low-main' },
          h('h5', { className: 'tb-blur' }, t('lowBalanceTitle')),
          h('p', null, t('lowBalanceBody', { amount: cny(low.value), threshold: cny(low.threshold) })),
          qr ? h('p', { className: 'tb-sub' }, t('qrHint')) : h('p', { className: 'tb-bad' }, t('qrFailed')),
          h(
            'div',
            { className: 'tb-actions2' },
            low.topUpUrl
              ? h('a', { className: 'tb-link', href: low.topUpUrl, target: '_blank', rel: 'noreferrer' }, t('topUp') + ' ↗')
              : null,
            h('button', { type: 'button', className: 'tb-ghost', onClick: props.onDismiss }, t('dismiss')),
          ),
        ),
        qr ? h('div', { className: 'tb-qr', title: t('scanToPay') }, h(QrCode, { qr, label: t('qrAlt') })) : null,
      )
    }

    function BurnAlert(props) {
      const t = props.t
      const alert = props.alert
      return h(
        'div',
        { className: 'tb-alert' },
        h('h5', { className: 'tb-blur' }, t('burnTitle')),
        h(
          'p',
          null,
          t('burnBody', {
            window: alert.windowMinutes,
            recent: cny(alert.recentCost),
            factor: alert.factor,
            baseline: cny(alert.baselineCost),
          }),
        ),
        h('p', { className: 'tb-note' }, t('burnIdle', { grace: alert.idleGraceMinutes })),
      )
    }

    function Overview(props) {
      const t = props.t
      const data = props.data
      const balance = data.balance || { status: 'idle' }
      let balanceValue = balanceText(balance)
      if (!balanceValue) {
        balanceValue =
          balance.status === 'signed-out'
            ? t('signedOut')
            : balance.status === 'failed' || balance.status === 'error'
              ? t('balanceFailed')
              : t('loading')
      }
      const session = data.session
      const budgets = data.budgets || { daily: 0, monthly: 0, dailyCost: 0, monthlyCost: 0 }
      const cost = data.cost || { today: 0, month: 0, lifetime: 0 }
      const alert = data.alert
      const low = data.lowBalance
      return h(
        'div',
        null,
        alert && alert.active ? h(BurnAlert, { t, alert }) : null,
        low && low.active ? h(LowBalanceBlock, { t, low, onDismiss: props.onDismiss }) : null,
        h(
          'div',
          { className: 'tb-cards' },
          h(UsageCard, {
            t,
            title: t('today'),
            used: data.today.total,
            budget: budgets.daily,
            cost: cost.today,
            costBudget: budgets.dailyCost,
            totals: data.today,
          }),
          h(UsageCard, {
            t,
            title: t('month'),
            used: data.month.total,
            budget: budgets.monthly,
            cost: cost.month,
            costBudget: budgets.monthlyCost,
            totals: data.month,
          }),
          h(
            'div',
            { className: 'tb-card' },
            h('h4', null, t('balance')),
            h('div', { className: 'tb-big' }, balanceValue),
            h(
              'div',
              { className: 'tb-sub' },
              Array.isArray(balance.bonusWallets) && balance.bonusWallets.some(wallet => Number(wallet.balance) > 0)
                ? t('bonus') + ' ' + balance.bonusWallets.map(wallet => money(wallet.balance)).join(' / ')
                : balance.status === 'ready'
                  ? 'DeepSeek Platform'
                  : '',
            ),
            h('div', { className: 'tb-sub' }, t('spend') + ' ' + cny(cost.lifetime)),
          ),
          h(
            'div',
            { className: 'tb-card' },
            h('h4', null, t('session')),
            h('div', { className: 'tb-big' }, session ? cny(session.cost && session.cost.lifetime) : '—'),
            h(
              'div',
              { className: 'tb-sub' },
              session
                ? compact(session.totals.total) + ' ' + t('tokens') + ' · ' + t('costToday') + ' ' + cny(session.cost && session.cost.today)
                : '',
            ),
            h(
              'div',
              { className: 'tb-sub' },
              session && session.models && session.models.length > 0 ? session.models[0].model : '',
            ),
          ),
        ),
        priceLine(t, data.pricing),
        h('div', { className: 'tb-note' }, scanText(data, t)),
      )
    }

    function scanText(data, t) {
      const scan = data.scan || {}
      if (scan.running) return t('scanRunning', { done: scan.done || 0, total: scan.total || 0 })
      return t('scanDone', { count: scan.tracked || 0 })
    }

    function PriceTable(props) {
      const t = props.t
      const data = props.data
      const pricing = data.pricing || {}
      const rows = Array.isArray(data.models) ? data.models : []
      const head = h(
        'div',
        { className: 'tb-row tb-price-row tb-head' },
        h('span', null, t('model')),
        h('span', { className: 'tb-cell tb-num' }, t('priceHit') + ' ' + t('peakOff')),
        h('span', { className: 'tb-cell tb-num' }, t('priceMiss') + ' ' + t('peakOff')),
        h('span', { className: 'tb-cell tb-num' }, t('priceOut') + ' ' + t('peakOff')),
        h('span', { className: 'tb-cell tb-num' }, t('spend')),
      )
      const body = rows.map(row => {
        const price = row.price || {}
        const peak = price.peak || { hit: 0, miss: 0, out: 0 }
        const off = price.off || { hit: 0, miss: 0, out: 0 }
        return h(
          'div',
          { className: 'tb-row tb-price-row', key: row.model },
          h(
            'span',
            { className: 'tb-cell' },
            h('span', { className: 'tb-name' }, row.model),
            h('div', { className: 'tb-meta' }, compact(row.total) + ' ' + t('tokens') + ' · ' + row.calls + ' ' + t('calls')),
            price.known === false ? h('div', { className: 'tb-meta' }, t('assumed', { model: price.key })) : null,
          ),
          h('span', { className: 'tb-cell tb-num' }, pricePair(peak.hit, off.hit)),
          h('span', { className: 'tb-cell tb-num' }, pricePair(peak.miss, off.miss)),
          h('span', { className: 'tb-cell tb-num' }, pricePair(peak.out, off.out)),
          h('span', { className: 'tb-cell tb-num' }, cny(row.cost)),
        )
      })
      const source = pricing.source || {}
      return h(
        'div',
        null,
        h(
          'div',
          { className: 'tb-note', style: { marginTop: 0 } },
          (pricing.peak ? t('peak') : t('off')) + ' · ' + (pricing.peakHours || ''),
        ),
        rows.length > 0 ? h('div', { className: 'tb-table' }, head, body) : h('div', { className: 'tb-note' }, t('noRows')),
        h(
          'div',
          { className: 'tb-note' },
          t('priceNote') + ' ' + t('priceSource') + '：' + (source.label || '') + ' · ' + (source.updated || ''),
        ),
      )
    }

    function WorkspaceTable(props) {
      const t = props.t
      const rows = Array.isArray(props.data.workspaces) ? props.data.workspaces : []
      if (rows.length === 0) return h('div', { className: 'tb-note' }, t('noRows'))
      return h(
        'div',
        { className: 'tb-table' },
        h(
          'div',
          { className: 'tb-row tb-head' },
          h('span', null, t('workspace')),
          h('span', { className: 'tb-cell tb-num' }, t('today')),
          h('span', { className: 'tb-cell tb-num' }, t('month')),
          h('span', { className: 'tb-cell tb-num' }, t('costMonth')),
        ),
        rows.map(row =>
          h(
            'div',
            { className: 'tb-row', key: row.cwd || '(none)' },
            h(
              'span',
              { className: 'tb-cell' },
              h('span', { className: 'tb-name' }, row.name || '—'),
              h('span', { className: 'tb-meta' }, ' · ' + row.sessions + ' ' + t('sessions')),
              row.cwd ? h('div', { className: 'tb-meta' }, row.cwd) : null,
            ),
            h('span', { className: 'tb-cell tb-num' }, compact(row.today.total)),
            h('span', { className: 'tb-cell tb-num' }, compact(row.month.total)),
            h('span', { className: 'tb-cell tb-num' }, cny(row.cost && row.cost.month)),
          ),
        ),
      )
    }

    function SessionTable(props) {
      const t = props.t
      const rows = Array.isArray(props.data.sessions) ? props.data.sessions : []
      if (rows.length === 0) return h('div', { className: 'tb-note' }, t('noRows'))
      return h(
        'div',
        { className: 'tb-table' },
        h(
          'div',
          { className: 'tb-row tb-head' },
          h('span', null, t('title')),
          h('span', { className: 'tb-cell tb-num' }, t('today')),
          h('span', { className: 'tb-cell tb-num' }, t('month')),
          h('span', { className: 'tb-cell tb-num' }, t('costMonth')),
        ),
        rows.map(row =>
          h(
            'div',
            { className: 'tb-row', key: row.id },
            h(
              'span',
              { className: 'tb-cell' },
              h('span', { className: 'tb-name' }, row.title || String(row.id)),
              h(
                'div',
                { className: 'tb-meta' },
                (row.workspace || '—') +
                  (row.live ? ' · live' : '') +
                  (row.partial ? ' · …' : '') +
                  ' · ' + cny(row.cost && row.cost.lifetime),
              ),
            ),
            h('span', { className: 'tb-cell tb-num' }, compact(row.today.total)),
            h('span', { className: 'tb-cell tb-num' }, compact(row.month.total)),
            h('span', { className: 'tb-cell tb-num' }, cny(row.cost && row.cost.month)),
          ),
        ),
      )
    }

    function BudgetForm(props) {
      const t = props.t
      const budgets = props.data.budgets || { daily: 0, monthly: 0, dailyCost: 0, monthlyCost: 0, lowBalance: 0 }
      const [daily, setDaily] = useState(stringOf(budgets.daily))
      const [monthly, setMonthly] = useState(stringOf(budgets.monthly))
      const [dailyCost, setDailyCost] = useState(stringOf(budgets.dailyCost))
      const [monthlyCost, setMonthlyCost] = useState(stringOf(budgets.monthlyCost))
      const [lowBalance, setLowBalance] = useState(stringOf(budgets.lowBalance))
      const [status, setStatus] = useState('idle')

      useEffect(() => {
        const next = props.data.budgets || {}
        setDaily(stringOf(next.daily))
        setMonthly(stringOf(next.monthly))
        setDailyCost(stringOf(next.dailyCost))
        setMonthlyCost(stringOf(next.monthlyCost))
        setLowBalance(stringOf(next.lowBalance))
      }, [
        budgets.daily,
        budgets.monthly,
        budgets.dailyCost,
        budgets.monthlyCost,
        budgets.lowBalance,
      ])

      const submit = async event => {
        if (event) event.preventDefault()
        setStatus('saving')
        try {
          await request('settings', {
            method: 'POST',
            body: JSON.stringify({
              daily: toNumber(daily),
              monthly: toNumber(monthly),
              dailyCost: toMoney(dailyCost),
              monthlyCost: toMoney(monthlyCost),
              lowBalance: toMoney(lowBalance),
            }),
          })
          setStatus('saved')
          if (typeof props.onRefresh === 'function') props.onRefresh()
        } catch (error) {
          setStatus('error:' + String(error && error.message))
        }
      }

      return h(
        'form',
        { className: 'tb-form', onSubmit: submit },
        h('div', { className: 'tb-note', style: { marginTop: 0 } }, t('displayOnly')),
        h('label', { htmlFor: 'tb-daily' }, t('daily')),
        h('input', {
          id: 'tb-daily',
          className: 'tb-input',
          type: 'number',
          min: '0',
          step: '1000',
          inputMode: 'numeric',
          value: daily,
          placeholder: '0',
          onChange: event => setDaily(event.target.value),
        }),
        h('label', { htmlFor: 'tb-monthly' }, t('monthly')),
        h('input', {
          id: 'tb-monthly',
          className: 'tb-input',
          type: 'number',
          min: '0',
          step: '1000',
          inputMode: 'numeric',
          value: monthly,
          placeholder: '0',
          onChange: event => setMonthly(event.target.value),
        }),
        h('label', { htmlFor: 'tb-daily-cost' }, t('dailyCost')),
        h('input', {
          id: 'tb-daily-cost',
          className: 'tb-input',
          type: 'number',
          min: '0',
          step: '0.01',
          inputMode: 'decimal',
          value: dailyCost,
          placeholder: '0.00',
          onChange: event => setDailyCost(event.target.value),
        }),
        h('label', { htmlFor: 'tb-monthly-cost' }, t('monthlyCost')),
        h('input', {
          id: 'tb-monthly-cost',
          className: 'tb-input',
          type: 'number',
          min: '0',
          step: '0.01',
          inputMode: 'decimal',
          value: monthlyCost,
          placeholder: '0.00',
          onChange: event => setMonthlyCost(event.target.value),
        }),
        h('label', { htmlFor: 'tb-low-balance' }, t('lowBalanceField')),
        h('input', {
          id: 'tb-low-balance',
          className: 'tb-input',
          type: 'number',
          min: '0',
          step: '0.01',
          inputMode: 'decimal',
          value: lowBalance,
          placeholder: '3.00',
          onChange: event => setLowBalance(event.target.value),
        }),
        h(
          'div',
          { className: 'tb-actions' },
          h('button', { className: 'tb-save', type: 'submit', disabled: status === 'saving' }, status === 'saving' ? t('saving') : t('save')),
          status === 'saved' ? h('span', { className: 'tb-meta' }, t('saved')) : null,
          status.indexOf('error:') === 0
            ? h('span', { className: 'tb-bad' }, t('budgetError') + ': ' + status.slice(6))
            : null,
        ),
        h('div', { className: 'tb-note' }, t('hint')),
      )
    }

    function stringOf(value) {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? String(Math.round(number * 100) / 100) : ''
    }

    function toNumber(value) {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? Math.round(number) : 0
    }

    function toMoney(value) {
      const number = Number(value)
      return Number.isFinite(number) && number > 0 ? Math.round(number * 100) / 100 : 0
    }

    function Panel(props) {
      const t = props.t
      const [tab, setTab] = useState('overview')
      const [busy, setBusy] = useState(false)
      const data = props.data
      const refresh = async () => {
        setBusy(true)
        try {
          await request('refresh', { method: 'POST', body: '{}' })
          if (typeof props.onRefresh === 'function') props.onRefresh()
        } catch {
          // The next poll reports the failure in the strip.
        }
        setBusy(false)
      }
      if (!data) {
        return h('div', { className: 'tb-panel' }, props.error ? h('div', { className: 'tb-bad' }, t('error') + ': ' + props.error) : t('loading'))
      }
      const tabs = [
        ['overview', t('overview')],
        ['workspaces', t('workspaces')],
        ['sessions', t('sessions')],
        ['prices', t('prices')],
        ['budget', t('budget')],
      ]
      return h(
        'div',
        { className: 'tb-panel' },
        h(
          'div',
          { className: 'tb-tabs' },
          tabs.map(([id, label]) =>
            h(
              'button',
              {
                key: id,
                type: 'button',
                className: 'tb-tab',
                'data-active': String(tab === id),
                onClick: () => setTab(id),
              },
              label,
            ),
          ),
          h('button', { type: 'button', className: 'tb-ghost', onClick: refresh, disabled: busy }, busy ? t('refreshing') : t('refresh')),
        ),
        props.error ? h('div', { className: 'tb-bad tb-note' }, t('error') + ': ' + props.error) : null,
        tab === 'overview' ? h(Overview, { t, data, onDismiss: props.onDismiss }) : null,
        tab === 'workspaces' ? h(WorkspaceTable, { t, data }) : null,
        tab === 'sessions' ? h(SessionTable, { t, data }) : null,
        tab === 'prices' ? h(PriceTable, { t, data }) : null,
        tab === 'budget' ? h(BudgetForm, { t, data, onRefresh: props.onRefresh }) : null,
      )
    }

    function makeDock(ctx) {
      const t = translate(detectLang(ctx))

      function Dock(props) {
        const sessionId = props && props.sessionId ? String(props.sessionId) : ''
        const [open, setOpen] = useState(false)
        const [dismissed, setDismissed] = useState(false)
        const [state, reload] = useSnapshot(sessionId)
        const data = state.data
        const lowActive = Boolean(data && data.lowBalance && data.lowBalance.active)
        const alertActive = Boolean(data && data.alert && data.alert.active)

        // A low balance opens the panel once on its own; the notice stays until
        // the user acknowledges it, and never re-opens after that.
        useEffect(() => {
          if (lowActive && !dismissed) setOpen(true)
        }, [lowActive, dismissed])

        const today = data ? data.today : null
        const month = data ? data.month : null
        const budgets = (data && data.budgets) || { daily: 0, monthly: 0, dailyCost: 0, monthlyCost: 0 }
        const cost = (data && data.cost) || { today: 0, month: 0, lifetime: 0 }
        const session = data ? data.session : null
        const balance = data ? balanceText(data.balance) : null
        const pricing = data ? data.pricing : null

        return h(
          'div',
          { className: 'tb-wrap' },
          h('style', null, CSS),
          h(
            'button',
            {
              type: 'button',
              className: 'tb-strip',
              title:
                t('open') +
                (data
                  ? ' · ' + t('today') + ' ' + compact(today && today.total) + ' tokens ' + cny(cost.today) +
                    ' · ' + t('month') + ' ' + compact(month && month.total) + ' tokens ' + cny(cost.month) +
                    (session ? ' · ' + t('session') + ' ' + cny(session.cost && session.cost.today) : '')
                  : ''),
              'aria-expanded': String(open),
              onClick: () => setOpen(value => !value),
            },
            h('span', { className: 'tb-dot' + (alertActive ? ' tb-hot tb-blur' : '') }),
            pricing
              ? h(
                  'span',
                  { className: 'tb-badge ' + (pricing.peak ? 'tb-peak' : 'tb-off') },
                  pricing.peak ? t('peak') : t('off'),
                )
              : null,
            alertActive ? h('span', { className: 'tb-seg tb-over tb-blur' }, t('burnShort')) : null,
            h(
              'span',
              { className: 'tb-seg' },
              h('span', { className: 'tb-k' }, t('today')),
              h('span', { className: 'tb-k' + level(today ? today.total : 0, budgets.daily) }, usageText(today, budgets.daily)),
              h('span', { className: 'tb-v' + level(cost.today, budgets.dailyCost) }, cny(cost.today)),
            ),
            h(
              'span',
              { className: 'tb-seg' },
              h('span', { className: 'tb-k' }, t('month')),
              h('span', { className: 'tb-v' + level(cost.month, budgets.monthlyCost) }, cny(cost.month)),
            ),
            balance ? h('span', { className: 'tb-seg' }, h('span', { className: 'tb-k' }, t('balance')), h('span', { className: 'tb-v' + (lowActive ? ' tb-over' : '') }, balance)) : null,
            h('span', { className: 'tb-caret' }, open ? '▾' : '▸'),
          ),
          open ? h(Panel, { t, data, error: state.error, onRefresh: reload, onDismiss: () => setDismissed(true) }) : null,
        )
      }

      return Dock
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        const Dock = makeDock(ctx)
        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'token-budget',
              order: 12,
              label: 'Token budget',
            },
            Dock,
          ),
        )
      },
    }
  },
})
