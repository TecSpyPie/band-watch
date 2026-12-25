"use strict";
// End-to-end test: runs the real server with mocked feeds and drives the page in headless Chrome.
const test = require("node:test");
const assert = require("node:assert/strict");

let chromium;
try {
  ({ chromium } = require("playwright"));
} catch {
  try { ({ chromium } = require("/opt/npm-tools/node_modules/playwright")); } catch { /* not installed */ }
}
const { startUpstream, startServer } = require("./helpers.js");

const nowSec = () => Math.floor(Date.now() / 1000);
let feed = {};

/** Build PSK Reporter XML: counts per frequency (MHz), half heard by us, half hearing us. */
function pskXml(counts) {
  const locs = ["FN42", "EM10", "JO62", "KP20", "PM95", "QF56", "GG66", "JN45", "KN03", "DM79"];
  let n = 0;
  const rows = [];
  for (const [mhz, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i++) {
      n++;
      const mine = i % 2 === 0;
      const loc = locs[n % locs.length];
      rows.push(`<receptionReport receiverCallsign="${mine ? `RX${n}` : "G0AAA"}" receiverLocator="${mine ? loc : "IO93ab"}" ` +
        `senderCallsign="${mine ? "G4XYZ" : `TX${n}`}" senderLocator="${mine ? "IO93fa" : loc}" frequency="${Math.round((+mhz + (i % 30) * 0.0001) * 1e6)}" ` +
        `flowStartSeconds="${nowSec() - (i % 25) * 60}" mode="FT8" sNR="${i % 5 ? -15 + (i % 20) : ""}" />`);
    }
  }
  return `<receptionReports>${rows.join("")}</receptionReports>`;
}

const SUN = {
  regions: [
    { observed_date: "2026-11-16", region: 4579, latitude: 15, longitude: 45, location: "N15E45", area: 170, number_spots: 6, spot_class: "Dai", mag_class: "BG", c_xray_events: 2, m_xray_events: 1, c_flare_probability: 50, m_flare_probability: 45, x_flare_probability: 5 },
    { observed_date: "2026-11-16", region: 4577, latitude: -6, longitude: -27, location: "S06W27", area: 20, number_spots: 2, spot_class: "Cso", mag_class: "B", c_flare_probability: 15, m_flare_probability: 1, x_flare_probability: 1 },
  ],
  ssn: [{ Obsdate: "2026-11-15T00:00:00", swpc_ssn: 88 }],
  flares: [{ current_class: "B6.3", max_class: "M1.2", max_time: "2026-11-16T11:36:00Z" }],
  scales: { 0: { R: { Scale: "1" }, S: { Scale: "0" }, G: { Scale: "0" } } },
  wind: [{ proton_speed: 412 }],
};

/** The fake PSK Reporter, NOAA and QRZ the server talks to during these tests. */
const XOTA = require("./fixtures/xota.js");
const DXC = require("./fixtures/dxc.js");
const { eibiFile } = require("./fixtures/eibi.js");

function upstreamHandler(kind, url, body) {
  if (kind === "qrzlog") {
    const f = new URLSearchParams(body);
    (feed.qrzLog ||= []).push(Object.fromEntries(f));
    if (f.get("KEY") !== "ABCD-1234-EF56-7890") return "RESULT=AUTH&REASON=invalid api key";
    if (f.get("ACTION") === "STATUS") return "RESULT=OK&BOOK_NAME=M3VRV&COUNT=12";
    if (/<CALL:6>G0DUPE/.test(f.get("ADIF"))) return "RESULT=FAIL&REASON=Unable to add QSO to database: duplicate";
    return `RESULT=OK&LOGID=${1000 + feed.qrzLog.length}&COUNT=1`;
  }
  if (kind === "update") return { tag_name: feed.latestTag || "v99.1.0", html_url: "https://github.com/TecSpyPie/band-watch/releases/tag/v99.1.0", assets: [] };
  if (kind === "eibi") return eibiFile(url);
  if (kind === "contest") return `<rss><channel><item><title>CQ WW DX Contest, CW</title><link>https://www.contestcalendar.com/contestdetails.php?ref=1</link><description>0000Z, Nov 28 to 2400Z, Nov 29</description></item></channel></rss>`;
  if (kind === "hamqth") return feed.hamqthDown ? { status: 503 } : DXC.hamqthSpots();
  if (kind === "pota") return feed.potaDown ? { status: 503 } : (feed.pota ? feed.pota() : XOTA.potaRows());
  if (kind === "qrz") {
    const q = url.searchParams;
    const xml = (inner) => `<QRZDatabase>${inner}</QRZDatabase>`;
    if (q.has("username")) {
      return q.get("password") === "secret"
        ? xml("<Session><Key>K</Key><SubExp>Thu Dec 31 2026</SubExp></Session>")
        : xml("<Session><Error>Username/password incorrect</Error></Session>");
    }
    const call = q.get("callsign");
    (feed.qrzLookups ||= []).push(call);
    return xml(`<Callsign><call>${call}</call><fname>Test</fname><name>Operator</name><addr2>Tokyo</addr2><country>Japan</country><grid>PM95</grid><lat>35.5</lat><lon>139</lon><lotw>1</lotw><TimeZone>Asia/Tokyo</TimeZone></Callsign><Session><Key>K</Key></Session>`);
  }
  if (kind === "psk") {
    (feed.pskCalls ||= []).push(url.toString());
    return feed.pskDown ? new Error("down") : feed.psk;
  }
  const p = url.pathname;
  if (p.endsWith("solar_regions.json")) return feed.sunDown ? { status: 503 } : SUN.regions;
  if (p.endsWith("swpc_observed_ssn.json")) return SUN.ssn;
  if (p.endsWith("xray-flares-latest.json")) return SUN.flares;
  if (p.endsWith("noaa-scales.json")) return SUN.scales;
  if (p.endsWith("solar-wind-speed.json")) return SUN.wind;
  if (p.endsWith("noaa-planetary-k-index-forecast.json")) {
    const at = (h) => new Date(Date.now() + h * 3600e3).toISOString().slice(0, 13).replace("T", " ") + ":00:00";
    return [["time_tag", "kp", "observed", "noaa_scale"], [at(-6), "2.00", "observed", null], [at(-3), "3.00", "estimated", null], [at(3), "5.33", "predicted", "G1"], [at(6), "4.00", "predicted", null]];
  }
  if (p.endsWith("3-day-forecast.txt")) return "The greatest expected 3 hr Kp for Nov 27-Nov 29 2026 is 5.33 (NOAA Scale\nG1).\nR1-R2           15%           15%           10%\n";
  if (feed.solarDown) return new Error("down");
  return p.includes("f107") ? [{ time_tag: "t", flux: 113 }] : [{ time_tag: "t", kp_index: 0.33 }];
}

let srv, upstream, base, browser;
test.before(async () => {
  upstream = await startUpstream((kind, url, body) => upstreamHandler(kind, url, body));
  srv = await startServer(upstream.base);
  base = srv.base;
  if (chromium) browser = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome" });
});
test.after(async () => { if (browser) await browser.close(); await srv.stop(); await upstream.close(); });

async function openPage(t, setup) {
  await srv.reset();
  feed = { pskCalls: [], qrzLookups: [], psk: pskXml({ 14.074: 40, 7.074: 60, 21.074: 3, 28.074: 8 }), pskDown: false, solarDown: false, ...setup };
  const page = await (await browser.newContext({ viewport: { width: 1200, height: 1400 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/fonts\.(googleapis|gstatic)/.test(m.location().url || "")) errors.push(m.text() + " @" + (m.location().url || "")); });
  page.on("requestfailed", (r) => { if (!/fonts\.|unpkg\.com|tile\.openstreetmap|sdo\.gsfc|websdr|about:blank/.test(r.url())) errors.push(`request failed: ${r.url()}`); });
  t.after(() => page.context().close());
  // Satellite orbits: the page asks CelesTrak itself, so give it a fixed copy (no internet needed to test).
  await page.context().route("https://celestrak.org/NORAD/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(require("./fixtures/sats.js")) }));
  await page.context().route("https://www.qrz.com/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>QRZ</title>" }));
  // Tests never ask the real CelesTrak (it allows one fetch every 2 hours, and cloud test machines can't reach it):
  // an empty answer, which the Satellites panel takes calmly. Satellite tests put their own orbits in first.
  await page.context().route("https://celestrak.org/NORAD/**", (r) => r.fulfill({ status: 200, contentType: "application/json", body: "[]" }));
  // Nor NOAA's forecast files, which the space weather forecast fetches straight from the page: empty answers.
  await page.context().route("https://services.swpc.noaa.gov/**", (r) => r.fulfill({ status: 200, contentType: r.request().url().endsWith(".json") ? "application/json" : "text/plain", body: r.request().url().endsWith(".json") ? "[]" : "" }));
  await page.goto(base + "/");
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  return { page, errors };
}

const skip = !chromium && "Playwright is not installed";

/** The elements that stick out past the right edge of the screen (outside any scrolling box). */
const tooWide = (page) => page.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => {
  const r = e.getBoundingClientRect();
  if (r.right <= window.innerWidth + 1 || r.width === 0) return false;
  for (let p = e.parentElement; p; p = p.parentElement) if (["auto", "scroll", "hidden"].includes(getComputedStyle(p).overflowX)) return false;
  return true;
}).slice(0, 6).map((e) => `${e.tagName.toLowerCase()}${e.id ? `#${e.id}` : ""}${e.className ? `.${String(e.className).split(" ").join(".")}` : ""} (${Math.round(e.getBoundingClientRect().width)}px)`).join(", "));

test("loads live data with no errors", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  assert.equal(await page.title(), "HamShack by M0GLP & M3VRV");
  assert.equal((await page.textContent("h1")).replace(/\s+/g, " "), "HamShack by M0GLP & M3VRV");
  assert.match(await page.textContent("#banner"), /^Live spots for grid IO93, updated just now\.$/);
  assert.match(await page.textContent("#hero"), /40 m is your best band/);
  assert.equal(await page.textContent("#mapTitle"), "40 m spots", "map follows the best band");
  assert.match(await page.textContent("#solar"), /113.*Solar flux index.*0.*Kp index, Quiet/s);
  const rows = await page.$$eval("#bands tr", (r) => r.map((x) => x.innerText.replace(/\s+/g, " ").trim()));
  assert.equal(rows.length, 13, "13 bands, including 60 m, 2 m and 70 cm");
  assert.match(rows.find((r) => r.startsWith("20 m")), /40 .* Open$/);
  assert.match(rows.find((r) => r.startsWith("15 m")), /3 .* Closed$/);
  assert.match(rows.find((r) => r.startsWith("10 m")), /8 .* Marginal$/);
  assert.match(rows.find((r) => r.startsWith("6 m")), /0 none Closed$/);
  assert.equal(await page.$eval("link[rel=icon]", (l) => l.href), base + "/favicon.svg");
  assert.deepEqual(errors, []);
});

test("band selection drives the map, spot list and scope", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click('#bands tr[data-b="20"]');
  assert.equal(await page.textContent("#mapTitle"), "20 m spots");
  assert.equal(await page.textContent("#scopeTitle"), "20 m band scope");
  // The world map (the Map view, shown first) draws every spot; the Bowl view draws them too, plus home.
  assert.equal(await page.evaluate(() => spotmap.items.filter((i) => i.kind === "spot").length), 40, "40 spots on the world map");
  await page.click('#mapView button[data-v="bowl"]');
  assert.equal(await page.$$eval("#map circle", (c) => c.length), 41, "40 spots plus home");
  await page.click('#mapView button[data-v="map"]');
  assert.equal(await page.isVisible("#map"), false, "back on the world map");
  assert.equal(await page.$$eval("#spots li", (l) => l.length), 10);
  assert.match(await page.textContent("#spots li"), /(hears your grid|heard in your grid)/);

  await page.click('#scopeSpan button[data-s="ft8"]');
  const box = await page.locator("#scope").boundingBox();
  await page.mouse.move(box.x + box.width * ((14.0747 - 14.074) / 0.003), box.y + 50); // a sample signal sits at 14.0747
  assert.match(await page.textContent("#scopeRead"), /14,074\.\d+ kHz Listen here · Data · \d+ stations?:/);
  await page.focus("#scope");
  await page.keyboard.press("Escape");
  assert.match(await page.textContent("#scopeRead"), /Hover, tap or use the arrow keys/);

  await page.click('#scopeBands button[data-b="6"]');
  assert.equal(await page.textContent("#mapTitle"), "6 m spots");
  assert.match(await page.textContent("#scopeNote"), /No stations spotted/);
  assert.deepEqual(errors, []);
});

test("monitor alerts when a watched band opens, and remembers settings", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  assert.match(await page.textContent("#mon"), /15 mClosed for under a minute3 spots/);
  await page.click('#chips button[data-b="40"]');
  assert.equal(await page.getAttribute('#chips button[data-b="40"]', "aria-pressed"), "true");

  // 15 m goes from 3 spots to 20: refresh and expect an alert.
  feed.psk = pskXml({ 14.074: 40, 7.074: 60, 21.074: 20, 28.074: 8 });
  await srv.reset();
  await page.evaluate(() => refresh());
  await page.waitForSelector("#toast.on");
  assert.match(await page.textContent("#toast"), /15 m just opened20 stations spotted/);
  assert.match(await page.textContent("#mlog"), /15 m went from Closed to Open/);
  assert.match(await page.textContent("#mon"), /15 mOpen for under a minute20 spots/);

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.getAttribute('#chips button[data-b="40"]', "aria-pressed"), "true", "watched bands persist");
  assert.match(await page.textContent("#mlog"), /15 m went from Closed to Open/, "log persists");
  assert.deepEqual(errors, []);
});

test("changing grid square fetches that square and validates input", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.fill("#grid", "ZZ");
  await page.dispatchEvent("#grid", "change");
  assert.match(await page.textContent("#gerr"), /Enter a locator like IO93 or IO93fa/);

  await page.fill("#grid", "JO62qm");
  await page.dispatchEvent("#grid", "change");
  await page.waitForFunction(() => document.getElementById("banner").textContent.includes("JO62"));
  assert.equal(await page.textContent("#gerr"), "");
  assert.ok(feed.pskCalls.some((u) => u.includes("callsign=JO62")));
  assert.deepEqual(errors, []);
});

test("shows a clear state when the spot feed is down", { skip }, async (t) => {
  const { page, errors } = await openPage(t, { pskDown: true, solarDown: true });
  assert.match(await page.textContent("#banner"), /could not be loaded from PSK Reporter/);
  assert.match(await page.textContent("#hero"), /Live data unavailable/);
  assert.match(await page.textContent("#solar"), /–Solar flux index/);
  assert.match(await page.textContent("#bands"), /No data/);
  assert.match(await page.textContent("#mon"), /No data.*Waiting for live spots/s);
  assert.equal(await page.$eval("#toast", (el) => el.classList.contains("on")), false, "no false alert");
  // The page's own fetches to /api fail with 502; those are expected here.
  assert.deepEqual(errors.filter((e) => !/502/.test(e)), []);
});

test("callsign lookup", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.fill("#call", "ea8/g4abc");
  await page.click("#lk button");
  assert.match(await page.textContent("#lkout"), /EA8\/G4ABC: prefix suggests England\. View G4ABC on QRZ\.com/);
  assert.equal(await page.$eval("#station", (d) => d.open), true, "the lookup opens the station window");
  assert.equal(await page.textContent("#qcTitle"), "G4ABC");
  assert.match(await page.textContent("#stSub"), /^England$/);
  await page.keyboard.press("Escape");
  await page.fill("#call", "hello");
  await page.click("#lk button");
  assert.match(await page.textContent("#lkout"), /doesn’t look like a callsign/);
});

test("works on a phone-sized screen in dark mode", { skip }, async (t) => {
  await srv.reset();
  feed = { pskCalls: [], psk: pskXml({ 14.074: 20 }) };
  const page = await browser.newPage({ viewport: { width: 380, height: 800 }, colorScheme: "dark" });
  t.after(() => page.close());
  await page.route("https://www.qrz.com/**", (r) => r.fulfill({ body: "" }));
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/");
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px: ${await tooWide(page)}`);
  const clipped = await page.$eval(".scroll", (el) => el.scrollWidth - el.clientWidth);
  assert.ok(clipped <= 0, `band table is cut off by ${clipped}px`);
  assert.equal(await page.textContent("#mapTitle"), "20 m spots", "selects the best band once data arrives");
  assert.equal(await page.isVisible("#actRows a.call >> nth=0"), true, "activity callsigns stay visible on phones");
  assert.equal(await page.isVisible("#bands tr >> nth=0 >> td >> nth=1"), false, "band table drops its bar column on phones");
  await page.screenshot({ path: "/tmp/bw-mobile-dark.png", fullPage: true });
  assert.deepEqual(errors, []);
});

test("world clock shows cities, day or night, and remembers changes", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const cities = () => page.$$eval("#wclock .wcc .city", (c) => c.map((x) => x.textContent));
  assert.deepEqual(await cities(), ["UTC", "Your time", "New York", "Tokyo", "Sydney"]);
  const utc = await page.textContent('#wclock .wcc[data-id="UTC"] .t');
  const now = new Date();
  const expect = [now, new Date(now - 60e3)].map((d) => d.toISOString().slice(11, 16));
  assert.ok(expect.includes(utc), `UTC clock shows ${utc}`);
  assert.match(await page.textContent('#wclock .wcc[data-id="Tokyo"] .d'), /· UTC\+9$/);
  assert.match(await page.textContent('#wclock .wcc[data-id="Tokyo"] .sun'), /^(Daylight|Night|Greyline)$/);
  assert.equal(await page.$('#wclock .wcc[data-id="UTC"] .rm'), null, "UTC cannot be removed");

  await page.selectOption("#wcAdd", "Honolulu");
  await page.click('#wclock [data-rm="Sydney"]');
  assert.deepEqual(await cities(), ["UTC", "Your time", "New York", "Tokyo", "Honolulu"]);
  assert.match(await page.textContent('#wclock .wcc[data-id="Honolulu"] .d'), /UTC-10$/);
  await page.reload();
  await page.waitForSelector('#wclock .wcc[data-id="Honolulu"]');
  assert.deepEqual(await cities(), ["UTC", "Your time", "New York", "Tokyo", "Honolulu"]);
  assert.deepEqual(errors, []);
});

test("band activity window lists, filters and highlights new spots", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const rowCount = () => page.$$eval("#actRows tr", (r) => r.length);
  assert.match(await page.textContent("#actCount"), /^Showing 100 of 111 spots$/);
  assert.equal(await rowCount(), 100);
  assert.equal(await page.isVisible("#actMore"), true);
  await page.click("#actMore");
  assert.equal(await rowCount(), 111);

  await page.click('#actBands button[data-b="10"]');
  assert.match(await page.textContent("#actCount"), /^Showing 8 of 8 spots$/);
  assert.match(await page.textContent('#actBands button[data-b="10"]'), /10 m \(8\)/);
  const bands = await page.$$eval("#actRows tr td:nth-child(3)", (c) => [...new Set(c.map((x) => x.textContent))]);
  assert.deepEqual(bands, ["10 m"]);

  await page.click('#actBands button[data-b="all"]');
  await page.selectOption("#actDir", "heard in your grid");
  const dirs = await page.$$eval("#actRows tr td:nth-child(8)", (c) => [...new Set(c.map((x) => x.textContent))]);
  assert.deepEqual(dirs, ["heard in your grid"]);
  await page.selectOption("#actDir", "all");

  await page.fill("#actQ", "rx1");
  const calls = await page.$$eval("#actRows td:nth-child(2) a.call", (a) => a.map((x) => x.textContent));
  assert.ok(calls.length > 0 && calls.every((c) => c.startsWith("RX1")), calls.join());
  const href = await page.getAttribute("#actRows a.call", "href");
  assert.match(href, /^https:\/\/www\.qrz\.com\/db\/RX1\d*$/);
  await page.fill("#actQ", "");

  // Newer spots arrive: they are highlighted.
  feed.psk = pskXml({ 14.074: 40, 7.074: 60, 21.074: 3, 28.074: 8, 18.1: 4 });
  await srv.reset();
  await page.evaluate(() => refresh());
  await page.waitForFunction(() => document.getElementById("actCount").textContent.includes("new"));
  assert.ok((await page.$$("#actRows tr.new")).length > 0);
  assert.deepEqual(errors, []);
});

test("clicking a callsign opens the station window; QRZ.com is one click away", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const first = page.locator("#actRows a.call").first();
  const call = await first.getAttribute("data-call");
  await first.click();
  assert.equal(await page.$eval("#station", (d) => d.open), true);
  assert.equal(await page.textContent("#qcTitle"), call);
  assert.equal(await page.getAttribute("#stFoot a.go", "href"), `https://www.qrz.com/db/${call}`);
  const [popup] = await Promise.all([page.context().waitForEvent("page"), page.click("#stFoot a.go")]);
  await popup.waitForLoadState();
  assert.equal(popup.url(), `https://www.qrz.com/db/${call}`);
  await page.keyboard.press("Escape");

  // Ctrl-click is left to the browser (opens QRZ.com in a new tab) instead of opening the window.
  const prevented = await page.$eval("#spots a.call", (a) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true, ctrlKey: true });
    a.addEventListener("click", (ev) => ev.preventDefault(), { once: true }); // stop the real navigation in the test
    document.addEventListener("click", (ev) => { window.__defaultWasPrevented = ev.defaultPrevented; }, { once: true });
    a.dispatchEvent(e);
    return document.getElementById("station").open;
  });
  assert.equal(prevented, false, "Ctrl-click does not open the station window");
  assert.match(await page.getAttribute("#spots a.call", "href"), /^https:\/\/www\.qrz\.com\/db\//);
  assert.deepEqual(errors.filter((e) => !/unpkg|tile\.openstreetmap/.test(e)), []);
});

test("QRZ login window, callsign card and logout", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  assert.equal(await page.textContent("#qrzBtn"), "Log in to QRZ");
  await page.click("#qrzBtn");
  assert.equal(await page.$eval("#qrzLogin", (d) => d.open), true);

  await page.fill("#qlUser", "m3vrv");
  await page.fill("#qlPass", "wrong");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("qlErr").textContent.includes("did not accept"));
  assert.equal(await page.$eval("#qrzLogin", (d) => d.open), true);

  await page.fill("#qlPass", "secret");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("qrzBtn").textContent === "QRZ: M3VRV");
  assert.equal(await page.$eval("#qrzLogin", (d) => d.open), false);
  await page.waitForFunction(() => document.getElementById("grid").value === "PM95" && document.getElementById("banner").textContent.includes("PM95"));
  await page.waitForSelector("#actRows a.call");
  assert.equal(await page.inputValue("#qlPass"), "", "password is cleared");
  const cookies = await page.context().cookies();
  assert.equal(cookies.find((c) => c.name === "bw_qrz").httpOnly, true);
  assert.equal(await page.evaluate(() => document.cookie), "", "the page cannot read the QRZ cookie");

  // Signed in: a callsign click opens the station window with QRZ details, not a new tab.
  let popups = 0;
  page.context().on("page", () => popups++);
  const link = page.locator("#actRows a.call").first();
  const call = await link.getAttribute("data-call");
  await link.click();
  await page.waitForFunction(() => document.querySelector("#qcBody dl"));
  assert.equal(await page.textContent("#qcTitle"), call);
  const card = (await page.textContent("#qcBody")).replace(/\s+/g, " ");
  assert.match(card, /NameTest Operator/);
  assert.match(card, /LocationTokyo, Japan/);
  assert.match(card, /GridPM95/);
  assert.match(card, /QSLLoTW/);
  await page.waitForFunction(() => document.getElementById("stTzNote").textContent === "Time zone from QRZ.");
  assert.match(await page.textContent("#stPath"), /from your locator · beam heading \d+° short path/);
  assert.equal(await page.getAttribute("#stFoot a.go", "href"), `https://www.qrz.com/db/${call}`);
  assert.equal(popups, 0);
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#station", (d) => d.open), false);

  // Lookup box uses QRZ too.
  await page.fill("#call", "G4ABC");
  await page.click("#lk button");
  await page.waitForFunction(() => document.getElementById("qcTitle").textContent === "G4ABC" && document.querySelector("#qcBody dl"));
  await page.click("#qcClose");

  // Session survives a reload, then log out.
  await page.reload();
  await page.waitForFunction(() => document.getElementById("qrzBtn").textContent === "QRZ: M3VRV");
  await page.click("#qrzBtn");
  assert.match(await page.textContent("#qlIn"), /Signed in to QRZ as M3VRV/);
  await page.click("#qlLogout");
  await page.waitForFunction(() => document.getElementById("qrzBtn").textContent === "Log in to QRZ");
  // The one deliberate wrong-password attempt is logged by the browser as a 401; nothing else may fail.
  assert.deepEqual(errors.filter((e) => !/status of 401/.test(e)), []);
  assert.equal(errors.length, 1);
});

test("your callsign box: validates, remembers, marks and filters your spots", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  assert.equal(await page.isHidden("#mySummary"), true, "no summary until a callsign is set");
  assert.equal(await page.isDisabled("#actMine"), true);

  await page.fill("#mycall", "hello");
  await page.dispatchEvent("#mycall", "change");
  assert.match(await page.textContent("#cerr"), /doesn’t look like a callsign/);
  await page.waitForTimeout(300); // "Who's hearing me" looks a moment after the box changes
  assert.deepEqual(errors, [], "something that isn't a callsign isn't asked about");
  assert.match(await page.textContent("#bwhBody"), /Enter your callsign at the top of the page/);

  // In the sample data G4XYZ is the local station on every "hears your grid" path.
  await page.fill("#mycall", "g4xyz/p");
  await page.dispatchEvent("#mycall", "change");
  assert.equal(await page.textContent("#cerr"), "");
  assert.equal(await page.inputValue("#mycall"), "G4XYZ/P");
  const sum = await page.textContent("#mySummary");
  assert.match(sum, /^G4XYZ in the last 30 minutes: heard by 56 stations on 40 m, 20 m, 15 m, 10 m, the farthest \w+ at [\d,]+ km\.$/);
  assert.ok((await page.$$("#actRows tr.mine")).length > 0, "your spots are marked");
  assert.match(await page.textContent("#actRows tr.mine"), /G4XYZyou/);

  await page.check("#actMine");
  assert.match(await page.textContent("#actCount"), /^Showing 56 of 56 spots$/);
  const locals = await page.$$eval("#actRows td:nth-child(9)", (c) => [...new Set(c.map((x) => x.textContent))]);
  assert.deepEqual(locals, ["G4XYZyou"]);

  // The same stations reporting again: no alert.
  await page.evaluate(() => refresh());
  feed.psk = pskXml({ 14.074: 40, 7.074: 60, 21.074: 3, 28.074: 8 });
  await srv.reset();
  await page.evaluate(() => refresh());
  assert.equal(await page.$eval("#toast", (el) => el.classList.contains("on")), false, "repeat reports don't alert");
  // Three stations that weren't hearing you before (the new 17 m spots): alert.
  feed.psk = pskXml({ 14.074: 40, 7.074: 60, 21.074: 3, 28.074: 8, 18.1: 6 });
  await srv.reset();
  await page.evaluate(() => refresh());
  await page.waitForSelector("#toast.on");
  assert.match(await page.textContent("#toast"), /^G4XYZ was heard3 new stations: RX\d+, RX\d+, RX\d+$/);

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.inputValue("#mycall"), "G4XYZ/P", "callsign is remembered");
  assert.match(await page.textContent("#mySummary"), /^G4XYZ in the last 30 minutes/);

  await page.fill("#mycall", "");
  await page.dispatchEvent("#mycall", "change");
  assert.equal(await page.isHidden("#mySummary"), true, "clearing the box removes your callsign");
  assert.equal(await page.$$eval("#actRows tr.mine", (r) => r.length), 0);
  assert.deepEqual(errors, []);
});

test("an unknown callsign gets a helpful summary, and QRZ login fills an empty box", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.fill("#mycall", "M3VRV");
  await page.dispatchEvent("#mycall", "change");
  assert.match(await page.textContent("#mySummary"), /^M3VRV: no spots in the last 30 minutes from grid IO93\./);
  await page.fill("#mycall", "");
  await page.dispatchEvent("#mycall", "change");

  await page.click("#qrzBtn");
  await page.fill("#qlUser", "m3vrv");
  await page.fill("#qlPass", "secret");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("mycall").value === "M3VRV");
});

test("locator options: manual 6-character locator, device location and QRZ", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.context().grantPermissions(["geolocation"]);
  await page.context().setGeolocation({ latitude: 35.68, longitude: 139.69 }); // Tokyo

  await page.click("#locBtn");
  assert.equal(await page.$eval("#locDlg", (d) => d.open), true);
  assert.equal(await page.inputValue("#locIn"), "IO93");
  assert.match(await page.textContent("#locInfo"), /^Grid square IO93 · 53\.50°N, 1\.00°W · accurate to about 100 km$/);
  await page.fill("#locIn", "IO9");
  assert.match(await page.textContent("#locInfo"), /Enter 4 or 6 characters/);
  await page.click("#locSave");
  assert.match(await page.textContent("#locErr"), /Enter a locator/);

  await page.fill("#locIn", "io93FA");
  assert.match(await page.textContent("#locInfo"), /Grid square IO93 · 53\.02°N, 1\.54°W · accurate to about 5 km/);
  await page.click("#locSave");
  assert.equal(await page.inputValue("#grid"), "IO93fa", "saved and tidied to IO93fa");
  assert.equal(feed.pskCalls.filter((u) => u.includes("callsign=JO")).length, 0);

  // Device location
  await page.click("#locBtn");
  await page.click("#locGeo");
  await page.waitForFunction(() => document.getElementById("locIn").value === "PM95uq");
  assert.match(await page.textContent("#locInfo"), /^From this device’s location\. Grid square PM95/);
  await page.click("#locSave");
  await page.waitForFunction(() => document.getElementById("banner").textContent.includes("PM95"));
  assert.ok(feed.pskCalls.some((u) => u.includes("callsign=PM95")), "spots fetched for the new square");

  // QRZ button before signing in
  await page.click("#locBtn");
  await page.click("#locQrz");
  assert.match(await page.textContent("#locErr"), /Log in to QRZ first/);
  await page.click("#locClose");

  // Turn off "set from QRZ on login", then sign in: locator must stay put.
  await page.click("#locBtn");
  await page.uncheck("#locAuto");
  await page.fill("#locIn", "IO93fa");
  await page.click("#locSave");
  await page.click("#qrzBtn");
  await page.fill("#qlUser", "m3vrv");
  await page.fill("#qlPass", "secret");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("qrzBtn").textContent === "QRZ: M3VRV");
  await page.waitForTimeout(500);
  assert.equal(await page.inputValue("#grid"), "IO93fa", "auto-set is off, so the locator is unchanged");

  // The QRZ button fills the box from the user's own QRZ entry (the mock says PM95).
  await page.click("#locBtn");
  assert.equal(await page.isChecked("#locAuto"), false, "the choice is remembered");
  await page.click("#locQrz");
  await page.waitForFunction(() => document.getElementById("locIn").value === "PM95");
  assert.match(await page.textContent("#locInfo"), /^From M3VRV's QRZ profile\. Grid square PM95/);
  await page.click("#locClose");
  assert.equal(await page.inputValue("#grid"), "IO93fa", "cancel keeps the old locator");
  assert.deepEqual(errors, []);
});

test("locator is set from QRZ automatically on login (default)", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.click("#qrzBtn");
  await page.fill("#qlUser", "m3vrv");
  await page.fill("#qlPass", "secret");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("grid").value === "PM95");
  await page.waitForSelector("#toast.on");
  assert.match(await page.textContent("#toast"), /^Locator set from QRZPM95, from M3VRV's QRZ profile\.$/);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.inputValue("#grid"), "PM95", "remembered after reload");
});

test("world clock can follow the busiest areas", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const cards = () => page.$$eval("#wclock .wcc", (c) => c.map((x) => ({ id: x.dataset.id, act: x.querySelector(".wact")?.textContent || "", rm: !!x.querySelector(".rm") })));
  await page.check("#wcAuto");
  const auto = await cards();
  assert.deepEqual(auto.slice(0, 2).map((c) => c.id), ["UTC", "local"]);
  assert.equal(auto.length, 6, "UTC, your time and the four busiest cities");
  const counts = auto.slice(2).map((c) => Number(c.act.replace(/\D/g, "")));
  assert.ok(counts.every((n) => n > 0), JSON.stringify(auto));
  assert.deepEqual([...counts].sort((a, b) => b - a), counts, "busiest first");
  assert.ok(auto.every((c) => !c.rm), "no remove buttons in automatic mode");
  assert.equal(await page.isDisabled("#wcAdd"), true);

  // The busiest cities follow the spots.
  feed.psk = pskXml({ 14.074: 3 });
  await srv.reset();
  await page.evaluate(() => refresh());
  await page.waitForFunction(() => document.querySelectorAll("#wclock .wcc").length <= 5);

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.isChecked("#wcAuto"), true, "the mode is remembered");
  await page.uncheck("#wcAuto");
  assert.deepEqual((await cards()).map((c) => c.id), ["UTC", "local", "New York", "Tokyo", "Sydney"], "back to your own list");
  assert.deepEqual(errors, []);
});

/* A tiny stand-in for Leaflet, so the street-map code can be checked without the internet. */
const FAKE_LEAFLET = `
window.__leaflet = { calls: [] };
(function () {
  const rec = (name, args) => window.__leaflet.calls.push([name, args]);
  const layer = (name, args) => { rec(name, args); const o = { addTo() { return o; }, bindTooltip(t) { rec("tooltip", [t]); return o; } }; return o; };
  window.L = {
    map(el, opts) { rec("map", [el.id]); const m = { fitBounds(b) { rec("fitBounds", [b]); }, invalidateSize() { rec("invalidateSize", []); }, remove() { rec("remove", []); } }; return m; },
    tileLayer(url) { return layer("tileLayer", [url]); },
    polyline(pts, o) { return layer("polyline", [pts.length, o.color]); },
    circleMarker(ll) { return layer("circleMarker", [ll]); },
    latLngBounds(pts) { return { n: pts.length }; },
  };
})();`;

test("station window: transmitting station time, map, listen links and recent spots", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.context().route("https://unpkg.com/**", (r) => r.request().url().endsWith(".js")
    ? r.fulfill({ contentType: "text/javascript", body: FAKE_LEAFLET })
    : r.fulfill({ contentType: "text/css", body: "" }));
  // Pick a 20 m FT8 station whose locator is in Japan (PM95 in the sample data).
  await page.click('#actBands button[data-b="20"]');
  const call = await page.evaluate(() => app.pairs.find((p) => p.band === "20" && p.g === "PM95" && p.dir === "heard in your grid").c);
  await page.evaluate((c) => openStation(c), call);
  await page.waitForFunction(() => document.getElementById("stTime").textContent !== "--:--:--");

  assert.equal(await page.textContent("#stTimeH"), "Transmitting station time");
  const shown = await page.textContent("#stTime");
  const tokyo = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" }).format(d);
  const now = Date.now();
  assert.ok([tokyo(now), tokyo(now - 1000), tokyo(now - 2000)].includes(shown), `station time ${shown} should be Tokyo time`);
  assert.match(await page.textContent("#stDate"), /· UTC\+9$/);
  assert.match(await page.textContent("#stTzNote"), /estimated from the station’s location \(near Tokyo\)/);
  assert.match(await page.textContent("#stSun"), /^(Daylight|Night|Greyline) at the station$/);
  assert.match(await page.textContent("#stSub"), /PM95$/);

  // The clock ticks.
  await page.waitForFunction((before) => document.getElementById("stTime").textContent !== before, shown, { timeout: 3000 });

  // Map: Leaflet stand-in with OSM tiles, the great-circle path and both stations.
  await page.waitForFunction(() => window.__leaflet && window.__leaflet.calls.some((c) => c[0] === "fitBounds"));
  const calls = await page.evaluate(() => window.__leaflet.calls);
  assert.deepEqual(calls.find((c) => c[0] === "tileLayer")[1], ["https://tile.openstreetmap.org/{z}/{x}/{y}.png"]);
  assert.equal(calls.find((c) => c[0] === "polyline")[1][0], 65, "great-circle path");
  assert.deepEqual(calls.filter((c) => c[0] === "tooltip").map((c) => c[1][0]), ["You", call]);
  assert.match(await page.textContent("#stPath"), /^[\d,]+ km \([\d,]+ miles\) from your locator · beam heading \d+° short path, \d+° long path · locator PM95$/);
  const [sp, lp] = (await page.textContent("#stPath")).match(/(\d+)° short path, (\d+)° long path/).slice(1).map(Number);
  assert.equal((sp + 180) % 360, lp);
  assert.ok(sp > 0 && sp < 90, `Japan is north-east of England, got ${sp}°`);

  // Listen: WebSDR tuned to the FT8 dial frequency, with an honest note about FT8.
  assert.equal(await page.textContent("#stTune"), "Listen on 14,074 kHz USB");
  assert.match(await page.textContent("#stListenNote"), /FT8 is a data mode, so you’ll hear tones rather than speech/);
  assert.match(await page.textContent("#stListen"), /Find a KiwiSDR near/);
  assert.match(await page.textContent("#stSpots"), /20 m, 14,07\d\.\d kHz/);
  assert.match(await page.textContent("#qcBody"), /Log in to QRZ to see/);

  await page.click("#qcClose");
  await page.waitForFunction(() => station.timer === null, null, { timeout: 2000 }); // clock stops when the window closes
  assert.ok((await page.evaluate(() => window.__leaflet.calls)).some((c) => c[0] === "remove"), "map is cleaned up");
  assert.deepEqual(errors, []);
});

test("station window without the street map still shows a simple map", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.context().route("https://unpkg.com/**", (r) => r.abort());
  const call = await page.getAttribute("#actRows a.call", "data-call");
  await page.click("#actRows a.call >> nth=0");
  await page.waitForFunction(() => document.getElementById("stPath").textContent.includes("couldn’t load"));
  assert.equal(await page.$$eval("#stMap svg path", (p) => p.length), 1);
  assert.equal(await page.$$eval("#stMap svg circle", (c) => c.length), 2);
  assert.equal(await page.textContent("#qcTitle"), call);
});

test("station time for a callsign that hasn't been spotted", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.fill("#call", "ZL9ZZZ");
  await page.click("#lk button");
  await page.waitForFunction(() => document.getElementById("station").open);
  assert.equal(await page.textContent("#stTime"), "--:--:--");
  assert.match(await page.textContent("#stTzNote"), /location isn’t known yet/);
  assert.match(await page.textContent("#stSpots"), /Not spotted from IO93/);
  assert.equal(await page.$("#stTune"), null, "no frequency to tune to");
  assert.equal(await page.getAttribute("#stListen a", "href"), "http://rx.linkfanel.net/");
});

test("glass look: glossy 3D buttons with a key edge that press in", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const style = (sel) => page.$eval(sel, (el) => { const c = getComputedStyle(el); return { bg: c.backgroundImage, sh: c.boxShadow }; });
  const plain = await style("#scope3dBtn");
  assert.doesNotMatch(plain.sh, /0px 3px 0px/, "Classic has no key edge");
  await page.click("#optBtn");
  await page.selectOption("#optTheme", "dark");
  await page.selectOption("#optLook", "glass");
  await page.waitForFunction(() => document.documentElement.dataset.look === "glass" && document.documentElement.dataset.theme === "dark");
  await page.click("#optDone");
  const glass = await style("#scope3dBtn");
  assert.match(glass.bg, /^linear-gradient/, "a gloss layer over the glass: " + glass.bg);
  assert.match(glass.bg, /rgba\(255, 255, 255, 0\.34\)/, "the dark-mode shine at the top");
  assert.match(glass.sh, /0px 3px 0px/, "a solid edge underneath: " + glass.sh);
  await page.$eval("#scope3dBtn", (b) => b.setAttribute("aria-pressed", "true"));
  // (the shadow eases over a fifth of a second, so wait for it to settle)
  await page.waitForFunction(() => /0px 6px 18px/.test(getComputedStyle(document.getElementById("scope3dBtn")).boxShadow), null, { timeout: 3000 });
  await page.$eval("#scope3dBtn", (b) => b.setAttribute("aria-pressed", "false"));
  await page.click("#optBtn");
  await page.selectOption("#optTheme", "contrast");
  await page.waitForFunction(() => !document.documentElement.dataset.look);
  await page.click("#optDone");
  assert.doesNotMatch((await style("#scope3dBtn")).sh, /0px 3px 0px/, "High contrast stays plain");
  assert.deepEqual(errors, []);
});

test("display options: colours, accent, text size, scale, layout, sections and scope resolution", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const css = (sel, prop) => page.$eval(sel, (el, p) => getComputedStyle(el)[p], prop);
  const rootVar = (v) => page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), v);
  await page.click("#optBtn");
  assert.equal(await page.$eval("#optDlg", (d) => d.open), true);

  // A theme change fades in (a view transition), so the new colours land a moment later
  await page.selectOption("#optTheme", "night");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "night");
  assert.equal(await rootVar("--bg"), "#050000");
  await page.selectOption("#optTheme", "contrast");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "contrast");
  assert.equal(await rootVar("--text"), "#fff");

  await page.click('#optAccent button[aria-label="Orange"]');
  assert.equal(await rootVar("--cool"), "#d9480f");
  assert.equal(await page.getAttribute('#optAccent button[aria-label="Orange"]', "aria-pressed"), "true");

  await page.fill("#optText", "150");
  assert.equal(await css("html", "fontSize"), "24px");
  assert.equal(await page.textContent("#optTextVal"), "150%");
  await page.fill("#optZoom", "80");
  assert.equal(await css("body", "zoom"), "0.8");

  await page.selectOption("#optWidth", "100%");
  assert.equal(await css(".wrap", "maxWidth"), "100%");
  await page.selectOption("#optCols", "one");
  assert.equal((await css(".cols", "gridTemplateColumns")).split(" ").length, 1);
  await page.selectOption("#optDensity", "compact");
  assert.equal(await page.getAttribute("html", "data-density"), "compact");

  await page.selectOption("#optScopeRes", "low");
  await page.selectOption("#optScopeH", "400px");
  const scope = await page.$eval("#scope", (c) => ({ w: c.width, cw: c.clientWidth, h: c.clientHeight }));
  assert.equal(scope.h, 400);
  assert.equal(scope.w, scope.cw, "low resolution draws at 1x");

  await page.uncheck('#optSecs input[data-sec="map"]');
  await page.uncheck('#optSecs input[data-sec="clock"]');
  assert.equal(await page.isVisible("#secMap"), false);
  assert.equal(await page.isVisible("#secClock"), false);
  assert.equal(await page.isVisible("#secScope"), true);
  await page.click("#optDone");

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.getAttribute("html", "data-theme"), "contrast", "settings are remembered");
  assert.equal(await css("html", "fontSize"), "24px");
  assert.equal(await page.isVisible("#secMap"), false);

  await page.click("#optBtn");
  await page.click("#optReset");
  assert.equal(await page.getAttribute("html", "data-theme"), null);
  assert.equal(await css("html", "fontSize"), "16px");
  assert.equal(await page.isVisible("#secMap"), true);
  assert.equal(await rootVar("--cool"), "#007a99");
  assert.deepEqual(errors, []);
});

test("large text on a phone still fits the screen", { skip }, async (t) => {
  await srv.reset();
  feed = { pskCalls: [], psk: pskXml({ 14.074: 20 }) };
  const ctx = await browser.newContext({ viewport: { width: 380, height: 800 } });
  t.after(() => ctx.close());
  const page = await ctx.newPage();
  await page.addInitScript(() => localStorage.setItem("bw-display", JSON.stringify({ text: 140, theme: "night" })));
  await page.goto(base + "/");
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert.ok(overflow <= 0, `page scrolls sideways by ${overflow}px`);
  await page.screenshot({ path: "/tmp/bw-phone-night.png", fullPage: false });
});

/* ---------- 1.6: modes, hover card, listening, band plan, sunspots, profiles, background ---------- */

/** PSK Reporter XML with chosen modes: [MHz, mode, count]. All heard in our grid. */
function mixedXml(rows) {
  let n = 0;
  const out = [];
  for (const [mhz, mode, count] of rows) {
    for (let i = 0; i < count; i++) {
      n++;
      out.push(`<receptionReport receiverCallsign="G0AAA" receiverLocator="IO93ab" senderCallsign="M${mode[0]}${n}XX" senderLocator="JO62" ` +
        `frequency="${Math.round((mhz + i * 0.0002) * 1e6)}" flowStartSeconds="${nowSec() - i * 60}" mode="${mode}" sNR="-5" />`);
    }
  }
  return `<receptionReports>${out.join("")}</receptionReports>`;
}

const WEBSDR_STUB = `<!doctype html><title>WebSDR</title><body>stub receiver<script>
  window.msgs = [];
  addEventListener("message", (e) => window.msgs.push(String(e.data)));
</script>`;

/** Pretend receivers. The receiver is set to "another WebSDR" (a stub), which can play inside HamShack;
    the real Twente WebSDR always opens in its own window (it won't run inside another page). */
async function routeReceivers(page) {
  await page.context().route("http://websdr.ewi.utwente.nl:8901/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: WEBSDR_STUB }));
  await page.context().route("http://websdr.example.org:8901/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: WEBSDR_STUB }));
  await page.context().route("http://kiwi.example.org:8073/**", (r) => r.fulfill({ status: 200, contentType: "text/html", body: "<title>Kiwi</title>kiwi" }));
  await page.evaluate(() => { listen.rx = "websdr"; listen.websdrUrl = "http://websdr.example.org:8901"; saveListen(); renderListen(); });
}

test("mode filter box: presets, single modes, remembered, applied everywhere", { skip }, async (t) => {
  const { page, errors } = await openPage(t, { psk: mixedXml([[14.074, "FT8", 20], [14.025, "CW", 6], [7.04, "JS8", 4], [14.07, "PSK31", 3], [7.02, "CW", 2]]) });
  assert.equal(await page.textContent("#modesBtn"), "Modes: all");
  await page.click("#modesBtn");
  assert.equal(await page.$eval("#modesBox", (d) => d.open), true);
  const counts = await page.$$eval("#modesList .mode", (l) => Object.fromEntries(l.map((x) => [x.querySelector("input").dataset.mode, x.querySelector(".cnt").textContent])));
  assert.equal(counts.FT8, "20");
  assert.equal(counts.CW, "8");
  assert.equal(counts.PSK, "3", "PSK31 is grouped under PSK");
  assert.equal(counts.JS8, "4");
  assert.match(await page.textContent("#modesSum"), /Showing 35 of 35 spots/);

  await page.click("#modesCw");
  await page.waitForFunction(() => document.getElementById("modesSum").textContent.includes("Showing 8 of 35"));
  assert.match(await page.textContent("#modesBtn"), /^Modes: 1 of \d+$/);
  assert.match(await page.textContent("#hero"), /20 m is your best band/);
  assert.match(await page.$eval('#bands tr[data-b="20"]', (r) => r.innerText), /\s6\s/);
  assert.equal(await page.$$eval("#actRows tr", (r) => r.length), 8);
  assert.match(await page.textContent("#actModes"), /27 spots hidden/);

  await page.click("#modesData");
  await page.waitForFunction(() => document.getElementById("modesSum").textContent.includes("Showing 27 of 35"));
  await page.uncheck('#modesList input[data-mode="FT8"]');
  await page.waitForFunction(() => document.getElementById("modesSum").textContent.includes("Showing 7 of 35"));
  assert.match(await page.textContent("#hero"), /40 m is your best band/);
  assert.equal(await page.$eval('#modesList input[data-group="2"]', (i) => i.indeterminate), true, "WSJT-X group is partly ticked");

  await page.click("#modesNone");
  await page.waitForFunction(() => document.getElementById("hero").textContent.includes("Nothing in your chosen modes"));
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#modesBox", (d) => d.open), false);

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.match(await page.textContent("#hero"), /Nothing in your chosen modes/, "the filter is remembered");
  await page.click("#modesBtn");
  await page.click("#modesAll");
  await page.waitForFunction(() => document.getElementById("modesBtn").textContent === "Modes: all");
  assert.deepEqual(errors, []);
});

test("hovering a callsign shows a card with QRZ details, cached", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const call = await page.textContent("#actRows a.call");
  await page.hover("#actRows a.call");
  await page.waitForSelector("#hovercard:not([hidden])");
  assert.match(await page.textContent("#hovercard"), new RegExp(`^${call}`));
  assert.match(await page.textContent("#hovercard"), /Last spot .* m, [\d,.]+ kHz, FT8/);
  assert.match(await page.textContent("#hovercard"), /Log in to QRZ to see name and location/);
  await page.mouse.move(5, 5);
  await page.waitForSelector("#hovercard[hidden]", { state: "attached" });

  await page.click("#qrzBtn");
  await page.fill("#qlUser", "m3vrv");
  await page.fill("#qlPass", "secret");
  await page.click("#qlSubmit");
  await page.waitForFunction(() => document.getElementById("qrzBtn").textContent === "QRZ: M3VRV");
  await page.waitForSelector("#actRows a.call");
  feed.qrzLookups = [];
  const link = page.locator("#actRows a.call").nth(1);
  const name = await link.textContent();
  await link.hover();
  await page.waitForFunction(() => document.getElementById("hovercard").textContent.includes("Test Operator"));
  const text = await page.textContent("#hovercard");
  assert.match(text, /Tokyo, Japan/);
  assert.match(text, /\d\d:\d\d local/);
  assert.match(text, /QSL: LoTW/);
  await page.mouse.move(5, 5);
  await page.waitForSelector("#hovercard[hidden]", { state: "attached" });
  await link.hover();
  await page.waitForFunction(() => !document.getElementById("hovercard").hidden && document.getElementById("hovercard").textContent.includes("Test Operator"));
  await page.keyboard.press("Escape");
  assert.equal(await page.$eval("#hovercard", (c) => c.hidden), true);

  await link.click();
  await page.waitForFunction(() => document.getElementById("qcBody").textContent.includes("Test Operator"));
  assert.deepEqual(feed.qrzLookups.filter((c) => c === name), [name], "QRZ was asked once for hover and station window");
  assert.deepEqual(errors.filter((e) => !/unpkg|tile\.openstreetmap/.test(e)), []);
});

test("listen panel: tunes, plays inside HamShack, retunes from the scope, and checks receiver range", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await routeReceivers(page);
  assert.equal(await page.inputValue("#lsFreq"), "14200");
  assert.equal(await page.inputValue("#lsMode"), "usb");
  assert.equal(await page.isChecked("#lsEmbed"), true, "plain http page: receiver can play inside");

  await page.selectOption("#lsBand", "40");
  assert.equal(await page.inputValue("#lsMode"), "lsb", "phone below 10 MHz is LSB");
  const k40 = Number(await page.inputValue("#lsFreq"));
  assert.ok(k40 >= 7060 && k40 <= 7200, String(k40));
  await page.click('#lsPresets button:has-text("CW QRP")');
  assert.equal(await page.inputValue("#lsFreq"), "7030");
  assert.equal(await page.inputValue("#lsMode"), "cw");
  assert.match(await page.textContent("#lsWhere"), /7,030 kHz CW · CW; QRP centre 7030/);

  await page.click("#lsGo");
  await page.waitForSelector("#lsFrame:not([hidden])");
  const src = await page.getAttribute("#lsFrame", "src");
  assert.equal(src, `http://websdr.example.org:8901/?tune=7030cw&messageorigin=${encodeURIComponent(base)}`);
  await page.waitForFunction(() => document.getElementById("lsFrame").contentWindow && document.getElementById("lsGo").textContent === "Retune");
  const frame = () => page.frames().find((f) => f.url().startsWith("http://websdr.example.org"));
  await page.waitForFunction(() => true);
  for (let i = 0; i < 50 && !(frame() && await frame().evaluate(() => Array.isArray(window.msgs)).catch(() => false)); i++) await page.waitForTimeout(100);

  // Clicking the scope retunes the open receiver without reloading it.
  await page.click('#bands tr[data-b="20"]');
  await page.click('#scopeSpan button[data-s="ft8"]');
  const box = await page.locator("#scope").boundingBox();
  await page.mouse.click(box.x + box.width * 0.5, box.y + 60);
  await page.waitForFunction(() => document.getElementById("lsFreq").value.startsWith("14075"));
  assert.equal(await page.inputValue("#lsMode"), "usb");
  await page.waitForFunction(() => true);
  for (let i = 0; i < 30 && !(await frame().evaluate(() => window.msgs.length)); i++) await page.waitForTimeout(100);
  const msgs = await frame().evaluate(() => window.msgs);
  assert.match(msgs[msgs.length - 1], /^tune 1407[45](\.\d+)?usb$/);
  assert.equal(await page.getAttribute("#lsFrame", "src"), src, "the frame was not reloaded");
  assert.match(await page.textContent("#scopeRead"), /Listen here/);

  await page.click("#lsStop");
  assert.equal(await page.isVisible("#lsFrame"), false);

  // In its own window instead.
  await page.uncheck("#lsEmbed");
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.click("#lsGo")]);
  assert.match(popup.url(), /^http:\/\/websdr\.example\.org:8901\/\?tune=1407[45](\.\d+)?usb/);
  await page.click("#lsStop");
  await page.check("#lsEmbed");

  // The Twente WebSDR won't run inside another page, so it always gets its own window, and says why.
  await page.selectOption("#lsRx", "twente");
  assert.equal(await page.isChecked("#lsEmbed"), false);
  assert.equal(await page.isDisabled("#lsEmbed"), true);
  assert.match(await page.textContent("#lsEmbedNote"), /doesn't allow being shown inside other apps/);
  const [tw] = await Promise.all([page.waitForEvent("popup"), page.click("#lsGo")]);
  assert.match(tw.url(), /^http:\/\/websdr\.ewi\.utwente\.nl:8901\/\?tune=1407[45](\.\d+)?usb/);
  assert.equal(await page.isVisible("#lsFrame"), false);
  await page.click("#lsStop");

  // 6 m is beyond the Twente receiver; a KiwiSDR needs its address.
  await page.selectOption("#lsBand", "6");
  assert.match(await page.textContent("#lsErr"), /only covers up to 29\.16 MHz/);
  assert.equal(await page.isDisabled("#lsGo"), true);
  await page.selectOption("#lsBand", "20");
  await page.selectOption("#lsRx", "kiwi");
  assert.match(await page.textContent("#lsErr"), /Enter the address of a KiwiSDR/);
  await page.fill("#lsKiwi", "kiwi.example.org:8073/some/path");
  await page.press("#lsKiwi", "Enter");
  await page.locator("#lsKiwi").blur();
  await page.waitForFunction(() => !document.getElementById("lsGo").disabled);
  assert.equal(await page.inputValue("#lsKiwi"), "http://kiwi.example.org:8073");
  await page.selectOption("#lsMode", "fm");
  await page.check("#lsEmbed");
  await page.click("#lsGo");
  await page.waitForSelector("#lsFrame:not([hidden])");
  assert.match(await page.getAttribute("#lsFrame", "src"), /^http:\/\/kiwi\.example\.org:8073\/\?f=[\d.]+nbfm$/);

  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.inputValue("#lsRx"), "kiwi", "receiver choice is remembered");
  assert.deepEqual(errors, []);
});

test("band activity frequencies and the station window tune the receiver", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await routeReceivers(page);
  const btn = page.locator("#actRows button.khz").first();
  const k = await btn.getAttribute("data-k");
  await btn.click();
  assert.equal(await page.inputValue("#lsFreq"), k);
  assert.equal(await page.isVisible("#lsFrame"), false, "only tunes; doesn't start playing");
  assert.match(await page.textContent("#toast"), /Press Listen to hear it/);

  await page.click("#actRows a.call");
  await page.waitForSelector("#stTune");
  const label = await page.textContent("#stTune");
  await page.click("#stTune");
  assert.equal(await page.$eval("#station", (d) => d.open), false);
  await page.waitForSelector("#lsFrame:not([hidden])");
  assert.ok(label.includes(Number(await page.inputValue("#lsFreq")).toLocaleString("en-GB")), label);
  assert.deepEqual(errors.filter((e) => !/unpkg|tile\.openstreetmap/.test(e)), []);
});

test("scope: drag to zoom, reset, keyboard zoom", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click('#bands tr[data-b="20"]');
  await page.click('#scopeSpan button[data-s="full"]');
  const box = await page.locator("#scope").boundingBox();
  await page.mouse.move(box.x + box.width * 0.2, box.y + 60);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + 60, { steps: 5 });
  assert.equal(await page.$eval("#scopeSel", (s) => s.style.display), "block");
  await page.mouse.up();
  assert.match(await page.textContent("#scopeSpan"), /Zoomed · reset/);
  const label = await page.getAttribute("#scope", "aria-label");
  const [, lo, hi] = label.match(/([\d.]+) to ([\d.]+) MHz/).map(Number);
  assert.ok(lo > 14.06 && hi < 14.13 && hi - lo < 0.06, label);
  await page.click('#scopeSpan button[data-s="unzoom"]');
  assert.match(await page.getAttribute("#scope", "aria-label"), /14\.000 to 14\.350 MHz/);
  await page.focus("#scope");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("+");
  assert.match(await page.textContent("#scopeSpan"), /Zoomed/);
  await page.keyboard.press("-");
  await page.keyboard.press("-");
  assert.doesNotMatch(await page.textContent("#scopeSpan"), /Zoomed/);
  assert.deepEqual(errors, []);
});

test("UK band plan chart: bands, segments, UK notes and click to tune", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  assert.equal(await page.$$eval("#planBands button", (b) => b.length), 13);
  assert.equal(await page.$$eval("#planRows tr", (r) => r.length), 9, "20 m has 9 segments");
  assert.match(await page.textContent("#planRows"), /14,099–14,101.*Beacons/s);
  assert.ok(await page.$$eval("#planChart line", (l) => l.length) >= 40, "live spots are ticked on the chart");
  assert.match(await page.textContent('#planRows tr[data-i="2"]'), /14,070–14,089500 HzData.*\d+$/);

  await page.click('#planBands button[data-b="60"]');
  assert.match(await page.textContent("#planNote"), /Full licence only.*5358–5362 kHz/);
  assert.match(await page.textContent("#planLegend"), /No UK amateur allocation/);
  await page.click('#planBands button[data-b="40"]');
  await page.click('#planRows tr[data-i="0"]');
  assert.equal(await page.inputValue("#lsFreq"), "7030");
  assert.equal(await page.inputValue("#lsMode"), "cw");
  assert.equal(await page.$$eval("#planChart path", (p) => p.length), 1, "the tuned frequency is marked");
  await page.click('#planChart .pseg[data-i="5"]');
  assert.equal(await page.inputValue("#lsMode"), "lsb");
  assert.deepEqual(errors, []);
});

test("sunspots: map of the Sun, NOAA numbers and what they mean", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.context().route("https://sdo.gsfc.nasa.gov/**", (r) => r.fulfill({ status: 200, contentType: "image/png", body: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") }));
  await page.waitForSelector("#sunDisc .sreg");
  assert.equal(await page.$$eval("#sunDisc .sreg", (g) => g.length), 2);
  assert.equal(await page.$$eval("#sunDisc .sreg.complex", (g) => g.length), 1, "beta-gamma region is marked complex");
  const facts = await page.textContent("#sunFacts");
  assert.match(facts, /Sunspot number88/);
  assert.match(facts, /Latest flareM1\.2/);
  assert.match(facts, /Solar wind412 km\/s/);
  assert.match(facts, /R1 minor/);
  assert.match(facts, /radio blackout is happening/);
  assert.match(facts, /Flare chance todayC 50% · M 45% · X 5%/);
  assert.match(await page.textContent("#sunRows"), /4579N15E451706DaiBG complex50 \/ 45 \/ 52C 1M 0X/);
  const east = await page.$eval('#sunDisc .sreg[data-i="0"] circle', (c) => Number(c.getAttribute("cx")));
  const west = await page.$eval('#sunDisc .sreg[data-i="1"] circle', (c) => Number(c.getAttribute("cx")));
  assert.ok(east < 130 && west > 130, "east of the central meridian is drawn on the left");
  await page.click('#sunRows tr[data-i="1"]');
  assert.equal(await page.$$eval("#sunDisc .sreg.sel", (g) => g.length), 1);
  await page.click("#sunPhoto");
  assert.equal(await page.getAttribute("#sunDisc img", "src"), "https://sdo.gsfc.nasa.gov/assets/img/latest/latest_512_HMIIF.jpg");
  await page.click("#sunPhoto");
  assert.equal(await page.$("#sunDisc img"), null);
  assert.deepEqual(errors, []);
});

test("sunspots: a clear message when NOAA can't be reached", { skip }, async (t) => {
  const { page } = await openPage(t, { sunDown: true });
  await page.waitForFunction(() => document.getElementById("sunDisc").textContent.includes("couldn’t be loaded"));
});

test("settings: background presets, a picture from this computer, a web address, and fading", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  await page.click('#optBgPresets button[data-bg="Aurora"]');
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("has-bg")), true);
  assert.match(await page.evaluate(() => getComputedStyle(document.body, "::before").backgroundImage), /linear-gradient/);
  await page.fill("#optDim", "80");
  assert.equal(await page.evaluate(() => getComputedStyle(document.body, "::after").opacity), "0.8");

  // A picture chosen from this computer is shrunk and kept.
  const png = await page.evaluate(() => {
    const c = document.createElement("canvas"); c.width = 3000; c.height = 1500;
    const g = c.getContext("2d"); g.fillStyle = "#3366aa"; g.fillRect(0, 0, 3000, 1500);
    return c.toDataURL("image/png").split(",")[1];
  });
  await page.setInputFiles("#optBgFile", { name: "shack.png", mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await page.waitForFunction(() => document.getElementById("optBgMsg").textContent === "Using shack.png.");
  const stored = await page.evaluate(() => localStorage.getItem("bw-bg"));
  assert.match(stored, /^data:image\/jpeg;base64,/);
  const size = await page.evaluate((u) => new Promise((r) => { const i = new Image(); i.onload = () => r([i.width, i.height]); i.src = u; }), stored);
  assert.deepEqual(size, [1920, 960]);
  await page.setInputFiles("#optBgFile", { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("hello") });
  await page.waitForFunction(() => document.getElementById("optBgMsg").textContent === "That file isn't a picture.");

  await page.fill("#optBgUrl", "javascript:alert(1)");
  await page.click("#optBgUrlSet");
  assert.match(await page.textContent("#optBgMsg"), /starting with https/);
  await page.fill("#optBgUrl", 'https://example.org/sky.jpg");}body{color:red');
  await page.click("#optBgUrlSet");
  assert.match(await page.evaluate(() => document.documentElement.style.getPropertyValue("--bgimg")), /^url\("https:\/\/example\.org\/sky\.jpg%22\);%7Dbody%7Bcolor:red"\)$/);

  await page.click("#optBgNone");
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("has-bg")), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("bw-bg")), null);
  assert.equal(await page.isVisible("#optQuitRow"), false, "no Quit button on the web version");
  assert.deepEqual(errors.filter((e) => !/example\.org/.test(e)), []);
});

test("settings: profiles save, load, export and import everything", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const css = (sel, prop) => page.$eval(sel, (el, p) => getComputedStyle(el)[p], prop);
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  await page.click("#optBtn");
  await page.selectOption("#optTheme", "night");
  await page.fill("#optText", "120");
  await page.click('#optBgPresets button[data-bg="Sunset"]');
  await page.fill("#profName", "Night shift");
  await page.click("#profSave");
  assert.match(await page.textContent("#profMsg"), /Saved “Night shift”/);
  await page.fill("#profName", "");
  await page.click("#profSave");
  assert.match(await page.textContent("#profMsg"), /Give the profile a name/);

  // Change everything, then load the profile back.
  await page.click("#optReset");
  await page.click("#optBgNone");
  await page.click("#optDone");
  await page.fill("#mycall", "G4ABC");
  await page.press("#mycall", "Enter");
  await page.fill("#grid", "JO62");
  await page.press("#grid", "Enter");
  await page.click("#optBtn");
  const [download] = await Promise.all([page.waitForEvent("download"), page.click("#profExport")]);
  assert.match(download.suggestedFilename(), /^band-watch-profile-\d{4}-\d\d-\d\d\.json$/);
  const exported = JSON.parse(require("fs").readFileSync(await download.path(), "utf8"));
  assert.equal(JSON.parse(exported.bandWatchProfile.data["bw-call"] ? `"${exported.bandWatchProfile.data["bw-call"]}"` : '""'), "G4ABC");

  await Promise.all([page.waitForNavigation(), page.click('#profList [data-load="Night shift"]')]);
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.getAttribute("html", "data-theme"), "night");
  assert.equal(await css("html", "fontSize"), "19.2px");
  assert.equal(await page.inputValue("#mycall"), "M3VRV");
  assert.equal(await page.inputValue("#grid"), "IO93");
  assert.equal(await page.evaluate(() => document.documentElement.classList.contains("has-bg")), true);

  // Import the exported file: back to G4ABC in JO62.
  await page.click("#optBtn");
  await Promise.all([page.waitForNavigation(), page.setInputFiles("#profImport", { name: "p.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(exported)) })]);
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  assert.equal(await page.inputValue("#mycall"), "G4ABC");
  assert.equal(await page.inputValue("#grid"), "JO62");
  assert.equal(await page.getAttribute("html", "data-theme"), null);

  await page.click("#optBtn");
  await page.setInputFiles("#profImport", { name: "bad.json", mimeType: "application/json", buffer: Buffer.from("{oops") });
  await page.waitForFunction(() => document.getElementById("profMsg").textContent === "That file isn't a HamShack profile.");
  await page.click('#profList [data-del="Night shift"]');
  assert.match(await page.textContent("#profList"), /No saved profiles yet/);
  assert.deepEqual(errors, []);
});

test("listen panel pops out into a window you can drag, resize and dock, without stopping the receiver", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await routeReceivers(page);
  await page.click("#lsGo");
  await page.waitForSelector("#lsFrame:not([hidden])");
  const frameOf = () => page.frames().find((f) => f.url().startsWith("http://websdr.example.org"));
  for (let i = 0; i < 50 && !(frameOf() && await frameOf().evaluate(() => Array.isArray(window.msgs)).catch(() => false)); i++) await page.waitForTimeout(100);
  await frameOf().evaluate(() => { window.marker = "still the same page"; });

  await page.click("#lsPop");
  assert.equal(await page.$eval("#secListen", (s) => getComputedStyle(s).position), "fixed");
  assert.equal(await page.isVisible("#lsDock"), true, "a placeholder shows where the panel was");
  assert.equal(await page.textContent("#lsPop"), "Dock");
  const before = await page.locator("#secListen").boundingBox();
  const head = await page.locator("#lsTitle").boundingBox();
  await page.mouse.move(head.x + 5, head.y + 5);
  await page.mouse.down();
  await page.mouse.move(head.x - 300, head.y + 150, { steps: 6 });
  await page.mouse.up();
  const after = await page.locator("#secListen").boundingBox();
  assert.ok(Math.abs(after.x - (before.x - 305)) < 3 && Math.abs(after.y - (before.y + 145)) < 3, JSON.stringify({ before, after }));
  assert.equal(await frameOf().evaluate(() => window.marker), "still the same page", "moving the window doesn't reload the receiver");

  // Resize it, and it remembers where it was and how big.
  await page.$eval("#secListen", (s) => { s.style.width = "480px"; s.style.height = "500px"; });
  await page.waitForTimeout(500);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").className.includes("live"));
  const again = await page.locator("#secListen").boundingBox();
  assert.ok(Math.abs(again.x - after.x) < 3 && Math.abs(again.y - after.y) < 3, "position remembered");
  assert.ok(Math.abs(again.width - 480) < 3 && Math.abs(again.height - 500) < 3, `size remembered: ${again.width}x${again.height}`);

  await page.click("#lsDockBtn");
  assert.equal(await page.$eval("#secListen", (s) => getComputedStyle(s).position), "static");
  assert.equal(await page.isVisible("#lsDock"), false);
  assert.deepEqual(errors, []);
});

test("tuning controls: step buttons, dial, wheel, and the stations heard on the band", { skip }, async (t) => {
  const { page, errors } = await openPage(t, { psk: mixedXml([[14.074, "FT8", 5], [14.025, "CW", 3], [14.0255, "CW", 1], [7.04, "JS8", 2]]) });
  await routeReceivers(page);
  assert.equal(await page.inputValue("#lsFreq"), "14200");
  await page.selectOption("#lsStep", "5");
  await page.click("#lsUp");
  assert.equal(await page.inputValue("#lsFreq"), "14205");
  await page.click("#lsDown");
  await page.click("#lsDown");
  assert.equal(await page.inputValue("#lsFreq"), "14195");
  await page.selectOption("#lsStep", "0.1");
  await page.hover("#lsFreq");
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => document.getElementById("lsFreq").value === "14195.1");

  // The dial covers the band and retunes when it settles.
  assert.deepEqual(await page.$eval("#lsSlider", (s) => [s.min, s.max]), ["14000", "14350"]);
  await page.$eval("#lsSlider", (s) => { s.value = "14250"; s.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await page.inputValue("#lsFreq"), "14250");

  // Stations heard on 20 m: the five FT8 stations share one dial frequency; the CW ones each have their own.
  const opts = await page.$$eval("#lsStations option", (o) => o.map((x) => x.textContent));
  assert.match(opts[0], /Stations heard on 20 m \(5\)/);
  assert.match(opts.find((o) => o.includes("FT8")), /^14,074 kHz USB · FT8 · 5 stations: /);
  assert.equal(opts.filter((o) => / CW · CW · /.test(o)).length, 4);
  await page.click("#lsPrev");
  assert.equal(await page.inputValue("#lsFreq"), "14074");
  assert.equal(await page.inputValue("#lsMode"), "usb");
  await page.click("#lsPrev");
  assert.equal(await page.inputValue("#lsMode"), "cw");
  const cw = Number(await page.inputValue("#lsFreq"));
  assert.ok(cw > 14025 && cw < 14026, String(cw));
  await page.click("#lsNext");
  assert.equal(await page.inputValue("#lsFreq"), "14074");
  assert.equal(await page.isDisabled("#lsNext"), true, "nothing above FT8 on 20 m");
  await page.selectOption("#lsStations", { index: 1 });
  assert.equal(await page.inputValue("#lsFreq"), "14025");

  // With the receiver open, tuning sends the new frequency to it.
  await page.click("#lsGo");
  await page.waitForSelector("#lsFrame:not([hidden])");
  const frameOf = () => page.frames().find((f) => f.url().startsWith("http://websdr.example.org"));
  for (let i = 0; i < 50 && !(frameOf() && await frameOf().evaluate(() => Array.isArray(window.msgs)).catch(() => false)); i++) await page.waitForTimeout(100);
  await page.click("#lsNext");
  for (let i = 0; i < 30 && !(await frameOf().evaluate(() => window.msgs.length)); i++) await page.waitForTimeout(100);
  assert.match((await frameOf().evaluate(() => window.msgs)).pop(), /^tune 14025\.\d+cw$/);

  await page.selectOption("#lsBand", "40");
  assert.match(await page.textContent("#lsStations option"), /Stations heard on 40 m \(2\)/);
  assert.deepEqual(errors, []);
});

test("install page: Windows, iPhone and Android steps, chosen for the device, with a QR code for phones", { skip }, async (t) => {
  const ctxFor = async (ua, opts = {}) => {
    const ctx = await browser.newContext({ userAgent: ua, viewport: { width: 1200, height: 1000 }, ...opts });
    t.after(() => ctx.close());
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    return { page, errors };
  };
  const WIN = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const ANDROID = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";
  const visible = (page) => page.$$eval(".ipanel[role=tabpanel]", (ps) => ps.filter((p) => !p.hidden).map((p) => p.id));

  // Windows computer: Windows steps first, phone QR codes available on the other tabs.
  let { page, errors } = await ctxFor(WIN);
  await page.goto(base + "/install");
  assert.deepEqual(await visible(page), ["pWindows"]);
  assert.match(await page.textContent("#here"), /Windows PC/);
  assert.equal(await page.getAttribute("#tabWindows", "aria-selected"), "true");
  await page.click("#tabIphone");
  assert.deepEqual(await visible(page), ["pIphone"]);
  assert.ok(await page.isVisible("#pIphone .iqr img"), "QR code shown on a computer");
  assert.match(await page.textContent("#pIphone"), /Add to Home Screen/);
  assert.match(page.url(), /\?for=iphone$/);
  await page.focus("#tabIphone");
  await page.keyboard.press("ArrowRight");
  assert.deepEqual(await visible(page), ["pAndroid"]);
  assert.match(await page.textContent("#pAndroid"), /Install app/);
  const qrOk = await page.$eval("#pAndroid .iqr img", (i) => i.complete && i.naturalWidth > 0);
  assert.ok(qrOk, "QR image loads");
  // The Windows download is the latest GitHub release (the test server has no copy of its own).
  // The browser's own install prompt, where it offers one.
  await page.click("#tabWindows");
  assert.ok(await page.isVisible("#winDl"));
  assert.match(await page.getAttribute("#winDl", "href"), /^https:\/\/github\.com\/[^/]+\/band-watch\/releases\/latest\/download\/BandWatch-Setup\.exe$/);
  assert.ok(await page.isHidden("#pWindows .installNow"));
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt");
    e.prompt = () => { window.__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(e);
  });
  assert.ok(await page.isVisible("#pWindows .installNow"));
  await page.click("#pWindows .installNow");
  assert.equal(await page.evaluate(() => window.__prompted), true);
  await page.waitForFunction(() => document.querySelector("#pWindows .installNow").hidden);
  assert.deepEqual(errors, []);

  // iPhone: iPhone steps, no QR code (you're already on the phone), no Windows-only notes in view.
  ({ page, errors } = await ctxFor(IPHONE, { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }));
  await page.goto(base + "/install");
  assert.deepEqual(await visible(page), ["pIphone"]);
  assert.match(await page.textContent("#here"), /iPhone or iPad/);
  assert.ok(await page.isHidden("#pIphone .iqr"), "no QR code on the phone itself");
  const fits = await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  assert.ok(fits, "fits the phone screen");
  assert.deepEqual(errors, []);

  // Android, and ?for= picks a tab regardless of the device.
  ({ page, errors } = await ctxFor(ANDROID, { viewport: { width: 412, height: 915 }, isMobile: true, hasTouch: true }));
  await page.goto(base + "/install");
  assert.deepEqual(await visible(page), ["pAndroid"]);
  await page.goto(base + "/install?for=windows");
  assert.deepEqual(await visible(page), ["pWindows"]);
  assert.deepEqual(errors, []);
});

test("app: installable (manifest and service worker), works offline, and settings link to the install page", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const reg = await page.evaluate(async () => {
    const r = await navigator.serviceWorker.ready;
    return r.active && r.active.scriptURL;
  });
  assert.match(reg, /\/sw\.js$/);
  const man = await page.evaluate(async () => (await fetch(document.querySelector('link[rel=manifest]').href)).json());
  assert.equal(man.short_name, "HamShack");
  // Settings: install section with a link to the install page; the install button appears with the browser's prompt.
  await page.click("#optBtn");
  assert.ok(await page.isHidden("#optInstall"));
  assert.equal(await page.getAttribute("#optInstallPage", "href"), "/install?for=windows");
  await page.evaluate(() => {
    const e = new Event("beforeinstallprompt");
    e.prompt = () => { window.__prompted = true; };
    e.userChoice = Promise.resolve({ outcome: "accepted" });
    window.dispatchEvent(e);
  });
  assert.ok(await page.isVisible("#optInstall"));
  await page.click("#optInstall");
  await page.waitForFunction(() => window.__prompted === true);
  await page.waitForFunction(() => /installed as an app/.test(document.getElementById("optInstMsg").textContent));
  await page.keyboard.press("Escape");
  // Live data is never served from the saved copy; the page itself opens with no connection.
  await page.reload();
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
  await page.context().setOffline(true);
  await page.reload();
  assert.equal(await page.title(), "HamShack by M0GLP & M3VRV");
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  assert.ok(await page.evaluate(() => document.getElementById("banner").classList.contains("err") || /couldn|offline|not|fail/i.test(document.getElementById("banner").textContent)));
  await page.context().setOffline(false);
  assert.deepEqual(errors.filter((e) => !/Failed to fetch|ERR_INTERNET_DISCONNECTED|net::|request failed: .*\/(api\/|healthz)/.test(e)), []);
});

const waitFor = async (fn, ms = 5000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 25));
  }
};

/** A stand-in for rtl_tcp that streams, in real time, a USB signal: a 1 kHz note 1 kHz above
 *  whatever dial frequency the page tunes to. Records the commands it receives. */
function startStreamingRtlTcp() {
  const net = require("net");
  const FS = 960000;
  const secs = 1;
  const n = FS * secs;
  const bytes = Buffer.alloc(n * 2);
  // The page tunes the dongle 240 kHz above the dial, so the dial is at -240 kHz; the note is at -239 kHz.
  const f = -240000 + 1000;
  for (let k = 0; k < n; k++) {
    const ph = (2 * Math.PI * f * k) / FS;
    bytes[2 * k] = Math.round(127.5 + 60 * Math.cos(ph) + (Math.random() - 0.5) * 4);
    bytes[2 * k + 1] = Math.round(127.5 + 60 * Math.sin(ph) + (Math.random() - 0.5) * 4);
  }
  const state = { cmds: [], sockets: new Set() };
  const server = net.createServer((sock) => {
    state.sockets.add(sock);
    sock.write(Buffer.from([0x52, 0x54, 0x4c, 0x30, 0, 0, 0, 6, 0, 0, 0, 29]));
    let pos = 0;
    let pend = Buffer.alloc(0);
    const timer = setInterval(() => {
      const len = FS * 2 * 0.02; // 20 ms of samples
      const out = Buffer.alloc(len);
      for (let i = 0; i < len; i++) { out[i] = bytes[pos]; pos = (pos + 1) % bytes.length; }
      if (!sock.destroyed) sock.write(out);
    }, 20);
    sock.on("data", (d) => {
      pend = Buffer.concat([pend, d]);
      while (pend.length >= 5) {
        state.cmds.push([pend[0], pend.readUInt32BE(1)]);
        pend = pend.subarray(5);
      }
    });
    sock.on("close", () => { clearInterval(timer); state.sockets.delete(sock); });
    sock.on("error", () => {});
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, port: server.address().port })));
}

test("RTL-SDR: connects to rtl_tcp, tunes, plays and shows the waterfall; click and buttons retune", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.selectOption("#lsRx", "rtl");
  assert.ok(await page.isVisible("#lsRtl"));
  assert.ok(await page.isHidden("#lsEmbedRow"), "the web-receiver option is hidden");
  assert.ok((await page.$$eval("#lsMode option", (o) => o.map((x) => x.value))).includes("wfm"), "broadcast FM offered");
  assert.equal(await page.inputValue("#rtlAddr"), "127.0.0.1:1234");
  await page.fill("#rtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#rtlAddr", "Enter");
  await page.fill("#lsFreq", "14200");
  await page.press("#lsFreq", "Enter");
  await page.selectOption("#lsMode", "usb");
  await page.selectOption("#rtlGain", "254"); // 25.4 dB
  await page.click("#lsGo");

  await page.waitForFunction(() => /Connected: R828D \(RTL-SDR Blog V4\)/.test(document.getElementById("rtlStatus").textContent));
  const cmds = () => fake.state.cmds.map(([c, v]) => `${c}:${v}`);
  await page.waitForFunction(() => sdr.demod && sdr.demod.level > -40, null, { timeout: 5000 });
  await new Promise((r) => setTimeout(r, 300));
  const sent = cmds();
  assert.ok(sent.includes("2:960000"), "sample rate");
  assert.ok(sent.includes("3:1") && sent.includes("4:254"), "manual gain 25.4 dB");
  assert.ok(sent.includes("5:0"), "ppm");
  assert.ok(sent.includes("14:0"), "bias tee off");
  assert.equal(sent.filter((c) => c.startsWith("1:")).pop(), "1:14440000", "dongle tuned 240 kHz above 14,200 kHz");
  assert.equal(await page.evaluate(() => sdr.ctx && sdr.ctx.state), "running", "sound is playing");
  assert.match(await page.textContent("#rtlMeter"), /Signal -?\d+ dBFS/);
  assert.equal(await page.textContent("#lsGo"), "Retune");

  // The waterfall has drawn something other than the background.
  await page.waitForTimeout(400);
  const lit = await page.$eval("#rtlFall", (c) => {
    const d = c.getContext("2d").getImageData(0, 0, c.width, 1).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i] + d[i + 1] + d[i + 2] > 0) n++;
    return n;
  });
  assert.ok(lit > 100, `waterfall row drawn (${lit} px)`);

  // + button: 1 kHz step
  await page.click("#lsUp");
  await page.waitForFunction(() => listen.kHz === 14201);
  await new Promise((r) => setTimeout(r, 200));
  assert.equal(cmds().filter((c) => c.startsWith("1:")).pop(), "1:14441000");

  // Click on the waterfall a quarter of the way across: 120 kHz below the dial
  const box = await (await page.$("#rtlFall")).boundingBox();
  await page.click("#rtlFall", { position: { x: box.width / 4, y: 20 } });
  await page.waitForFunction(() => Math.abs(listen.kHz - 14081) < 1);
  await new Promise((r) => setTimeout(r, 200));
  const last = Number(cmds().filter((c) => c.startsWith("1:")).pop().slice(2));
  assert.ok(Math.abs(last - (14081000 + 240000)) < 1000, `retuned to ${last}`);

  // Bias tee, ppm
  await page.check("#rtlBias");
  await page.fill("#rtlPpm", "-3");
  await page.press("#rtlPpm", "Enter");
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(cmds().includes("14:1"));
  assert.ok(cmds().includes(`5:${(-3) >>> 0}`));

  // Settings are kept
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bw-sdr")));
  assert.equal(saved.addr, `127.0.0.1:${fake.port}`);
  assert.equal(saved.gain, 254);
  assert.equal(saved.ppm, -3);
  assert.equal(saved.bias, true);

  // Stop closes the connection to rtl_tcp
  await page.click("#lsStop");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(fake.state.sockets.size, 0, "connection closed");
  assert.equal(await page.evaluate(() => sdr.running), false);
  // (Stop cancels the stream on purpose; the browser reports that as a failed request.)
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream/.test(e)), []);
});

test("radio panel popped out: Listen goes with it, and the RTL-SDR's sound starts in that window", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.selectOption("#lsRx", "rtl");
  await page.fill("#rtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#rtlAddr", "Enter");
  const [win] = await Promise.all([page.waitForEvent("popup"), page.click("#pnPop")]);
  await win.waitForSelector("#secPanel #pnKnob");
  await win.waitForSelector("#secListen #lsGo");
  assert.equal(await page.$("#secListen"), null, "Listen went with the radio");
  assert.match(await page.textContent("body"), /Listen is in the Radio panel window/);
  // Listen, pressed in the radio's window: the sound is made in that window
  await win.click("#pnListen");
  await page.waitForFunction(() => /Connected: R828D/.test($("rtlStatus").textContent)); // $() finds it in the radio's window
  assert.equal(await page.evaluate(() => sdr.ctxWin !== window && sdr.ctxWin === popWins.get("secPanel").win), true);
  await page.waitForFunction(() => sdr.ctx && sdr.ctx.state === "running", null, { timeout: 5000 });
  assert.equal(await win.textContent("#pnListen"), "Stop listening");
  // Back to the main window: that window's sound stops, and says how to start it here
  await win.click("#pnPop");
  await page.waitForSelector("#secListen #lsGo");
  await page.waitForFunction(() => !sdr.running);
  assert.match(await page.textContent("#rtlStatus"), /press Listen to hear it here/);
  assert.ok(await page.isVisible("#secListen .popbtn"), "Listen's own window button is back");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream/.test(e)), []); // the stream closed on purpose
});

test("ClearRX link: shows when ClearRX is open, and the ticked RTL-SDR sound goes through ClearRX's settings", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  let open = false;
  const settings = { preset: "cw", voice: false, lo: 300, hi: 2700, cw: true, tone: 700, width: 200, notch: false, nr: true, nrLevel: 1, comp: true, on: true };
  await page.route(/:8074\/api\/settings/, (route) => (open
    ? route.fulfill({ status: 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "*" }, body: JSON.stringify(settings) })
    : route.abort("connectionrefused")));
  await page.selectOption("#lsRx", "rtl");
  await page.fill("#rtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#rtlAddr", "Enter");
  await page.evaluate(() => { app.desktop = true; startClearRxLink(); });
  await page.waitForFunction(() => crx.timer);
  assert.ok(await page.isHidden("#crxRow"), "no tick box while ClearRX is closed");
  open = true;
  await page.evaluate(() => crxPoll());
  await page.waitForSelector("#crxRow:not([hidden])");
  await page.check("#crxUse");
  assert.match(await page.textContent("#crxNote"), /Using: CW/);
  assert.equal(await page.evaluate(() => localStorage.getItem("bw-clearrx")), "1");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D/.test($("rtlStatus").textContent));
  // The sound went through ClearRX's chain (its meter moved), with ClearRX's CW settings
  await page.waitForFunction(() => crx.chain && crx.chain.meter.peak > -120, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => crx.chain.s.cw && crx.chain.s.nr && !crx.chain.s.voice), true);
  // ClearRX closed: the tick box goes, the sound plays as it is
  open = false;
  await page.evaluate(() => crxPoll());
  await page.waitForSelector("#crxRow[hidden]", { state: "attached" });
  assert.equal(await page.evaluate(() => crx.chain), null);
  await page.click("#lsGo");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream|ERR_CONNECTION_REFUSED|8074/.test(e)), []);
});

test("RTL-SDR: clear messages when rtl_tcp isn't running, or the address is wrong", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.selectOption("#lsRx", "rtl");
  await page.fill("#rtlAddr", "127.0.0.1:1");
  await page.press("#rtlAddr", "Enter");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Is rtl_tcp running\?/.test(document.getElementById("rtlStatus").textContent));
  assert.equal(await page.textContent("#lsGo"), "Listen", "not left looking connected");
  // On this PC HamShack tries to start rtl_tcp itself, and says why it couldn't, right under the Listen button
  assert.match(await page.textContent("#lsErr"), /Is rtl_tcp running\? HamShack tried to start it for you, but: HamShack couldn't find rtl_tcp/);
  assert.match(await page.textContent("#toast"), /RTL-SDR/);
  await page.fill("#rtlAddr", "8.8.8.8:1234");
  await page.press("#rtlAddr", "Enter");
  await page.click("#lsGo");
  await page.waitForFunction(() => /home-network address/.test(document.getElementById("rtlStatus").textContent));
  // out of range
  await page.fill("#lsFreq", "0.3"); // MHz: 300 kHz
  await page.press("#lsFreq", "Enter");
  assert.match(await page.textContent("#lsErr"), /500 kHz to 1,766 MHz/);
  // 502: rtl_tcp not answering; 404: no rtl_tcp program to start; 400: not a home-network address
  assert.deepEqual(errors.filter((e) => !/the server responded with a status of (502|404|400)/.test(e)), []);
});

test("RTL-SDR settings: test connection, all settings kept in step with Listen and applied live", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  assert.ok(await page.isVisible("#optRtlAddr"));
  assert.equal(await page.inputValue("#optRtlAddr"), "127.0.0.1:1234");
  assert.equal(await page.isChecked("#optRtlAudioAgc"), true, "audio AGC on by default");
  assert.equal(await page.isChecked("#optRtlAuto"), true);
  assert.equal(await page.textContent("#optRtlRangeVal"), "60 dB");

  // Wrong address first, then the right one
  await page.fill("#optRtlAddr", "127.0.0.1:1");
  await page.press("#optRtlAddr", "Enter");
  await page.click("#optRtlTest");
  await page.waitForFunction(() => /Is rtl_tcp running\?/.test(document.getElementById("optRtlMsg").textContent));
  await page.fill("#optRtlAddr", `localhost:${fake.port}`);
  await page.press("#optRtlAddr", "Enter");
  await page.click("#optRtlTest");
  await page.waitForFunction(() => /^Working:/.test(document.getElementById("optRtlMsg").textContent));
  assert.equal(await page.textContent("#optRtlMsg"), `Working: rtl_tcp at localhost:${fake.port} has an R828D tuner (RTL-SDR Blog V4) with 29 gain steps.`);
  await waitFor(() => fake.state.sockets.size === 0); // the test connection was closed again

  await page.selectOption("#optRtlGain", "372");
  await page.fill("#optRtlPpm", "4");
  await page.press("#optRtlPpm", "Enter");
  await page.check("#optRtlAgc");
  await page.uncheck("#optRtlAudioAgc");
  await page.uncheck("#optRtlAuto");
  await page.selectOption("#optRtlSpeed", "fast");
  await page.$eval("#optRtlRange", (el) => { el.value = "80"; el.dispatchEvent(new Event("input", { bubbles: true })); });
  assert.equal(await page.textContent("#optRtlRangeVal"), "80 dB");
  await page.keyboard.press("Escape");

  // The Listen panel shows the same settings
  await page.selectOption("#lsRx", "rtl");
  assert.equal(await page.inputValue("#rtlAddr"), `localhost:${fake.port}`);
  assert.equal(await page.inputValue("#rtlGain"), "372");
  assert.equal(await page.inputValue("#rtlPpm"), "4");

  // ...and they are sent when the receiver starts
  await page.fill("#lsFreq", "7100");
  await page.press("#lsFreq", "Enter");
  await page.selectOption("#lsMode", "lsb");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D/.test(document.getElementById("rtlStatus").textContent));
  await waitFor(() => fake.state.cmds.some(([c]) => c === 1));
  const sent = fake.state.cmds.map(([c, v]) => `${c}:${v}`);
  for (const want of ["3:1", "4:372", "5:4", "8:1", "14:0", "1:7340000"]) assert.ok(sent.includes(want), want);
  assert.equal(await page.evaluate(() => sdr.demod.autoGain), false);

  // Changing a setting while listening applies at once
  await page.click("#optBtn");
  await page.uncheck("#optRtlAgc");
  await page.selectOption("#optRtlGain", "-1");
  await waitFor(() => fake.state.cmds.some(([c, v]) => c === 3 && v === 0));
  const later = fake.state.cmds.map(([c, v]) => `${c}:${v}`);
  assert.ok(later.lastIndexOf("8:0") > later.indexOf("8:1"), "RTL AGC switched off");
  assert.ok(later.lastIndexOf("3:0") > later.indexOf("3:1"), "back to automatic gain");

  // Reset keeps the address
  await page.click("#optRtlReset");
  assert.equal(await page.inputValue("#optRtlAddr"), `localhost:${fake.port}`);
  assert.equal(await page.inputValue("#optRtlPpm"), "0");
  assert.equal(await page.isChecked("#optRtlAudioAgc"), true);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bw-sdr")));
  assert.deepEqual(saved, { addr: `localhost:${fake.port}`, gain: -1, ppm: 0, bias: false, volume: 70, rtlAgc: false, audioAgc: true, autoLevel: true, range: 60, speed: "normal", device: 0, autoStart: false, exePath: "", reconnect: true,
    dongle: "v4", rate: 960000, widths: { usb: 2700, lsb: 2700, cw: 500, am: 6000, fm: 12000 }, squelch: null, agcSpeed: "normal", deemph: 50, att: 0, preamp: 0, weakSignal: false });
  // saved in profiles too
  assert.ok(await page.evaluate(() => PROFILE_KEYS.includes("bw-sdr")));
  await page.keyboard.press("Escape");
  await page.click("#lsStop");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream|status of 502/.test(e)), []);
});

test("RTL-SDR V4 receiver settings: dongle, sample rate, filter width, squelch, AGC, de-emphasis", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  assert.equal(await page.inputValue("#optRtlDongle"), "v4");
  assert.equal(await page.inputValue("#optRtlRate"), "960000");
  assert.equal(await page.inputValue("#optRtlWSsb"), "2700");
  assert.equal(await page.inputValue("#optRtlWCw"), "500");
  assert.equal(await page.textContent("#optRtlSqlVal"), "Off");
  await page.fill("#optRtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#optRtlAddr", "Enter");
  await page.selectOption("#optRtlRate", "1920000");
  await page.selectOption("#optRtlWSsb", "1800");
  await page.selectOption("#optRtlAgcSpd", "slow");
  await page.selectOption("#optRtlDeemph", "75");
  await page.fill("#optRtlSql", "-40");
  await page.dispatchEvent("#optRtlSql", "input");
  assert.equal(await page.textContent("#optRtlSqlVal"), "-40 dBFS");
  await page.keyboard.press("Escape");

  // Listening on 40 m USB at 1.92 MS/s: dongle set to that rate, tuned a quarter of it above the dial
  await page.selectOption("#lsRx", "rtl");
  await page.fill("#lsFreq", "7074");
  await page.press("#lsFreq", "Enter");
  await page.selectOption("#lsMode", "usb");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D.*1\.92 MS\/s/.test(document.getElementById("rtlStatus").textContent));
  await waitFor(() => fake.state.cmds.some(([c]) => c === 1));
  let sent = fake.state.cmds.map(([c, v]) => `${c}:${v}`);
  assert.ok(sent.includes("2:1920000"), "sample rate");
  assert.ok(sent.includes(`1:${7074000 + 480000}`), "tuned for 1.92 MS/s");
  assert.ok(!sent.includes("9:2"), "the V4 doesn't use direct sampling");
  const d = await page.evaluate(() => ({ rate: sdr.demod.inRate, w: sdr.demod.widths.usb, sq: sdr.demod.squelch, agc: sdr.demod.agcDecay, de: sdr.demod.deemphUs }));
  assert.deepEqual(d, { rate: 1920000, w: 1800, sq: -40, agc: SdrDspAgcSlow(), de: 75 });
  // The Listen panel's filter list matches
  assert.equal(await page.inputValue("#rtlWidth"), "1800");
  await page.selectOption("#rtlWidth", "3000");
  assert.equal(await page.evaluate(() => sdr.demod.widths.lsb), 3000, "SSB width covers USB and LSB");

  // Blog V3: direct sampling (Q branch) on HF, off again above 24 MHz
  await page.click("#optBtn");
  await page.selectOption("#optRtlDongle", "v3");
  await waitFor(() => fake.state.cmds.some(([c, v]) => c === 9 && v === 2));
  // Changing the rate while listening re-tunes for the new rate
  await page.selectOption("#optRtlRate", "2400000");
  await waitFor(() => fake.state.cmds.some(([c, v]) => c === 2 && v === 2400000));
  await waitFor(() => fake.state.cmds.some(([c, v]) => c === 1 && v === 7074000 + 600000));
  assert.equal(await page.evaluate(() => sdr.demod.inRate), 2400000);
  await page.keyboard.press("Escape");
  await page.fill("#lsFreq", "145500");
  await page.press("#lsFreq", "Enter");
  await waitFor(() => fake.state.cmds.some(([c, v]) => c === 9 && v === 0));

  // Other dongles start at 24 MHz
  await page.click("#optBtn");
  await page.selectOption("#optRtlDongle", "other");
  await page.keyboard.press("Escape");
  await page.fill("#lsFreq", "7074");
  await page.press("#lsFreq", "Enter");
  assert.match(await page.textContent("#lsErr"), /Other RTL-SDR tunes from 24 MHz/);

  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bw-sdr")));
  assert.equal(saved.dongle, "other");
  assert.equal(saved.rate, 2400000);
  assert.equal(saved.widths.usb, 3000);
  assert.equal(saved.squelch, -40);
  assert.equal(saved.agcSpeed, "slow");
  assert.equal(saved.deemph, 75);
  await page.click("#lsStop");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream|status of 502/.test(e)), []);
});

function SdrDspAgcSlow() { return require("../public/js/sdr-dsp.js").AGC_DECAY.slow; }

test("About this build: version, build date and where it's running", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  await page.waitForFunction(() => /Running as/.test(document.getElementById("optAbout").textContent));
  const text = await page.textContent("#optAbout");
  const version = require("../package.json").version;
  assert.match(text, new RegExp(`Version${version.replace(/\./g, "\\.")}`));
  assert.match(text, /Built/);
  assert.match(text, /Server(Node\.js v|BandWatch\.exe go)/);
  assert.match(await page.textContent("#abHist"), new RegExp(version.replace(/\./g, "\\.")));
  assert.deepEqual(errors, []);
});

test("live band scope: real spectrum and waterfall from the RTL-SDR, spots marked, switch back to spots", { skip }, async (t) => {
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.evaluate((port) => { sdrSet("addr", `127.0.0.1:${port}`); selectBand("20"); }, fake.port);
  await page.click('#scopeSpan button[data-s="full"]');
  // Live is the default; with no receiver running the scope says so and offers to start it
  assert.equal(await page.getAttribute('#scopeSrc button[data-src="live"]', "aria-pressed"), "true");
  assert.match(await page.textContent("#scopeLiveMsg"), /isn't running/);
  assert.equal(await page.isVisible("#scopeLiveGo"), true);
  await page.click("#scopeLiveGo");
  await page.waitForFunction(() => scope && scope.live && scope.spec && scope.spec.some((v) => !Number.isNaN(v)), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => listen.rx), "rtl");
  assert.equal(await page.evaluate(() => listen.kHz), 14200, "kept the frequency already chosen, as it's on 20 m");
  assert.match(await page.textContent("#scopeTitle"), /20 m band scope · live/);
  assert.match(await page.textContent("#scopeLiveMsg"), /Live from your RTL-SDR/);
  // The fake rtl_tcp sends a note 1 kHz above the dial: the live trace peaks there
  await page.waitForFunction(() => liveScope.rows > 5);
  const peak = await page.evaluate(() => {
    let best = 0;
    scope.spec.forEach((v, i) => { if (v > scope.spec[best]) best = i; });
    return { mhz: scope.lo + ((best + 0.5) / scope.spec.length) * (scope.hi - scope.lo), dB: scope.spec[best], bin: scope.binW };
  });
  assert.ok(Math.abs(peak.mhz - 14.201) <= peak.bin * 1.5, `peak at ${peak.mhz} MHz`);
  assert.ok(peak.dB > 20, `${peak.dB} dB above the noise`);
  // The whole 20 m band is within what the dongle sees at 0.96 MS/s
  assert.equal(await page.evaluate(() => scope.spec.filter((v) => Number.isNaN(v)).length), 0);
  if (process.env.SHOT) await page.locator("#secScope").screenshot({ path: process.env.SHOT });
  // Hover readout gives the live level
  const box = await page.locator("#scope").boundingBox();
  const fr = (14.201 - (await page.evaluate(() => scope.lo))) / (await page.evaluate(() => scope.hi - scope.lo));
  await page.mouse.move(box.x + box.width * fr, box.y + 40);
  assert.match(await page.textContent("#scopeRead"), /dB above the noise/);
  // Zoom into the FT8 span: finer bins, still live, waterfall restarts for the new span
  await page.click('#scopeSpan button[data-s="ft8"]');
  await page.waitForFunction(() => scope.live && liveScope.key.startsWith(`${scope.lo}|`) && liveScope.rows > 2);
  // Retuning within the band keeps the waterfall (it's kept in frequency order)
  await page.click('#scopeSpan button[data-s="full"]');
  await page.waitForFunction(() => liveScope.rows > 10);
  await page.evaluate(() => tuneTo(14100, "usb", { quiet: true }));
  await new Promise((r) => setTimeout(r, 300));
  assert.ok(await page.evaluate(() => liveScope.rows > 10), "waterfall kept");
  // Switch to the spot-based scope, and back
  await page.click('#scopeSrc button[data-src="spots"]');
  assert.equal(await page.evaluate(() => scope.live), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("bw-scope-src")), "spots");
  await page.click('#scopeSrc button[data-src="live"]');
  await page.waitForFunction(() => scope.live);
  // Stopping the receiver goes back to spots, with the offer to start again
  await page.click("#lsStop");
  await page.waitForFunction(() => !scope.live);
  assert.equal(await page.isVisible("#scopeLiveGo"), true);
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream|status of 502/.test(e)), []);
});

/** rtl_tcp stand-in that transmits a real FT4 (or FT8) signal in step with the UTC clock,
 *  as an on-air station would: a USB signal `audioHz` above the dial frequency the page tunes to. */
function startFtxRtlTcp({ text, mode = "FT4", audioHz = 1200, amp = 40 }) {
  const net = require("net");
  const Ftx = require("../public/js/ft8.js");
  const proto = Ftx.PROTOCOLS[mode];
  const tones = Ftx.encodeTones(text, proto);
  const FS = 960000;
  const spacing = proto.fs / proto.nsps;
  const symSec = proto.nsps / proto.fs;
  const state = { sockets: new Set() };
  const server = net.createServer((sock) => {
    state.sockets.add(sock);
    sock.write(Buffer.from([0x52, 0x54, 0x4c, 0x30, 0, 0, 0, 6, 0, 0, 0, 29]));
    const t0 = Date.now();
    let n = 0; // samples sent
    let ph = 0;
    const timer = setInterval(() => {
      const target = Math.floor(((Date.now() - t0) / 1000) * FS);
      const len = Math.min(target - n, FS / 10);
      if (len <= 0) return;
      const out = Buffer.alloc(len * 2);
      for (let i = 0; i < len; i++) {
        const tMs = t0 + ((n + i) / FS) * 1000;
        const intoCycle = (tMs % (proto.period * 1000)) / 1000 - proto.start;
        const s = Math.floor(intoCycle / symSec);
        let a = 0;
        if (s >= 0 && s < tones.length) {
          a = amp;
          ph += (2 * Math.PI * (-240000 + audioHz + tones[s] * spacing)) / FS;
          if (ph > Math.PI) ph -= 2 * Math.PI; else if (ph < -Math.PI) ph += 2 * Math.PI;
        }
        out[2 * i] = Math.round(127.5 + a * Math.cos(ph) + (Math.random() - 0.5) * 6);
        out[2 * i + 1] = Math.round(127.5 + a * Math.sin(ph) + (Math.random() - 0.5) * 6);
      }
      n += len;
      if (!sock.destroyed) sock.write(out);
    }, 20);
    sock.on("data", () => {});
    sock.on("close", () => { clearInterval(timer); state.sockets.delete(sock); });
    sock.on("error", () => {});
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, port: server.address().port })));
}

test("FT4 decoder: decodes a station heard on the RTL-SDR, in the panel and the results window", { skip, timeout: 60000 }, async (t) => {
  const fake = await startFtxRtlTcp({ text: "CQ M3VRV IO93", mode: "FT4", audioHz: 1200 });
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  await page.waitForFunction(() => app.myCall === "M3VRV");
  // Decoder: FT4, from the RTL-SDR
  await page.selectOption("#dcMode", "FT4");
  await page.selectOption("#dcSrc", "rtl");
  await page.selectOption("#lsBand", "20");
  assert.match(await page.textContent("#dcTune"), /Tune to FT4 on 20 m \(14,080 kHz USB\)/);
  await page.click("#dcTune");
  assert.equal(await page.evaluate(() => [listen.rx, listen.kHz, listen.mode].join()), "rtl,14080,usb");
  await page.fill("#rtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#rtlAddr", "Enter");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D/.test(document.getElementById("rtlStatus").textContent));
  await page.click("#dcStart");
  assert.equal(await page.textContent("#dcStart"), "Stop decoding");
  const popupP = page.waitForEvent("popup");
  await page.click("#dcWindow");
  const popup = await popupP;
  await popup.waitForLoadState();

  // Within two FT4 cycles (15 s) the CQ should be decoded
  await page.waitForFunction(() => dc.rows.some((r) => r.text === "CQ M3VRV IO93"), null, { timeout: 25000 });
  const row = await page.evaluate(() => dc.rows.find((r) => r.text === "CQ M3VRV IO93"));
  assert.equal(row.mode, "FT4");
  assert.ok(Math.abs(row.freq - 1200) <= 15, `freq ${row.freq}`);
  assert.ok(Math.abs(row.dt) <= 0.3, `dt ${row.dt}`);
  assert.match(row.utc, /^\d{6}$/);
  const html = await page.innerHTML("#dcRows");
  assert.match(html, /class="dcmine/, "my own call is highlighted");
  assert.match(html, /data-call="M3VRV"/, "callsigns are links");
  assert.match(await page.textContent("#dcStatus"), /FT4: \d+ decoded/);
  // the results window shows it too
  await popup.waitForFunction(() => /CQ M3VRV IO93/.test(document.getElementById("dwRows").textContent), null, { timeout: 10000 });
  assert.match(await popup.textContent("#dwRows"), /FT4/);
  // CQ only filter keeps it, a search for another call hides it
  await popup.fill("#dwFind", "G4ABC");
  assert.match(await popup.textContent("#dwRows"), /No decodes yet/);
  await popup.close();

  // Settings saved; stop
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem("bw-decode"))), { mode: "FT4", src: "rtl", device: "", cqOnly: false, rtty: { baud: 45.45, shift: 170, low: 2125, reverse: false, usos: true } });
  await page.click("#dcStart");
  assert.equal(await page.evaluate(() => dc.running), false);
  await page.click("#lsStop");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream/.test(e)), []);
});

test("decoder: sound-card input starts (with a test microphone) and the panel can be hidden", { skip, timeout: 30000 }, async (t) => {
  const b2 = await chromium.launch({ executablePath: process.env.CHROME || "/usr/bin/google-chrome", args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
  t.after(() => b2.close());
  await srv.reset();
  const page = await (await b2.newContext({ viewport: { width: 1200, height: 1200 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + "/");
  await page.selectOption("#dcSrc", "mic");
  assert.ok(await page.isVisible("#dcDevRow"));
  assert.ok(await page.isHidden("#dcTune"), "no tune button for the sound input");
  await page.click("#dcStart");
  await page.waitForFunction(() => /Listening for FT8|Listening to the sound input|Waiting/.test(document.getElementById("dcStatus").textContent));
  await page.waitForFunction(() => dc.rate > 0, null, { timeout: 10000 }); // audio is flowing to the decoder
  const opts = await page.$$eval("#dcDev option", (o) => o.length);
  assert.ok(opts >= 1);
  await page.click("#dcStart");
  assert.equal(await page.evaluate(() => dc.running), false);
  // Stop pressed while it's still starting: no errors afterwards, and the sound input is let go
  await page.evaluate(() => { dcStart(); dcStop(); });
  await page.waitForTimeout(1500);
  assert.equal(await page.evaluate(() => dc.running || Boolean(dc.stream) || Boolean(dc.ctx)), false);
  // the section can be hidden from Settings
  await page.click("#optBtn");
  await page.uncheck('#optSecs input[data-sec="decode"]');
  await page.keyboard.press("Escape");
  assert.ok(await page.isHidden("#secDecode"));
  assert.deepEqual(errors, []);
});

test("RTL-SDR connection settings: HamShack starts rtl_tcp itself, and reconnects when it drops", { skip, timeout: 60000 }, async (t) => {
  const path = require("path");
  const net = require("net");
  const exe = path.join(__dirname, "fixtures", "rtl_tcp");
  const port = await new Promise((resolve) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => resolve(p)); }); });
  const { page, errors } = await openPage(t);
  t.after(() => page.evaluate(() => fetch("/api/sdr/launch/stop", { method: "POST", headers: { "Content-Type": "application/json", "X-Band-Watch": "sdr" }, body: "{}" })).catch(() => {}));
  await page.click("#optBtn");
  await page.fill("#optRtlAddr", `127.0.0.1:${port}`);
  await page.press("#optRtlAddr", "Enter");
  await page.fill("#optRtlDev", "0");
  await page.press("#optRtlDev", "Enter");
  await page.check("#optRtlAuto2");
  await page.fill("#optRtlExe", exe);
  await page.press("#optRtlExe", "Enter");
  assert.equal(await page.isChecked("#optRtlReconnect"), true, "reconnect is on by default");
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("bw-sdr")));
  assert.equal(saved.autoStart, true);
  assert.equal(saved.exePath, exe);
  assert.equal(saved.device, 0);
  await page.keyboard.press("Escape");

  // Press Listen: HamShack starts rtl_tcp, waits for it, connects
  await page.selectOption("#lsRx", "rtl");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D/.test(document.getElementById("rtlStatus").textContent), null, { timeout: 15000 });
  await new Promise((r) => setTimeout(r, 500)); // let the start-up settings reach it
  // ...then rtl_tcp goes away (as if it crashed): HamShack starts it again and reconnects by itself
  await page.evaluate(() => fetch("/api/sdr/launch/stop", { method: "POST", headers: { "Content-Type": "application/json", "X-Band-Watch": "sdr" }, body: "{}" }));
  await page.waitForFunction(() => /reconnecting \(1 of 5\)/.test(document.getElementById("rtlStatus").textContent), null, { timeout: 10000 });
  await page.waitForFunction(() => /Connected: R828D/.test(document.getElementById("rtlStatus").textContent), null, { timeout: 15000 });
  assert.equal(await page.evaluate(() => sdr.running), true);

  // Settings shows what rtl_tcp is doing
  await page.click("#optBtn");
  await page.waitForFunction(() => /rtl_tcp is running/.test(document.getElementById("optRtlProc").textContent));
  assert.match(await page.textContent("#optRtlProc"), /Blog V4/);
  await page.click("#optRtlKill");
  await page.waitForFunction(() => /rtl_tcp stopped/.test(document.getElementById("optRtlMsg").textContent));
  await page.keyboard.press("Escape");
  await page.click("#lsStop");
  assert.deepEqual(errors.filter((e) => !/request failed: .*\/api\/sdr\/stream|status of 502/.test(e)), []);
});

/* Screenshots for the README and release page: SHOTS_DIR=docs/images npm run test:browser -- --test-name-pattern=screenshots */
test("screenshots for the README", { skip: (!process.env.SHOTS_DIR && "set SHOTS_DIR to take them") || skip, timeout: 120000 }, async (t) => {
  const dir = process.env.SHOTS_DIR;
  require("fs").mkdirSync(dir, { recursive: true });
  const shot = (p, name, opts = {}) => p.screenshot({ path: require("path").join(dir, name), ...opts });

  // 1. The main page
  const { page } = await openPage(t);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  await new Promise((r) => setTimeout(r, 800));
  await shot(page, "overview.png");

  // 2. Live band scope from the RTL-SDR
  const fake = await startStreamingRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  await page.evaluate((port) => { sdrSet("addr", `127.0.0.1:${port}`); selectBand("20"); }, fake.port);
  await page.click('#scopeSpan button[data-s="full"]');
  await page.click("#scopeLiveGo");
  await page.waitForFunction(() => scope && scope.live && liveScope.rows >= 235, null, { timeout: 45000 });
  // Show the usual rtl_tcp address rather than the test's random port
  const tidy = () => page.evaluate(() => { for (const id of ["rtlAddr", "optRtlAddr"]) if (document.getElementById(id)) document.getElementById(id).value = "127.0.0.1:1234";
    const st = document.getElementById("rtlStatus"); st.textContent = st.textContent.replace(/127\.0\.0\.1:\d+/, "127.0.0.1:1234"); });
  await tidy();
  const top = await page.locator("#scopeTitle").boundingBox();
  const note = await page.locator("#scopeNote").boundingBox();
  await page.screenshot({ path: require("path").join(dir, "live-scope.png"), clip: { x: top.x - 8, y: top.y - 8, width: note.width + 16, height: note.y + note.height - top.y + 16 } });
  // 3. Listen panel with the RTL-SDR waterfall
  await page.locator("#secListen").screenshot({ path: require("path").join(dir, "listen-rtl-sdr.png") });
  // 4. Settings: RTL-SDR receiver and About this build
  await page.click("#optBtn");
  await tidy();
  await page.locator("#optRtlDongle").scrollIntoViewIfNeeded();
  await new Promise((r) => setTimeout(r, 300));
  await shot(page, "settings-rtl-sdr.png");
  await page.keyboard.press("Escape");
  await page.click("#lsStop");

  // 5. FT4 decoder and its results window
  const ftx = await startFtxRtlTcp({ text: "CQ M3VRV IO93", mode: "FT4", audioHz: 1200 });
  t.after(() => { for (const s of ftx.state.sockets) s.destroy(); ftx.server.close(); });
  await page.selectOption("#dcMode", "FT4");
  await page.selectOption("#dcSrc", "rtl");
  await page.selectOption("#lsBand", "20");
  await page.click("#dcTune");
  await page.fill("#rtlAddr", `127.0.0.1:${ftx.port}`);
  await page.press("#rtlAddr", "Enter");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected: R828D/.test(document.getElementById("rtlStatus").textContent));
  await page.click("#dcStart");
  const popupP = page.waitForEvent("popup");
  await page.click("#dcWindow");
  const popup = await popupP;
  await popup.setViewportSize({ width: 900, height: 230 });
  await page.waitForFunction(() => dc.rows.length >= 2, null, { timeout: 40000 });
  await new Promise((r) => setTimeout(r, 800));
  await page.evaluate(() => { const st = document.getElementById("rtlStatus"); st.textContent = st.textContent.replace(/127\.0\.0\.1:\d+/, "127.0.0.1:1234"); });
  await page.locator("#secDecode").screenshot({ path: require("path").join(dir, "ft4-decoder.png") });
  await shot(popup, "decode-results.png");
  await page.click("#dcStart");
  await page.click("#lsStop");

  // 6. Parks and summits, wanted alerts and the logbook
  await page.waitForFunction(() => xota.spots.length === 2);
  await page.fill("#wnCalls", "N0 VP8LP");
  await page.fill("#wnGrids", "PM95 QF");
  await page.dispatchEvent("#wnCalls", "change");
  await page.check("#wnNew");
  await page.evaluate(() => {
    tuneTo(14074, "usb", { quiet: true });
    dc.rows = [{ utc: "120015", cycle: 1, mode: "FT8", snr: -14, dt: 0.2, freq: 1730, text: "CQ JA1ZZZ PM95" }, ...dc.rows];
    checkWanted();
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, "");
    log.qsos = [
      { id: "a", call: "GW0SUM", date: today, time: "1015", kHz: 10118, band: "30m", mode: "CW", rstS: "599", rstR: "579", grid: "", name: "Gwyn", qth: "", ref: "GW/NW-001", note: "Summit to shack" },
      { id: "b", call: "G0ABC", date: today, time: "0942", kHz: 14244, band: "20m", mode: "SSB", rstS: "59", rstR: "57", grid: "IO93ah", name: "", qth: "Peak District National Park", ref: "GB-0123", note: "" },
      { id: "c", call: "JA1ZZZ", date: today, time: "0731", kHz: 21075.2, band: "15m", mode: "FT8", rstS: "-10", rstR: "-14", grid: "PM95", name: "", qth: "", ref: "", note: "" },
      { id: "d", call: "EA8XYZ", date: today, time: "0702", kHz: 28074.8, band: "10m", mode: "FT4", rstS: "-05", rstR: "+02", grid: "IL18", name: "", qth: "", ref: "", note: "" },
    ];
    saveLog(); renderLog(); renderXota();
    $("toast").classList.remove("on");
  });
  await page.locator("#secXota").screenshot({ path: require("path").join(dir, "pota.png") });
  await page.waitForFunction(() => sked.loaded);
  await page.clock.setFixedTime(new Date("2026-11-18T14:52:00Z"));
  await page.evaluate(() => { sked.soon = true; renderSked(); });
  await page.locator("#secSked").screenshot({ path: require("path").join(dir, "shortwave.png") });
  await page.locator("#secWanted").screenshot({ path: require("path").join(dir, "wanted.png") });
  await page.locator("#secLog").screenshot({ path: require("path").join(dir, "logbook.png") });

  // 7. WSPR decodes
  await page.selectOption("#dcMode", "WSPR");
  await page.evaluate(() => {
    dc.rows = [
      { utc: "121000", cycle: 2, mode: "WSPR", snr: -21, dt: 0.4, freq: 1462.3, text: "VK2XYZ QF56 30" },
      { utc: "121000", cycle: 2, mode: "WSPR", snr: -12, dt: 0.1, freq: 1531.8, text: "K1ABC FN42 37" },
      { utc: "121000", cycle: 2, mode: "WSPR", snr: -6, dt: -0.3, freq: 1590.1, text: "JA1ZZZ PM95 23" },
    ];
    dcSetStatus("WSPR: 3 decoded in the 12:10:00 cycle (2.1 s to decode).");
    renderDc();
  });
  await page.locator("#secDecode").screenshot({ path: require("path").join(dir, "wspr-decoder.png") });

  // 8. On a phone, dark mode
  const phone = await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "dark", isMobile: true, hasTouch: true })).newPage();
  t.after(() => phone.context().close());
  await phone.goto(base + "/");
  await phone.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await new Promise((r) => setTimeout(r, 800));
  await shot(phone, "phone.png");

  // 9. Your radio connected (a pretend FT-991A)
  const rp = await (await browser.newContext({ viewport: { width: 1280, height: 400 } })).newPage();
  t.after(() => rp.context().close());
  await rp.addInitScript(FAKE_FT991A.replace("__GRANTED__", "true").replace("hz: 7074000", "hz: 14074000"));
  await rp.goto(base + "/");
  await rp.waitForFunction(() => rig.connected && rig.hz === 14074000);
  await rp.locator("header").screenshot({ path: require("path").join(dir, "radio-connected.png") });
  await rp.evaluate(() => { window.__radio.sm = 150; document.getElementById("secPanel").scrollIntoView(); });
  await rp.waitForFunction(() => document.getElementById("pnS").textContent === "S9+10");
  await rp.waitForTimeout(800); // the needle settles
  await rp.evaluate(() => document.getElementById("toast").classList.remove("on"));
  await rp.evaluate(() => { for (let i = 0; i < 80; i++) { panel.lastRow = 0; drawPanelSpectrum(); } }); // fill the waterfall
  await rp.waitForTimeout(400);
  await rp.locator("#secPanel").screenshot({ path: require("path").join(dir, "radio-panel.png") });
});

test("radio panel: the waterfall fills under the spectrum, and Pop out puts the radio in its own window", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.evaluate(() => document.getElementById("secPanel").scrollIntoView());
  // From the spots, a waterfall row every two seconds
  await page.waitForFunction(() => panel.fall.length >= 2, null, { timeout: 8000 });
  assert.ok(await page.evaluate(() => panel.fall[0].levels.length > 50 && Math.abs((panel.fall[0].hi - panel.fall[0].lo) - panel.span / 1000) < 1e-9));
  // Clicking the waterfall tunes, like the spectrum
  await page.evaluate(() => tuneTo(14200, "usb", { quiet: true }));
  const wb = await page.locator("#pnWf").boundingBox();
  await page.mouse.click(wb.x + wb.width * 0.25, wb.y + wb.height / 2);
  await page.waitForFunction(() => Math.abs(listen.kHz - 14197.5) < 0.11);
  // Pop out
  assert.equal(await page.textContent("#pnPop"), "Pop out ⧉");
  const [win] = await Promise.all([page.waitForEvent("popup"), page.click("#pnPop")]);
  await win.waitForSelector("#secPanel #pnKnob");
  assert.equal(await page.$("#secPanel"), null, "moved out of the main window");
  assert.match(await page.textContent(".pophold"), /Radio panel is in its own window/);
  // It still works in its window: a band key tunes HamShack
  await win.click('#pnBands button[data-band="40"]');
  await page.waitForFunction(() => listen.kHz === 7100);
  assert.equal(await win.textContent("#pnFreq"), "7.100.00");
  assert.equal(await win.textContent("#pnPop"), "Back in HamShack");
  // And comes back
  await win.click("#pnPop");
  await page.waitForSelector("#secPanel #pnKnob");
  assert.equal(await page.textContent("#pnPop"), "Pop out ⧉");
  // Closing its window brings it back too, with the key's label right
  const [win2] = await Promise.all([page.waitForEvent("popup"), page.click("#pnPop")]);
  await win2.waitForSelector("#secPanel #pnKnob");
  await win2.close();
  await page.waitForSelector("#secPanel #pnKnob");
  assert.equal(await page.textContent("#pnPop"), "Pop out ⧉");
  assert.deepEqual(errors, []);
});

test("radio panel with an FT-991A: its mode name, a live S-meter, and the knob tunes the radio", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_FT991A.replace("__GRANTED__", "true"));
  await page.reload();
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000);
  await page.evaluate(() => document.getElementById("secPanel").scrollIntoView());
  await page.waitForFunction(() => document.getElementById("pnSrc").textContent === "FT-991A");
  assert.equal(await page.textContent("#pnMode"), "DATA-USB", "the radio's own name for the mode");
  // The S-meter: asked for while the panel is on screen. 150 on the FT-991A's 0-255 scale is S9+10.
  await page.evaluate(() => { window.__radio.sm = 150; });
  await page.waitForFunction(() => document.getElementById("pnS").textContent === "S9+10");
  assert.ok(await page.evaluate(() => window.__radio.sent.includes("SM0")));
  await page.evaluate(() => { window.__radio.sm = 46; }); // S3 (52 would round to S4)
  await page.waitForFunction(() => document.getElementById("pnS").textContent === "S3");
  assert.equal(await page.evaluate(() => [yaesuMeterDb(0), yaesuMeterDb(130), yaesuMeterDb(255), icomMeterDb(120), sUnits(-12), sUnits(20)].join()), "-54,0,60,0,S7,S9+20");
  // Turning the knob quickly: the radio ends up where the knob stopped, without a flood of commands
  await page.focus("#pnKnob");
  const before = await page.evaluate(() => window.__radio.sent.filter((c) => /^FA\d{9}$/.test(c)).length);
  for (let i = 0; i < 20; i++) await page.keyboard.press("ArrowUp");
  await page.waitForFunction(() => window.__radio.hz === 7094000);
  const sent = await page.evaluate((n) => window.__radio.sent.filter((c) => /^FA\d{9}$/.test(c)).length - n, before);
  assert.ok(sent < 20, `${sent} tuning commands for 20 steps`);
  // A band key tunes the radio too
  await page.click('#pnBands button[data-band="20"]');
  await page.waitForFunction(() => window.__radio.hz === 14200000 && window.__radio.mode === "2");
  assert.equal(await page.textContent("#pnNote"), "");
  // Disconnected: the needle rests and the reading goes
  await page.click("#rigBtn");
  await page.waitForFunction(() => !rig.connected && document.getElementById("pnS").textContent === "" && document.getElementById("pnSrc").textContent === "Not connected");
  assert.deepEqual(errors, []);
});

test("radio panel receive controls with an FT-991A: read back, changed from HamShack and from the radio", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_FT991A.replace("__GRANTED__", "true"));
  await page.reload();
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000);
  await page.waitForSelector("#pnRx:not([hidden])");
  // Read back from the radio when it connects
  await page.waitForFunction(() => document.getElementById("pnRx_afv").textContent === "100");
  assert.equal(await page.textContent("#pnRx_rfv"), "255");
  assert.equal(await page.textContent("#pnRx_agc"), "AGC · SLOW");
  assert.equal(await page.textContent("#pnRx_pre"), "AMP1");
  assert.equal(await page.getAttribute("#pnRx_nr", "aria-pressed"), "true");
  assert.equal(await page.getAttribute("#pnRx_att", "aria-pressed"), "false");
  // Changed here: AGC steps on to AUTO, the preamp to AMP2, NB and auto notch on, DNR off, AF gain to 180
  await page.click("#pnRx_agc");
  await page.click("#pnRx_pre");
  await page.click("#pnRx_nb");
  await page.click("#pnRx_an");
  await page.click("#pnRx_nr");
  await page.fill("#pnRx_af", "180");
  await page.waitForFunction(() => { const r = window.__radio.rx; return r.GT0 === "4" && r.PA0 === "2" && r.NB0 === "1" && r.BC0 === "1" && r.NR0 === "0" && r.AG0 === "180"; });
  assert.equal(await page.textContent("#pnRx_agc"), "AGC · AUTO");
  assert.equal(await page.textContent("#pnRx_afv"), "180");
  // Changed on the radio (its knobs): HamShack follows within a few seconds; AUTO-MID still shows AUTO
  await page.evaluate(() => { Object.assign(window.__radio.rx, { RG0: "120", RA0: "1", GT0: "5" }); });
  await page.waitForFunction(() => document.getElementById("pnRx_rfv").textContent === "120", null, { timeout: 9000 });
  assert.equal(await page.getAttribute("#pnRx_att", "aria-pressed"), "true");
  assert.equal(await page.textContent("#pnRx_agc"), "AGC · AUTO");
  // Nothing here sends transmit or power commands
  const sent = await page.evaluate(() => window.__radio.sent);
  assert.ok(!sent.some((c) => /^(TX|PC|MX|VX|AC)/.test(c)), "no transmit-side commands");
  if (process.env.SHOT) { await page.evaluate(() => document.getElementById("secPanel").scrollIntoView()); await (await page.$("#secPanel")).screenshot({ path: process.env.SHOT }); }
  // Disconnected: the controls go
  await page.click("#rigBtn");
  await page.waitForSelector("#pnRx[hidden]", { state: "attached" });
  assert.deepEqual(errors, []);
});

test("radio panel receive controls with an IC-7300 over CI-V", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ICOM.replace("__ADDR__", "94"));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "icom");
  await page.click("#optRigConnect");
  await page.waitForFunction(() => rig.connected && rig.hz === 14074000);
  await page.keyboard.press("Escape");
  await page.waitForSelector("#pnRx:not([hidden])");
  await page.waitForFunction(() => document.getElementById("pnRx_afv").textContent === "128");
  assert.equal(await page.textContent("#pnRx_agc"), "AGC · MID");
  assert.equal(await page.textContent("#pnRx_pre"), "P.AMP1");
  assert.equal(await page.getAttribute("#pnRx_an", "aria-pressed"), "true");
  await page.click("#pnRx_att");
  await page.click("#pnRx_agc");
  await page.fill("#pnRx_rf", "200");
  await page.waitForFunction(() => { const r = window.__radio.rx; return r.att === 0x20 && r.agc === 3 && r.rf === 200; });
  assert.equal(await page.textContent("#pnRx_agc"), "AGC · SLOW");
  await page.evaluate(() => { window.__radio.rx.af = 40; window.__radio.rx.nb = 1; });
  await page.waitForFunction(() => document.getElementById("pnRx_afv").textContent === "40", null, { timeout: 9000 });
  assert.equal(await page.getAttribute("#pnRx_nb", "aria-pressed"), "true");
  assert.deepEqual(errors, []);
});

/* A pretend FT-991A on a pretend COM port, through Web Serial, for the radio control tests. */
const FAKE_FT991A = `(() => {
  const radio = window.__radio = { hz: 7074000, mode: "C", sm: 0, sent: [], opened: null, granted: ${"__GRANTED__"},
    rx: { AG0: "100", RG0: "255", GT0: "3", PA0: "1", RA0: "0", NB0: "0", NR0: "1", BC0: "0" } };
  let push = null;
  const answer = (s) => push && push(new TextEncoder().encode(s));
  let pending = "";
  const port = {
    readable: null, writable: null,
    async open(opts) {
      radio.opened = opts;
      this.readable = new ReadableStream({ start(c) { push = (b) => { try { c.enqueue(b); } catch { /* the port was closed: a real radio's words go nowhere too */ } }; } });
      this.writable = new WritableStream({ write(chunk) {
        pending += new TextDecoder().decode(chunk);
        let i;
        while ((i = pending.indexOf(";")) >= 0) {
          const cmd = pending.slice(0, i); pending = pending.slice(i + 1);
          radio.sent.push(cmd);
          if (cmd === "ID") answer("ID0670;");
          else if (cmd === "FA") answer("FA" + String(radio.hz).padStart(9, "0") + ";");
          else if (cmd === "MD0") answer("MD0" + radio.mode + ";");
          else if (cmd === "SM0") answer("SM0" + String(radio.sm).padStart(3, "0") + ";");
          else if (/^FA\\d{9}$/.test(cmd)) radio.hz = Number(cmd.slice(2));
          else if (/^MD0[0-9A-E]$/.test(cmd)) radio.mode = cmd[3];
          else if (/^(AG0|RG0|GT0|PA0|RA0|NB0|NR0|BC0)\\d*$/.test(cmd)) {
            const k = cmd.slice(0, 3), v = cmd.slice(3);
            if (v) radio.rx[k] = v; else answer(k + radio.rx[k] + ";");
          }
          else answer("?;");
        }
      } });
    },
    async close() { this.readable = null; this.writable = null; },
  };
  radio.port = port;
  Object.defineProperty(navigator, "serial", { value: {
    async getPorts() { return radio.granted ? [port] : []; },
    async requestPort() { radio.granted = true; return port; },
    addEventListener() {},
  } });
})();`;

test("Help: the button opens the guide; it follows the colours and fits a phone", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  const [help] = await Promise.all([page.waitForEvent("popup"), page.click("#helpBtn")]);
  await help.waitForLoadState("load");
  assert.equal(await help.title(), "Help · HamShack by M0GLP & M3VRV");
  assert.ok((await help.$$("section.panel")).length >= 15);
  // The pictures load
  const broken = await help.evaluate(async () => {
    const imgs = [...document.images];
    await Promise.all(imgs.map((i) => (i.loading = "eager", i.decode().catch(() => {}))));
    return imgs.filter((i) => !i.naturalWidth).map((i) => i.src);
  });
  assert.deepEqual(broken, []);
  // A link in the contents goes to its section
  await help.click('a[href="#rtlsdr"]');
  assert.equal(await help.evaluate(() => location.hash), "#rtlsdr");
  // Settings > Radio control links to it too
  assert.equal(await page.getAttribute('a[href="/help#radio"]', "target"), "bandwatch-help");
  await help.close();
  // Dark colours carried over, and nothing too wide on a phone
  await page.evaluate(() => localStorage.setItem("bw-display", JSON.stringify({ theme: "dark" })));
  const phone = await page.context().newPage();
  await phone.setViewportSize({ width: 380, height: 800 });
  await phone.goto(page.url().replace(/\/(\?.*)?$/, "") + "/help");
  assert.equal(await phone.evaluate(() => document.documentElement.dataset.theme), "dark");
  assert.deepEqual(await phone.evaluate(() => [...document.querySelectorAll("body *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.tagName + "." + e.className).slice(0, 5)), []);
  await phone.close();
  assert.deepEqual(errors, []);
});

test("radio panel: band and mode keys, the knob, typing a frequency, the band stack", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.evaluate(() => document.getElementById("secPanel").scrollIntoView());
  assert.equal(await page.textContent("#pnSrc"), "Not connected");
  // Band key: 40 m goes to 7.100 LSB the first time
  await page.click('#pnBands button[data-band="40"]');
  await page.waitForFunction(() => listen.kHz === 7100 && listen.mode === "lsb");
  assert.equal(await page.textContent("#pnFreq"), "7.100.00");
  assert.equal(await page.textContent("#pnMode"), "LSB");
  assert.equal(await page.getAttribute('#pnBands button[data-band="40"]', "aria-pressed"), "true");
  // The knob: arrow keys step by the tuning step (1 kHz), Page Up by ten
  await page.focus("#pnKnob");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.waitForFunction(() => listen.kHz === 7102);
  await page.keyboard.press("PageDown");
  await page.waitForFunction(() => listen.kHz === 7092);
  assert.equal(await page.getAttribute("#pnKnob", "aria-valuetext"), "7,092 kHz LSB");
  // Step 100 Hz, and the scroll wheel
  await page.selectOption("#pnStep", "0.1");
  assert.equal(await page.evaluate(() => listen.step), 0.1);
  await page.hover("#pnKnob");
  await page.mouse.wheel(0, -100);
  await page.waitForFunction(() => listen.kHz === 7092.1);
  // Dragging the knob round a quarter turn clockwise: 90° / 12° = 7 steps up
  const box = await page.locator("#pnKnob").boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2, R = box.width / 2 - 10;
  await page.mouse.move(cx, cy - R);
  await page.mouse.down();
  for (let i = 1; i <= 9; i++) { const a = -Math.PI / 2 + (i / 9) * (Math.PI / 2); await page.mouse.move(cx + R * Math.cos(a), cy + R * Math.sin(a)); }
  await page.mouse.up();
  await page.waitForFunction(() => Math.abs(listen.kHz - 7092.8) < 1e-6, null, { timeout: 3000 });
  // A mode key
  await page.click('#pnModes button[data-mode="cw"]');
  await page.waitForFunction(() => listen.mode === "cw");
  // Type a frequency: in MHz or kHz
  await page.click("#pnFreq");
  await page.fill("#pnEntry", "14.2");
  await page.press("#pnEntry", "Enter");
  await page.waitForFunction(() => listen.kHz === 14200);
  assert.equal(await page.isHidden("#pnEntry"), true);
  // Band stack: back on 40 m, the panel remembers 7.0928 CW
  await page.click('#pnBands button[data-band="40"]');
  await page.waitForFunction(() => Math.abs(listen.kHz - 7092.8) < 1e-6 && listen.mode === "cw");
  await page.click('#pnBands button[data-band="20"]');
  await page.waitForFunction(() => listen.kHz === 14200);
  // Clicking the spectrum tunes there: the right-hand edge is +5 kHz
  const sb = await page.locator("#pnSpec").boundingBox();
  await page.mouse.click(sb.x + sb.width * 0.75, sb.y + sb.height / 2);
  await page.waitForFunction(() => Math.abs(listen.kHz - 14202.5) < 0.11);
  // Remembered
  assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-panel"))).bands["40"]);
  assert.match(await page.textContent("#pnNote"), /your radio follows once it's connected/);
  assert.deepEqual(errors, []);
});

test("radio control: HamShack tunes a Yaesu FT-991A over USB, and follows its dial", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_FT991A.replace("__GRANTED__", "false"));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  assert.equal(await page.textContent("#rigBtn"), "Connect radio");
  await page.click("#rigBtn");
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000);
  // 4800 baud, 8 data bits, 2 stop bits, no parity: the FT-991A's factory settings
  assert.deepEqual(await page.evaluate(() => window.__radio.opened), { baudRate: 4800, dataBits: 8, stopBits: 2, parity: "none", flowControl: "none" });
  await page.waitForFunction(() => /Radio: 7\.074\.000 DATA-USB/.test(document.getElementById("rigBtn").textContent));
  // HamShack followed the radio's frequency
  await page.waitForFunction(() => listen.kHz === 7074 && listen.mode === "usb");

  // Clicking in HamShack tunes the radio: SSB on 20 m...
  await page.evaluate(() => tuneTo(14200, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 14200000 && window.__radio.mode === "2");
  assert.ok(await page.evaluate(() => window.__radio.sent.includes("FA014200000") && window.__radio.sent.includes("MD02")));
  // ...FT8 goes in DATA-USB, CW in CW, AM on AM
  await page.evaluate(() => tuneTo(21074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 21074000 && window.__radio.mode === "C");
  await page.evaluate(() => tuneTo(10116, "cw", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 10116000 && window.__radio.mode === "3");
  await page.evaluate(() => tuneTo(3730.5, "lsb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 3730500 && window.__radio.mode === "1");

  // Turning the radio's dial moves HamShack (after a moment, so our own tuning isn't undone)
  await new Promise((r) => setTimeout(r, 1600));
  await page.evaluate(() => { window.__radio.hz = 28074000; window.__radio.mode = "C"; });
  await page.waitForFunction(() => listen.kHz === 28074 && listen.band === "10", null, { timeout: 5000 });

  // Settings: baud rate (1 stop bit above 4800), and switching tuning off
  await page.click("#optBtn");
  await page.uncheck("#optRigFollow");
  await page.selectOption("#optRigBaud", "38400");
  await page.waitForFunction(() => rig.connected && window.__radio.opened.baudRate === 38400);
  assert.equal(await page.evaluate(() => window.__radio.opened.stopBits), 1);
  await page.keyboard.press("Escape");
  await page.evaluate(() => tuneTo(18100, "usb", { quiet: true }));
  await new Promise((r) => setTimeout(r, 300));
  assert.notEqual(await page.evaluate(() => window.__radio.hz), 18100000, "doesn't tune the radio when switched off");
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-rig"))), { kind: "yaesu", baud: 38400, civ: "94", follow: false, read: true, dataMode: true, autoConnect: true });

  // Disconnect; next time it reconnects by itself to the port chosen before
  await page.click("#rigBtn");
  await page.waitForFunction(() => !rig.connected && document.getElementById("rigBtn").textContent === "Connect radio");
  assert.deepEqual(errors, []);
});

/* A pretend Kenwood TS-590SG: FA with 11 digits, MD, DA (data mode), ID. */
const FAKE_KENWOOD = `(() => {
  const radio = window.__radio = { hz: 7074000, mode: "2", data: "1", sent: [], opened: null };
  let push = null;
  const answer = (s) => push && push(new TextEncoder().encode(s));
  let pending = "";
  const port = {
    readable: null, writable: null,
    async open(opts) {
      radio.opened = opts;
      this.readable = new ReadableStream({ start(c) { push = (b) => { try { c.enqueue(b); } catch { /* the port was closed: a real radio's words go nowhere too */ } }; } });
      this.writable = new WritableStream({ write(chunk) {
        pending += new TextDecoder().decode(chunk);
        let i;
        while ((i = pending.indexOf(";")) >= 0) {
          const cmd = pending.slice(0, i); pending = pending.slice(i + 1);
          radio.sent.push(cmd);
          if (cmd === "ID") answer("ID023;");
          else if (cmd === "FA") answer("FA" + String(radio.hz).padStart(11, "0") + ";");
          else if (cmd === "MD") answer("MD" + radio.mode + ";");
          else if (cmd === "DA") answer("DA" + radio.data + ";");
          else if (/^FA\\d{11}$/.test(cmd)) radio.hz = Number(cmd.slice(2));
          else if (/^MD\\d$/.test(cmd)) radio.mode = cmd[2];
          else if (/^DA[01]$/.test(cmd)) radio.data = cmd[2];
          else answer("?;");
        }
      } });
    },
    async close() { this.readable = null; this.writable = null; },
  };
  Object.defineProperty(navigator, "serial", { value: {
    async getPorts() { return []; },
    async requestPort() { return port; },
    addEventListener() {},
  } });
})();`;

/* A pretend Icom IC-7300 at CI-V address __ADDR__: binary CI-V frames, echoes our own frames like a real CI-V bus. */
const FAKE_ICOM = `(() => {
  const ADDR = 0x__ADDR__;
  const radio = window.__radio = { hz: 14074000, mode: 1, data: 1, frames: [], opened: null,
    rx: { af: 128, rf: 255, agc: 2, pre: 1, att: 0, nb: 0, nr: 0, an: 1 } };
  const lvl = (n) => { const s = String(n).padStart(4, "0"); return [(+s[0] << 4) | +s[1], (+s[2] << 4) | +s[3]]; };
  const unlvl = (a, b) => ((a >> 4) * 10 + (a & 15)) * 100 + (b >> 4) * 10 + (b & 15);
  const SUB16 = { 0x12: "agc", 0x02: "pre", 0x22: "nb", 0x40: "nr", 0x41: "an" };
  let push = null;
  const send = (bytes) => push && push(Uint8Array.from(bytes));
  const bcd = (hz) => { const o = []; for (let i = 0; i < 5; i++) o.push((Math.floor(hz / 10 ** (2 * i + 1)) % 10) << 4 | Math.floor(hz / 10 ** (2 * i)) % 10); return o; };
  const unbcd = (b) => { let hz = 0; for (let i = b.length - 1; i >= 0; i--) hz = hz * 100 + (b[i] >> 4) * 10 + (b[i] & 15); return hz; };
  const reply = (...body) => send([0xFE, 0xFE, 0xE0, ADDR, ...body, 0xFD]);
  radio.turnDial = (hz) => { radio.hz = hz; send([0xFE, 0xFE, 0x00, ADDR, 0x00, ...bcd(hz), 0xFD]); };
  let buf = [];
  const port = {
    readable: null, writable: null,
    async open(opts) {
      radio.opened = opts;
      this.readable = new ReadableStream({ start(c) { push = (b) => { try { c.enqueue(b); } catch { /* the port was closed: a real radio's words go nowhere too */ } }; } });
      this.writable = new WritableStream({ write(chunk) {
        buf.push(...chunk);
        let end;
        while ((end = buf.indexOf(0xFD)) >= 0) {
          const f = buf.slice(0, end + 1); buf = buf.slice(end + 1);
          send(f); // the echo
          if (f[0] !== 0xFE || f[1] !== 0xFE || f[2] !== ADDR || f[3] !== 0xE0) continue; // not for this radio
          const body = f.slice(4, -1);
          radio.frames.push(body);
          const [cmd] = body;
          if (cmd === 0x03) reply(0x03, ...bcd(radio.hz));
          else if (cmd === 0x04) reply(0x04, radio.mode, 0x01);
          else if (cmd === 0x1A && body[1] === 0x06 && body.length === 2) reply(0x1A, 0x06, radio.data, radio.data);
          else if (cmd === 0x05) { radio.hz = unbcd(body.slice(1, 6)); reply(0xFB); }
          else if (cmd === 0x06) { radio.mode = body[1]; radio.data = 0; reply(0xFB); }
          else if (cmd === 0x1A && body[1] === 0x06) { radio.data = body[2]; reply(0xFB); }
          else if (cmd === 0x14 && (body[1] === 1 || body[1] === 2)) {
            const k = body[1] === 1 ? "af" : "rf";
            if (body.length === 2) reply(0x14, body[1], ...lvl(radio.rx[k])); else { radio.rx[k] = unlvl(body[2], body[3]); reply(0xFB); }
          }
          else if (cmd === 0x16 && SUB16[body[1]]) {
            const k = SUB16[body[1]];
            if (body.length === 2) reply(0x16, body[1], radio.rx[k]); else { radio.rx[k] = body[2]; reply(0xFB); }
          }
          else if (cmd === 0x11) { if (body.length === 1) reply(0x11, radio.rx.att); else { radio.rx.att = body[1]; reply(0xFB); } }
          else reply(0xFA);
        }
      } });
    },
    async close() { this.readable = null; this.writable = null; },
  };
  Object.defineProperty(navigator, "serial", { value: {
    async getPorts() { return []; },
    async requestPort() { return port; },
    addEventListener() {},
  } });
})();`;

test("radio control: Kenwood TS-590SG, frequency, mode and data mode", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_KENWOOD);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "kenwood");
  assert.equal(await page.inputValue("#optRigBaud"), "115200");
  assert.match(await page.textContent("#optRigBaudHint"), /TS-590SG/);
  assert.equal(await page.isVisible("#optRigCiv"), false, "no CI-V address for a Kenwood");
  await page.click("#optRigConnect");
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000 && rig.modeName === "DATA-USB");
  assert.deepEqual(await page.evaluate(() => window.__radio.opened), { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
  await page.waitForFunction(() => /TS-590SG/.test(document.getElementById("optRigMsg").textContent));
  await page.waitForFunction(() => listen.kHz === 7074 && listen.mode === "usb");
  await page.keyboard.press("Escape");
  // SSB: data off; FT8: data on; CW
  await page.evaluate(() => tuneTo(14200, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 14200000 && window.__radio.mode === "2" && window.__radio.data === "0");
  assert.ok(await page.evaluate(() => window.__radio.sent.includes("FA00014200000")));
  await page.evaluate(() => tuneTo(21074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 21074000 && window.__radio.data === "1");
  await page.evaluate(() => tuneTo(10116, "cw", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 10116000 && window.__radio.mode === "3");
  // Turning the dial
  await new Promise((r) => setTimeout(r, 1600));
  await page.evaluate(() => { window.__radio.hz = 3573000; window.__radio.mode = "2"; window.__radio.data = "1"; });
  await page.waitForFunction(() => listen.kHz === 3573 && /3\.573\.000 DATA-USB/.test(document.getElementById("rigBtn").textContent), null, { timeout: 5000 });
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-rig"))).kind, "kenwood");
  assert.deepEqual(errors, []);
});

test("radio control: Icom IC-7300 over CI-V: frequency, mode, data mode and its dial", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ICOM.replace("__ADDR__", "94"));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "icom");
  assert.equal(await page.isVisible("#optRigCiv"), true);
  assert.equal(await page.inputValue("#optRigCiv"), "94");
  await page.click("#optRigConnect");
  await page.waitForFunction(() => rig.connected && rig.hz === 14074000 && rig.modeName === "USB-D");
  assert.equal(await page.evaluate(() => window.__radio.opened.baudRate), 115200);
  await page.waitForFunction(() => /IC-7300/.test(document.getElementById("optRigMsg").textContent));
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => listen.kHz === 14074 && listen.mode === "usb");
  // SSB on 40 m: frequency, USB, data off. FT8 on 15 m: data on. AM on 80 m.
  await page.evaluate(() => tuneTo(7150.5, "lsb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 7150500 && window.__radio.mode === 0 && window.__radio.data === 0);
  await page.evaluate(() => tuneTo(21074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 21074000 && window.__radio.mode === 1 && window.__radio.data === 1);
  await page.evaluate(() => tuneTo(3800, "am", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 3800000 && window.__radio.mode === 2);
  // The radio's own transceive message when its dial turns
  await new Promise((r) => setTimeout(r, 1600));
  await page.evaluate(() => window.__radio.turnDial(28074000));
  await page.waitForFunction(() => listen.kHz === 28074, null, { timeout: 5000 });
  // A frequency in the GHz digit range encodes correctly
  assert.deepEqual(await page.evaluate(() => civFreqBytes(1296200000)), [0x00, 0x00, 0x20, 0x96, 0x12]);
  assert.equal(await page.evaluate(() => civFreqHz([0x00, 0x00, 0x20, 0x96, 0x12])), 1296200000);
  assert.deepEqual(errors, []);
});

test("radio control: an Icom on another CI-V address is found from its transceive messages", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ICOM.replace("__ADDR__", "A4"));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "icom"); // still set to the IC-7300's 94h
  await page.click("#optRigConnect");
  await page.waitForFunction(() => rig.connected);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await page.evaluate(() => rig.hz), 0, "the radio ignores frames for 94h");
  await page.evaluate(() => window.__radio.turnDial(7074000));
  await page.waitForFunction(() => rig.civ === "A4" && rig.hz === 7074000);
  await page.waitForFunction(() => /IC-705/.test(document.getElementById("optRigMsg").textContent));
  assert.equal(await page.inputValue("#optRigCiv"), "A4");
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-rig"))).civ, "A4");
  // From now on the polls go to A4 and the radio answers
  await page.evaluate(() => { window.__radio.hz = 10136000; });
  await page.waitForFunction(() => rig.hz === 10136000, null, { timeout: 5000 });
  assert.deepEqual(errors, []);
});

test("radio control: reconnects by itself, and explains when the browser can't do it", { skip }, async (t) => {
  const { page } = await openPage(t);
  await page.addInitScript(FAKE_FT991A.replace("__GRANTED__", "true"));
  await page.reload();
  await page.waitForFunction(() => rig.connected, null, { timeout: 5000 });
  // A browser without Web Serial (Firefox, Safari, phones)
  const { page: p2 } = await openPage(t);
  await p2.click("#optBtn");
  assert.equal(await p2.evaluate(() => "serial" in navigator), true, "headless Chrome has Web Serial");
  await p2.evaluate(() => Object.defineProperty(navigator, "serial", { value: undefined, configurable: true }));
  await p2.evaluate(() => rigConnect(true));
  assert.match(await p2.textContent("#optRigMsg"), /needs Chrome or Edge/);
});

test("shortwave stations on air: from the EiBi schedule, filtered, click to tune in AM", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => sked.loaded);
  // A Wednesday at 14:45 UTC
  await page.clock.setFixedTime(new Date("2026-11-18T14:45:00Z"));
  await page.evaluate(() => renderSked());
  const rows = () => page.$$eval("#skList .skrow", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
  const r = await rows();
  assert.deepEqual(r.map((x) => x.split(" kHz")[0]), ["5,845", "5,975"], "BBC in Korean and Dari; not the 639 kHz one that ended at 14:30");
  assert.match(r[0], /^5,845 kHz BBC Korean 1430–1500 UTC · Mo-Fr United Kingdom · to FE$/);
  assert.match(r[1], /^5,975 kHz BBC Dari 1400–1500 UTC United Kingdom · to AFG$/);
  assert.match(await page.textContent("#skNote"), /^2 on the air now\. Click a frequency to tune there \(AM\)\. Schedule: EiBi, eibispace\.de\.$/);
  assert.match(await page.textContent("#skSeason"), /^EiBi schedule, (winter|summer) season [AB]\d\d$/);
  // Starting within the hour: Radio Romania at 15:00, BBC Korean again at 15:30 (not yet: 45 min away is within the hour)
  await page.check("#skSoon");
  const soon = await rows();
  assert.ok(soon.some((x) => /^5,955 kHz Radio Romania Int\. in 15 min Italian/.test(x)), soon.join("\n"));
  assert.ok(soon.some((x) => /^5,845 kHz BBC in 45 min Korean 1530–1600/.test(x)));
  await page.uncheck("#skSoon");
  // Language filter: only the languages on the air now, with counts
  assert.deepEqual(await page.$$eval("#skLang option", (o) => o.map((x) => x.textContent)), ["All languages", "Dari (1)", "Korean (1)"]);
  await page.selectOption("#skLang", "DR");
  assert.deepEqual((await rows()).map((x) => x.split(" kHz")[0]), ["5,975"]);
  await page.selectOption("#skLang", "all");
  // Search
  await page.fill("#skFind", "korean");
  await page.waitForFunction(() => document.querySelectorAll("#skList .skrow").length === 1);
  await page.fill("#skFind", "");
  await page.waitForFunction(() => document.querySelectorAll("#skList .skrow").length === 2);
  // Band filter: medium wave at 22:00 on a Wednesday has the irregular Hungarian station
  await page.clock.setFixedTime(new Date("2026-11-18T22:00:00Z"));
  await page.selectOption("#skBand", "mw");
  assert.match((await rows())[0], /^873 kHz Nemzetiségi Rádió irregular German 2100–2300 UTC · irr Hungary/);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-sked"))), { band: "mw", lang: "all", soon: false, util: false });
  // Click to tune: AM on 873 kHz
  await page.click("#skList .sktune");
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "873 am");
  assert.deepEqual(errors, []);
});

test("parks on the air: POTA activators listed, filtered, on the map and scope, click to tune", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => document.querySelectorAll("#xtList .xtrow").length === 2);
  const rows = await page.$$eval("#xtList .xtrow", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
  assert.match(rows[0], /POTA G0ABC 14,244 kHz SSB GB-0123 Log Peak District National Park · GB-ENG · \d[\d,]* km 3 min ago · 59 in IO93/);
  assert.match(rows[1], /POTA N0POTA 7,074 kHz FT8 US-0001/);
  assert.match(await page.textContent("#xtNote"), /2 of 2 activators\. Updated every two minutes/);
  assert.equal(await page.getAttribute("#xtList .xtref a", "href"), "https://pota.app/#/park/GB-0123");
  assert.doesNotMatch(await page.textContent("#secXota"), /SOTA/);

  // Filters: 40 m data
  await page.selectOption("#xtBand", "40");
  await page.selectOption("#xtMode", "data");
  assert.deepEqual(await page.$$eval("#xtList .xtcall", (els) => els.map((e) => e.textContent)), ["N0POTA"]);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-xota"))), { band: "40", mode: "data", alerts: false, onMap: true });

  // On the map for the selected band (40 m)
  await page.evaluate(() => selectBand("40"));
  await page.waitForFunction(() => spotmap.items.filter((i) => i.kind === "mark" && /^N0POTA at US-0001/.test(i.tip)).length === 1);
  await page.click('#mapView button[data-v="bowl"]');
  await page.waitForFunction(() => document.querySelectorAll("#map .xtmark.pota").length === 1);
  await page.click('#mapView button[data-v="map"]');

  // Click to tune: FT8 in USB on 7074 kHz; SSB on 20 m in USB
  await page.click("#xtList .xttune");
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "7074 usb");
  await page.selectOption("#xtBand", "all");
  await page.selectOption("#xtMode", "all");
  await page.click('#xtList .xttune >> text="14,244 kHz SSB"');
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "14244 usb");

  // Alerts for activators that appear later
  await page.check("#xtAlerts");
  feed.pota = () => [...XOTA.potaRows(), { activator: "F0NEW", frequency: "14062", mode: "CW", reference: "FR-0042", parkName: "Parc", spotTime: new Date().toISOString().slice(0, 19) }];
  await page.evaluate(() => fetch("/api/test/advance?ms=300000", { method: "POST" }));
  await page.evaluate(() => refreshXota());
  await page.waitForFunction(() => /New POTA activator/.test(document.body.innerText) && /F0NEW at FR-0042/.test(document.body.innerText));
  // The CW activator tunes in CW
  await page.click('#xtList .xttune >> text="14,062 kHz CW"');
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "14062 cw");
  feed.pota = null;
  assert.deepEqual(errors, []);
});

test("parks on the air: says so when the feed is down", { skip }, async (t) => {
  const { page } = await openPage(t, { potaDown: true });
  await page.waitForFunction(() => /Couldn't reach POTA/.test(document.getElementById("xtNote").textContent));
  assert.equal(await page.locator("#xtList .xtrow").count(), 0);
});

test("DX cluster: HamQTH spots listed once each, filtered, click to tune and log, credit shown", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => document.querySelectorAll("#dxList .dxrow").length === 3);
  const rows = await page.$$eval("#dxList .dxrow", (els) => els.map((e) => e.innerText.replace(/\s+/g, " ").trim()));
  assert.match(rows[0], /^A71EM 28,003\.6 kHz CW Qatar, Asia LoTW Log 2 min ago · spotted by W3LPL, DL1ABC · Heard in MD$/);
  assert.match(rows[1], /^VK9XX 14,195 kHz Phone Christmas Island, Oceania Log/);
  assert.match(rows[2], /^ZL2DX 7,074 kHz Data New Zealand, Oceania LoTW Log .*FT4 calling JA/);
  assert.match(await page.textContent("#dxNote"), /3 of 3 spots\. Updated every minute/);
  assert.match(await page.textContent("#secDxc .dxcredit"), /Data provided by HamQTH\.com/);
  assert.equal(await page.getAttribute("#secDxc .dxcredit a", "href"), "https://www.hamqth.com/");

  // Filters, remembered
  await page.selectOption("#dxCont", "OC");
  await page.selectOption("#dxMode", "ssb");
  assert.deepEqual(await page.$$eval("#dxList .dxcall a, #dxList .dxcall", (els) => [...new Set(els.map((e) => e.textContent.trim()))]), ["VK9XX"]);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-dxc"))), { band: "all", mode: "ssb", cont: "OC", onScope: true, newOnly: false });

  // Tune: phone on 20 m is upper sideband; data in USB; CW in CW
  await page.click("#dxList .dxtune");
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "14195 usb");
  await page.selectOption("#dxCont", "all");
  await page.selectOption("#dxMode", "all");
  await page.click('#dxList .dxtune >> text="28,003.6 kHz CW"');
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "28003.6 cw");

  // Log fills in the form: FT4 from the comment
  await page.click('#dxList .dxrow:has-text("ZL2DX") .dxlog');
  assert.equal(await page.inputValue("#lgCall"), "ZL2DX");
  assert.equal(await page.inputValue("#lgMode"), "FT4");
  assert.equal(await page.inputValue("#lgKHz"), "7074");
  assert.deepEqual(errors, []);
});

test("DX cluster: New country and New band marks from the logbook, and Only new for me", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => document.querySelectorAll("#dxList .dxrow").length === 3);
  // An empty logbook marks nothing (everything would be new), and says why when only new ones are asked for
  assert.equal(await page.locator("#dxList .dxnew").count(), 0);
  await page.check("#dxNew");
  assert.match(await page.textContent("#dxList"), /Your logbook is empty/);
  await page.uncheck("#dxNew");

  // Qatar worked on 15 m (so 10 m is a new band), New Zealand worked on 40 m (not new), Australia on 20 m
  // (Christmas Island, VK9X, still counts as a new country)
  await page.evaluate(() => {
    const q = (id, call, kHz, band) => ({ id, call, date: "20261201", time: "1200", kHz, band, mode: "SSB", rstS: "59", rstR: "59", grid: "", name: "", qth: "", ref: "", note: "" });
    log.qsos = [q("a", "A71BX", 21200, "15m"), { ...q("b", "ZL1AA", 7074, "40m"), mode: "FT4" }, q("c", "VK2ABC", 14200, "20m")];
    saveLog(); renderLog();
  });
  const marks = await page.$$eval("#dxList .dxrow", (els) => els.map((e) => {
    const m = e.querySelector(".dxnew");
    return `${e.querySelector(".dxcall a, .dxcall").textContent.trim().split(/\s/)[0]} ${m ? `${m.textContent}: ${m.title}` : "-"}`;
  }));
  assert.deepEqual(marks, [
    "A71EM New band: You've worked Qatar, but not on 10 m",
    "VK9XX New country: You haven't worked Christmas I. yet",
    "ZL2DX -",
  ]);

  // Only new for me: remembered, and works with the other filters
  await page.check("#dxNew");
  assert.deepEqual(await page.$$eval("#dxList .dxrow .dxtune", (els) => els.map((e) => e.textContent.trim())), ["28,003.6 kHz CW", "14,195 kHz Phone"]);
  assert.match(await page.textContent("#dxNote"), /^2 of 3 spots/);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-dxc"))).newOnly, true);
  await page.selectOption("#dxCont", "OC");
  assert.deepEqual(await page.$$eval("#dxList .dxrow .dxtune", (els) => els.map((e) => e.textContent.trim())), ["14,195 kHz Phone"]);

  // Logging the new country takes its mark away straight away
  await page.evaluate(() => {
    log.qsos.push({ id: "d", call: "VK9XX", date: "20261223", time: "0200", kHz: 14195, band: "20m", mode: "SSB", rstS: "59", rstR: "59", grid: "", name: "", qth: "", ref: "", note: "" });
    saveLog(); renderLog();
  });
  assert.match(await page.textContent("#dxList"), /Nothing new for you with these filters/);
  await page.uncheck("#dxNew");
  assert.equal(await page.locator('#dxList .dxrow:has-text("VK9XX") .dxnew').count(), 0);

  // New mode: New Zealand worked only in phone, and ZL2DX is on data. Not confirmed: Qatar worked on 10 m, and
  // a LoTW confirmation elsewhere in the log (so this person uses LoTW), but none for Qatar on 10 m.
  await page.evaluate(() => {
    log.qsos[1].mode = "SSB";
    log.qsos[0].lotwR = "20261202";
    log.qsos.push({ ...log.qsos[0], id: "e", call: "A71BB", kHz: 28010, band: "10m", mode: "CW", lotwR: undefined });
    saveLog(); renderLog();
  });
  await page.selectOption("#dxCont", "all");
  const marks2 = await page.$$eval("#dxList .dxrow .dxnew", (els) => els.map((m) => `${m.textContent}: ${m.title}`));
  assert.deepEqual(marks2, [
    "Not confirmed: You've worked Qatar on 10 m, but LoTW hasn't confirmed any of those contacts yet",
    "Not confirmed: You've worked Christmas I. on 20 m, but LoTW hasn't confirmed any of those contacts yet",
    "New mode: You've worked New Zealand, but never in a data mode (FT8, RTTY and so on)",
  ]);
  await page.check("#dxNew");
  assert.deepEqual(await page.$$eval("#dxList .dxrow .dxtune", (els) => els.map((e) => e.textContent.trim())), ["7,074 kHz Data"],
    "Only new for me keeps the new mode, not the one still to confirm");
  assert.deepEqual(errors, []);
});

test("DX cluster: says so when HamQTH can't be reached", { skip }, async (t) => {
  const { page } = await openPage(t, { hamqthDown: true });
  await page.waitForFunction(() => /Couldn't reach HamQTH's DX cluster/.test(document.getElementById("dxNote").textContent));
  assert.equal(await page.locator("#dxList .dxrow").count(), 0);
});

test("logbook: Send to QRZ checks the key, sends each contact once, and can send new ones as they're logged", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  await page.evaluate(() => {
    log.qsos = [
      { id: "a", call: "G4ABC", date: "20261117", time: "1015", kHz: 14200, band: "20m", mode: "SSB", rstS: "59", rstR: "57", grid: "IO93", name: "", qth: "", ref: "", note: "" },
      { id: "b", call: "G0DUPE", date: "20261117", time: "0942", kHz: 7074, band: "40m", mode: "FT8", rstS: "-10", rstR: "-12", grid: "", name: "", qth: "", ref: "", note: "" },
    ];
    saveLog(); renderLog();
  });
  // Without a key it opens the settings
  await page.click("#lgQrz");
  assert.match(await page.textContent("#lgMsg"), /Add your QRZ Logbook API key first/);
  assert.equal(await page.evaluate(() => $("qlBox").open), true);
  // A wrong key, then the right one
  await page.fill("#qlKey", "WXYZ-0000-0000-0000");
  await page.click("#qlCheck");
  await page.waitForFunction(() => /didn't accept that API key/.test($("qlMsg").textContent));
  await page.fill("#qlKey", "abcd-1234-ef56-7890");
  await page.click("#qlCheck");
  await page.waitForFunction(() => /QRZ accepted the key for the logbook M3VRV \(12 contacts in it\)/.test($("qlMsg").textContent));
  assert.equal(await page.textContent("#lgQrz"), "Send 2 to QRZ");
  // Send: one goes in, one was already there
  await page.click("#lgQrz");
  await page.waitForFunction(() => /Sent 1 contact to your QRZ logbook; 1 was already there\./.test($("lgMsg").textContent));
  const sent = feed.qrzLog.filter((x) => x.ACTION === "INSERT");
  assert.equal(sent.length, 2);
  assert.match(sent[0].ADIF, /^<CALL:5>G4ABC .*<STATION_CALLSIGN:5>M3VRV .*<EOR>$/);
  assert.equal(await page.locator("#lgRows .qrzsent").count(), 2);
  assert.equal(await page.textContent("#lgQrz"), "Send to QRZ");
  // Pressing it again sends nothing
  await page.click("#lgQrz");
  assert.match(await page.textContent("#lgMsg"), /already in your QRZ logbook/);
  assert.equal((feed.qrzLog.filter((x) => x.ACTION === "INSERT")).length, 2);
  // Send new contacts as they're logged; editing one doesn't send it again
  await page.check("#qlAuto");
  await page.fill("#lgCall", "JA1ZZZ");
  await page.fill("#lgKHz", "21074");
  await page.click("#lgSave");
  await page.waitForFunction(() => /Logged JA1ZZZ .* Sent to QRZ\./.test($("lgMsg").textContent));
  await page.evaluate(() => logEdit("a"));
  await page.fill("#lgName", "Ann");
  await page.click("#lgSave");
  await new Promise((r) => setTimeout(r, 300));
  assert.equal((feed.qrzLog.filter((x) => x.ACTION === "INSERT")).length, 3);
  assert.ok(await page.evaluate(() => log.qsos.find((q) => q.id === "a").qrz), "an edited contact stays marked as sent");
  // The key is kept in this browser and can be forgotten
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-qrzlog"))), { key: "ABCD-1234-EF56-7890", auto: true, book: "M3VRV" });
  await page.click("#qlForget");
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-qrzlog"))), { key: "", auto: false, book: "" });
  assert.deepEqual(errors, []);
});

test("logbook: upload helper saves new contacts for LoTW and Club Log, marks them sent, and reads a LoTW report", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  await page.evaluate(() => {
    log.qsos = [
      { id: "q1", call: "G4ABC", date: "20261201", time: "1200", kHz: 14074, band: "20m", mode: "FT8", rstS: "-10", rstR: "-07", grid: "IO93", name: "", qth: "", ref: "", note: "" },
      { id: "q2", call: "W1AW", date: "20261202", time: "2000", kHz: 14250, band: "20m", mode: "SSB", rstS: "59", rstR: "59", grid: "", name: "", qth: "", ref: "", note: "" },
    ];
    saveLog();
    renderLog();
  });
  await page.click("#ulBox summary");
  assert.match(await page.textContent("#ul-lotw-count"), /2 contacts not sent yet/);
  assert.match(await page.textContent("#ulSum"), /2 new for LoTW, 2 for Club Log/);
  assert.ok(await page.locator("#ul-lotw-steps").isHidden());

  // Save the new ones for LoTW: a file of 2, then the steps and the "mark as sent" button
  let dl = page.waitForEvent("download");
  await page.click("#ul-lotw-save");
  let file = await dl;
  assert.match(file.suggestedFilename(), /^hamshack-lotw-\d{8}-2\.adi$/);
  let adi = require("fs").readFileSync(await file.path(), "utf8");
  assert.equal((adi.match(/<EOR>/g) || []).length, 2);
  assert.ok(adi.indexOf("G4ABC") < adi.indexOf("W1AW"), "oldest first");
  assert.ok(await page.locator("#ul-lotw-steps").isVisible());
  assert.match(await page.textContent("#ul-lotw-steps"), /TQSL/);
  // A contact logged after saving isn't in that file, so isn't marked by it
  await page.evaluate(() => { log.qsos.unshift({ id: "q3", call: "JA1ABC", date: "20261203", time: "0830", kHz: 21140, band: "15m", mode: "FT4", rstS: "", rstR: "", grid: "PM95", name: "", qth: "", ref: "", note: "" }); saveLog(); renderLog(); });
  // "I've uploaded them" is kept over a reload
  await page.reload();
  await page.click("#ulBox summary");
  await page.click("#ul-lotw-done");
  assert.match(await page.textContent("#ulMsg"), /Marked 2 contacts as sent to LoTW/);
  assert.match(await page.textContent("#ul-lotw-count"), /1 contact not sent yet/);
  assert.ok(await page.locator("#ul-lotw-done").isHidden());
  assert.match(await page.textContent("#lgRows"), /LoTW/);
  assert.deepEqual(await page.evaluate(() => log.qsos.map((q) => Boolean(q.lotwS))), [false, true, true]);

  // Club Log is kept apart: all three go in its file
  dl = page.waitForEvent("download");
  await page.click("#ul-clublog-save");
  file = await dl;
  assert.match(file.suggestedFilename(), /^hamshack-clublog-\d{8}-3\.adi$/);
  await page.click("#ul-clublog-done");
  assert.match(await page.textContent("#ul-clublog-count"), /Everything has been sent/);
  await page.click("#ul-clublog-save");
  assert.match(await page.textContent("#ulMsg"), /Every contact has been sent to Club Log already/);

  // The full export keeps the marks, for a backup
  dl = page.waitForEvent("download");
  await page.click("#lgExport");
  adi = require("fs").readFileSync(await (await dl).path(), "utf8");
  assert.match(adi, /<CALL:5>G4ABC .*<LOTW_QSL_SENT:1>Y <LOTW_QSLSDATE:8>\d{8} <CLUBLOG_QSO_UPLOAD_STATUS:1>Y <CLUBLOG_QSO_UPLOAD_DATE:8>\d{8} <STATION_CALLSIGN:5>M3VRV/);

  // A LoTW report: G4ABC confirmed (6 minutes out), W1AW waiting, one not in the log
  const report = `ARRL Logbook of the World Status Report
<PROGRAMID:4>LoTW <APP_LoTW_NUMREC:1>3 <eoh>
<CALL:5>G4ABC <BAND:3>20M <MODE:3>FT8 <QSO_DATE:8>20261201 <TIME_ON:6>120600 <QSL_RCVD:1>Y <QSLRDATE:8>20261204 <eor>
<CALL:4>W1AW <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>20261202 <TIME_ON:6>200000 <QSL_RCVD:1>N <eor>
<CALL:5>K1ABC <BAND:3>40M <MODE:2>CW <QSO_DATE:8>20261101 <TIME_ON:6>100000 <QSL_RCVD:1>Y <eor>
`;
  await page.setInputFiles("#ulLotwReport", { name: "lotwreport.adi", mimeType: "text/plain", buffer: Buffer.from(report) });
  await page.waitForFunction(() => /LoTW report lotwreport.adi: 1 new confirmation \(G4ABC\), 1 in LoTW, waiting for the other station, 1 not in this log\./.test($("ulMsg").textContent));
  assert.match(await page.textContent("#lgRows"), /LoTW ✓/);
  assert.match(await page.textContent("#ul-lotw-count"), /1 confirmed on LoTW/);
  // Show: only the confirmed ones, only the ones waiting, then all again; the count says how many are confirmed
  assert.match(await page.textContent("#lgCount"), /3 contacts, .*1 confirmed on LoTW/);
  await page.selectOption("#lgShow", "lotwOk");
  assert.deepEqual(await page.$$eval("#lgRows [data-edit]", (b) => b.map((x) => x.dataset.edit)), ["q1"]);
  assert.match(await page.textContent("#lgCount"), /\(1 shown\)/);
  await page.selectOption("#lgShow", "lotwWait");
  assert.deepEqual(await page.$$eval("#lgRows [data-edit]", (b) => b.map((x) => x.dataset.edit)), ["q2"]);
  await page.selectOption("#lgShow", "lotwNo");
  assert.deepEqual(await page.$$eval("#lgRows [data-edit]", (b) => b.map((x) => x.dataset.edit)), ["q3"]);
  await page.fill("#lgSearch", "W1AW");
  assert.match(await page.textContent("#lgRows"), /No contacts match\./);
  await page.fill("#lgSearch", "");
  await page.selectOption("#lgShow", "clNo");
  assert.match(await page.textContent("#lgRows"), /No contacts in "Not sent to Club Log"\. Pick All contacts/);
  await page.selectOption("#lgShow", "all");
  assert.equal(await page.locator("#lgRows [data-edit]").count(), 3);
  // The same report through Import ADIF isn't added as contacts
  await page.setInputFiles("#lgImport", { name: "lotwreport.adi", mimeType: "text/plain", buffer: Buffer.from(report) });
  await page.waitForFunction(() => /no new confirmations, 1 confirmed before/.test($("lgMsg").textContent));
  assert.equal(await page.evaluate(() => log.qsos.length), 3);
  // Something else through Load LoTW report is explained
  await page.setInputFiles("#ulLotwReport", { name: "mylog.adi", mimeType: "text/plain", buffer: Buffer.from("<CALL:4>W1AW <eor>") });
  await page.waitForFunction(() => /doesn't look like a LoTW report/.test($("ulMsg").textContent));

  // Editing the callsign means it needs sending again; editing the name doesn't
  await page.evaluate(() => logEdit("q2"));
  await page.fill("#lgName", "Hiram");
  await page.click("#lgSave");
  assert.ok(await page.evaluate(() => Boolean(log.qsos.find((q) => q.id === "q2").lotwS)));
  await page.evaluate(() => logEdit("q2"));
  await page.fill("#lgCall", "W1AX");
  await page.click("#lgSave");
  assert.deepEqual(await page.evaluate(() => { const q = log.qsos.find((x) => x.id === "q2"); return [q.lotwS || "", q.clS || ""]; }), ["", ""]);

  // Start again (after a yes) forgets what went to Club Log
  page.once("dialog", (d) => d.accept());
  await page.click('[data-ulreset="clublog"]');
  assert.match(await page.textContent("#ul-clublog-count"), /3 contacts not sent yet/);
  assert.deepEqual(errors, []);
});

test("worked map: confirmed countries and squares, what's still to confirm, and the contacts behind a country", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForSelector("#bwmBody");
  assert.match(await page.textContent("#bwmBody"), /Your logbook is empty/);
  await page.evaluate(() => {
    const q = (id, call, band, mode, grid, more) => ({ id, call, date: "20261201", time: "1200", kHz: 14074, band, mode, rstS: "", rstR: "", grid, name: "", qth: "", ref: "", note: "", ...more });
    log.qsos = [q("1", "DL1ABC", "20m", "FT8", "JO62", { lotwS: "20261202" }), q("2", "DL2ABC", "40m", "CW", "JO31"),
      q("3", "JA1ABC", "15m", "FT4", "PM95", { lotwS: "20261202" }), q("4", "GM4ABC", "40m", "SSB", "")];
    saveLog(); renderLog(); BWRound2.renderWorked();
  });
  const stats = () => page.$$eval("#bwmStats > div", (d) => d.map((x) => [...x.children].map((c) => c.textContent).join(" ")));
  const countries = () => page.$$eval("#bwmCountries button", (b) => b.map((x) => x.textContent));
  assert.deepEqual(await stats(), ["4 Contacts 0 confirmed", "3 Countries 0 confirmed", "3 Grid squares 0 confirmed"]);
  assert.match(await page.textContent("#bwmBody"), /Nothing is confirmed yet\..*Load LoTW report/);

  // Loading a LoTW report turns up here by itself (the number of contacts hasn't changed)
  const report = `<PROGRAMID:4>LoTW <eoh>
<CALL:6>DL1ABC <BAND:3>20M <MODE:3>FT8 <QSO_DATE:8>20261201 <TIME_ON:6>120000 <QSL_RCVD:1>Y <QSLRDATE:8>20261204 <eor>`;
  await page.setInputFiles("#ulLotwReport", { name: "lotwreport.adi", mimeType: "text/plain", buffer: Buffer.from(report) });
  await page.waitForFunction(() => /1 confirmed/.test(document.getElementById("bwmStats").textContent));
  assert.deepEqual(await stats(), ["4 Contacts 1 confirmed", "3 Countries 1 confirmed", "3 Grid squares 1 confirmed"]);
  assert.deepEqual(await countries(), ["Germany 2 ✓", "Japan 1", "Scotland 1"]);
  assert.equal(await page.locator("#bwmBody .bwm-gridsq").count(), 3);
  assert.equal(await page.locator("#bwmBody .bwm-gridsq.ok").count(), 1);
  assert.doesNotMatch(await page.textContent("#bwmBody"), /Nothing is confirmed yet/);

  // Still to confirm, with the contacts behind a country; the keyboard stays where it was
  await page.click('[data-wk="show-need"]');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.wk), "show-need");
  assert.deepEqual(await countries(), ["Japan 1", "Scotland 1"]);
  assert.equal(await page.locator("#bwmBody .bwm-gridsq").count(), 2);
  await page.click('[data-wk="country-Japan"]');
  assert.equal(await page.getAttribute('[data-wk="country-Japan"]', "aria-expanded"), "true");
  assert.match(await page.textContent("#bwmDetail"), /Japan: 1 contact, none confirmed yet.*JA1ABC · 15m · FT4 · .*: sent to LoTW, waiting for them/);
  await page.click('[data-wk="country-Scotland"]');
  assert.match(await page.textContent("#bwmDetail"), /GM4ABC .*: not sent to LoTW yet/);
  await page.click('[data-wk="country-Scotland"]');
  assert.equal(await page.locator("#bwmDetail").count(), 0);

  // One band: Germany is confirmed on 20m, not on 40m
  await page.click('[data-wk="band-40m"]');
  assert.deepEqual(await countries(), ["Germany 1", "Scotland 1"]);
  await page.click('[data-wk="show-ok"]');
  assert.match(await page.textContent("#bwmBody"), /No confirmed countries on 40m yet/);
  await page.click('[data-wk="band-20m"]');
  assert.deepEqual(await countries(), ["Germany 1 ✓"]);
  await page.click('[data-wk="show-need"]');
  assert.match(await page.textContent("#bwmBody"), /Every country you've worked on 20m is confirmed/);
  assert.deepEqual(errors, []);
});

test("worked map: the country by band table, its filters, and the contacts behind a square", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForSelector("#bwmBody");
  await page.evaluate(() => {
    const q = (id, call, band, mode, more) => ({ id, call, date: "20261201", time: "1200", kHz: 14074, band, mode, rstS: "", rstR: "", grid: "", name: "", qth: "", ref: "", note: "", ...more });
    log.qsos = [q("1", "DL1ABC", "20m", "FT8", { lotwS: "20261202", lotwR: "20261204" }), q("2", "DL2ABC", "40m", "CW"), q("3", "DL3ABC", "40m", "SSB", { lotwS: "20261202" }),
      q("4", "JA1ABC", "15m", "FT4"), q("5", "W1AW", "160m", "CW", { lotwR: "20261205" })];
    saveLog(); renderLog(); BWRound2.renderWorked();
  });
  // Closed to start with
  assert.equal(await page.locator("#bwmTable").count(), 0);
  await page.click('[data-wk="table"]');
  assert.equal(await page.getAttribute('[data-wk="table"]', "aria-expanded"), "true");
  const rows = () => page.$$eval("#bwmTable tbody tr", (r) => r.map((x) => [...x.children].map((c) => c.textContent)));
  assert.deepEqual(await page.$$eval("#bwmTable thead th", (h) => h.map((x) => x.textContent)), ["Country", "160m", "40m", "20m", "15m"]);
  assert.deepEqual(await rows(), [["Germany", "", "2", "1 ✓", ""], ["Japan", "", "", "", "1"], ["United States", "1 ✓", "", "", ""]]);
  assert.deepEqual(await page.$$eval("#bwmTable tfoot tr", (r) => r.map((x) => [...x.children].map((c) => c.textContent))),
    [["Countries worked", "1", "1", "1", "1"], ["Countries confirmed", "1", "0", "1", "0"]]);

  // A square opens its own contacts, and the keyboard stays on it
  await page.click('[data-wk="cell-Germany-40m"]');
  assert.equal(await page.evaluate(() => document.activeElement.dataset.wk), "cell-Germany-40m");
  assert.equal(await page.getAttribute('[data-wk="cell-Germany-40m"]', "aria-label"), "Germany on 40m, 2 contacts, not confirmed yet");
  const detail = await page.textContent("#bwmCell");
  assert.match(detail, /Germany on 40m: 2 contacts, none confirmed yet/);
  assert.match(detail, /DL3ABC .*: sent to LoTW, waiting for them/);
  assert.doesNotMatch(detail, /DL1ABC/);

  // Germany is confirmed on 20m but still wanted on 40m, so it stays in the list
  await page.click('[data-wk="show-need"]');
  assert.deepEqual((await rows()).map((r) => r[0]), ["Germany", "Japan"]);
  await page.click('[data-wk="band-20m"]');
  assert.equal(await page.locator("#bwmTable").count(), 0);
  assert.equal(await page.locator("#bwmCell").count(), 0);

  // On a phone every band is there, and the page itself doesn't get wider
  await page.click('[data-wk="show-all"]');
  await page.click('[data-wk="band-all"]');
  await page.setViewportSize({ width: 360, height: 740 });
  assert.ok(await page.locator("#bwmTable thead th").nth(1).isVisible());
  assert.ok(await page.locator("#bwmTable tbody tr").nth(2).locator("button").isVisible());
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

  // A long table keeps its place when a square is pressed
  await page.evaluate(() => {
    const calls = ["G4A", "F5A", "I1A", "EA1A", "CT1A", "PA1A", "ON1A", "OZ1A", "SM1A", "LA1A", "OH1A", "TF1A", "HB9A", "OE1A", "SP1A", "OK1A", "OM1A", "HA1A", "LZ1A", "S51A", "9A1A", "SV1A"];
    log.qsos = calls.map((call, i) => ({ id: `n${i}`, call, date: "20261201", time: "1200", band: "20m", mode: "CW" })); saveLog(); BWRound2.renderWorked();
    document.getElementById("bwmTable").parentElement.scrollTop = 200;
  });
  await page.evaluate(() => document.querySelector('[data-wk="cell-Iceland-20m"]').click());
  assert.ok(await page.evaluate(() => document.getElementById("bwmTable").parentElement.scrollTop > 100));
  await page.click('[data-wk="table"]');
  assert.equal(await page.locator("#bwmTable").count(), 0);
  assert.deepEqual(errors, []);
});

test("logbook: log from a decode and an activator, edit, delete and undo, ADIF export and import", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.fill("#mycall", "M3VRV");
  await page.press("#mycall", "Enter");
  assert.match(await page.textContent("#lgRows"), /No contacts logged yet/);

  // A decoded CQ: one click fills in the form
  await page.evaluate(() => {
    tuneTo(14074, "usb", { quiet: true });
    dc.rows = [{ utc: "120015", cycle: 1, mode: "FT8", snr: -7, dt: 0.1, freq: 1200, text: "CQ G4ABC IO93" },
      { utc: "120015", cycle: 1, mode: "FT8", snr: 3, dt: 0.2, freq: 800, text: "M3VRV EA8XYZ RR73" }];
    renderDcRows();
  });
  await page.click('#dcRows tr:first-child .dclog');
  assert.deepEqual(await page.evaluate(() => ["lgCall", "lgKHz", "lgMode", "lgGrid", "lgRcvd"].map((id) => document.getElementById(id).value)),
    ["G4ABC", "14075.2", "FT8", "IO93", "-07"]);
  await page.fill("#lgSent", "-10");
  await page.click("#lgSave");
  assert.match(await page.textContent("#lgMsg"), /Logged G4ABC on 20m FT8/);
  assert.match(await page.textContent("#lgCount"), /1 contact, 1 station, 1 grid square/);
  // The decode now shows it's in the log
  await page.evaluate(() => renderDcRows());
  assert.equal(await page.locator("#dcRows tr:first-child .worked").count(), 1);
  // Second decode: the sender is EA8XYZ (no grid in an RR73)
  await page.click('#dcRows tr:nth-child(2) .dclog');
  assert.equal(await page.inputValue("#lgCall"), "EA8XYZ");
  assert.equal(await page.inputValue("#lgGrid"), "");
  await page.click('#lgForm button[type="reset"]');

  // A POTA activator: park reference filled in, then marked as worked
  await page.waitForFunction(() => document.querySelectorAll("#xtList .xtlog").length === 2);
  await page.click('#xtList .xtrow:first-child .xtlog');
  assert.deepEqual(await page.evaluate(() => ["lgCall", "lgKHz", "lgMode", "lgRef", "lgSent", "lgGrid"].map((id) => document.getElementById(id).value)),
    ["G0ABC", "14244", "SSB", "GB-0123", "59", "IO93ah"]);
  await page.click("#lgSave");
  await page.waitForFunction(() => /✓ worked/.test(document.querySelector("#xtList .xtrow").textContent));

  // Bad input is explained, not saved
  await page.fill("#lgCall", "hello");
  await page.click("#lgSave");
  assert.match(await page.textContent("#lgMsg"), /Enter the other station's callsign/);
  await page.click('#lgForm button[type="reset"]');

  // Search, edit, delete and undo
  await page.fill("#lgSearch", "gb-0123");
  assert.equal(await page.locator("#lgRows tr").count(), 1);
  await page.fill("#lgSearch", "");
  await page.click('#lgRows [data-edit]:below(:text("G0ABC"))').catch(() => {});
  const ids = await page.evaluate(() => log.qsos.map((q) => q.call));
  assert.deepEqual(ids.sort(), ["G0ABC", "G4ABC"]);
  await page.evaluate(() => logEdit(log.qsos.find((q) => q.call === "G4ABC").id));
  assert.equal(await page.inputValue("#lgSave").catch(() => ""), "");
  assert.equal(await page.textContent("#lgSave"), "Save changes");
  await page.fill("#lgName", "Ann");
  await page.click("#lgSave");
  assert.equal(await page.evaluate(() => log.qsos.find((q) => q.call === "G4ABC").name), "Ann");
  assert.equal(await page.evaluate(() => log.qsos.length), 2, "edit doesn't duplicate");
  await page.click(`#lgRows [data-del="${await page.evaluate(() => log.qsos.find((q) => q.call === "G0ABC").id)}"]`);
  assert.equal(await page.evaluate(() => log.qsos.length), 1);
  await page.click("#lgUndo");
  assert.equal(await page.evaluate(() => log.qsos.length), 2);

  // ADIF export
  const dl = page.waitForEvent("download");
  await page.click("#lgExport");
  const file = await dl;
  assert.match(file.suggestedFilename(), /^bandwatch-log-\d{8}\.adi$/);
  const adi = require("fs").readFileSync(await file.path(), "utf8");
  assert.match(adi, /<EOH>/);
  assert.match(adi, /<CALL:5>G4ABC <QSO_DATE:8>\d{8} <TIME_ON:4>\d{4} <BAND:3>20m <FREQ:7>14.0752 <MODE:3>FT8 <RST_SENT:3>-10 <RST_RCVD:3>-07 <GRIDSQUARE:4>IO93 <NAME:3>Ann /);
  assert.match(adi, /<CALL:5>G0ABC .*<MODE:3>SSB .*<SIG:4>POTA <SIG_INFO:7>GB-0123 <POTA_REF:7>GB-0123 /);
  assert.match(adi, /<STATION_CALLSIGN:5>M3VRV <MY_GRIDSQUARE:4>IO93 <EOR>/);

  // ADIF import: FT4 (MFSK + SUBMODE), a SOTA summit, a duplicate skipped
  const imported = `Exported by another logger <ADIF_VER:5>3.1.4 <EOH>
<CALL:6>JA1ABC <QSO_DATE:8>20261101 <TIME_ON:6>083000 <BAND:3>15m <FREQ:6>21.140 <MODE:4>MFSK <SUBMODE:3>FT4 <GRIDSQUARE:4>PM95 <EOR>
<call:6>GW0SUM <qso_date:8>20261102 <time_on:4>1200 <band:3>30m <freq:6>10.118 <mode:2>CW <rst_sent:3>599 <sota_ref:9>GW/NW-001 <name:5>Gwyn  <EOR>
${adi.split("<EOH>")[1].split("<EOR>")[0]}<EOR>`;
  await page.setInputFiles("#lgImport", { name: "other.adi", mimeType: "text/plain", buffer: Buffer.from(imported) });
  await page.waitForFunction(() => /Imported 2 contacts from other.adi \(1 already in the log\)/.test(document.getElementById("lgMsg").textContent));
  const ja = await page.evaluate(() => log.qsos.find((q) => q.call === "JA1ABC"));
  assert.deepEqual([ja.mode, ja.band, ja.kHz, ja.time, ja.grid], ["FT4", "15m", 21140, "0830", "PM95"]);
  const gw = await page.evaluate(() => log.qsos.find((q) => q.call === "GW0SUM"));
  assert.deepEqual([gw.mode, gw.ref, gw.name, gw.rstS], ["CW", "GW/NW-001", "Gwyn", "599"]);
  // and it's kept after a reload
  await page.reload();
  await page.waitForFunction(() => log.qsos.length === 4);
  assert.match(await page.textContent("#lgCount"), /4 contacts, 4 stations, 2 grid squares/);
  assert.deepEqual(errors, []);
});

test("wanted alerts: wanted calls, prefixes and new grids from decodes and activators, once each", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => xota.spots.length === 2);
  assert.match(await page.textContent("#wnHits"), /Nothing wanted heard yet/);
  // N0 (a prefix) and EA8XYZ (a callsign)
  await page.fill("#wnCalls", "n0, EA8XYZ");
  await page.dispatchEvent("#wnCalls", "change");
  await page.waitForFunction(() => /N0POTA/.test(document.getElementById("wnHits").textContent));
  assert.match(await page.textContent("#toast"), /Wanted station heard.*N0POTA on 40 m FT8, POTA US-0001: matches N0/);
  // A decode of EA8XYZ
  await page.evaluate(() => {
    tuneTo(14074, "usb", { quiet: true });
    dc.rows = [{ utc: "120015", cycle: 1, mode: "FT8", snr: -7, dt: 0.1, freq: 1200, text: "CQ G4ABC IO93" },
      { utc: "120015", cycle: 1, mode: "FT8", snr: 3, dt: 0.2, freq: 800, text: "M0XYZ EA8XYZ IL18" }];
    checkWanted();
  });
  await page.waitForFunction(() => /EA8XYZ/.test(document.getElementById("wnHits").textContent));
  assert.match(await page.textContent("#wnHits"), /EA8XYZ\s+14,074\.8 kHz FT8\s+your decodes: matches EA8XYZ/);
  assert.doesNotMatch(await page.textContent("#wnHits"), /G4ABC/, "G4ABC isn't wanted");
  // New grid squares: IO93 (G4ABC) isn't in the log; once logged it isn't new any more
  await page.check("#wnNew");
  await page.waitForFunction(() => /G4ABC.*new grid square IO93/s.test(document.getElementById("wnHits").textContent));
  // Each station alerts once (per band, per half hour)
  const n = await page.evaluate(() => wanted.hits.length);
  await page.evaluate(() => { checkWanted(); checkWanted(); });
  assert.equal(await page.evaluate(() => wanted.hits.length), n);
  // Tune from the list
  await page.click('#wnHits .wntune >> text="7,074 kHz FT8"');
  assert.equal(await page.evaluate(() => `${listen.kHz} ${listen.mode}`), "7074 usb");
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-wanted"))), { calls: "n0, EA8XYZ", grids: "", newGrids: true, sound: true });
  // Matching rules
  assert.deepEqual(await page.evaluate(() => [
    callMatches("VK2ABC", "VK"), callMatches("VK2ABC", "VK*"), callMatches("G4ABC", "G4AB"), callMatches("G4ABCD", "G4ABC"),
    callMatches("EA8/G4ABC/P", "G4ABC"), gridMatches("PM95ab", "PM"), gridMatches("PM95", "PM9*"), gridMatches("QF22", "PM"),
  ]), [true, true, false, false, true, true, true, false]);
  assert.deepEqual(errors, []);
});

test("WSPR and CW decoders: in the decoder panel, through the background worker", { skip, timeout: 120000 }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addScriptTag({ url: "/js/wspr.js" });
  await page.addScriptTag({ url: "/js/cw.js" });
  // WSPR: two stations, fed as 4 minutes of audio with a pretend clock starting on an even minute
  await page.selectOption("#dcMode", "WSPR");
  assert.match(await page.textContent("#dcTune"), /Tune to WSPR on \d+ m \([\d,.]+ kHz USB\)/);
  assert.ok(await page.isHidden("#dcCqRow"));
  await page.click("#dcStart");
  const ms = await page.evaluate(async () => {
    const fs = 12000;
    const t0 = Math.floor(Date.now() / 120000) * 120000 - 360000;
    const audio = new Float32Array(240 * fs);
    let s = 7;
    const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
    for (let i = 0; i < audio.length; i++) audio[i] = 0.3 * (rnd() - 0.5);
    Wspr.synthesize(Wspr.encodeTones("M3VRV IO93 23"), { baseHz: 1460, startSec: 1, amp: 0.05, out: audio });
    Wspr.synthesize(Wspr.encodeTones("K1ABC FN42 37"), { baseHz: 1530, startSec: 1.4, amp: 0.03, out: audio });
    dc.worker.postMessage({ type: "start", mode: "WSPR", rate: fs });
    dc.rate = fs;
    const block = 4800;
    for (let i = 0; i < audio.length; i += block) {
      const chunk = audio.slice(i, i + block);
      dc.worker.postMessage({ type: "audio", samples: chunk, at: t0 + ((i + chunk.length) / fs) * 1000 }, [chunk.buffer]);
    }
    const start = Date.now();
    await new Promise((r) => { const id = setInterval(() => { if (dc.rows.length >= 2) { clearInterval(id); r(); } }, 200); });
    return Date.now() - start;
  });
  const rows = await page.evaluate(() => dc.rows.map((r) => `${r.mode} ${r.text} ${Math.round(r.freq)}`).sort());
  assert.deepEqual(rows, ["WSPR K1ABC FN42 37 1532", "WSPR M3VRV IO93 23 1462"]);
  await page.waitForFunction(() => /WSPR: \d decoded in the \d\d:\d\d:00 cycle \(\d+\.\d s to decode\)/.test(document.getElementById("dcStatus").textContent), null, { timeout: 30000 });
  assert.ok(ms < 60000, `took ${ms} ms`);
  await page.click("#dcStart");

  // CW: Morse on the sound card path, decoded as text with the speed and tone
  await page.selectOption("#dcMode", "CW");
  assert.ok(await page.isVisible("#dcCw"));
  assert.ok(await page.isHidden("#dcTable"));
  assert.ok(await page.isHidden("#dcTune"));
  await page.click("#dcStart");
  await page.evaluate(async () => {
    const audio = Cw.key("CQ CQ DE M3VRV M3VRV K", { wpm: 22, hz: 650, amp: 0.5, fs: 48000 });
    for (let i = 0; i < audio.length; i += 4800) decoderFeed(audio.slice(i, i + 4800), 48000);
    decoderFeed(new Float32Array(48000), 48000);
  });
  await page.waitForFunction(() => /CQ CQ DE M3VRV M3VRV K/.test(document.getElementById("dcCwText").textContent), null, { timeout: 20000 });
  assert.match(await page.textContent("#dcCwInfo"), /2[0-4] WPM · 6[45]\d Hz tone/);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-decode"))).mode, "CW");
  await page.click("#dcStart");
  assert.deepEqual(errors, []);
});

test("updates: Settings says when a newer HamShack is out, with a download link on the web", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  await page.waitForFunction(() => /HamShack 99\.1\.0 is available/.test(document.getElementById("abUpdate").textContent));
  assert.equal(await page.locator("#abInstall").count(), 0, "no install button outside the Windows app");
  assert.equal(await page.getAttribute("#abUpdate a", "href"), "https://github.com/TecSpyPie/band-watch/releases/tag/v99.1.0");
  // The Updates section is the first thing in Settings, with the GitHub links
  assert.equal(await page.evaluate(() => document.querySelector("#optForm h3").textContent), "Updates");
  assert.ok(await page.evaluate(() => document.getElementById("optUpdates").contains(document.getElementById("abUpdate"))));
  assert.deepEqual(await page.$$eval("#optUpdates .updlinks a", (as) => as.map((a) => [a.textContent, a.href])), [
    ["HamShack on GitHub", "https://github.com/TecSpyPie/band-watch"],
    ["All versions", "https://github.com/TecSpyPie/band-watch/releases"],
    ["Download the Windows installer", "https://github.com/TecSpyPie/band-watch/releases/latest/download/BandWatch-Setup.exe"],
  ]);
  // Up to date
  feed.latestTag = `v${require("../package.json").version}`;
  await srv.reset();
  await page.click("#abUpdate a").catch(() => {}); // (the link opens a new tab; ignore it)
  await page.evaluate(() => checkForUpdate());
  await page.waitForFunction(() => /You have the newest version/.test(document.getElementById("abUpdate").textContent));
  feed.latestTag = null;
  assert.deepEqual(errors, []);
});

test("updates: Check now asks GitHub again and says when it last looked", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.click("#optBtn");
  await page.waitForFunction(() => /HamShack 99\.1\.0 is available/.test(document.getElementById("abUpdate").textContent));
  assert.match(await page.textContent("#abUpdate"), /Last checked just now\./);
  assert.equal(await page.isVisible("#updCheckNow"), true);
  assert.equal(await page.textContent("#updCheckNow"), "Check now");
  // A new release comes out; Check now (after the 2-minute wait between real checks) finds it.
  feed.latestTag = "v99.2.0";
  await srv.advance(3 * 60e3);
  const asked = page.waitForRequest((r) => r.url().endsWith("/api/update?fresh=1"));
  await page.click("#updCheckNow");
  await asked;
  await page.waitForFunction(() => /HamShack 99\.2\.0 is available/.test(document.getElementById("abUpdate").textContent));
  assert.equal(await page.textContent("#updCheckNow"), "Check now");
  assert.equal(await page.isDisabled("#updCheckNow"), false);
  // GitHub can't be reached: a plain message, and the button stays for another try.
  await page.route("**/api/update?fresh=1", (r) => r.fulfill({ status: 502, contentType: "application/json", body: "{}" }));
  await page.click("#updCheckNow");
  await page.waitForFunction(() => /Couldn't check for updates just now/.test(document.getElementById("abUpdate").textContent));
  assert.equal(await page.isDisabled("#updCheckNow"), false);
  // The wording for older checks
  assert.match(await page.evaluate(() => updateCheckedText("2026-11-27T10:00:00Z", Date.parse("2026-11-27T10:05:30Z"))), /^Last checked 5 minutes ago \(.+\)\.$/);
  assert.match(await page.evaluate(() => updateCheckedText("2026-11-27T10:00:00Z", Date.parse("2026-11-27T10:01:10Z"))), /^Last checked 1 minute ago /);
  assert.equal(await page.evaluate(() => updateCheckedText("")), "");
  feed.latestTag = null;
  assert.deepEqual(errors.filter((e) => !/502/.test(e)), []);
});

test("updates: the Windows app installs an update and reloads into the new version", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  // Pretend to be the Windows app with an update waiting
  let installed = false;
  await page.route("**/api/update", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ current: "1.0.0", latest: "1.0.1", newer: true, canInstall: true, page: "https://github.com/TecSpyPie/band-watch/releases/tag/v1.0.1" }) }));
  await page.route("**/api/update/install", (r) => {
    installed = r.request().headers()["x-band-watch"] === "update";
    r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, installing: "1.0.1" }) });
  });
  await page.click("#optBtn");
  await page.waitForSelector("#abInstall");
  await page.click("#abInstall");
  await page.waitForFunction(() => /Installing HamShack 1\.0\.1/.test(document.getElementById("abUpdate").textContent));
  assert.equal(installed, true);
  // When the new version answers, the page reloads into it
  await page.route("**/healthz", (r) => r.fulfill({ contentType: "application/json", body: JSON.stringify({ ok: true, version: "1.0.1" }) }));
  await page.waitForEvent("load", { timeout: 15000 });
  assert.deepEqual(errors.filter((e) => !/healthz/.test(e)), []);
});

/* A pretend ATS Mini (firmware 2.35): ad hoc commands, and a status line every half second once "t" turns it on.
   Bands and mode order as in the radio's firmware; F outside the current band is refused like the real one. */
const FAKE_ATS = `(() => {
  const BANDS = [["VHF",64000,108000,"FM"],["ALL",150,30000,"AM"],["11M",25600,26100,"AM"],["13M",21500,21900,"AM"],["15M",18900,19100,"AM"],
    ["16M",17400,18100,"AM"],["19M",15100,15900,"AM"],["22M",13500,13900,"AM"],["25M",11000,13000,"AM"],["31M",9000,11000,"AM"],
    ["41M",7000,9000,"AM"],["49M",5000,7000,"AM"],["60M",4000,5100,"AM"],["75M",3500,4000,"AM"],["90M",3000,3500,"AM"],
    ["MW3",1700,3500,"AM"],["MW2",495,1701,"AM"],["MW1",150,1800,"AM"],["160M",1800,2000,"LSB"],["80M",3500,4000,"LSB"],
    ["40M",7000,7300,"LSB"],["30M",10000,10200,"LSB"],["20M",14000,14400,"USB"],["17M",18000,18200,"USB"],["15M",21000,21500,"USB"],
    ["12M",24800,25000,"USB"],["10M",28000,29700,"USB"],["CB",25000,28000,"AM"]];
  const MODES = ["FM", "LSB", "USB", "AM"];
  const per = BANDS.map((b) => ({ mode: b[3], hz: Math.round((b[1] + b[2]) / 2) * 1000 }));
  const radio = window.__radio = { band: 0, hz: 103900000, mem: { 1: { band: "VHF", hz: 107900000, mode: "FM", name: "Radio One" }, 5: { band: "31M", hz: 9650000, mode: "AM", name: "" } }, sent: [], opened: null, log: false, errors: 0 };
  Object.defineProperty(radio, "mode", { get: () => per[radio.band].mode });
  let push = null, seq = 0, pending = "";
  const say = (s) => push && push(new TextEncoder().encode(s));
  const select = (i) => { per[radio.band].hz = radio.hz; radio.band = (i + BANDS.length) % BANDS.length; radio.hz = per[radio.band].hz; };
  setInterval(() => {
    if (!radio.log) return;
    const m = radio.mode, fm = m === "FM", ssb = m === "LSB" || m === "USB";
    const freq = fm ? Math.round(radio.hz / 10000) : Math.floor(radio.hz / 1000), bfo = ssb ? radio.hz - freq * 1000 : 0;
    seq = (seq + 1) % 256;
    const rssi = radio.rssiAt ? radio.rssiAt(radio.hz) : 28, snr = radio.rssiAt ? Math.max(0, rssi - 12) : 9; // rssiAt: pretend stations
    say([radio.version || 245, freq, bfo, 0, BANDS[radio.band][0], m, "1k", "3.0k", 0, 35, rssi, snr, 0, 4.05, seq].join(",") + "\\r\\n");
  }, 500);
  const port = {
    readable: null, writable: null,
    async open(opts) {
      radio.opened = opts;
      this.readable = new ReadableStream({ start(c) { push = (b) => { try { c.enqueue(b); } catch { /* the port was closed: a real radio's words go nowhere too */ } }; } });
      this.writable = new WritableStream({ write(chunk) {
        pending += new TextDecoder().decode(chunk);
        while (pending) {
          const c = pending[0];
          if (c === "F") {
            const end = pending.search(/[\\r\\n]/);
            if (end < 0) return;
            const hz = Number(pending.slice(1, end)); pending = pending.slice(end + 1);
            radio.sent.push("F" + hz);
            const b = BANDS[radio.band];
            if (hz < b[1] * 1000 || hz > b[2] * 1000) { radio.errors++; say("\\r\\nError: Frequency is out of range for the current band\\r\\n"); }
            else radio.hz = hz;
            continue;
          }
          if (c === "#") {
            // Set a memory slot: #NN,BAND,Hz,MODE[,name] (names from firmware 2.42; older firmware reads "MODE,name" as the mode)
            const end = pending.search(/[\\r\\n]/);
            if (end < 0) return;
            const line = pending.slice(1, end); pending = pending.slice(end + 1);
            radio.sent.push("#" + line);
            const names = (radio.version || 245) >= 242;
            const f = line.split(","), slot = Number(f[0]), hz = Number(f[2]);
            const mode = names ? f[3] : f.slice(3).join(","), name = names && f.length > 4 ? f.slice(4).join(",") : undefined;
            const fit = BANDS.filter((b) => b[0] === f[1]).find((b) => !hz || (hz >= b[1] * 1000 && hz <= b[2] * 1000 && (b[0] === "VHF") === (mode === "FM")));
            if (!(slot >= 1 && slot <= 99)) say("\\r\\nError: Invalid memory slot number\\r\\n");
            else if (!MODES.includes(mode)) say("\\r\\nError: No such mode\\r\\n");
            else if (!fit) say("\\r\\nError: " + (BANDS.some((b) => b[0] === f[1]) ? "Invalid frequency or mode" : "No such band") + "\\r\\n");
            else if (!hz) delete radio.mem[slot];
            else radio.mem[slot] = { band: f[1], hz, mode, name: name !== undefined ? name : (radio.mem[slot] || {}).name || "" };
            continue;
          }
          pending = pending.slice(1);
          if (c === "\\r" || c === "\\n") continue;
          radio.sent.push(c);
          if (c === "$") {
            const names = (radio.version || 245) >= 242;
            let out = "";
            for (let i = 1; i <= 99; i++) { const m = radio.mem[i]; if (m) out += "#" + String(i).padStart(2, "0") + "," + m.band + "," + m.hz + "," + m.mode + (names && m.name ? "," + m.name : "") + "\\r\\n"; }
            setTimeout(() => say(out), 30);
          }
          if (c === "t") radio.log = !radio.log;
          else if ((c === "c" && !radio.oldFirmware) || c === "C") {
            // Screen picture: status line off, then a 320 x 170 RGB565 BMP, red with a green top row:
            // "c" sends it as bytes (firmware 2.41 and later), "C" as hex digits in lines (all firmware)
            radio.log = false; radio.shots = (radio.shots || 0) + 1; radio.shotCmds = (radio.shotCmds || "") + c;
            const W = 320, H = 170, size = 66 + W * H * 2, b = new Uint8Array(size);
            b.set([0x42, 0x4d, size & 255, (size >> 8) & 255, (size >> 16) & 255, 0, 0, 0, 0, 0, 66, 0, 0, 0, 40, 0, 0, 0,
              W & 255, W >> 8, 0, 0, H, 0, 0, 0, 1, 0, 16, 0, 3, 0]);
            for (let row = 0; row < H; row++) for (let x = 0; x < W; x++) {
              const v = row === H - 1 ? 0x07e0 : 0xf800, o = 66 + (row * W + x) * 2;
              b[o] = v & 255; b[o + 1] = v >> 8;
            }
            if (c === "C") {
              const hex = (from, to) => Array.from(b.slice(from, to), (x) => x.toString(16).padStart(2, "0")).join("");
              let out = "\\r\\n" + hex(0, 66) + "\\r\\n";
              for (let row = 0; row < H; row++) out += hex(66 + row * W * 2, 66 + (row + 1) * W * 2) + "\\r\\n";
              for (let o = 0; o < out.length; o += 4096) say(out.slice(o, o + 4096));
            } else for (let o = 0; o < size; o += 4096) push && push(b.slice(o, o + 4096)); // arrives in pieces, like USB
          }
          else if (c === "B") select(radio.band + 1);
          else if (c === "b") select(radio.band - 1);
          else if ((c === "M" || c === "m") && radio.mode !== "FM") {
            const o = ["LSB", "USB", "AM"], i = o.indexOf(radio.mode);
            per[radio.band].mode = o[(i + (c === "M" ? 1 : 2)) % 3];
          }
        }
      } });
    },
    async close() { this.readable = null; this.writable = null; },
  };
  Object.defineProperty(navigator, "serial", { value: {
    async getPorts() { return []; },
    async requestPort() { return port; },
    addEventListener() {},
  } });
})();`;

test("radio control: ATS Mini: switches its status line on, changes band and mode, then sets the frequency; follows its dial", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS);
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "atsmini");
  assert.equal(await page.inputValue("#optRigBaud"), "115200");
  assert.match(await page.textContent("#optRigBaudHint"), /Ad hoc/);
  assert.equal(await page.isVisible("#optRigData"), false, "no data mode on an ATS Mini");
  await page.click("#optRigConnect");
  // HamShack turns on the status line with "t", then reads the radio: VHF FM broadcast
  await page.waitForFunction(() => rig.connected && rig.hz === 103900000 && rig.modeName === "FM", null, { timeout: 8000 });
  assert.deepEqual(await page.evaluate(() => window.__radio.opened), { baudRate: 115200, dataBits: 8, stopBits: 1, parity: "none", flowControl: "none" });
  await page.waitForFunction(() => /Connected to the ATS Mini \(firmware 2\.45\).*band VHF\. Signal 28 dBµV, SNR 9 dB/.test(document.getElementById("optRigMsg").textContent));
  await page.keyboard.press("Escape");
  // FT8 on 20 m: from VHF it steps the bands to 20M (USB already), then sends the frequency
  await page.evaluate(() => tuneTo(14074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 22 && window.__radio.hz === 14074000 && window.__radio.mode === "USB", null, { timeout: 8000 });
  // 40 m SSB: band and LSB
  await page.evaluate(() => tuneTo(7150, "lsb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 20 && window.__radio.hz === 7150000 && window.__radio.mode === "LSB", null, { timeout: 8000 });
  // 40 m, USB this time: only the mode changes
  await page.evaluate(() => tuneTo(7074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 20 && window.__radio.hz === 7074000 && window.__radio.mode === "USB", null, { timeout: 8000 });
  // A broadcast station outside the amateur bands: the ALL band, AM
  await page.evaluate(() => tuneTo(9650, "am", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 1 && window.__radio.hz === 9650000 && window.__radio.mode === "AM", null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__radio.errors), 0, "never sent a frequency outside the band");
  // Out of its range: says so, sends nothing
  await page.evaluate(() => tuneTo(144300, "usb", { quiet: true }));
  await page.waitForFunction(() => /can't tune 144,300 kHz/.test(rig.ats.note));
  // Turning the radio's dial
  await new Promise((r) => setTimeout(r, 1600));
  await page.evaluate(() => { window.__radio.hz = 9420000; });
  await page.waitForFunction(() => listen.kHz === 9420 && listen.mode === "am", null, { timeout: 5000 });
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-rig"))).kind, "atsmini");
  assert.deepEqual(errors, []);
});

test("radio control: with an FT-991A and an ATS Mini both plugged in, each make reconnects to its own port", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  // The FT-991A's Silicon Labs port (10C4) comes first; opening it as an ATS Mini would be wrong.
  const twoPorts = FAKE_ATS
    .replace("readable: null, writable: null,", "readable: null, writable: null, getInfo: () => ({ usbVendorId: 0x303a, usbProductId: 0x1001 }),")
    .replace("async getPorts() { return []; }", `async getPorts() {
      const ft = { getInfo: () => ({ usbVendorId: 0x10c4, usbProductId: 0xea70 }), async open() { window.__radio.wrongPort = true; throw new Error("that's the FT-991A"); } };
      return [ft, port];
    }`);
  await page.addInitScript(twoPorts);
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: true })));
  await page.reload();
  await page.waitForFunction(() => rig.connected && rig.hz === 103900000, null, { timeout: 8000 });
  assert.equal(await page.evaluate(() => window.__radio.wrongPort || false), false, "never opened the FT-991A's port");
  await page.click("#optBtn");
  await page.waitForFunction(() => /Port: Espressif \(ATS Mini\) \(USB 303A:1001\)/.test(document.getElementById("optRigMsg").textContent), null, { timeout: 5000 });
  await page.keyboard.press("Escape");
  // Switching the make to Yaesu: no Yaesu port has been used yet besides the FT-991A's, which is the one that fits
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "yaesu");
  await page.waitForFunction(() => !rig.connected && window.__radio.wrongPort === true);
  // ...and back to the ATS Mini: its own port again
  await page.selectOption("#optRigKind", "atsmini");
  await page.waitForFunction(() => rig.connected && rig.kind === "atsmini", null, { timeout: 8000 });
  assert.deepEqual(errors, []);
});

test("ATS Mini panel: shows the radio's screen, its buttons work, and a drawn screen when Live screen is off", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS);
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  assert.equal(await page.isVisible("#secAts"), true, "the panel shows for an ATS Mini");
  await page.click("#atsConnect");
  await page.waitForFunction(() => rig.connected && rig.ats.shots >= 2, null, { timeout: 15000 });
  if (process.env.ATS_SHOT) await (await page.$("#secAts")).screenshot({ path: process.env.ATS_SHOT });
  assert.match(await page.evaluate(() => window.__radio.shotCmds), /^c+$/, "firmware 2.45: the quick binary picture");
  // Red screen, green top row: decoded and the right way up
  const px = await page.$eval("#atsScreen", (c) => { const g = c.getContext("2d"); return [Array.from(g.getImageData(160, 100, 1, 1).data), Array.from(g.getImageData(160, 0, 1, 1).data), c.width, c.height]; });
  assert.deepEqual(px, [[255, 0, 0, 255], [0, 255, 0, 255], 320, 170]);
  // The status line keeps coming between pictures
  await page.evaluate(() => { window.__radio.hz = 98500000; });
  await page.waitForFunction(() => /98\.500\.000 MHz FM · VHF/.test(document.getElementById("atsState").textContent), null, { timeout: 8000 });
  // Buttons
  await page.click('[data-ats="B"]');
  await page.waitForFunction(() => window.__radio.band === 1);
  // Tuning still works with the screen live
  await page.evaluate(() => tuneTo(14074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 22 && window.__radio.hz === 14074000, null, { timeout: 10000 });
  // The digital readout over the picture: frequency, band, mode, S-meter (28 dBµV = S8) and SNR
  await page.waitForFunction(() => !document.getElementById("atsOverlay").hidden && document.getElementById("atsOvFreq").textContent === "14.074.000 MHz", null, { timeout: 5000 });
  assert.equal(await page.textContent("#atsOvBand"), "20M");
  assert.equal(await page.textContent("#atsOvMode"), "USB");
  assert.equal(await page.textContent("#atsOvS"), "S8 · 28 dBµV");
  assert.equal(await page.textContent("#atsOvSnr"), "SNR 9 dB");
  assert.equal(await page.evaluate(() => [atsSUnits(34), atsSUnits(44), atsSUnits(70), atsSUnits(0)].join(" ")), "S9 S9+10 S9+40 S3");
  if (process.env.ATS_SHOT) { await new Promise((r) => setTimeout(r, 500)); await (await page.$("#secAts")).screenshot({ path: process.env.ATS_SHOT.replace(".png", "-readout.png") }); }
  await page.selectOption("#atsReadoutAt", "top");
  assert.equal(await page.$eval("#atsOverlay", (e) => e.classList.contains("top")), true);
  await page.uncheck("#atsReadout");
  assert.equal(await page.isVisible("#atsOverlay"), false);
  await page.check("#atsReadout");
  // Drawn screen
  await page.uncheck("#atsLive");
  const shots = await page.evaluate(() => window.__radio.shots);
  await new Promise((r) => setTimeout(r, 2500));
  assert.ok(await page.evaluate(() => window.__radio.shots) <= shots + 1, "stops asking for pictures");
  await page.waitForFunction(() => /own view/.test(document.getElementById("atsScreenMsg").textContent));
  // Colour, brightness and contrast are kept; the radio's own light buttons send L and l
  await page.selectOption("#atsColour", "amber");
  await page.$eval("#atsBright", (e) => { e.value = "70"; e.dispatchEvent(new Event("input")); });
  await page.$eval("#atsContrast", (e) => { e.value = "150"; e.dispatchEvent(new Event("input")); });
  assert.equal(await page.$eval("#atsScreen", (c) => c.style.filter), "brightness(70%) contrast(150%)");
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-ats"))), { live: false, bright: 70, contrast: 150, colour: "amber", readout: true, readoutAt: "top" });
  await page.click('[data-ats="L"]');
  await page.waitForFunction(() => window.__radio.sent.includes("L"));
  if (process.env.ATS_SHOT) { await new Promise((r) => setTimeout(r, 400)); await (await page.$("#secAts")).screenshot({ path: process.env.ATS_SHOT.replace(".png", "-drawn.png") }); }
  // Not shown for other radios
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "yaesu");
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#secAts"), false);
  assert.deepEqual(errors, []);
});

test("ATS Mini memory slots: reads them, tunes to one, saves, changes and clears slots, backs up and loads back", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS);
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#atsMemBox summary");
  assert.match(await page.textContent("#atsMemMsg"), /Connect the ATS Mini/);
  assert.equal(await page.isDisabled("#atsMemRead"), true);
  await page.click("#atsConnect");
  // Opening the box with the radio connected reads the slots by itself
  await page.waitForFunction(() => document.querySelectorAll("#atsMemRows tr").length === 2, null, { timeout: 15000 });
  assert.match(await page.textContent("#atsMemMsg"), /2 of 99 slots in use/);
  const rows = await page.$$eval("#atsMemRows tr", (trs) => trs.map((tr) => Array.from(tr.cells).slice(0, 5).map((c) => c.textContent)));
  assert.deepEqual(rows, [["01", "Radio One", "107.9 MHz", "FM", "VHF"], ["05", "", "9,650 kHz", "AM", "31M"]]);
  if (process.env.ATS_SHOT) await (await page.$("#atsMemBox")).screenshot({ path: process.env.ATS_SHOT.replace(".png", "-memory.png") });
  // Tune: the radio goes to the ALL band in AM at 9650 kHz, and HamShack follows
  await page.click('#atsMemRows tr[data-slot="5"] [data-act="tune"]');
  await page.waitForFunction(() => window.__radio.hz === 9650000 && window.__radio.mode === "AM" && listen.kHz === 9650, null, { timeout: 10000 });
  // Save what I'm on: the first free slot (2), with a name
  await new Promise((r) => setTimeout(r, 1200));
  await page.click("#atsMemHere");
  assert.equal(await page.inputValue("#atsMemSlot"), "2");
  assert.equal(await page.inputValue("#atsMemMode"), "AM");
  assert.equal(await page.inputValue("#atsMemFreq"), "9650");
  await page.fill("#atsMemName", "Night DX");
  await page.click("#atsMemSave");
  await page.waitForFunction(() => document.querySelectorAll("#atsMemRows tr").length === 3, null, { timeout: 10000 });
  assert.deepEqual(await page.evaluate(() => window.__radio.mem[2]), { band: "31M", hz: 9650000, mode: "AM", name: "Night DX" });
  assert.match(await page.textContent("#atsMemMsg"), /Saved 1 to the radio\. 3 of 99 slots in use/);
  // Change slot 1 to an FM station typed in MHz
  await page.click('#atsMemRows tr[data-slot="1"] [data-act="edit"]');
  assert.equal(await page.inputValue("#atsMemFreq"), "107.9");
  await page.fill("#atsMemFreq", "98.5");
  await page.click("#atsMemSave");
  await page.waitForFunction(() => window.__radio.mem[1].hz === 98500000 && /98\.5 MHz/.test(document.querySelector('#atsMemRows tr[data-slot="1"]').textContent), null, { timeout: 10000 });
  // A frequency it can't keep: said plainly, nothing sent
  const writes = () => page.evaluate(() => window.__radio.sent.filter((c) => c[0] === "#").length);
  const before = await writes();
  await page.fill("#atsMemSlot", "9");
  await page.selectOption("#atsMemMode", "USB");
  await page.fill("#atsMemFreq", "50313");
  await page.click("#atsMemSave");
  assert.match(await page.textContent("#atsMemMsg"), /can't keep that frequency/);
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(await writes(), before, "nothing sent");
  // Clear asks once more first
  await page.click('#atsMemRows tr[data-slot="5"] [data-act="clear"]');
  assert.equal(await page.textContent('#atsMemRows tr[data-slot="5"] [data-act="clear"]'), "Sure? Clear");
  assert.ok(await page.evaluate(() => Boolean(window.__radio.mem[5])), "not cleared yet");
  await page.click('#atsMemRows tr[data-slot="5"] [data-act="clear"]');
  await page.waitForFunction(() => !window.__radio.mem[5] && !document.querySelector('#atsMemRows tr[data-slot="5"]'), null, { timeout: 10000 });
  // Backup file: the radio's own lines
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#atsMemBackup")]);
  assert.match(dl.suggestedFilename(), /^ats-mini-memories-\d{4}-\d\d-\d\d\.txt$/);
  const text = require("fs").readFileSync(await dl.path(), "utf8");
  assert.equal(text, "#01,VHF,98500000,FM,Radio One\r\n#02,31M,9650000,AM,Night DX\r\n");
  // Load a backup back: its slots go in, the others stay
  await page.setInputFiles("#atsMemRestore", { name: "backup.txt", mimeType: "text/plain", buffer: Buffer.from("#05,31M,9650000,AM,BBC\n#20,20M,14230000,USB,SSTV\n#21,20M,99,USB\n") });
  await page.waitForFunction(() => document.querySelectorAll("#atsMemRows tr").length === 4, null, { timeout: 15000 });
  assert.deepEqual(await page.evaluate(() => [window.__radio.mem[5].name, window.__radio.mem[20].hz, window.__radio.mem[21]]), ["BBC", 14230000, undefined]);
  assert.deepEqual(errors, []);
});

test("ATS Mini memory slots: firmware before 2.42 gets no names, and the radio's refusals are shown", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS.replace("log: false, errors: 0 }", "log: false, errors: 0, version: 236, oldFirmware: true }"));
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#atsConnect");
  await page.click("#atsMemBox summary");
  await page.waitForFunction(() => document.querySelectorAll("#atsMemRows tr").length === 2, null, { timeout: 20000 });
  assert.equal(await page.isVisible("#atsMemName"), false, "no name box");
  assert.equal(await page.isVisible("#atsMemOldFw"), true);
  await page.fill("#atsMemSlot", "3");
  await page.selectOption("#atsMemMode", "LSB");
  await page.fill("#atsMemFreq", "7150");
  await page.click("#atsMemSave");
  await page.waitForFunction(() => window.__radio.mem[3] && window.__radio.mem[3].band === "40M", null, { timeout: 15000 });
  assert.ok(await page.evaluate(() => window.__radio.sent.includes("#03,40M,7150000,LSB")), "sent without a name");
  // The radio says no (a band it doesn't have): HamShack shows what it said
  await page.evaluate(() => atsMemSend("#04,6M,50313000,USB\r\n", "slot 4"));
  await page.waitForFunction(() => /said no to 1: slot 4: No such band/.test(document.getElementById("atsMemMsg").textContent), null, { timeout: 15000 });
  assert.deepEqual(errors, []);
});

test("ATS Mini band scan: steps the radio across 31 m, finds the stations, tunes to one and goes back", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS);
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#atsScanBox summary");
  assert.match(await page.textContent("#atsScanMsg"), /Connect the ATS Mini/);
  assert.equal(await page.isDisabled("#atsScanStart"), true);
  await page.click("#atsConnect");
  await page.waitForFunction(() => rig.connected && rig.ats.lastLine && !document.getElementById("atsScanStart").disabled, null, { timeout: 10000 });
  // Two pretend stations: 9610 kHz (weaker) and 9650 kHz (strong), over noise of 12 dBuV
  await page.evaluate(() => {
    window.__radio.rssiAt = (hz) => {
      const k = hz / 1000;
      return Math.round(Math.max(12, 40 - Math.abs(k - 9610) * 4, 58 - Math.abs(k - 9650) * 5));
    };
  });
  // Plain words for a range it can't do, and nothing sent
  const tunes = () => page.evaluate(() => window.__radio.sent.filter((c) => c[0] === "F").length);
  const before = await tunes();
  await page.fill("#atsScanFrom", "9700");
  await page.fill("#atsScanTo", "9600");
  await page.click("#atsScanStart");
  assert.match(await page.textContent("#atsScanMsg"), /needs to be above/);
  await page.fill("#atsScanFrom", "150");
  await page.fill("#atsScanTo", "30000");
  await page.fill("#atsScanStep", "1");
  await page.click("#atsScanStart");
  assert.match(await page.textContent("#atsScanMsg"), /400 at most/);
  assert.equal(await tunes(), before, "nothing sent");
  // A ready-made range fills the boxes
  await page.selectOption("#atsScanPreset", { label: "31 m broadcast" });
  assert.deepEqual([await page.inputValue("#atsScanFrom"), await page.inputValue("#atsScanTo"), await page.inputValue("#atsScanStep")], ["9400", "9900", "5"]);
  // Scan 9600 to 9700 kHz in 5 kHz steps, from the VHF band: the radio goes to 31M in AM first
  await page.fill("#atsScanFrom", "9600");
  await page.fill("#atsScanTo", "9700");
  await page.selectOption("#atsScanMode", "AM");
  await page.click("#atsScanStart");
  assert.match(await page.textContent("#atsScanMsg"), /Scanning 21 steps/);
  assert.equal(await page.isDisabled("#atsScanStop"), false);
  assert.equal(await page.isVisible("#atsScanGraph"), true);
  await page.waitForFunction(() => !atsScanBusy() && /^Done: 21 steps/.test(document.getElementById("atsScanMsg").textContent), null, { timeout: 45000 });
  const msg = await page.textContent("#atsScanMsg");
  assert.match(msg, /Noise about 12 dBµV\. 2 signals above it\./);
  const readings = await page.evaluate(() => atsScan.readings.map((r) => [r.hz / 1000, r.rssi]));
  assert.equal(readings.length, 21);
  assert.deepEqual(readings.find((r) => r[0] === 9650), [9650, 58], "each reading is from its own step");
  const rows = await page.$$eval("#atsScanRows tr", (trs) => trs.map((tr) => tr.cells[0].textContent));
  assert.deepEqual(rows, ["9,650 kHz", "9,610 kHz"]);
  // Went back to where it was (FM on VHF), and the scan sent only tuning: F, band and mode changes, status on/off
  await page.waitForFunction(() => window.__radio.hz === 103900000 && window.__radio.mode === "FM", null, { timeout: 15000 });
  const sent = await page.evaluate(() => window.__radio.sent.filter((c) => c[0] !== "F" && c[0] !== "#"));
  assert.deepEqual([...new Set(sent)].filter((c) => !["t", "B", "b", "M", "m", "c", "C"].includes(c)), [], "nothing but tuning");
  if (process.env.ATS_SHOT) await (await page.$("#atsScanBox")).screenshot({ path: process.env.ATS_SHOT.replace(".png", "-scan.png") });
  // Tune on the strongest: the radio and HamShack go there
  await new Promise((r) => setTimeout(r, 1600));
  await page.click('#atsScanRows tr[data-hz="9650000"] [data-act="tune"]');
  await page.waitForFunction(() => window.__radio.hz === 9650000 && listen.kHz === 9650, null, { timeout: 15000 });
  // The CSV file
  const [dl] = await Promise.all([page.waitForEvent("download"), page.click("#atsScanCsv")]);
  assert.match(dl.suggestedFilename(), /^ats-mini-scan-9600-9700kHz-\d{4}-\d\d-\d\d\.csv$/);
  const text = require("fs").readFileSync(await dl.path(), "utf8");
  assert.match(text, /^Frequency \(kHz\),Mode,Signal \(dBuV\),SNR \(dB\)\r\n9600,AM,12,0\r\n/);
  assert.match(text, /\r\n9650,AM,58,46\r\n/);
  // Stop part-way: it stops, keeps what it read, and doesn't go back if not asked to
  await page.uncheck("#atsScanBack");
  await page.click("#atsScanStart");
  await page.waitForFunction(() => atsScan.readings.length >= 3, null, { timeout: 15000 });
  await page.click("#atsScanStop");
  assert.match(await page.textContent("#atsScanMsg"), /^Stopped\. \d+ of 21 steps were read\./);
  assert.equal(await page.evaluate(() => atsScanBusy()), false);
  assert.deepEqual(errors, []);
});

test("own windows: the band scope and the ATS Mini panel move into their own windows, keep working, and come back", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS);
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  // The scope
  const [scopeWin] = await Promise.all([page.waitForEvent("popup"), page.click("#secScope .popbtn")]);
  await scopeWin.waitForSelector("#secScope #scope");
  assert.equal(await page.$("#secScope"), null, "moved out of the main window");
  assert.match(await page.textContent(".pophold"), /Band scope is in its own window/);
  assert.equal(await scopeWin.title(), "Band scope · HamShack");
  assert.notEqual(await scopeWin.evaluate(() => getComputedStyle(document.querySelector("#scopeBands button")).borderRadius), "0px", "styled like the main window");
  // Still driven by the main window: clicking a band chip changes the band
  await scopeWin.click("#scopeBands button:nth-child(2)");
  await page.waitForFunction(() => document.querySelector(".pophold") && typeof $("scope") === "object" && $("scope") !== null);
  // Same theme
  await page.evaluate(() => { document.documentElement.dataset.theme = "night"; });
  await scopeWin.waitForFunction(() => document.documentElement.dataset.theme === "night");
  // The ATS Mini panel: connect and watch its screen in the other window
  const [atsWin] = await Promise.all([page.waitForEvent("popup"), page.click("#secAts .popbtn")]);
  await atsWin.waitForSelector("#atsScreen");
  await atsWin.click("#atsConnect");
  await page.waitForFunction(() => rig.connected && rig.ats.shots >= 1, null, { timeout: 15000 });
  await atsWin.waitForFunction(() => /Live picture/.test(document.getElementById("atsScreenMsg").textContent));
  if (process.env.WIN_SHOT) { await scopeWin.setViewportSize({ width: 900, height: 620 }); await new Promise((r) => setTimeout(r, 800)); await scopeWin.screenshot({ path: "/tmp/win-scope.png" }); await page.screenshot({ path: "/tmp/win-main.png" }); }
  await page.evaluate(() => tuneTo(7150, "lsb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 20 && window.__radio.hz === 7150000, null, { timeout: 10000 });
  // Back: by the button in the main window, and by closing the other window
  await page.click(".pophold button:nth-of-type(2)");
  await page.waitForSelector("#secScope #scope");
  await atsWin.close();
  await page.waitForSelector("#secAts #atsScreen");
  assert.equal(await page.$(".pophold"), null);
  assert.ok(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-windows"))).secAts, "remembers where the window was");
  assert.deepEqual(errors, []);
});

test("radio control: Malahit DSP2 (Kenwood TS-480 commands): tunes HF and VHF/UHF, no data mode, follows its dial", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  // Like the Kenwood, but a receiver: no DA (data mode) command, and it answers ID with the TS-480's 020
  await page.addInitScript(FAKE_KENWOOD.replace('if (cmd === "ID") answer("ID023;");', 'if (cmd === "ID") answer("ID020;"); else if (/^DA/.test(cmd)) { radio.da = true; answer("?;"); }'));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#optBtn");
  await page.selectOption("#optRigKind", "malahit");
  assert.match(await page.textContent("#optRigBaudHint"), /Malahit CAT/);
  assert.equal(await page.isVisible("#optRigData"), false, "no data mode on a receiver");
  await page.click("#optRigConnect");
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000);
  await page.waitForFunction(() => /Malahit/.test(document.getElementById("rigBtn").title));
  await page.keyboard.press("Escape");
  await page.evaluate(() => tuneTo(14074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.hz === 14074000 && window.__radio.mode === "2");
  await page.evaluate(() => tuneTo(145500, "fm", { quiet: true })); // 2 m FM: beyond the HF radios' range
  await page.waitForFunction(() => window.__radio.hz === 145500000 && window.__radio.mode === "4");
  assert.equal(await page.evaluate(() => window.__radio.da || false), false, "never sends data-mode commands");
  await new Promise((r) => setTimeout(r, 1600));
  await page.evaluate(() => { window.__radio.hz = 9650000; window.__radio.mode = "5"; });
  await page.waitForFunction(() => listen.kHz === 9650 && listen.mode === "am", null, { timeout: 5000 });
  assert.deepEqual(errors, []);
});

test("ATS Mini panel: older firmware (before 2.41) gets its screen with the hex command", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_ATS.replace("log: false, errors: 0 }", "log: false, errors: 0, version: 236, oldFirmware: true }"));
  await page.addInitScript(() => localStorage.setItem("bw-rig", JSON.stringify({ kind: "atsmini", baud: 115200, autoConnect: false })));
  await page.reload();
  await page.waitForFunction(() => document.getElementById("banner").textContent !== "Loading live data…");
  await page.click("#atsConnect");
  await page.waitForFunction(() => rig.connected && rig.ats.shots >= 2, null, { timeout: 20000 });
  assert.match(await page.evaluate(() => window.__radio.shotCmds), /^C+$/);
  const px = await page.$eval("#atsScreen", (c) => { const g = c.getContext("2d"); return [Array.from(g.getImageData(160, 100, 1, 1).data), Array.from(g.getImageData(160, 0, 1, 1).data)]; });
  assert.deepEqual(px, [[255, 0, 0, 255], [0, 255, 0, 255]]);
  // and the radio still tunes between pictures
  await page.evaluate(() => tuneTo(14074, "usb", { quiet: true }));
  await page.waitForFunction(() => window.__radio.band === 22 && window.__radio.hz === 14074000, null, { timeout: 12000 });
  assert.deepEqual(errors, []);
});

test("Digital voice add-on: hidden until ticked; one click puts a pretend FT-991A on C4FM, never transmits; hotspot link", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.addInitScript(FAKE_FT991A.replace("__GRANTED__", "true"));
  await page.reload();
  await page.waitForFunction(() => rig.connected && rig.hz === 7074000);
  assert.equal(await page.isVisible("#secDv"), false, "hidden until the add-on is ticked");
  await page.click("#optBtn");
  await page.check('#optAddons input[data-addon="dv"]');
  await page.keyboard.press("Escape");
  assert.equal(await page.isVisible("#secDv"), true);
  assert.deepEqual(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-display"))).addons, ["dv"]);
  // 2 m DV calling: frequency, then C4FM
  await page.click('#dvChans button[data-mhz="145.375"]');
  await page.waitForFunction(() => window.__radio.hz === 145375000 && window.__radio.mode === "E");
  assert.match(await page.textContent("#dvNote"), /145\.375 MHz, C4FM \(2 m\)/);
  // A typed frequency on 70 cm
  await page.fill("#dvFreq", "430.4");
  await page.click("#dvGo");
  await page.waitForFunction(() => window.__radio.hz === 430400000 && window.__radio.mode === "E");
  // Outside 2 m / 70 cm: says so, sends nothing
  const before = await page.evaluate(() => window.__radio.sent.length);
  await page.fill("#dvFreq", "28.12");
  await page.click("#dvGo");
  assert.match(await page.textContent("#dvNote"), /2 m \(144–146 MHz\) and 70 cm/);
  assert.equal(await page.evaluate(() => window.__radio.hz), 430400000);
  // No new frequency or mode *set* (FA<digits>, MD0<mode>); the plain FA / MD0 reads from polling are fine.
  assert.ok(await page.evaluate((n) => !window.__radio.sent.slice(n).some((c) => /^(FA\d|MD0\w)/.test(c)), before));
  // Only frequency and mode were ever set: no transmit, MOX or power commands
  assert.deepEqual(await page.evaluate(() => window.__radio.sent.filter((c) => /^(TX|MX|PC|AC)/.test(c))), []);
  // The radio's C4FM shows up in HamShack (FM listen mode)
  await page.waitForFunction(() => rig.modeName === "C4FM" && listen.kHz === 430400, null, { timeout: 6000 });
  // Links to BrandMeister and ukrepeater.net open in a new tab
  assert.equal(await page.getAttribute('#secDv a[href="https://hose.brandmeister.network/"]', "target"), "_blank");
  assert.ok(await page.$('#secDv a[href="https://ukrepeater.net/multimode.html?dmode=FUSION"]'));
  // DMR over the internet: listen in a browser, talk needs AMBE (radio + hotspot, or an app with an AMBE stick)
  assert.match(await page.textContent("#dvNet"), /To listen.*Hoseline.*To talk.*AMBE.*DMR ID/s);
  assert.ok(await page.$('#secDv a[href="https://radioid.net/"]'));
  // Hotspot dashboard: tidied, saved and offered as a link; nonsense refused
  assert.equal(await page.isVisible("#dvHotspotOpen"), false);
  await page.fill("#dvHotspot", "pi-star.local");
  await page.dispatchEvent("#dvHotspot", "change");
  assert.equal(await page.getAttribute("#dvHotspotOpen", "href"), "http://pi-star.local/");
  assert.equal(await page.isVisible("#dvHotspotOpen"), true);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-dv"))).hotspot, "http://pi-star.local/");
  await page.fill("#dvHotspot", "javascript:alert(1)");
  await page.dispatchEvent("#dvHotspot", "change");
  assert.match(await page.textContent("#dvHotNote"), /doesn't look like a web address/);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-dv"))).hotspot, "http://pi-star.local/");
  // Fits a phone
  await page.setViewportSize({ width: 380, height: 800 });
  assert.deepEqual(await page.evaluate(() => [...document.querySelectorAll("#secDv *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.tagName + "#" + e.id).slice(0, 5)), []);
  assert.deepEqual(errors, []);
});

test("space weather forecast comes from the HamShack server, not from NOAA in each browser", { skip }, async (t) => {
  const noaa = [];
  const { page, errors } = await openPage(t);
  page.on("request", (r) => { if (/swpc\.noaa\.gov/.test(r.url())) noaa.push(r.url()); });
  await page.waitForFunction(() => /Highest Kp expected/.test((document.getElementById("bwxFcBody") || {}).textContent || ""));
  const txt = await page.textContent("#bwxFcBody");
  assert.match(txt, /5\.3/);
  assert.match(txt, /15%/, "radio blackout chance from the 3-day text");
  assert.match(txt, /G1 storm/);
  await page.evaluate(() => location.reload());
  await page.waitForFunction(() => /Highest Kp expected/.test((document.getElementById("bwxFcBody") || {}).textContent || ""));
  assert.deepEqual(noaa, [], "the page never asks NOAA itself");
  assert.deepEqual(errors.filter((e) => !/api\/contests|celestrak|ERR_TUNNEL|ERR_NAME|status of 502/.test(e)), []);
});

test("band outlook: the next 12 hours from the Sun, the solar flux and the Kp forecast, with the live spots to compare, and a DX target", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForFunction(() => /Best band this hour/.test((document.getElementById("pfcBody") || {}).textContent || "") && /113/.test(document.getElementById("pfcBody").textContent));
  assert.match(await page.textContent("#secOutlook h2"), /Band outlook: next 12 hours/);
  // 12 hours along the top, after "Band" and "Spots now"; a row per band (160 m to 6 m) and the MUF row
  assert.equal(await page.$$eval("#pfcBody thead th", (th) => th.length), 14);
  assert.match(await page.textContent("#pfcBody thead"), /Spots now/);
  assert.equal(await page.$$eval("#pfcBody tbody tr", (tr) => tr.length), 12);
  assert.equal(await page.$$eval("#pfcBody td.pfc-c", (td) => td.length), 11 * 13);
  // The first hour is the UTC hour we're in, and NOAA's Kp 5.33 shows in the hours it covers
  const heads = await page.$$eval("#pfcBody th.pfc-h", (th) => th.map((x) => [x.textContent, x.title]));
  assert.equal(heads[0][0], String(new Date().getUTCHours()).padStart(2, "0"));
  assert.ok(heads.some(([, title]) => /Kp 5\.3/.test(title)), heads.map((h) => h[1]).join(" | "));
  // Every square says why, in words
  const why = await page.$$eval("#pfcBody td.pfc-c:not(.pfc-live)", (td) => td.map((x) => x.title));
  assert.ok(why.every((w) => / m at \d\d:00 UTC: (Open|Marginal|Closed), /.test(w)), why.slice(0, 3).join(" | "));
  // The live spots column says the same as the band list
  const live20 = await page.getAttribute("#pfcBody tbody tr:nth-child(6) td.pfc-live", "title");
  assert.match(live20, /^20 m now, from the spots: (Open|Marginal|Closed|no data)$/);
  // Part 2, a DX target: pick Japan and the chart judges the path there (and drops "Spots now", which is for anywhere)
  assert.equal(await page.isVisible("#pfcLocWrap"), false);
  await page.selectOption("#pfcTo", "ja");
  await page.waitForFunction(() => /Best band to Japan this hour/.test(document.getElementById("pfcBody").textContent));
  assert.match(await page.textContent("#pfcBody .bwx-facts"), /km.*Beam \d+°, about \d hops?/s);
  assert.doesNotMatch(await page.textContent("#pfcBody thead"), /Spots now/);
  assert.equal(await page.$$eval("#pfcBody td.pfc-c", (td) => td.length), 11 * 12);
  assert.match(await page.getAttribute("#pfcBody th.pfc-h", "title"), /halfway along the path/);
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem("bw-outlook"))).to, "ja");
  // ...or a locator: a half-typed one says so and shows your own sky meanwhile
  await page.selectOption("#pfcTo", "loc");
  assert.equal(await page.isVisible("#pfcLoc"), true);
  await page.fill("#pfcLoc", "FN2");
  await page.waitForFunction(() => /isn't a locator yet/.test(document.getElementById("pfcBody").textContent));
  await page.fill("#pfcLoc", "fn20xr");
  await page.waitForFunction(() => /Best band to FN20xr this hour/.test(document.getElementById("pfcBody").textContent));
  await page.selectOption("#pfcTo", "");
  await page.waitForFunction(() => /Spots now/.test(document.querySelector("#pfcBody thead").textContent));
  assert.equal(await page.isVisible("#pfcLocWrap"), false);
  // A phone: the chart scrolls inside its panel, never the whole page
  await page.setViewportSize({ width: 375, height: 800 });
  await page.waitForTimeout(200);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "the page doesn't scroll sideways");
  assert.deepEqual(errors.filter((e) => !/api\/contests|celestrak|ERR_TUNNEL|ERR_NAME|status of 502/.test(e)), []);
});

test("chat: the website has the chat; the Windows app links to it instead", { skip }, async (t) => {
  const { page, errors } = await openPage(t);
  await page.waitForSelector("#secChat");
  if ((process.env.BW_SERVER || "node") === "go") {
    await page.waitForSelector("#bwcList a[href='https://band-watch.ample.run/']");
    assert.match(await page.textContent("#bwcList"), /The chat is on the HamShack website/);
    assert.equal(await page.isVisible("#secChat .bwc-form"), false, "nothing to type into on the PC app");
    assert.equal(await page.isVisible("#bwcRooms"), false);
    await page.waitForTimeout(6000); // past the 5 second poll: the link stays and no more requests go out
    assert.match(await page.textContent("#bwcList"), /The chat is on the HamShack website/);
  } else {
    await page.waitForFunction(() => /No messages in General yet/.test(document.getElementById("bwcList").textContent));
    assert.equal(await page.isVisible("#secChat .bwc-form"), true);
    assert.equal(await page.$$eval("#bwcRooms button", (b) => b.length), 14);
    // Someone else posts; you report it (two taps); two more people report it and it comes down for everyone.
    const post = (body, ip) => page.evaluate(([b, a]) => fetch("/api/chat", { method: "POST", headers: { "Content-Type": "application/json", "X-Forwarded-For": a }, body: JSON.stringify(b) }).then((r) => r.json()), [body, ip]);
    const { message } = await post({ room: "general", call: "G4BAD", text: "spam spam spam" }, "10.50.0.1");
    await page.evaluate(() => window.BWChat.poll());
    await page.waitForSelector("#bwcList .bwc-acts button:has-text('Report')");
    await page.click("#bwcList .bwc-acts button:has-text('Report')");
    assert.match(await page.textContent("#bwcList .bwc-acts"), /Sure\? Tap again/);
    await page.click("#bwcList .bwc-acts button:has-text('Sure')");
    await page.waitForSelector("#bwcList .bwc-acts button:has-text('Reported')");
    assert.match(await page.textContent("#bwcNote"), /three people report it/);
    await post({ room: "general", report: message.id }, "10.50.0.2");
    assert.equal((await post({ room: "general", report: message.id }, "10.50.0.3")).removed, true);
    await page.evaluate(() => window.BWChat.poll());
    await page.waitForFunction(() => !/spam spam spam/.test(document.getElementById("bwcList").textContent));
  }
  // Feeds the page fetches from other sites (NOAA, CelesTrak) and the contest calendar aren't part of this test.
  assert.deepEqual(errors.filter((e) => !/api\/contests|swpc\.noaa|celestrak|ERR_TUNNEL|ERR_NAME|status of 502/.test(e)), []);
});

/** A stand-in for rtl_tcp with a busy band: several carriers at different strengths, some keyed on and off like CW,
 *  and a wider hump like an SSB voice, over noise. */
function startBusyRtlTcp() {
  const net = require("net");
  const FS = 960000, n = FS * 2;
  const bytes = Buffer.alloc(n * 2);
  // Offsets from the dongle's centre (Hz), amplitude, and on/off keying (cycles per second; 0 = steady)
  const sigs = [[-300000, 9, 0], [-262000, 14, 3], [-241000, 22, 0], [-200000, 6, 5], [-150000, 18, 0], [-90000, 11, 2], [-30000, 7, 0], [40000, 16, 4], [120000, 10, 0], [210000, 20, 1.5], [280000, 8, 0]];
  for (let k = 0; k < n; k++) {
    let re = (Math.random() - 0.5) * 6, im = (Math.random() - 0.5) * 6;
    const t = k / FS;
    for (const [f, a, key] of sigs) {
      if (key && Math.sin(2 * Math.PI * key * t) < 0) continue;
      const ph = 2 * Math.PI * f * t;
      re += a * Math.cos(ph); im += a * Math.sin(ph);
    }
    // A voice-like hump: a few close tones whose levels wander
    for (let j = 0; j < 6; j++) {
      const f = 160000 + j * 450, a = 5 * (1 + Math.sin(2 * Math.PI * (0.7 + j * 0.3) * t));
      const ph = 2 * Math.PI * f * t;
      re += a * Math.cos(ph); im += a * Math.sin(ph);
    }
    bytes[2 * k] = Math.max(0, Math.min(255, Math.round(127.5 + re)));
    bytes[2 * k + 1] = Math.max(0, Math.min(255, Math.round(127.5 + im)));
  }
  const state = { sockets: new Set() };
  const server = net.createServer((sock) => {
    state.sockets.add(sock);
    sock.write(Buffer.from([0x52, 0x54, 0x4c, 0x30, 0, 0, 0, 6, 0, 0, 0, 29]));
    let pos = 0;
    const timer = setInterval(() => {
      const len = FS * 2 * 0.02;
      const out = Buffer.alloc(len);
      for (let i = 0; i < len; i++) { out[i] = bytes[pos]; pos = (pos + 1) % bytes.length; }
      if (!sock.destroyed) sock.write(out);
    }, 20);
    sock.on("data", () => {});
    sock.on("close", () => { clearInterval(timer); state.sockets.delete(sock); });
    sock.on("error", () => {});
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve({ server, state, port: server.address().port })));
}

test("3D band scope: off until asked, says it needs the live receiver, then builds a terrain from the RTL-SDR", { skip }, async (t) => {
  const fake = await startBusyRtlTcp();
  t.after(() => { for (const s of fake.state.sockets) s.destroy(); fake.server.close(); });
  const { page, errors } = await openPage(t);
  assert.equal(await page.isVisible("#scope3dBox"), false, "off to start with");
  await page.click("#scope3dBtn");
  assert.equal(await page.getAttribute("#scope3dBtn", "aria-pressed"), "true");
  assert.match(await page.textContent("#scope3dMsg"), /start the live scope/);
  assert.equal(await page.isVisible("#scope3dBox"), false, "nothing to show without the receiver");

  await page.selectOption("#lsRx", "rtl");
  await page.fill("#rtlAddr", `127.0.0.1:${fake.port}`);
  await page.press("#rtlAddr", "Enter");
  await page.fill("#lsFreq", "14200");
  await page.press("#lsFreq", "Enter");
  await page.click("#lsGo");
  await page.waitForFunction(() => /Connected/.test(document.getElementById("rtlStatus").textContent));
  await page.click('#scopeBands button[data-b="20"]');
  await page.click('#scopeSpan button[data-s="full"]');
  await page.waitForFunction(() => !document.getElementById("scope3dBox").hidden);
  await page.evaluate(() => document.getElementById("scope3dBox").scrollIntoView({ block: "center" }));
  await page.waitForFunction(() => scope3d.view && scope3d.view.ring.count >= 40, null, { timeout: 15000 });
  assert.match(await page.textContent("#scope3dMsg"), /signals rising above the noise/);
  // Peaks stand up out of the floor, and the tuned line is in the span
  const st = await page.evaluate(() => { const r = scope3d.view.ring.get(0); return { max: Math.max(...r), span: scope3d.view.span, marker: scope3d.view.marker }; });
  assert.ok(st.max > 0.4, `signals stand up (${st.max})`);
  assert.ok(st.marker >= st.span[0] && st.marker <= st.span[1], "the tuned frequency is on the 3D scope");
  if (process.env.SHOT_3D) await page.locator("#scopeTitle").evaluate((e) => e.scrollIntoView());
  if (process.env.SHOT_3D) await page.screenshot({ path: process.env.SHOT_3D, clip: await (async () => { const a = await page.locator("#scopeTitle").boundingBox(), b = await page.locator("#scope3dBox").boundingBox(); return { x: 0, y: a.y - 8, width: 1200, height: b.y + b.height - a.y + 16 }; })() });
  // Pop out: the 3D view goes into a window of its own and keeps drawing there; closing it brings it back
  const [popup] = await Promise.all([page.waitForEvent("popup"), page.click("#scope3dPop")]);
  await page.waitForFunction(() => scope3d.popView && scope3d.popView.ring.count >= 10, null, { timeout: 10000 });
  assert.equal(await page.isVisible("#scope3dBox"), false, "not drawn twice");
  assert.match(await page.textContent("#scope3dMsg"), /in its own window/);
  assert.equal(await page.textContent("#scope3dPop"), "Back on the page");
  assert.match(await popup.title(), /3D band scope/);
  const lit = await popup.evaluate(() => { const c = document.getElementById("c"), d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 16) if (d[i + 3] > 0) n++; return n; });
  assert.ok(lit > 1000, `the popped-out window draws (${lit})`);
  if (process.env.SHOT_3D_POP) { await popup.setViewportSize({ width: 960, height: 460 }); await page.waitForTimeout(800); await popup.screenshot({ path: process.env.SHOT_3D_POP }); }
  await page.click("#scope3dPop");
  await page.waitForFunction(() => !document.getElementById("scope3dBox").hidden);
  assert.equal(await page.textContent("#scope3dPop"), "Pop out");
  // Switching it off hides it, and the choice is remembered
  await page.click("#scope3dBtn");
  assert.equal(await page.isVisible("#scope3dBox"), false);
  assert.equal(await page.evaluate(() => localStorage.getItem("bw-scope-3d")), "off");
  assert.deepEqual(errors, []);
  await page.click("#lsStop");
});
