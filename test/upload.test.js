"use strict";
const test = require("node:test");
const assert = require("node:assert");
const U = require("../public/js/upload-data.js");

const log = () => [
  { id: "a", call: "G4ABC", date: "20261201", time: "1200", band: "20m", mode: "FT8", kHz: 14074 },
  { id: "b", call: "JA1ABC", date: "20261130", time: "0830", band: "15m", mode: "FT4", kHz: 21140 },
  { id: "c", call: "EA8XYZ/P", date: "20261202", time: "1915", band: "40m", mode: "SSB", kHz: 7150 },
  { id: "d", call: "W1AW", date: "20261202", time: "2000", band: "20m", mode: "CW", kHz: 14030 },
  { id: "e", call: "W1AW", date: "20261202", time: "2010", band: "20m", mode: "SSB", kHz: 14250 },
];

test("reads ADIF records and the header, byte lengths and lower-case names", () => {
  const recs = U.parseAdif("Made by X <PROGRAMID:4>LoTW <APP_LoTW_NUMREC:1>2 <eoh>\n<call:5>G4ABC <name:4>Zoë <band:3>20m <eor>\n<CALL:4>W1AW<EOR>");
  assert.strictEqual(recs.length, 2);
  assert.deepStrictEqual(recs[0], { CALL: "G4ABC", NAME: "Zoë", BAND: "20m" });
  assert.strictEqual(recs.header.PROGRAMID, "LoTW");
  assert.strictEqual(recs.header.APP_LOTW_NUMREC, "2");
  assert.strictEqual(U.parseAdif("").length, 0);
});

test("knows a LoTW report from an ordinary log", () => {
  assert.ok(U.isLotwReport(U.parseAdif("ARRL Logbook of the World Status Report\n<PROGRAMID:4>LoTW\n<eoh>\n<CALL:4>W1AW <QSL_RCVD:1>Y <eor>")));
  assert.ok(U.isLotwReport(U.parseAdif("<APP_LoTW_LASTQSL:19>2026-12-01 10:00:00 <eoh><CALL:4>W1AW <eor>")));
  assert.ok(U.isLotwReport(U.parseAdif("<CALL:4>W1AW <QSL_RCVD:1>N <APP_LoTW_MODEGROUP:2>CW <eor>")), "no header, but LoTW's own fields");
  assert.ok(!U.isLotwReport(U.parseAdif("<PROGRAMID:8>HamShack <eoh><CALL:4>W1AW <QSL_RCVD:1>Y <eor>")));
  assert.ok(!U.isLotwReport(U.parseAdif("<CALL:4>W1AW <eor>")));
});

test("lists what's not sent yet, oldest first, and marks a batch as sent", () => {
  const q = log();
  assert.deepStrictEqual(U.unsent(q, "lotw").map((x) => x.id), ["b", "a", "c", "d", "e"]);
  assert.strictEqual(U.markSent(q, ["a", "b"], "lotw", "20261205"), 2);
  assert.strictEqual(U.markSent(q, ["a"], "lotw", "20261206"), 0, "already sent stays as it was");
  assert.strictEqual(q[0].lotwS, "20261205");
  assert.deepStrictEqual(U.unsent(q, "lotw").map((x) => x.id), ["c", "d", "e"]);
  assert.deepStrictEqual(U.unsent(q, "clublog").map((x) => x.id), ["b", "a", "c", "d", "e"], "each service on its own");
  U.markSent(q, ["c"], "clublog", "20261205");
  assert.strictEqual(q[2].clS, "20261205");
  assert.deepStrictEqual(U.summary(q), { lotwNew: 3, clublogNew: 4, confirmed: 0, lotwSent: 2 });
  assert.strictEqual(U.clearSent(q, "lotw"), 2);
  assert.strictEqual(U.unsent(q, "lotw").length, 5);
  assert.strictEqual(q[2].clS, "20261205", "starting LoTW again leaves Club Log alone");
  assert.deepStrictEqual(U.unsent(q, "qrz"), []);
});

test("a confirmed contact never needs sending to LoTW again, even after Start again", () => {
  const q = log();
  q[0].lotwR = "20261203";
  assert.ok(!U.unsent(q, "lotw").some((x) => x.id === "a"));
});

test("the upload status goes into ADIF and comes back out", () => {
  const f = U.statusToAdif({ lotwS: "20261205", lotwR: "20261206", clS: "Y" });
  assert.deepStrictEqual(f, [["LOTW_QSL_SENT", "Y"], ["LOTW_QSLSDATE", "20261205"], ["LOTW_QSL_RCVD", "Y"], ["LOTW_QSLRDATE", "20261206"], ["CLUBLOG_QSO_UPLOAD_STATUS", "Y"]]);
  assert.deepStrictEqual(U.statusToAdif({}), []);
  assert.deepStrictEqual(U.statusFromAdif({ LOTW_QSL_SENT: "Y", LOTW_QSLSDATE: "20261205", LOTW_QSL_RCVD: "y", CLUBLOG_QSO_UPLOAD_STATUS: "Y", CLUBLOG_QSO_UPLOAD_DATE: "20261201" }),
    { lotwS: "20261205", lotwR: "Y", clS: "20261201" });
  assert.deepStrictEqual(U.statusFromAdif({ LOTW_QSL_SENT: "N", CLUBLOG_QSO_UPLOAD_STATUS: "M" }), {});
});

test("an edit to the call, band, mode or time means sending again; a name or note doesn't", () => {
  const a = log()[0];
  assert.ok(!U.keyChanged(a, { ...a, name: "Ann", note: "nice" }));
  assert.ok(!U.keyChanged(a, { ...a, call: "g4abc" }));
  assert.ok(U.keyChanged(a, { ...a, call: "G4ABD" }));
  assert.ok(U.keyChanged(a, { ...a, band: "40m" }));
  assert.ok(U.keyChanged(a, { ...a, time: "1201" }));
  assert.ok(U.keyChanged(a, { ...a, mode: "FT4" }));
});

test("LoTW mode groups", () => {
  assert.strictEqual(U.modeGroup("CW"), "CW");
  assert.strictEqual(U.modeGroup("SSB"), "PHONE");
  assert.strictEqual(U.modeGroup("FM"), "PHONE");
  assert.strictEqual(U.modeGroup("FT8"), "DATA");
  assert.strictEqual(U.modeGroup("PSK31"), "DATA");
  assert.strictEqual(U.modeGroup(""), "");
});

test("a LoTW report marks confirmations, matching within 30 minutes and by the mode when two contacts fit", () => {
  const q = log();
  const report = U.parseAdif(`ARRL Logbook of the World Status Report
<PROGRAMID:4>LoTW <APP_LoTW_NUMREC:1>6 <eoh>
<CALL:5>G4ABC <BAND:3>20M <MODE:3>FT8 <QSO_DATE:8>20261201 <TIME_ON:6>121400 <QSL_RCVD:1>Y <QSLRDATE:8>20261203 <eor>
<CALL:6>JA1ABC <BAND:3>15M <MODE:4>MFSK <SUBMODE:3>FT4 <QSO_DATE:8>20261130 <TIME_ON:6>083000 <QSL_RCVD:1>N <eor>
<CALL:6>EA8XYZ <BAND:3>40M <MODE:3>SSB <QSO_DATE:8>20261202 <TIME_ON:6>191500 <QSL_RCVD:1>Y <eor>
<CALL:4>W1AW <BAND:3>20M <MODE:3>SSB <QSO_DATE:8>20261202 <TIME_ON:6>200200 <QSL_RCVD:1>Y <QSLRDATE:8>20261204 <eor>
<CALL:5>K1ABC <BAND:3>20M <MODE:3>FT8 <QSO_DATE:8>20261202 <TIME_ON:6>200000 <QSL_RCVD:1>Y <eor>
<CALL:5>G4ABC <BAND:3>20M <MODE:3>FT8 <QSO_DATE:8>20261201 <TIME_ON:6>130000 <QSL_RCVD:1>Y <eor>
<APP_LoTW_EOF:1>Y`);
  const r = U.applyLotwReport(q, report, "20261205");
  assert.deepStrictEqual({ ...r, calls: undefined }, { confirmed: 3, already: 0, accepted: 1, notFound: 2, total: 6, calls: undefined });
  assert.deepStrictEqual(r.calls.sort(), ["EA8XYZ/P", "G4ABC", "W1AW"]);
  assert.strictEqual(q[0].lotwR, "20261203", "14 minutes apart still matches");
  assert.strictEqual(q[0].lotwS, "20261205", "and LoTW has it, so it counts as sent");
  assert.strictEqual(q[1].lotwR, undefined, "in LoTW but not confirmed yet");
  assert.strictEqual(q[1].lotwS, "20261205");
  assert.strictEqual(q[2].lotwR, "20261205", "portable call matches; no QSLRDATE, so today");
  assert.strictEqual(q[3].lotwR, undefined, "the CW contact 2 minutes away isn't the SSB one");
  assert.strictEqual(q[4].lotwR, "20261204", "the SSB contact 8 minutes away is");
  // The same report again: nothing new
  const again = U.applyLotwReport(q, report, "20261206");
  assert.strictEqual(again.confirmed, 0);
  assert.strictEqual(again.already, 3);
  assert.strictEqual(q[0].lotwS, "20261205", "the sent date isn't moved");
});

test("the logbook's Show list keeps confirmed, waiting and not-sent contacts apart", () => {
  const q = log();
  q[0].lotwS = "20261203"; q[0].lotwR = "20261204"; q[0].clS = "20261203"; q[0].qrz = true;
  q[1].lotwS = "20261203";
  q[2].lotwR = "20261204"; // confirmed through a report, never marked sent here
  q[3].clS = "20261203";
  const ids = (which) => U.show(q, which).map((x) => x.id).join("");
  assert.strictEqual(ids("all"), "abcde");
  assert.strictEqual(ids("lotwOk"), "ac");
  assert.strictEqual(ids("lotwWait"), "b");
  assert.strictEqual(ids("lotwNo"), "de");
  assert.strictEqual(ids("clNo"), "bce");
  assert.strictEqual(ids("qrzNo"), "bcde");
  assert.strictEqual(ids("nonsense"), "abcde", "an unknown choice shows everything");
  assert.strictEqual(U.show([null, q[0]], "lotwOk").length, 1, "a broken entry is skipped");
  assert.deepStrictEqual(U.SHOW.map((f) => f.id), ["all", "lotwOk", "lotwWait", "lotwNo", "clNo", "qrzNo"]);
  assert.ok(U.SHOW.every((f) => /^[A-Z][a-z ,A-Z]+$/.test(f.label)), "plain words");
});
