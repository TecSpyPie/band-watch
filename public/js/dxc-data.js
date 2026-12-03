/* HamShack by M0GLP & M3VRV: DX cluster spots, as HamQTH.com hands them out (https://www.hamqth.com/developers.php,
 * "DX cluster spots", GET /api/v2/spots). HamQTH's API is free for other programs; it asks that the program says
 * where the data comes from ("Data provided by HamQTH.com") and asks no more often than every 15 seconds. HamShack's
 * servers ask at most once a minute for everybody together.
 *   tidy(row)       one HamQTH spot in HamShack's shape (the servers use this; desktop/dxc.go does the same in Go)
 *   merge(spots)    the same station spotted again near the same frequency is one row, with who spotted it
 *   shown(spots, f) the rows that pass the band, mode and continent filters
 *   listenMode, logMode: what to listen in, and what to put in the logbook
 * Works in the browser and in Node (tests). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.DxcData = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const CALL_RE = /^[A-Z0-9/]{3,20}$/;
  const MODES = ["CW", "SSB", "DIGI"];
  const CONTINENTS = { EU: "Europe", NA: "North America", SA: "South America", AS: "Asia", AF: "Africa", OC: "Oceania", AN: "Antarctica" };
  // Digital modes a spotter may name in the comment, for the logbook (HamQTH files them all as DIGI)
  const DIGI_NAMES = ["FT8", "FT4", "RTTY", "PSK31", "JS8", "SSTV", "WSPR"];

  const str = (v, max) => String(v == null ? "" : v).trim().slice(0, max);
  const num = (v) => (v == null || v === "" || !Number.isFinite(Number(v)) ? null : Number(v));

  /** One HamQTH spot -> { call, kHz, mode, by, note, time, country, cont, lotw }, or null if it isn't usable. */
  function tidy(r) {
    if (!r || typeof r !== "object") return null;
    const call = str(r.dxcall, 20).toUpperCase();
    const kHz = num(r.freq);
    if (!CALL_RE.test(call) || kHz == null || kHz <= 100 || kHz >= 1.3e6) return null;
    const t = new Date(str(r.time, 40));
    const mode = str(r.mode, 8).toUpperCase();
    const cont = str(r.continent, 2).toUpperCase();
    return {
      call, kHz: Math.round(kHz * 10) / 10, mode: MODES.includes(mode) ? mode : "",
      by: str(r.spotter, 20).toUpperCase(), note: str(r.comment, 120),
      time: Number.isNaN(t.getTime()) ? "" : t.toISOString(),
      country: str(r.country, 60), cont: CONTINENTS[cont] ? cont : "", lotw: r.lotw === true,
    };
  }

  /** Newest first; the same callsign within 1 kHz of an earlier row is folded into it (newest time and comment
   * kept, spotters listed once each). */
  function merge(spots) {
    const sorted = [...spots].sort((a, b) => (b.time > a.time ? 1 : b.time < a.time ? -1 : 0));
    const out = [];
    for (const s of sorted) {
      const same = out.find((o) => o.call === s.call && Math.abs(o.kHz - s.kHz) <= 1);
      if (same) {
        if (s.by && !same.spotters.includes(s.by)) same.spotters.push(s.by);
        if (!same.mode && s.mode) same.mode = s.mode;
        continue;
      }
      out.push({ ...s, spotters: s.by ? [s.by] : [] });
    }
    return out;
  }

  /** The rows to show. f = { band: "all" | a band id, mode: "all" | "cw" | "ssb" | "data", cont: "all" | "EU"…,
   * bandOf: kHz -> band id }. A spot of unknown mode passes any mode filter, as on HamQTH. */
  function shown(spots, f) {
    const want = { cw: "CW", ssb: "SSB", data: "DIGI" }[f.mode];
    return spots.filter((s) => (f.band === "all" || !f.band || (f.bandOf && f.bandOf(s.kHz) === f.band))
      && (!want || !s.mode || s.mode === want)
      && (f.cont === "all" || !f.cont || s.cont === f.cont));
  }

  /** The mode to listen in: lower sideband below 10 MHz (but upper on 60 m), "" when it isn't known. */
  function listenMode(s) {
    if (s.mode === "CW") return "cw";
    if (s.mode === "SSB") return s.kHz < 10000 && !(s.kHz >= 5250 && s.kHz <= 5450) ? "lsb" : "usb";
    if (s.mode === "DIGI") return "usb";
    return "";
  }

  /** The logbook's mode: CW, SSB, or the digital mode named in the comment (FT8 when none is). */
  function logMode(s) {
    if (s.mode === "CW") return "CW";
    if (s.mode === "SSB") return "SSB";
    if (s.mode === "DIGI") {
      const words = String(s.note || "").toUpperCase();
      return DIGI_NAMES.find((m) => new RegExp(`\\b${m}\\b`).test(words)) || "FT8";
    }
    return "";
  }

  return { tidy, merge, shown, listenMode, logMode, CONTINENTS };
});
