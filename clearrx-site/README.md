# ClearRX — standalone landing page

The public download/landing page for **ClearRX**, deployed as its **own Ample app**
(separate from the Band Watch / HamShack site).

- Live: https://uva37ubgxycc.ample.run
- Static site: `index.html` + `favicon.svg`, no build step.
- Download buttons point to the ClearRX installer published in this repo's
  [releases](https://github.com/TecSpyPie/band-watch/releases/latest)
  (`ClearRX-Setup.exe` / `ClearRX-Windows.zip`).

ClearRX's application code lives in [`../clearrx`](../clearrx); this folder is
only the standalone web front page. It is intentionally self-contained so it can
be split into its own repository later without changes.

by M3VRV & King Coder
