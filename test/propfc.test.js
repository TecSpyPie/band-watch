"use strict";
const test = require("node:test");
const assert = require("node:assert");
const P = require("../public/js/propfc.js");

const UK = { lat: 53.5, lon: -1 };
const at = (y, m, d, h) => Date.UTC(y, m - 1, d, h);
const hourAt = (out, utcHour) => out.hours.find((h) => new Date(h.t).getUTCHours() === utcHour);

test("sunspot number from the solar flux", () => {
  assert.ok(P.ssnFromSfi(63) < 1);
  assert.ok(Math.abs(P.ssnFromSfi(150) - 105) < 3, String(P.ssnFromSfi(150)));
  assert.ok(Math.abs(P.ssnFromSfi(200) - 156) < 4, String(P.ssnFromSfi(200)));
  assert.ok(Number.isNaN(P.ssnFromSfi("nonsense")));
});

test("the Sun: high at midday in June, below the horizon at midnight, greyline near sunset", () => {
  assert.ok(P.sunElevation(UK.lat, UK.lon, at(2026, 6, 21, 12)) > 55);
  assert.ok(P.sunElevation(UK.lat, UK.lon, at(2026, 11, 29, 0)) < -40);
  assert.strictEqual(P.sunWord(P.sunElevation(UK.lat, UK.lon, at(2026, 11, 29, 12))), "day");
  assert.strictEqual(P.sunWord(P.sunElevation(UK.lat, UK.lon, at(2026, 11, 29, 16))), "grey");
  assert.strictEqual(P.sunWord(P.sunElevation(UK.lat, UK.lon, at(2026, 11, 29, 22))), "night");
});

test("a winter day in the UK with a good Sun: high bands by day, low bands by night", () => {
  const out = P.outlook({ ...UK, sfi: 150, kpNow: 2, kpRows: [], now: at(2026, 11, 29, 0), hours: 24 });
  assert.strictEqual(out.hours.length, 24);
  const noon = hourAt(out, 12), night = hourAt(out, 22);
  assert.strictEqual(noon.bands["15"].state, "open");
  assert.strictEqual(noon.bands["160"].state, "shut");
  assert.match(noon.bands["160"].why, /D layer/);
  assert.strictEqual(night.bands["160"].state, "open");
  assert.strictEqual(night.bands["80"].state, "open");
  assert.strictEqual(night.bands["15"].state, "shut");
  assert.match(night.bands["15"].why, /highest usable frequency/);
  assert.ok(noon.muf > 2 * night.muf - 5, "the MUF rises by day");
  assert.ok(noon.muf > 24 && noon.muf < 35, String(noon.muf));
  assert.strictEqual(P.bestBand(noon), "12");
  assert.strictEqual(P.bestBand(night), "30");
});

test("a quiet Sun keeps the high bands shut; a busy one opens 10 m", () => {
  const low = hourAt(P.outlook({ ...UK, sfi: 68, now: at(2026, 11, 29, 12), hours: 1 }), 12);
  const high = hourAt(P.outlook({ ...UK, sfi: 230, now: at(2026, 11, 29, 12), hours: 1 }), 12);
  assert.strictEqual(low.bands["10"].state, "shut");
  assert.strictEqual(low.bands["15"].state, "shut");
  assert.notStrictEqual(low.bands["20"].state, "shut");
  assert.strictEqual(high.bands["10"].state, "open");
  assert.ok(high.muf > low.muf + 10);
  // 6 m only opens by F2 at the very top of a cycle: never "best", whatever happens
  assert.notStrictEqual(P.bestBand(high), "6");
});

test("summer midday: the D layer takes the low bands, the evening brings them back", () => {
  const out = P.outlook({ ...UK, sfi: 150, now: at(2026, 6, 21, 0), hours: 24 });
  assert.strictEqual(hourAt(out, 12).bands["80"].state, "shut");
  assert.notStrictEqual(hourAt(out, 12).bands["40"].state, "open");
  assert.strictEqual(hourAt(out, 23).bands["80"].state, "open");
});

test("a geomagnetic storm lowers the MUF, more so nearer the poles", () => {
  const t = at(2026, 11, 29, 12);
  const quiet = P.estimate({ ...UK, t, sfi: 150, kp: 2 }), storm = P.estimate({ ...UK, t, sfi: 150, kp: 7 });
  const southQuiet = P.estimate({ lat: 40, lon: -1, t, sfi: 150, kp: 2 }), southStorm = P.estimate({ lat: 40, lon: -1, t, sfi: 150, kp: 7 });
  assert.ok(storm.muf < quiet.muf * 0.85);
  assert.ok(storm.muf / quiet.muf < southStorm.muf / southQuiet.muf);
  assert.match(P.rate(7.1, storm).why, /storm/);
  // Kp 3 or less: no change
  assert.strictEqual(P.estimate({ ...UK, t, sfi: 150, kp: 0 }).muf, P.estimate({ ...UK, t, sfi: 150, kp: 3 }).muf);
});

test("Kp for each hour comes from NOAA's 3-hour slots, else the Kp now", () => {
  const t0 = at(2026, 11, 29, 0);
  const rows = [{ t: t0, kp: 2 }, { t: t0 + 3 * 3600e3, kp: 6.33 }, { t: NaN, kp: 9 }];
  assert.strictEqual(P.kpAt(rows, t0 + 3600e3, 1), 2);
  assert.strictEqual(P.kpAt(rows, t0 + 4 * 3600e3, 1), 6.33);
  assert.strictEqual(P.kpAt(rows, t0 + 7 * 3600e3, 1), 1);
  assert.ok(Number.isNaN(P.kpAt([], t0, undefined)));
  const out = P.outlook({ ...UK, sfi: 120, kpRows: rows, kpNow: 1, now: t0 + 1800e3, hours: 8 });
  assert.deepStrictEqual(out.hours.map((h) => h.kp), [2, 2, 2, 6.33, 6.33, 6.33, 1, 1]);
});

test("without a solar flux or Kp it still gives a middling outlook", () => {
  const out = P.outlook({ ...UK, sfi: undefined, kpNow: undefined, now: at(2026, 11, 29, 12), hours: 12 });
  assert.strictEqual(out.hours.length, 12);
  assert.ok(out.hours.every((h) => Number.isFinite(h.muf) && h.kp === 2));
});

test("columns are whole UTC hours starting with the one we're in", () => {
  const out = P.outlook({ ...UK, sfi: 120, now: at(2026, 11, 29, 14) + 47 * 60e3, hours: 12 });
  assert.strictEqual(out.hours[0].t, at(2026, 11, 29, 14));
  assert.strictEqual(out.hours[11].t, at(2026, 11, 30, 1));
  assert.strictEqual(out.hours[0].mid, at(2026, 11, 29, 14) + 1800e3);
});

test("what changes, in plain words, soonest first", () => {
  const out = P.outlook({ ...UK, sfi: 150, kpNow: 2, now: at(2026, 11, 29, 10), hours: 12 });
  const lines = P.changes(out);
  assert.ok(lines.length >= 3 && lines.length <= 5, lines.join(" | "));
  assert.ok(lines.includes("80 m should open about 14:00 UTC"), lines.join(" | "));
  assert.ok(lines.some((l) => /^15 m should close about 1[5-7]:00 UTC$/.test(l)), lines.join(" | "));
  assert.ok(lines.every((l) => /^\d+ m should (open|close) about \d\d:00 UTC$/.test(l)));
  assert.strictEqual(P.changes(out, 2).length, 2);
});

test("the chart: a table with a row per band, an hour per column, live spots first, and the MUF", () => {
  const out = P.outlook({ ...UK, sfi: 150, now: at(2026, 11, 29, 12), hours: 12 });
  const html = P.tableHtml(out, { now: { 20: "open", 15: "marg" }, localTime: () => "12:00" });
  assert.strictEqual((html.match(/<tr>/g) || []).length, 1 + P.BANDS.length);
  assert.strictEqual((html.match(/class="pfc-c pfc-/g) || []).length, P.BANDS.length * 13);
  assert.match(html, /Spots now/);
  assert.match(html, /title="20 m now, from the spots: Open"/);
  assert.match(html, /title="160 m now, from the spots: no data"/);
  assert.match(html, /12:00 UTC \(12:00 your time\)/);
  assert.match(html, /<tr class="pfc-muf">/);
  // 10 m at the top, 160 m at the bottom, like the band list
  assert.ok(html.indexOf(">10 m<") < html.indexOf(">160 m<"));
  const plain = P.tableHtml(out);
  assert.doesNotMatch(plain, /Spots now/);
  assert.doesNotMatch(plain, /your time/);
});
