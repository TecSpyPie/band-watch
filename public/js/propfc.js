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
 * With a DX target it judges the path there instead (see path()): the F2 layer where the path is reflected, the D
 * layer wherever it comes down through it, and a shorter hop needing a lower frequency.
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
    const fof2 = calmFof2(o.lat, o.lon, o.t, r) * storm(kp, Math.abs(o.lat));
    const muf = 3 * fof2;
    const luf = 1.2 + 6 * dLight(el) * (1 + 0.003 * r);
    return { muf, luf, fof2, el, sun: sunWord(el), kp, sfi };
  }

  /** foF2 at a place and time on a quiet day, in MHz. The F2 layer lags the Sun: now, one and two hours ago. */
  function calmFof2(lat, lon, t, r) {
    const lit = 0.5 * f2Light(sunElevation(lat, lon, t)) + 0.3 * f2Light(sunElevation(lat, lon, t - HOUR)) + 0.2 * f2Light(sunElevation(lat, lon, t - 2 * HOUR));
    const night = 2.4 + 0.02 * r, noon = 5.4 + 0.045 * r;
    return night + (noon - night) * lit;
  }

  /** Geomagnetic storms knock the F2 layer back, more so nearer the poles: a factor from 0.55 to 1. */
  function storm(kp, absLat) {
    const polar = 1 + Math.max(0, absLat - 45) / 20;
    return clamp(1 - 0.045 * Math.max(0, kp - 3) * polar, 0.55, 1);
  }

  /* ---------- a path to a far-away place (a DX target) ---------- */

  const EARTH_KM = 6371;

  /** Great-circle distance in km. */
  function distanceKm(a, b) {
    const h = Math.sin(((b.lat - a.lat) * RAD) / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(((b.lon - a.lon) * RAD) / 2) ** 2;
    return 2 * EARTH_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  /** Beam heading from a to b, in degrees from north (0 to 359). */
  function bearing(a, b) {
    const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD);
    const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD);
    return (Math.round(Math.atan2(y, x) / RAD) + 360) % 360;
  }

  /** The point a fraction f (0 to 1) of the way from a to b along the great circle (the short path). */
  function along(a, b, f) {
    const d = distanceKm(a, b) / EARTH_KM;
    if (d < 1e-9) return { lat: a.lat, lon: a.lon };
    const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
    const x = A * Math.cos(a.lat * RAD) * Math.cos(a.lon * RAD) + B * Math.cos(b.lat * RAD) * Math.cos(b.lon * RAD);
    const y = A * Math.cos(a.lat * RAD) * Math.sin(a.lon * RAD) + B * Math.cos(b.lat * RAD) * Math.sin(b.lon * RAD);
    const z = A * Math.sin(a.lat * RAD) + B * Math.sin(b.lat * RAD);
    return { lat: Math.atan2(z, Math.hypot(x, y)) / RAD, lon: Math.atan2(y, x) / RAD };
  }

  /** How many times foF2 a single hop of D km can use (the "M factor"): about 1 straight up (NVIS), about 3 for a
   * 3000 km hop, 3.3 at most (a 4000 km hop, the longest one hop can be). */
  function hopFactor(km) { return Math.min(3.3, Math.sqrt(1 + (Math.max(0, km) / 1050) ** 2)); }

  /**
   * The path between two places: { km, hops, bearing, control, absorb, polar }.
   * As in the usual short-cut method: a path up to 4000 km is judged at its middle; a longer one at two points
   * 2000 km in from each end (the first and last hops), and the worse of the two decides. The D layer is checked
   * where each hop comes down through it (both ends and between hops), and the storm factor at the point of the
   * path nearest a pole.
   */
  function path(home, target) {
    const km = distanceKm(home, target);
    const hops = Math.max(1, Math.ceil(km / 4000));
    const control = km <= 4000 ? [along(home, target, 0.5)] : [along(home, target, 2000 / km), along(home, target, 1 - 2000 / km)];
    const absorb = [];
    for (let i = 0; i <= hops; i++) absorb.push(along(home, target, i / hops));
    let polar = 0;
    for (let i = 0; i <= 20; i++) polar = Math.max(polar, Math.abs(along(home, target, i / 20).lat));
    return { km, hops, bearing: bearing(home, target), control, absorb, polar, middle: along(home, target, 0.5) };
  }

  /** One estimate for a path, like estimate(): o = { home, target, t, sfi, kp } (or o.path, already worked out). */
  function estimatePath(o) {
    const sfi = Number.isFinite(Number(o.sfi)) && Number(o.sfi) > 0 ? Number(o.sfi) : 100;
    const kp = Number.isFinite(Number(o.kp)) ? clamp(Number(o.kp), 0, 9) : 2;
    const r = ssnFromSfi(sfi);
    const p = o.path || path(o.home, o.target);
    const fof2 = Math.min(...p.control.map((c) => calmFof2(c.lat, c.lon, o.t, r))) * storm(kp, p.polar);
    const muf = fof2 * hopFactor(Math.min(p.km, 4000));
    const d = Math.max(...p.absorb.map((c) => dLight(sunElevation(c.lat, c.lon, o.t))));
    const luf = 1.2 + 6 * d * (1 + 0.003 * r) * Math.min(1.5, 1 + 0.1 * (p.hops - 1));
    const el = sunElevation(p.middle.lat, p.middle.lon, o.t);
    return { muf, luf, fof2, el, sun: sunWord(el), kp, sfi, path: true };
  }

  /** Some far-away places to pick from, with a spot in each (a big city or the middle of the area). */
  const TARGETS = [
    ["us-e", "USA, east coast", 40.7, -74.0], ["us-w", "USA, west coast", 37.8, -122.4], ["car", "Caribbean", 18.4, -66.1],
    ["sa", "South America (Brazil)", -23.5, -46.6], ["uk", "UK", 52.5, -1.5], ["eu", "Central Europe", 50.1, 8.7],
    ["ea8", "Canary Islands", 28.1, -15.4], ["zs", "Southern Africa", -26.2, 28.0], ["me", "Middle East", 25.2, 55.3],
    ["in", "India", 28.6, 77.2], ["ua9", "Asiatic Russia", 55.0, 82.9], ["ja", "Japan", 35.7, 139.7],
    ["vk", "Australia, east", -33.9, 151.2], ["zl", "New Zealand", -36.8, 174.8]];

  /** A Maidenhead locator (4 or 6 characters, any case) -> the middle of its square, or null. */
  function locatorPos(raw) {
    const g = String(raw || "").trim().toUpperCase();
    if (!/^[A-R]{2}\d{2}([A-X]{2})?$/.test(g)) return null;
    let lon = (g.charCodeAt(0) - 65) * 20 - 180 + Number(g[2]) * 2, lat = (g.charCodeAt(1) - 65) * 10 - 90 + Number(g[3]);
    if (g.length === 6) { lon += (g.charCodeAt(4) - 65) * (5 / 60) + 2.5 / 60; lat += (g.charCodeAt(5) - 65) * (2.5 / 60) + 1.25 / 60; }
    else { lon += 1; lat += 0.5; }
    return { lat, lon };
  }

  /** The place picked: a TARGETS id or a locator -> { lat, lon, label }, or null for "your own sky". */
  function target(pick, loc) {
    if (pick === "loc") {
      const p = locatorPos(loc);
      return p ? { ...p, label: String(loc).trim().slice(0, 2).toUpperCase() + String(loc).trim().slice(2, 4) + String(loc).trim().slice(4, 6).toLowerCase() } : null;
    }
    const t = TARGETS.find((x) => x[0] === pick);
    return t ? { lat: t[2], lon: t[3], label: t[1] } : null;
  }

  /** Open, Marginal or Closed for one band, with the reason in plain words. */
  function rate(mhz, e) {
    if (mhz > e.muf) return { state: "shut", why: `above the highest usable frequency (about ${e.muf.toFixed(1)} MHz)` };
    if (mhz < e.luf) return { state: "shut", why: e.path ? "soaked up by the daytime D layer along the path" : "soaked up by the daytime D layer (short range only)" };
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
    // With a target (o.target = { lat, lon, label }): judge the path from home to there instead of the sky overhead.
    const p = o.target && Number.isFinite(o.target.lat) && Number.isFinite(o.target.lon) ? path({ lat: o.lat, lon: o.lon }, o.target) : null;
    for (let i = 0; i < n; i++) {
      const t = start + i * HOUR, mid = t + HOUR / 2;
      const kp = kpAt(o.kpRows, mid, o.kpNow);
      const e = p ? estimatePath({ path: p, t: mid, sfi: o.sfi, kp }) : estimate({ lat: o.lat, lon: o.lon, t: mid, sfi: o.sfi, kp });
      const bands = {};
      for (const [b, mhz] of BANDS) bands[b] = rate(mhz, e);
      hours.push({ t, mid, muf: e.muf, luf: e.luf, kp: e.kp, sun: e.sun, el: e.el, bands });
    }
    const out = { hours, bands: BANDS.map(([b]) => b) };
    if (p) out.path = { km: p.km, hops: p.hops, bearing: p.bearing, label: o.target.label || "" };
    return out;
  }

  const name = (b) => (b === "70" ? "70 cm" : `${b} m`);
  const escTxt = (x) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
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
    let h = `<table class="pfc-table"><caption class="sr-only">Band outlook for the next ${out.hours.length} hours${out.path ? ` on the path to ${escTxt(out.path.label)}` : ""}, worked out from the Sun, the solar flux and the Kp forecast</caption><thead><tr><th scope="col">Band</th>`;
    if (now) h += `<th scope="col" class="pfc-now" title="What the live spots say right now">Spots now</th>`;
    for (const x of out.hours) {
      const lt = local(x.t);
      h += `<th scope="col" class="pfc-h pfc-${x.sun}" title="${hh(x.t)}:00 UTC${lt ? ` (${lt} your time)` : ""} · ${sunTxt[x.sun]} ${out.path ? "halfway along the path" : "at your station"} · Kp ${Number.isFinite(x.kp) ? x.kp.toFixed(1) : "?"}">${hh(x.t)}</th>`;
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
    h += `<tr class="pfc-muf"><th scope="row" title="${out.path ? "The highest usable frequency for this path, estimated" : "The highest usable frequency for a 3000 km hop, estimated"}">MUF</th>`;
    if (now) h += `<td></td>`;
    for (const x of out.hours) h += `<td title="Highest usable frequency about ${x.muf.toFixed(1)} MHz at ${hh(x.t)}:00 UTC">${Math.round(x.muf)}</td>`;
    h += `</tr></tbody></table>`;
    return h;
  }

  return { BANDS, WORDS, TARGETS, ssnFromSfi, sunElevation, sunWord, estimate, rate, kpAt, outlook, bestBand, changes, tableHtml,
    distanceKm, bearing, along, hopFactor, path, estimatePath, locatorPos, target };
});
