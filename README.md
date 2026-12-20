# getportside.com

Source of [getportside.com](https://getportside.com) — the home of
**Portside**, a keyboard-first, two-pane file manager for macOS with a real
built-in terminal.

The site is plain HTML, CSS, and a single cookieless analytics script
(`analytics.js`) talking to PostHog EU through `https://license.getportside.com/e`
(no build step, no cookies, no consent banner). Download links on `index.html`
route through `https://license.getportside.com/d/<version>?src=<placement>` so
human DMG downloads are counted with timestamp and country before redirecting
to GitHub Releases; bump `<version>` (and `data-analytics-version`) on each
release refresh while leaving `appcast.xml` pointing directly at GitHub
Releases for Sparkle updates.

© 2026 Graph Knowledge S.R.L. Portside is a proprietary application — see the
[terms](https://getportside.com/terms.html).
