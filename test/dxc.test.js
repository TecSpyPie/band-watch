"use strict";
// DX cluster spots from HamQTH.com: tidying, merging repeats, filters, and the modes for Listen and the logbook.
const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../public/js/dxc-data.js");
const { hamqthSpots } = require("./fixtures/dxc.js");

const tidied = () => hamqthSpots().spots.map(D.tidy).filter(Boolean);

test("tidy: HamQTH's spot in HamShack's shape; junk is dropped", () => {
  const s = tidied();
  assert.equal(s.length, 4);
  assert.deepEqual({ ...s[0], time: "" }, {
    call: "A71EM", kHz: 28003.6, mode: "CW", by: "W3LPL", note: "Heard in MD", time: "",
    country: "Qatar", cont: "AS", lotw: true,
  });
  assert.match(s[0].time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.000Z$/);
  assert.equal(D.tidy({ dxcall: "G0ABC", freq: "14025.04", mode: "rtty?", continent: "XX", time: "nonsense" }).mode, "");
  assert.equal(D.tidy({ dxcall: "G0ABC", freq: "14025.04" }).kHz, 14025);
  assert.equal(D.tidy({ dxcall: "G0ABC", freq: 50 }), null, "below 100 kHz");
  assert.equal(D.tidy(null), null);
  assert.equal(D.tidy({ dxcall: "G0ABC", freq: 14025, comment: "x".repeat(500) }).note.length, 120);
});

test("merge: the same station within 1 kHz is one row, newest first, each spotter once", () => {
  const m = D.merge(tidied());
  assert.deepEqual(m.map((s) => `${s.call} ${s.kHz}`), ["A71EM 28003.6", "VK9XX 14195", "ZL2DX 7074"]);
  assert.deepEqual(m[0].spotters, ["W3LPL", "DL1ABC"]);
  assert.equal(m[0].note, "Heard in MD", "the newest comment is kept");
  // 3 kHz apart is a different signal (another band segment, or a split)
  const two = D.merge([{ call: "K1A", kHz: 14025, time: "2", by: "A" }, { call: "K1A", kHz: 14028, time: "1", by: "B" }]);
  assert.equal(two.length, 2);
});

test("shown: band, mode and continent filters; an unknown mode passes any mode filter", () => {
  const m = D.merge([...tidied(), D.tidy({ dxcall: "OH0X", freq: 14010, continent: "EU", time: new Date().toISOString() })]);
  const bandOf = (k) => (k >= 14000 && k <= 14350 ? "20" : k >= 28000 && k <= 29700 ? "10" : k >= 7000 && k <= 7200 ? "40" : null);
  const calls = (f) => D.shown(m, { band: "all", mode: "all", cont: "all", bandOf, ...f }).map((s) => s.call).sort();
  assert.deepEqual(calls({}), ["A71EM", "OH0X", "VK9XX", "ZL2DX"]);
  assert.deepEqual(calls({ band: "20" }), ["OH0X", "VK9XX"]);
  assert.deepEqual(calls({ mode: "cw" }), ["A71EM", "OH0X"]);
  assert.deepEqual(calls({ mode: "data" }), ["OH0X", "ZL2DX"]);
  assert.deepEqual(calls({ cont: "OC" }), ["VK9XX", "ZL2DX"]);
  assert.deepEqual(calls({ cont: "OC", mode: "ssb", band: "20" }), ["VK9XX"]);
});

test("listenMode and logMode", () => {
  assert.equal(D.listenMode({ mode: "CW", kHz: 7010 }), "cw");
  assert.equal(D.listenMode({ mode: "SSB", kHz: 7150 }), "lsb");
  assert.equal(D.listenMode({ mode: "SSB", kHz: 5357 }), "usb", "60 m is upper sideband");
  assert.equal(D.listenMode({ mode: "SSB", kHz: 14195 }), "usb");
  assert.equal(D.listenMode({ mode: "DIGI", kHz: 7074 }), "usb");
  assert.equal(D.listenMode({ mode: "", kHz: 7074 }), "");
  assert.equal(D.logMode({ mode: "DIGI", note: "FT4 calling JA" }), "FT4");
  assert.equal(D.logMode({ mode: "DIGI", note: "rtty contest" }), "RTTY");
  assert.equal(D.logMode({ mode: "DIGI", note: "" }), "FT8");
  assert.equal(D.logMode({ mode: "DIGI", note: "SOFT8 is not FT8x" }), "FT8", "only whole words");
  assert.equal(D.logMode({ mode: "SSB" }), "SSB");
  assert.equal(D.logMode({ mode: "" }), "");
});
