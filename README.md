# getportside.com

Source of [getportside.com](https://getportside.com) — the home of
**Portside**, a keyboard-first, two-pane file manager for macOS with a real
built-in terminal.

The site is plain HTML, CSS, a cookieless analytics script (`analytics.js`)
talking to PostHog EU through `https://license.getportside.com/e` (no build
step, no analytics cookies, no consent banner), and `download.js` for
click-only, Cloudflare Turnstile-verified DMG downloads. Download buttons on
`index.html` expose no crawlable `/d/` links; clicking one loads Managed
Turnstile (`interaction-only`) on demand and submits a `POST` form with the
single-use token to `https://license.getportside.com/d/<version>?src=<placement>`
so verified human DMG downloads are counted with timestamp and country before
redirecting (`303`) to GitHub Releases. Bump `data-analytics-version` on each
release refresh while leaving `appcast.xml` pointing directly at GitHub
Releases for Sparkle updates.

© 2026 Graph Knowledge S.R.L. Portside is a proprietary application — see the
[terms](https://getportside.com/terms.html).
