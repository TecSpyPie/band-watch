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

const cells = (t) => t.rows.map((r) => [r.name, ...t.bands.map((b) => (r.cells[b] ? `${r.cells[b].qsos.length}/${r.cells[b].confirmed}` : ""))]);

test("table: a row for each country, a square for each band, Other last", () => {
  const t = W.table(log(), "all", "all");
  assert.deepStrictEqual(t.bands, ["40m", "20m", "15m", "70cm"]);
  assert.deepStrictEqual(cells(t), [
    ["Germany", "1/0", "1/1", "", ""],
    ["Japan", "", "1/1", "1/0", ""],
    ["United States", "", "1/0", "", ""],
    ["Other", "", "", "", "1/1"],
  ]);
});

test("table: still to confirm finds a country confirmed on one band but not another", () => {
  assert.deepStrictEqual(W.table(log(), "all", "need").rows.map((r) => r.name), ["Germany", "Japan", "United States"]);
  assert.deepStrictEqual(W.table(log(), "all", "ok").rows.map((r) => r.name), ["Germany", "Japan", "Other"]);
});

test("table: a picked band chooses the rows by that band, and keeps every column", () => {
  const t = W.table(log(), "20M", "need");
  assert.deepStrictEqual(t.rows.map((r) => r.name), ["United States"]);
  assert.strictEqual(t.bands.length, 4);
  assert.deepStrictEqual(W.table(log(), "40m", "all").rows.map((r) => r.name), ["Germany"]);
});

test("table: totals count known countries on each band, whatever is shown", () => {
  for (const show of ["all", "ok", "need"]) {
    const t = W.table(log(), "all", show);
    assert.deepStrictEqual(t.totals, { "40m": { worked: 1, confirmed: 0 }, "20m": { worked: 3, confirmed: 2 }, "15m": { worked: 1, confirmed: 0 }, "70cm": { worked: 0, confirmed: 0 } });
    assert.deepStrictEqual([t.slots, t.slotsOk], [5, 2]);
  }
});

test("table: a contact with no band is left out, and an empty log gives an empty table", () => {
  assert.deepStrictEqual(W.table([{ call: "DL1ABC", band: "" }, { call: "JA1ABC" }], "all", "all"), { bands: [], rows: [], totals: {}, slots: 0, slotsOk: 0 });
  assert.deepStrictEqual(W.table([], "all", "all").rows, []);
});

test("need: a spotted station is a new country, a country on a new band, or neither", () => {
  const log = [
    { call: "A71EM", band: "10m" }, { call: "a71xx", band: "15M" }, { call: "W1AW", band: "20m" },
    { call: "VK2ABC", band: "40m" }, { call: "XZ9ZZZ", band: "20m" }, // XZ: a prefix HamShack doesn't know
  ];
  const have = W.haveIndex(log);
  assert.deepEqual(W.need(have, "JA1XYZ", "20m"), { kind: "country", country: "Japan" });
  assert.deepEqual(W.need(have, "A71AB", "20m"), { kind: "band", country: "Qatar" });
  assert.deepEqual(W.need(have, "A71AB", "15m"), { kind: "", country: "Qatar" }, "bands are matched whatever their case");
  assert.equal(W.need(have, "K1ABC", "20m").kind, "", "another US station on a band already worked");
  assert.equal(W.need(have, "K1ABC", "").kind, "", "no band: only a new country can be told");
  assert.equal(W.need(have, "K1ABC/MM", "20m").kind, "", "at sea counts for no country, so it's never marked");
  assert.equal(W.need(have, "XZ1A", "20m").kind, "", "an unknown prefix is never marked, even though Other is in the log");
  assert.equal(W.need(W.haveIndex([]), "JA1XYZ", "20m").kind, "", "an empty log marks nothing (everything would be new)");
  assert.equal(W.need(null, "JA1XYZ", "20m").kind, "");
});

test("modeGroup: the log's and the DX cluster's mode words as CW, Phone or Data", () => {
  assert.equal(W.modeGroup("CW"), "CW");
  for (const m of ["SSB", "usb", "LSB", "AM", "FM", "DIGITALVOICE"]) assert.equal(W.modeGroup(m), "Phone", m);
  for (const m of ["FT8", "FT4", "RTTY", "PSK31", "JS8", "SSTV", "WSPR", "DIGI"]) assert.equal(W.modeGroup(m), "Data", m);
  assert.equal(W.modeGroup(""), "");
  assert.equal(W.modeGroup(undefined), "");
});

test("need: a new mode for a country, and a band still to confirm", () => {
  const log = [
    { call: "DL1ABC", band: "20m", mode: "SSB", lotwR: "20261201" }, { call: "DL2XYZ", band: "40m", mode: "FT8" },
    { call: "JA1ABC", band: "20m", mode: "CW" },
  ];
  const have = W.haveIndex(log);
  assert.equal(have.anyOk, true);
  assert.deepEqual(W.need(have, "DK0AA", "20m", "CW"), { kind: "mode", country: "Germany", mode: "CW" }, "Germany never worked in CW");
  assert.equal(W.need(have, "DK0AA", "20m", "SSB").kind, "", "Germany on 20 m in phone: worked and confirmed");
  assert.equal(W.need(have, "DK0AA", "20m", "DIGI").kind, "", "data counts on any band");
  assert.equal(W.need(have, "DK0AA", "20m", "").kind, "", "an unknown mode is never a new mode");
  assert.deepEqual(W.need(have, "DK0AA", "40m", "DIGI"), { kind: "confirm", country: "Germany" }, "worked on 40 m, nothing confirmed there");
  assert.equal(W.need(have, "JA2ZZ", "20m", "SSB").kind, "mode", "a new mode comes before a band to confirm");
  assert.equal(W.need(have, "JA2ZZ", "20m", "CW").kind, "confirm");
  assert.equal(W.need(have, "JA2ZZ", "15m", "SSB").kind, "band", "a new band comes before a new mode");
  assert.equal(W.need(have, "DK0AA", "", "DIGI").kind, "", "no band: nothing to confirm");

  // Someone who doesn't use LoTW never sees "Not confirmed"
  const noLotw = W.haveIndex(log.map(({ lotwR, ...q }) => q));
  assert.equal(noLotw.anyOk, false);
  assert.equal(W.need(noLotw, "DK0AA", "40m", "DIGI").kind, "");
  // A log with no modes at all (an old import) never marks a new mode
  assert.equal(W.need(W.haveIndex([{ call: "DL1ABC", band: "20m" }]), "DK0AA", "20m", "CW").kind, "");
});

test("need: Australia's islands count on their own (as on the DX cluster)", () => {
  assert.equal(W.countryOf("VK9XX"), "Christmas I.");
  assert.equal(W.countryOf("VK9CZ"), "Cocos (Keeling) Is.");
  assert.equal(W.countryOf("VK9LA"), "Lord Howe I.");
  assert.equal(W.countryOf("VK9NT"), "Norfolk I.");
  assert.equal(W.countryOf("VK2ABC"), "Australia");
  const have = W.haveIndex([{ call: "VK2ABC", band: "20m" }]);
  assert.equal(W.need(have, "VK9XX", "20m").kind, "country", "Christmas Island is new even with Australia worked");
});
