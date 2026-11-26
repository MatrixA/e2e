---
'@e2e-dev/cua': minor
---

`cua()` takes `attach` (`true`, `{ pid }`, or `{ app }`) to drive an app that
is already running instead of launching it, `startMinimized` to launch through
Cua Driver's `start_minimized` from an elevated host, and `cdp` (`{ port, page }`)
to read and fill a Chromium page through its DevTools endpoint when UI
Automation reports no controls for the window.
