/* HamShack by M0GLP & M3VRV: the upload helper for LoTW and Club Log. HamShack never signs in to either site
 * and never keeps a password: it saves a file of the contacts not sent yet, the user uploads it themselves
 * (through TQSL for LoTW, on the Club Log website for Club Log), then marks them as sent. A LoTW report file
 * (the .adi file LoTW gives you of your QSOs) marks the contacts LoTW has confirmed.
 * Each contact keeps: lotwS (date sent to LoTW, YYYYMMDD), lotwR (date LoTW confirmed it), clS (date sent to
 * Club Log). In ADIF these are LOTW_QSL_SENT / LOTW_QSLSDATE, LOTW_QSL_RCVD / LOTW_QSLRDATE and
 * CLUBLOG_QSO_UPLOAD_STATUS / CLUBLOG_QSO_UPLOAD_DATE.
 * Works in the browser and in Node (tests). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.LogUpload = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const SERVICES = {
    lotw: { name: "LoTW", field: "lotwS", file: "lotw" },
    clublog: { name: "Club Log", field: "clS", file: "clublog" },
  };
  // How far apart two logs of the same contact can be, in minutes (clocks and loggers differ).
  const MATCH_MINUTES = 30;

  /** Read ADIF text into plain records ({ CALL: "G4ABC", ... }, upper-case names). Lengths are bytes. */
  function parseAdif(text) {
    const enc = new TextEncoder();
    const bytes = enc.encode(String(text || ""));
    const dec = new TextDecoder();
    const out = [];
    const header = {};
    let rec = {};
    let i = 0;
    const eoh = String(text || "").search(/<eoh>/i);
    if (eoh >= 0) {
      // Header fields (PROGRAMID and so on) are read too, so a LoTW report can be recognised.
      Object.assign(header, readFields(String(text).slice(0, eoh)));
      i = enc.encode(String(text).slice(0, eoh + 5)).length;
    }
    while (i < bytes.length) {
      const lt = bytes.indexOf(60, i); // <
      if (lt < 0) break;
      const gt = bytes.indexOf(62, lt); // >
      if (gt < 0) break;
      const tag = dec.decode(bytes.slice(lt + 1, gt));
      i = gt + 1;
      if (/^eor$/i.test(tag)) {
        if (rec.CALL) out.push(rec);
        rec = {};
        continue;
      }
      const m = /^([^:]+):(\d+)/.exec(tag);
      if (!m) continue;
      const len = Number(m[2]);
      rec[m[1].toUpperCase()] = dec.decode(bytes.slice(i, i + len)).trim();
      i += len;
    }
    out.header = header;
    return out;
  }

  function readFields(text) {
    const enc = new TextEncoder();
    const dec = new TextDecoder();
    const bytes = enc.encode(text);
    const f = {};
    let i = 0;
    while (i < bytes.length) {
      const lt = bytes.indexOf(60, i);
      if (lt < 0) break;
      const gt = bytes.indexOf(62, lt);
      if (gt < 0) break;
      const m = /^([^:]+):(\d+)/.exec(dec.decode(bytes.slice(lt + 1, gt)));
      i = gt + 1;
      if (!m) continue;
      f[m[1].toUpperCase()] = dec.decode(bytes.slice(i, i + Number(m[2]))).trim();
      i += Number(m[2]);
    }
    return f;
  }

  /** Is this ADIF a report from LoTW (rather than a log to import)? */
  function isLotwReport(records) {
    const h = (records && records.header) || {};
    if (/^lotw$/i.test(h.PROGRAMID || "")) return true;
    if (Object.keys(h).some((k) => k.startsWith("APP_LOTW_"))) return true;
    return Boolean(records && records.length) && records.slice(0, 5).every((r) => "QSL_RCVD" in r && Object.keys(r).some((k) => k.startsWith("APP_LOTW_")));
  }

  /** The upload fields kept with a contact, read from an imported ADIF record. */
  function statusFromAdif(r) {
    const out = {};
    const day = (v) => (/^\d{8}$/.test(v || "") ? v : "");
    if (/^y$/i.test(r.LOTW_QSL_SENT || "")) out.lotwS = day(r.LOTW_QSLSDATE) || "Y";
    if (/^y$/i.test(r.LOTW_QSL_RCVD || "")) out.lotwR = day(r.LOTW_QSLRDATE) || "Y";
    if (/^y$/i.test(r.CLUBLOG_QSO_UPLOAD_STATUS || "")) out.clS = day(r.CLUBLOG_QSO_UPLOAD_DATE) || "Y";
    return out;
  }

  /** The same, the other way: ADIF field pairs [name, value] for a contact (only what's set). */
  function statusToAdif(q) {
    const day = (v) => (/^\d{8}$/.test(v || "") ? v : "");
    const f = [];
    if (q.lotwS) f.push(["LOTW_QSL_SENT", "Y"], ["LOTW_QSLSDATE", day(q.lotwS)]);
    if (q.lotwR) f.push(["LOTW_QSL_RCVD", "Y"], ["LOTW_QSLRDATE", day(q.lotwR)]);
    if (q.clS) f.push(["CLUBLOG_QSO_UPLOAD_STATUS", "Y"], ["CLUBLOG_QSO_UPLOAD_DATE", day(q.clS)]);
    return f.filter(([, v]) => v);
  }

  /** Contacts not yet sent to this service (LoTW: confirmed ones count as sent), oldest first. */
  function unsent(qsos, svc) {
    const s = SERVICES[svc];
    if (!s) return [];
    return qsos.filter((q) => !q[s.field] && !(svc === "lotw" && q.lotwR))
      .slice().sort((a, b) => `${a.date}${a.time}`.localeCompare(`${b.date}${b.time}`));
  }

  /** Mark these contacts (by id) as sent to the service on this date. Returns how many were marked. */
  function markSent(qsos, ids, svc, date) {
    const s = SERVICES[svc];
    if (!s) return 0;
    const want = new Set(ids);
    let n = 0;
    for (const q of qsos) if (want.has(q.id) && !q[s.field]) { q[s.field] = date; n++; }
    return n;
  }

  /** Forget that contacts were sent to the service (to send everything again). Confirmations are kept. */
  function clearSent(qsos, svc) {
    const s = SERVICES[svc];
    if (!s) return 0;
    let n = 0;
    for (const q of qsos) if (q[s.field]) { delete q[s.field]; n++; }
    return n;
  }

  /** Did an edit change what the services matched the contact on? Then it needs sending again. */
  function keyChanged(a, b) {
    return ["call", "date", "time", "band", "mode"].some((k) => String(a[k] || "").toUpperCase() !== String(b[k] || "").toUpperCase());
  }

  const PHONE = new Set(["SSB", "USB", "LSB", "AM", "FM", "DIGITALVOICE", "DV", "PHONE"]);
  /** CW, PHONE or DATA, as LoTW groups modes. */
  function modeGroup(mode) {
    const m = String(mode || "").toUpperCase();
    if (m === "CW") return "CW";
    if (PHONE.has(m)) return "PHONE";
    return m ? "DATA" : "";
  }

  const minutes = (date, time) => {
    const d = String(date || ""), t = String(time || "").padEnd(4, "0");
    if (!/^\d{8}$/.test(d) || !/^\d{4}/.test(t)) return NaN;
    return Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8), +t.slice(0, 2), +t.slice(2, 4)) / 60000;
  };
  const baseCall = (c) => {
    const parts = String(c || "").toUpperCase().split("/");
    return parts.reduce((a, b) => (b.length > a.length ? b : a), "");
  };

  /**
   * Match the records of a LoTW report against the log. Every contact LoTW has gets lotwS (LoTW has it);
   * a confirmed one (QSL_RCVD Y) also gets lotwR. Matching is on callsign, band and time within 30 minutes;
   * the mode only decides between two contacts that both fit, as LoTW's own advice suggests.
   * Returns { confirmed (newly), already, accepted (in LoTW, not confirmed yet), notFound, total }.
   */
  function applyLotwReport(qsos, records, today) {
    const res = { confirmed: 0, already: 0, accepted: 0, notFound: 0, total: 0, calls: [] };
    for (const r of records) {
      const call = String(r.CALL || "").toUpperCase();
      const band = String(r.BAND || "").toLowerCase();
      const t = minutes(r.QSO_DATE, r.TIME_ON);
      if (!call || !Number.isFinite(t)) continue;
      res.total++;
      const fits = qsos.filter((q) => (q.call === call || baseCall(q.call) === baseCall(call))
        && String(q.band || "").toLowerCase() === band && Math.abs(minutes(q.date, q.time) - t) <= MATCH_MINUTES);
      if (!fits.length) { res.notFound++; continue; }
      const mode = String(r.SUBMODE || r.MODE || r.APP_LOTW_MODE || "").toUpperCase();
      const group = String(r.APP_LOTW_MODEGROUP || modeGroup(mode)).toUpperCase();
      const best = fits.slice().sort((a, b) => score(a) - score(b))[0];
      function score(q) {
        const sameMode = q.mode === mode ? 0 : modeGroup(q.mode) === group ? 1 : 2;
        return sameMode * 10000 + Math.abs(minutes(q.date, q.time) - t) + (q.call === call ? 0 : 0.5);
      }
      if (!best.lotwS) best.lotwS = today;
      if (/^y$/i.test(r.QSL_RCVD || "")) {
        if (best.lotwR) res.already++;
        else { best.lotwR = /^\d{8}$/.test(r.QSLRDATE || "") ? r.QSLRDATE : today; res.confirmed++; res.calls.push(best.call); }
      } else res.accepted++;
    }
    return res;
  }

  /** Counts for the panel. */
  function summary(qsos) {
    return {
      lotwNew: unsent(qsos, "lotw").length,
      clublogNew: unsent(qsos, "clublog").length,
      confirmed: qsos.filter((q) => q.lotwR).length,
      lotwSent: qsos.filter((q) => q.lotwS || q.lotwR).length,
    };
  }

  /* The logbook's "Show" list: which contacts to list, by where they've been sent and confirmed. */
  const SHOW = [
    { id: "all", label: "All contacts", test: () => true },
    { id: "lotwOk", label: "Confirmed on LoTW", test: (q) => Boolean(q.lotwR) },
    { id: "lotwWait", label: "Sent to LoTW, not confirmed yet", test: (q) => Boolean(q.lotwS) && !q.lotwR },
    { id: "lotwNo", label: "Not sent to LoTW", test: (q) => !q.lotwS && !q.lotwR },
    { id: "clNo", label: "Not sent to Club Log", test: (q) => !q.clS },
    { id: "qrzNo", label: "Not sent to QRZ", test: (q) => !q.qrz },
  ];
  /** The contacts the "Show" list keeps (an unknown choice keeps them all). */
  function show(qsos, id) {
    const f = SHOW.find((x) => x.id === id) || SHOW[0];
    return qsos.filter((q) => q && f.test(q));
  }

  return { SERVICES, MATCH_MINUTES, SHOW, show, parseAdif, isLotwReport, statusFromAdif, statusToAdif, unsent, markSent, clearSent, keyChanged, modeGroup, applyLotwReport, summary };
});
