# Vendored: qrcode-generator

`qrcode.mjs` is an unmodified copy of `qrcode-generator@2.0.4`'s ES module build
(`dist/qrcode.mjs`).

- Upstream: https://github.com/kazuhikoarase/qrcode-generator
- Author: Kazuhiko Arase
- License: MIT (http://www.opensource.org/licenses/mit-license.php), stated in the
  file header, which is kept intact.
- Vendored so the plugin package is self-contained: copying this folder and
  installing it needs no `pnpm add`, and the QR code cannot break because a
  dependency was pruned from the target profile.

It is imported only by `index.js` (`import('./vendor/qrcode.mjs')`), never
modified in place. To upgrade, replace the file with the same path from a newer
release and re-check `format` output in the panel.
