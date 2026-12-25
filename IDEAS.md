# Ideas: what the nightly idea builder has done

Each night (every other night) one idea is built on the `ideas` branch. Nothing here is live until Marvin says
**"live"** in a chat with Claude. Newest first.

## Done

- **25 Dec 2026: DX cluster, New mode and Not confirmed marks.** Third in "Next in line". The second (the path to
  a DX spot with one click) was looked at first, but HamQTH's spots carry no locator in what HamShack keeps, and
  HamQTH's developer page couldn't be read from the cloud tonight to check its `include=locations` option, so that
  waits until it can be checked rather than guessed. Why this: after "New country" and "New band", the next
  questions for awards are "have I got them in CW / phone / data?" and "is that band confirmed yet?". Why this way:
  modes are grouped CW / Phone / Data as the DXCC mode awards count them (`WorkedData.modeGroup`), per country on
  any band; "Not confirmed" only shows once the log holds at least one LoTW confirmation, so people who don't use
  LoTW aren't nagged on every spot, and **Only new for me** leaves it out (it isn't new). Order when more than one
  fits: New country, New band, New mode, Not confirmed. Nothing new stored or fetched. Files: `haveIndex` (now also
  `modes`, `ok`, `anyOk`), `need` (takes the mode) and `modeGroup` in `public/js/worked-data.js` (tested in
  `test/worked.test.js`), the marks in `public/js/dxc.js`, two colours in `style.css`, browser test "DX cluster: New
  country and New band marks…" extended. No server change. Ideas for later: a separate "Only not confirmed" box.
- **23 Dec 2026: DX cluster, New country and New band marks.** Second in "Next in line" (no small fix stood out
  this time, so this one went first). Why: a DX cluster list is long, and the question that matters is "would this
  one be new for me?". Why this way: it uses the Worked map's own countries (`WorkedData.countryOf`), so the two
  never disagree, and nothing new is stored or fetched (HamQTH's own country name isn't used because it wouldn't
  match the Worked map's names). An unknown prefix, someone at sea (/MM), or an empty log marks nothing. The
  logbook's countries are worked out once and kept until the log changes, as the band scope redraws often (and its
  flags follow **Only new for me** too). While testing, VK9XX (Christmas Island) turned out to count as Australia,
  so the VK9 islands now have their own names. Files: `WorkedData.haveIndex` and `need` in
  `public/js/worked-data.js` (tested in `test/worked.test.js`), the marks and the **Only new for me** box in
  `public/js/dxc.js` (saved in `bw-dxc` as `newOnly`), `dxcLogChanged` called from `renderLog`, browser test "DX
  cluster: New country and New band marks…". No server change. Ideas for later: "new mode" (CW / phone / data) as
  well, and "confirmed?" (worked on the band but not confirmed on LoTW yet).
- **19 Dec 2026: Worked map, the country by band table.** Next in "Next in line". Why: awards such as DXCC Challenge
  and 5-band DXCC count a country once on each band, and the country list couldn't show "confirmed on 20 m, still
  wanted on 40 m". Why this way: it sits under the Worked map behind a button (it can be big), uses the same marks
  and the same **All worked / Confirmed / Still to confirm** and band buttons, so nothing new is stored or fetched.
  **Still to confirm** means any band still to confirm in the table, but nothing confirmed at all in the country list
  above it; the note under the table and the help say so. The totals at the bottom always cover the whole log. Files:
  `WorkedData.table` in `public/js/worked-data.js` (tested in `test/worked.test.js`), `workedTable` in
  `public/js/round2.js`, browser test "worked map: the country by band table…" (phone width too). No server change.
  Not yet tried with a real, big log. **Also on this night:** a browser test that failed now and then
  ("your callsign box") turned out to be a real slip: "Who's hearing me" asked the server about whatever was typed,
  even "hello". Fixed, and the test now checks it every time. `ideas` was moved onto 1.47.0. Ideas for later: save
  the table as a CSV file, and a "new band for this country" mark on DX cluster spots.
- **17 Dec 2026: Worked map, confirmed next to worked.** Next in "Next in line" (after small fixes). Why: the logbook
  knows which contacts LoTW has confirmed, but not the question that matters for awards: which *countries* still need
  one? Why this way: it reuses the `lotwR` / `lotwS` marks, so nothing new is stored or fetched. **All worked /
  Confirmed / Still to confirm** works with the band buttons, and pressing a country lists its contacts and what each
  is waiting for. The sums and the prefix table moved from `round2.js` to `public/js/worked-data.js` so they can be
  tested (`test/worked.test.js`), which showed up wrong countries (RK3, R0/R9, UK club calls, M/DL1ABC, /MM), now
  fixed. The map used to redraw only when a contact was added; it now also notices edits and confirmations. Browser
  test "worked map…". No server change. Not yet tried with a real LoTW report. Still a guide, not a DXCC count: a few
  Russian regions in UA8/UA9 count as Europe for DXCC but show as Asiatic here. Ideas for later: use the country LoTW
  gives in a detailed report, and a country-by-band table.
- **15 Dec 2026: a "Show" list in the logbook (Confirmed only, and the rest).** First in "Next in line" (the
  "Confirmed only" filter from 5 Dec). Why: once a LoTW report is loaded, the next question is "which ones are
  confirmed?" (and "which haven't I sent yet?"), and the log only had a text search. Why this way: one small list next
  to the search box rather than six buttons, kept for this visit only (like the search), and it works together with
  the search. It reuses the marks the upload helper already keeps (`lotwS`, `lotwR`, `clS`, and `qrz`), so nothing
  new is stored or fetched. A contact confirmed through a LoTW report but never marked sent counts as confirmed, not
  as "not sent". Export ADIF still saves the whole log on purpose (it's the backup). The count line now adds "N
  confirmed on LoTW". Files: `LogUpload.SHOW` and `show` in `public/js/upload-data.js` (tested in
  `test/upload.test.js`), the list in `public/js/logbook.js` and `index.html`, steps added to the browser test
  "logbook: upload helper…", help (Logbook > Show only some contacts). No server change. Ideas for later: DXCC
  counts from confirmed contacts (a "worked / confirmed" line in the Worked map), and "Export what's shown".
- **13 Dec 2026: band outlook, part 2: a DX target.** First in "Next in line". Why: "is 20 m open?" really means
  "is 20 m open to *there*?". A **To** list in the Band outlook panel (14 places, or a typed locator) makes the chart
  judge the path instead of your own sky. Why this way: it's the usual short-cut method (as in the old CCIR/ITU
  approach), simple enough to check by hand and still no new data source: a path up to 4000 km is judged at its
  middle; a longer one at two points 2000 km in from each end, and the worse one decides the MUF; the MUF for a
  shorter hop is lower (a "hop factor" from 1 straight up to 3.3 for a 4000 km hop); the D layer counts wherever the
  path comes down through it (both ends and between hops), with a little more loss for each extra hop; the storm
  factor uses the point of the path nearest a pole. Checked by eye for UK to 14 places on a December day at SFI 150
  (UK to New York open in the afternoon and shut on 20 m at night, UK to Japan best in the morning, the far end's
  daylight soaking up 80 m). "Spots now" is hidden for a path (the spots are for anywhere). Files:
  `public/js/propfc.js` (`path`, `estimatePath`, `target`, `TARGETS`, tested in `test/propfc.test.js`), the picker in
  `public/js/extras.js` (saved as `bw-outlook`, added to settings profiles), browser test "band outlook…". No server
  change. Ideas for later: the long path (the other way round the world), and the path to a DX cluster spot with one
  click.
- **11 Dec 2026: the failing browser tests (small fixes and polish).** First in "Next in line". Why: a test that
  always fails hides the one that starts failing for a real reason. Each was looked at on its own:
  **"Digital voice add-on"** found a real bug: after HamShack moves the radio (`dvTune` sets `rig.lastSet`), the
  radio's answer within 1.5 s was ignored, and later readings weren't "changes", so the Listen panel never followed.
  `rig.js` now remembers a change it skipped (`rig.missed`) and catches up on the next reading. Only a change the
  radio *reported* is caught up on, so a Listen frequency the radio can't reach (say longwave on a radio without it)
  still isn't pulled back. **"Large text on a phone"** found a real one too: the CB list's label couldn't shrink
  (flex items' `min-width:auto`), 81px too wide; fixed in `listen.css`, and the decoder's columns box is capped to the
  screen. The rest were the tests being out of date: the spot map became a canvas (`spotmap.items` now checked, and
  the Bowl's SVG too, also for POTA marks), the decoder now saves RTTY settings, `$eval` instead of `$$eval` for the
  band plan buttons, and a console error now carries its address so the existing "unpkg/tiles are fine" filter works.
  The pretend serial radios' `enqueue` after close (a flaky ATS Mini failure) is caught. A flaky "decoder: sound-card
  input" failure was a real race in `decoders.js` (the capture worklet's last message arrived after `dcStop` had
  cleared `dc.ctx`; and Stop during `getUserMedia` left the microphone open): fixed, with a test step that starts and
  stops at once. Left failing in the cloud:
  the two QRZ tests (they need qrz.com).
- **9 Dec 2026: release tidiness (small fixes and polish).** Ideas (a) to (f) are all built, so this night went to
  (g). The browser test "About this build" was failing because 1.46.1 was released without its line in
  `VERSION_HISTORY`, and `public/sw.js`, help, decodes, privacy and install pages, `decoders.js`, `ft8-worker.js`,
  `sats.js` and `sdr.js` still carried old `?v=` marks (install.html said 1.7.0, the RTL-SDR sound worklet 1.8.0).
  Why this way: fixing the marks once doesn't stop it happening again, so `tools/bump-version.js` now sets every mark
  from one command and `test/release.test.js` (in `npm test`) fails when any mark, the About list or the changelog
  heading disagrees with `package.json`. Static files are only cached 5 minutes, so the old marks did little harm;
  this is about the next release going out whole. CONTRIBUTING's release steps mention the tool. **Also on this
  night:** `ideas` was moved onto main (it was one commit behind: the ClearRX download links).
- **5 Dec 2026: Club Log and LoTW upload helper.** Next on the list. Why this way: both sites need a password (or,
  for Club Log's live API, a password plus a developer key HamShack doesn't have), and the rules say no passwords. So
  HamShack does the bookkeeping instead: it saves a file of only the contacts not sent yet, shows the steps (TQSL for
  LoTW, clublog.org's Upload page), and marks them sent when the user says "I've uploaded them" (only the contacts that
  were in that file). No new data source and nothing fetched: the user downloads their LoTW report from the LoTW
  website and loads it, and HamShack matches it (call, band, time within 30 minutes; the mode only decides between two
  that fit, as LoTW's developer page advises) to mark confirmations. Kept per contact as `lotwS`, `lotwR`, `clS`
  (dates), written to ADIF as the standard LOTW_QSL_SENT / LOTW_QSL_RCVD / CLUBLOG_QSO_UPLOAD_STATUS fields. Files:
  `public/js/upload-data.js` (ADIF reading, which `fromAdif` now uses, what's new, marking, LoTW report matching;
  tested in `test/upload.test.js`), `public/js/upload.js` (the panel), browser test "logbook: upload helper…". Not yet
  tried with a real LoTW report; the exact wording of LoTW's download link wasn't checked, so the help just says
  "download a report of your QSOs from the LoTW website". **Also on this night:** `ideas` was moved onto 1.46.1.
  Ideas for later: a "Confirmed only" filter in the log, and DXCC counts from confirmed contacts.
- **3 Dec 2026: DX cluster spots.** Next on the list. Source: HamQTH.com's `GET /api/v2/spots`. Its developer page
  (hamqth.com/developers.php, read 3 Dec 2026) says the API is free for other programs, with no keys; it asks that the
  program says where the data comes from ("Data provided by HamQTH.com", shown under the panel, in the help and the
  README) and asks no more often than every 15 seconds (both servers keep one answer a minute for everybody, and
  the last spots marked "stale" if HamQTH is down). No login, no account. Why this way: it needs no telnet node or
  callsign login (cluster nodes each have their own rules), and HamQTH tidies the spots already (band, mode,
  country, continent, LoTW). The page folds the same station spotted again within 1 kHz into one row and lists who
  spotted it. Files: `public/js/dxc-data.js` (tidy, merge, filters, modes; tested in `test/dxc.test.js`; `server.js`
  uses its `tidy`), `desktop/dxc.go` (the same in Go, `desktop/dxc_test.go`), `public/js/dxc.js` (the panel), API
  tests in `test/api.test.js` (both servers) and browser tests "DX cluster…". Also in: the section's own window,
  settings profiles (`bw-dxc`). **Also on this night:** `ideas` was started fresh from main (1.46.0 already holds
  the earlier ideas). Ideas for later: DX spots on the map (HamQTH's `include=locations` gives a 4-character
  locator for each station), a "new DXCC" alert using the logbook, and RBN (`/api/v2/rbn`) for "who hears my CQ".
- **29 Nov 2026: band outlook for the next 12 hours.** Next on the list (a propagation forecast chart). A new panel
  under the space weather forecast: bands down the side, the next 12 UTC hours along the top, each square Open,
  Marginal or Closed with the reason when you rest on it, a **Spots now** column from the live spots to compare, the
  best band this hour, the MUF and "what changes" lines. Why this way: it needs no new data source (so no new terms
  to check and nothing extra asked of NOAA or anyone): it uses the Sun's position over the home locator, the SFI the
  page already gets from `/api/solar` and the Kp forecast the forecast panel already gets from `/api/forecast`. The
  model is a simple rule of thumb (MUF from a night and a midday foF2 set by the sunspot number, lagging the Sun by a
  couple of hours and lowered by high Kp; LUF from daytime D-layer absorption), checked by hand against a UK winter
  and summer day at low and high solar flux, and in the southern hemisphere. Files: `public/js/propfc.js` (the maths
  and the table, tested in `test/propfc.test.js`), the panel in `public/js/extras.js`, browser test "band outlook…".
  Browser-only, so no server change. **Also on this night:** `ideas` was moved onto 1.45.1 (it was on 1.42.0), and
  the ATS Mini and "Check now" work now says HamShack instead of Band Watch. Ideas for later: let people pick a
  far-away place (a DX target) and judge the path's midpoint instead of their own sky.
- **27 Nov 2026: "Check now" for updates.** Next on the list. The old "Check again" link only showed after a check
  and got the server's answer from the last hour, so it never really looked again. Now Settings > Updates has a
  **Check now** button that is always there, asks the server with `?fresh=1` (both servers then ask GitHub again if
  their answer is over 2 minutes old, so lots of people pressing it can't run into GitHub's limit), and the Updates
  line says "Last checked …". Tests: `test/api.test.js` (both servers), `desktop/update_test.go`, browser test
  "updates: Check now…". **Also fixed while testing:** the space weather forecast crashed when NOAA's Kp file came
  back empty (now a plain message), and the browser tests now get a pretend NOAA forecast and a pretend contest
  calendar. On main, 62 of 75 browser tests fail in a cloud session because of those two; on `ideas` now 11 do.
- **25 Nov 2026: ATS Mini band scan graph.** Next on the list. The ATS Mini has no scan command over USB, so Band
  Watch steps it with its `F` (set frequency) command and takes the signal level (RSSI) and SNR from the status line
  it already sends every half second, waiting for a line that is on the new frequency. Ready-made ranges, a graph with
  the noise level, the signals found (strongest first, each counted once), Tune, Go back when done, Stop and a CSV
  file. Files: `public/js/atsscan-data.js` (planning the steps on the radio's grid and band, finding signals, CSV;
  tested in `test/atsscan.test.js` with a pretend noisy band), `public/js/atsscan.js` (the panel part), and a browser
  test "ATS Mini band scan" (the pretend ATS Mini now has pretend stations). Small hooks in `rig.js`: `atsTune` can
  be told which of the radio's bands to use, and the screen picture, memory slots and "follow the dial" wait during a
  scan. Browser-only (Web Serial), so the two servers need no change. Not yet tried on a real ATS Mini: on a real one
  the readings may need **Careful** to settle.
- **Also 25 Nov: the ideas branch was moved onto 1.41.0** (it was still based on 1.25.0), and the memory slots
  were kept. **Browser tests no longer ask the real CelesTrak** (they get an empty answer): cloud test machines can't
  reach it, and it allows one fetch every 2 hours anyway.
- **19 Nov 2026: ATS Mini memory slots (view, tune, add, change, clear, backup).** First on the list, and Marvin has
  an ATS Mini. Uses the radio's own `$` (list slots) and `#` (set a slot) commands from its MIT firmware
  (github.com/esp32-si4732/ats-mini, docs/source/remote.md); the code is Band Watch's own. Files:
  `public/js/atsmem-data.js` (reading and writing the radio's lines, tested in `test/atsmem.test.js`),
  `public/js/atsmem.js` (the panel part), browser tests "ATS Mini memory slots" with the pretend ATS Mini.
  Works only in the browser (Web Serial), so the two servers need no change. Not yet tried on a real ATS Mini.

## Next in line

1. More small fixes and polish found while reading the code.
2. Band outlook: the long path, and the path to a DX cluster spot with one click (first check HamQTH's
   developer page for the spots' `include=locations` option and its field names, then add the locator in both
   servers).
