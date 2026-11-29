/* HamShack by M0GLP & M3VRV: the band outlook for the next 12 hours. A rough guide, worked out on this device from
 * three things HamShack already has: where the Sun is over your locator hour by hour, today's solar flux (SFI) and
 * NOAA's Kp forecast. No new data source and nothing sent anywhere.
 *
 * The model is deliberately simple (a rule of thumb, not VOACAP):
 *   - sunspot number from the solar flux (the usual SFI = 63.7 + 0.728 R + 0.00089 R^2, turned round);
 *   - the F2 layer's critical frequency (foF2) between a night and a midday value set by the sunspot number, with
 *     the sunlight of the last two hours (the F2 layer builds up and dies away slowly);
 *   - the highest usable frequency for a 3000 km hop (MUF) as 3 x foF2, lowered when Kp is high (more at high
 *     latitudes);
 *   - the lowest usable frequency (LUF) from daytime D-layer absorption, which follows the Sun straight away.
 * A band is Open between the two, Marginal close to either edge and Closed outside them.
 * Works in the browser (window.PropFc) and in Node (tests). Nothing here touches the radio or the server. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.PropFc = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const RAD = Math.PI / 180;
  const HOUR = 3600e3;
  // HF bands (and 6 m) the outlook covers, with a frequency in each, in MHz. 2 m and 70 cm don't use the F2 layer.
  const BANDS = [["160", 1.9], ["80", 3.6], ["60", 5.36], ["40", 7.1], ["30", 10.12], ["20", 14.15], ["17", 18.1],
    ["15", 21.2], ["12", 24.94], ["10", 28.5], ["6", 50.2]];
  const WORDS = { open: "Open", marg: "Marginal", shut: "Closed" };

  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));

  /** Sunspot number from the 10.7 cm solar flux (SFI). Below about 64 there are no sunspots. */
  function ssnFromSfi(sfi) {
    const f = Number(sfi);
    if (!Number.isFinite(f)) return NaN;
    const a = 0.00089, b = 0.728, c = 63.7 - f;
    const r = (-b + Math.sqrt(Math.max(0, b * b - 4 * a * c))) / (2 * a);
    return clamp(r, 0, 300);
  }

  /** The point on Earth with the Sun straight overhead (the same simple formula as the map's day and night). */
  function subsolar(t) {
    const d = new Date(t);
    const day = (Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) - Date.UTC(d.getUTCFullYear(), 0, 0)) / 864e5;
    const dec = -23.44 * Math.cos((2 * Math.PI * (day + 10)) / 365);
    const hours = d.getUTCHours() + d.getUTCMinutes() / 60;
    return { dec, lon: -(hours - 12) * 15 };
  }

  /** Sun elevation in degrees at a place and time. */
  function sunElevation(lat, lon, t) {
    const s = subsolar(t);
    const h = (lon - s.lon) * RAD;
    const x = Math.sin(lat * RAD) * Math.sin(s.dec * RAD) + Math.cos(lat * RAD) * Math.cos(s.dec * RAD) * Math.cos(h);
    return Math.asin(clamp(x, -1, 1)) / RAD;
  }

  /** "day", "grey" (greyline: the Sun within 6 degrees of the horizon) or "night". */
  function sunWord(el) { return el > 6 ? "day" : el < -6 ? "night" : "grey"; }

  /** How much the F2 layer is lit, 0 (night) to 1 (Sun high), from the Sun's elevation. Starts below the horizon,
   * because the upper air is lit before the ground, and is nearly full once the Sun is 15 degrees up (a low winter
   * Sun still gives a good F2 layer: in winter the midday bands are often better than in summer). */
  function f2Light(el) {
    const x = clamp((el + 10) / 25, 0, 1);
    return x * x * (3 - 2 * x);
  }

  /** The D layer (which soaks up the low bands by day) follows the Sun at once and goes soon after sunset. */
  function dLight(el) { return Math.pow(clamp(Math.sin(el * RAD), 0, 1), 0.75); }

  /**
   * One estimate: { muf, luf, fof2, el, sun } at a place and time.
   * o: { lat, lon, t, sfi, kp }. Without a usable SFI it uses 100 (a middling Sun).
   */
  function estimate(o) {
    const sfi = Number.isFinite(Number(o.sfi)) && Number(o.sfi) > 0 ? Number(o.sfi) : 100;
    const kp = Number.isFinite(Number(o.kp)) ? clamp(Number(o.kp), 0, 9) : 2;
    const r = ssnFromSfi(sfi);
    const el = sunElevation(o.lat, o.lon, o.t);
    // The F2 layer lags the Sun: now, one and two hours ago.
    const lit = 0.5 * f2Light(el) + 0.3 * f2Light(sunElevation(o.lat, o.lon, o.t - HOUR)) + 0.2 * f2Light(sunElevation(o.lat, o.lon, o.t - 2 * HOUR));
    const night = 2.4 + 0.02 * r, noon = 5.4 + 0.045 * r;
    // Geomagnetic storms knock the F2 layer back, more so nearer the poles.
    const polar = 1 + Math.max(0, Math.abs(o.lat) - 45) / 20;
    const storm = clamp(1 - 0.045 * Math.max(0, kp - 3) * polar, 0.55, 1);
    const fof2 = (night + (noon - night) * lit) * storm;
    const muf = 3 * fof2;
    const luf = 1.2 + 6 * dLight(el) * (1 + 0.003 * r);
    return { muf, luf, fof2, el, sun: sunWord(el), kp, sfi };
  }

  /** Open, Marginal or Closed for one band, with the reason in plain words. */
  function rate(mhz, e) {
    if (mhz > e.muf) return { state: "shut", why: `above the highest usable frequency (about ${e.muf.toFixed(1)} MHz)` };
    if (mhz < e.luf) return { state: "shut", why: "soaked up by the daytime D layer (short range only)" };
    if (mhz > 0.88 * e.muf) return { state: "marg", why: `close to the highest usable frequency (about ${e.muf.toFixed(1)} MHz): patchy` };
    if (mhz < 1.35 * e.luf) return { state: "marg", why: "some daytime absorption: signals weaker" };
    return { state: "open", why: e.kp >= 5 ? "open, but a geomagnetic storm may make it noisy and fluttery" : "should be open" };
  }

  /** The Kp NOAA expects at time t: rows are { t, kp } for 3-hour slots. Falls back to fallback (Kp now). */
  function kpAt(rows, t, fallback) {
    let best = null;
    for (const r of rows || []) {
      if (!r || !Number.isFinite(r.t) || !Number.isFinite(r.kp)) continue;
      if (r.t <= t && t < r.t + 3 * HOUR) best = r;
    }
    if (best) return best.kp;
    const f = Number(fallback);
    return Number.isFinite(f) ? f : NaN;
  }

  /**
   * The outlook: o = { lat, lon, sfi, kpNow, kpRows, now, hours = 12 }.
   * -> { hours: [{ t, mid, muf, luf, kp, sun, el, bands: { "20": { state, why } } }], bands: BANDS }
   * Each column is a whole UTC hour, judged at its middle; the first is the hour we're in.
   */
  function outlook(o) {
    const n = clamp(Math.round(o.hours || 12), 1, 48);
    const start = Math.floor(o.now / HOUR) * HOUR;
    const hours = [];
    for (let i = 0; i < n; i++) {
      const t = start + i * HOUR, mid = t + HOUR / 2;
      const kp = kpAt(o.kpRows, mid, o.kpNow);
      const e = estimate({ lat: o.lat, lon: o.lon, t: mid, sfi: o.sfi, kp });
      const bands = {};
      for (const [b, mhz] of BANDS) bands[b] = rate(mhz, e);
      hours.push({ t, mid, muf: e.muf, luf: e.luf, kp: e.kp, sun: e.sun, el: e.el, bands });
    }
    return { hours, bands: BANDS.map(([b]) => b) };
  }

  const name = (b) => (b === "70" ? "70 cm" : `${b} m`);
  const hh = (t) => String(new Date(t).getUTCHours()).padStart(2, "0");

  /** The highest band that's Open in one hour (more range, less noise), else the highest Marginal one, else "". */
  function bestBand(h) {
    for (const want of ["open", "marg"]) {
      let found = "";
      for (const [b] of BANDS) if (b !== "6" && h.bands[b].state === want) found = b; // 6 m only by luck: not "best"
      if (found) return found;
    }
    return "";
  }

  /** What changes in the next hours, in plain words: ["20 m closes about 17 UTC", ...], at most max lines. */
  function changes(out, max = 5) {
    const lines = [];
    const rank = { shut: 0, marg: 1, open: 2 };
    for (const b of out.bands) {
      const first = out.hours[0].bands[b].state;
      for (let i = 1; i < out.hours.length; i++) {
        const s = out.hours[i].bands[b].state;
        if (s === first) continue;
        // Only the big moves: opening (from Closed) or closing (to Closed). Marginal flicker isn't worth a line.
        if (first === "shut" && rank[s] > 0) lines.push({ i, text: `${name(b)} should open about ${hh(out.hours[i].t)}:00 UTC` });
        else if (s === "shut") lines.push({ i, text: `${name(b)} should close about ${hh(out.hours[i].t)}:00 UTC` });
        break;
      }
    }
    return lines.sort((a, c) => a.i - c.i).slice(0, max).map((l) => l.text);
  }

  /** The chart as HTML (a table: bands down the side, hours along the top). now: { "20": "open", ... } from the
   * live spots, shown as an extra first column when given. localTime(t) -> "14:00" for the tooltips. */
  function tableHtml(out, opts = {}) {
    const now = opts.now || null;
    const local = typeof opts.localTime === "function" ? opts.localTime : () => "";
    const sunTxt = { day: "Daylight", grey: "Greyline", night: "Night" };
    let h = `<table class="pfc-table"><caption class="sr-only">Band outlook for the next ${out.hours.length} hours, worked out from the Sun, the solar flux and the Kp forecast</caption><thead><tr><th scope="col">Band</th>`;
    if (now) h += `<th scope="col" class="pfc-now" title="What the live spots say right now">Spots now</th>`;
    for (const x of out.hours) {
      const lt = local(x.t);
      h += `<th scope="col" class="pfc-h pfc-${x.sun}" title="${hh(x.t)}:00 UTC${lt ? ` (${lt} your time)` : ""} · ${sunTxt[x.sun]} at your station · Kp ${Number.isFinite(x.kp) ? x.kp.toFixed(1) : "?"}">${hh(x.t)}</th>`;
    }
    h += `</tr></thead><tbody>`;
    for (const b of [...out.bands].reverse()) {
      h += `<tr><th scope="row">${name(b)}</th>`;
      if (now) {
        const s = now[b] || "none";
        h += `<td class="pfc-c pfc-${s} pfc-live" title="${name(b)} now, from the spots: ${s === "none" ? "no data" : WORDS[s]}"><span class="sr-only">${s === "none" ? "No data" : WORDS[s]}</span></td>`;
      }
      for (const x of out.hours) {
        const r = x.bands[b];
        h += `<td class="pfc-c pfc-${r.state}" title="${name(b)} at ${hh(x.t)}:00 UTC: ${WORDS[r.state]}, ${r.why}"><span class="sr-only">${WORDS[r.state]}</span></td>`;
      }
      h += `</tr>`;
    }
    h += `<tr class="pfc-muf"><th scope="row" title="The highest usable frequency for a 3000 km hop, estimated">MUF</th>`;
    if (now) h += `<td></td>`;
    for (const x of out.hours) h += `<td title="Highest usable frequency about ${x.muf.toFixed(1)} MHz at ${hh(x.t)}:00 UTC">${Math.round(x.muf)}</td>`;
    h += `</tr></tbody></table>`;
    return h;
  }

  return { BANDS, WORDS, ssnFromSfi, sunElevation, sunWord, estimate, rate, kpAt, outlook, bestBand, changes, tableHtml };
});
