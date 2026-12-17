"use strict";
// The Worked map's sums: the country from a callsign, and what's worked or confirmed.
const test = require("node:test");
const assert = require("node:assert");
const W = require("../public/js/worked-data.js");

const log = () => [
  { id: "a", call: "DL1ABC", band: "20m", mode: "FT8", grid: "JO62qm", date: "20261201", lotwS: "20261202", lotwR: "20261203" },
  { id: "b", call: "DL2XYZ", band: "40m", mode: "CW", grid: "JO62", date: "20261202" },
  { id: "c", call: "JA1ABC", band: "15m", mode: "FT4", grid: "PM95", date: "20261203", lotwS: "20261204" },
  { id: "d", call: "JA2ABC", band: "20M", mode: "FT8", grid: "PM84", date: "20261203", lotwR: "Y" },
  { id: "e", call: "QQ1ABC", band: "70cm", mode: "FM", grid: "", date: "20261204", lotwR: "20261205" },
  { id: "f", call: "W1AW", band: "20m", mode: "SSB", grid: "nonsense", date: "20261204" },
];

test("country from the prefix, with UK clubs and Russia in the right place", () => {
  const want = {
    G4ABC: "England", M3VRV: "England", "2E0ABC": "England", GX4ABC: "England", GM4ABC: "Scotland", GS4ABC: "Scotland", MS0ABC: "Scotland",
    MW0ABC: "Wales", GC4ABC: "Wales", GI4ABC: "Northern Ireland", MN0ABC: "Northern Ireland", GT4ABC: "Isle of Man", GH4ABC: "Jersey", GP4ABC: "Guernsey",
    UA3ABC: "European Russia", RK3ABC: "European Russia", RN6ABC: "European Russia", R3ABC: "European Russia",
    UA9ABC: "Asiatic Russia", R0ABC: "Asiatic Russia", R9ABC: "Asiatic Russia", RA8ABC: "Asiatic Russia", RK0ABC: "Asiatic Russia",
    UA2FAA: "Kaliningrad", R2FAA: "Kaliningrad", UR5ABC: "Ukraine", UN7ABC: "Kazakhstan",
    EA8ABC: "Canary Is.", EA1ABC: "Spain", KH6ABC: "Hawaii", K1ABC: "United States", JA1ABC: "Japan",
    "9A1AA": "Croatia", QQ1ABC: "Other", "": "Other",
  };
  for (const [c, name] of Object.entries(want)) assert.strictEqual(W.countryOf(c), name, c || "(empty)");
});

test("country for a visitor, a portable station and one at sea", () => {
  assert.strictEqual(W.countryOf("EA8/G4ABC"), "Canary Is.");
  assert.strictEqual(W.countryOf("M/DL1ABC"), "England");
  assert.strictEqual(W.countryOf("MM/DL1ABC/P"), "Scotland");
  assert.strictEqual(W.countryOf("g4abc/p"), "England");
  assert.strictEqual(W.countryOf("DL1ABC/M"), "Germany");
  assert.strictEqual(W.countryOf("DL1ABC/QRP"), "Germany");
  assert.strictEqual(W.countryOf("W1AW/4"), "United States");
  assert.strictEqual(W.countryOf("G4ABC/MM"), "Other");
  assert.strictEqual(W.countryOf("G4ABC/AM"), "Other");
});

test("counts worked and confirmed countries and squares, all bands", () => {
  const s = W.summary(log(), "all");
  assert.deepStrictEqual([s.contacts, s.contactsOk], [6, 3]);
  assert.deepStrictEqual(s.countries.map((c) => [c.name, c.qsos.length, c.confirmed]),
    [["Germany", 2, 1], ["Japan", 2, 1], ["Other", 1, 1], ["United States", 1, 0]]);
  assert.deepStrictEqual([s.countryCount, s.countryOk], [3, 2], "an unknown prefix isn't counted as a country");
  assert.deepStrictEqual(s.grids.map((g) => [g.name, g.confirmed]), [["JO62", 1], ["PM84", 1], ["PM95", 0]]);
  assert.strictEqual(s.gridOk, 2);
});

test("one band: a country confirmed on 20m isn't confirmed on 40m", () => {
  const s40 = W.summary(log(), "40m");
  assert.deepStrictEqual([s40.contacts, s40.countryCount, s40.countryOk, s40.gridOk], [1, 1, 0, 0]);
  assert.strictEqual(W.summary(log(), "20m").contacts, 3, "20m and 20M are the same band");
  assert.strictEqual(W.summary([], "all").contacts, 0);
});

test("picks confirmed, or still to confirm", () => {
  const c = W.summary(log(), "all").countries;
  assert.deepStrictEqual(W.pick(c, "ok").map((x) => x.name), ["Germany", "Japan", "Other"]);
  assert.deepStrictEqual(W.pick(c, "need").map((x) => x.name), ["United States"]);
  assert.strictEqual(W.pick(c, "all").length, 4);
});

test("bands in order, longest first", () => {
  assert.deepStrictEqual(W.bands(log()), ["40m", "20m", "15m", "70cm"]);
  assert.deepStrictEqual(W.bands([{ band: "2m" }, { band: "160m" }, { band: "" }, {}]), ["160m", "2m"]);
});

test("the signature changes on a confirmation or an edit, not otherwise", () => {
  const a = log(), b = log();
  assert.strictEqual(W.signature(a), W.signature(b));
  b[2].lotwR = "20261210";
  assert.notStrictEqual(W.signature(a), W.signature(b));
  const c = log(); c[5].grid = "FN31";
  assert.notStrictEqual(W.signature(a), W.signature(c));
});
