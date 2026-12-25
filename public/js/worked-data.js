/* HamShack by M0GLP & M3VRV: the sums behind the Worked map. Which country a callsign is in (from its prefix), and
 * which countries and grid squares in the log are worked or confirmed. A contact is confirmed when it has
 * lotwR, the mark the upload helper puts on it from a LoTW report (see upload-data.js). need() tells the DX cluster
 * panel whether a spotted station would be a new country, a country on a new band or in a new mode, or one still
 * to confirm on that band.
 * Works in the browser and in Node (tests). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.WorkedData = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const OTHER = "Other";
  // Common DXCC-style prefixes -> country, most specific first. Not a full DXCC list; unknown prefixes count as "Other".
  const COUNTRY = [
    // The second letter in each pair is the one UK club stations use (GS/MS for a Scottish club, and so on).
    [/^([GM][WC]|2W)/, "Wales"], [/^([GM][MS]|2M)/, "Scotland"], [/^([GM][IN]|2I)/, "Northern Ireland"], [/^([GM][DT]|2D)/, "Isle of Man"],
    [/^([GM][JH]|2J)/, "Jersey"], [/^([GM][UP]|2U)/, "Guernsey"], [/^(G|M|2E)/, "England"], [/^EI|^EJ/, "Ireland"],
    [/^(DA|DB|DC|DD|DF|DG|DH|DJ|DK|DL|DM|DN|DO|DP|DQ|DR)/, "Germany"], [/^(F|TM)/, "France"], [/^(I|IU|IZ)/, "Italy"],
    [/^(EA6|EB6|EC6|ED6|EH6)/, "Balearic Is."], [/^(EA8|EB8|EC8|ED8|EH8)/, "Canary Is."], [/^(EA|EB|EC|ED|EE|EF|EG|EH)/, "Spain"],
    [/^CT3/, "Madeira"], [/^CU/, "Azores"], [/^CT|^CS/, "Portugal"], [/^(PA|PB|PC|PD|PE|PF|PG|PH|PI)/, "Netherlands"],
    [/^O[NOPQRST]/, "Belgium"], [/^LX/, "Luxembourg"], [/^OZ|^5[PQ]/, "Denmark"], [/^OY/, "Faroe Is."], [/^OX/, "Greenland"],
    [/^(SM|SA|SB|SC|SD|SE|SF|SG|SH|SI|SJ|SK|SL|7S|8S)/, "Sweden"], [/^(LA|LB|LC|LD|LE|LF|LG|LH|LI|LJ|LK|LL|LM|LN)/, "Norway"],
    [/^OH0/, "Aland Is."], [/^O[FGHIJ]/, "Finland"], [/^TF/, "Iceland"], [/^HB0/, "Liechtenstein"], [/^HB|^HE/, "Switzerland"], [/^OE/, "Austria"],
    [/^(SP|SQ|SN|SO|3Z|HF)/, "Poland"], [/^OK|^OL/, "Czech Republic"], [/^OM/, "Slovakia"], [/^HA|^HG/, "Hungary"],
    [/^Y[O-R]/, "Romania"], [/^LZ/, "Bulgaria"], [/^S5/, "Slovenia"], [/^9A/, "Croatia"], [/^E7/, "Bosnia-Herzegovina"],
    [/^YU|^YT/, "Serbia"], [/^4O/, "Montenegro"], [/^Z3/, "North Macedonia"], [/^ZA/, "Albania"], [/^S[V-Z]5/, "Dodecanese"],
    [/^SV9|^SX9/, "Crete"], [/^S[V-Z]|^J4/, "Greece"], [/^5B|^C4|^H2|^P3/, "Cyprus"], [/^9H/, "Malta"], [/^T7/, "San Marino"],
    [/^HV/, "Vatican"], [/^3A/, "Monaco"], [/^C3/, "Andorra"], [/^ZB/, "Gibraltar"], [/^TA|^TC|^YM/, "Turkey"],
    [/^ES/, "Estonia"], [/^YL/, "Latvia"], [/^LY/, "Lithuania"], [/^EW|^EU/, "Belarus"], [/^U[R-Z]|^E[M-O]/, "Ukraine"],
    [/^ER/, "Moldova"], [/^4[JK]/, "Azerbaijan"], [/^4L/, "Georgia"], [/^EK/, "Armenia"], [/^UN|^U[N-Q]/, "Kazakhstan"],
    [/^(R[A-HJ-Z]?|U[A-I])2F/, "Kaliningrad"], [/^(R[A-HJ-Z]?|U[A-I])[089]/, "Asiatic Russia"], [/^(R[A-HJ-Z]?\d|U[A-I])/, "European Russia"],
    [/^4X|^4Z/, "Israel"], [/^JY/, "Jordan"], [/^OD/, "Lebanon"], [/^HZ|^7Z|^8Z/, "Saudi Arabia"], [/^A6/, "UAE"], [/^A7/, "Qatar"],
    [/^A9/, "Bahrain"], [/^9K/, "Kuwait"], [/^A4/, "Oman"], [/^EP|^EQ/, "Iran"], [/^YI/, "Iraq"], [/^AP/, "Pakistan"],
    [/^VU|^AT|^8T|^8U/, "India"], [/^4S/, "Sri Lanka"], [/^S2/, "Bangladesh"], [/^9N/, "Nepal"], [/^HS|^E2/, "Thailand"],
    [/^XV|^3W/, "Vietnam"], [/^9M2|^9M4/, "West Malaysia"], [/^9M6|^9M8/, "East Malaysia"], [/^9V/, "Singapore"],
    [/^Y[B-H]/, "Indonesia"], [/^D[U-Z]|^4[D-I]/, "Philippines"], [/^BV/, "Taiwan"], [/^VR/, "Hong Kong"], [/^XX9/, "Macao"],
    [/^B/, "China"], [/^H[LM]|^D[S-T]|^6[K-N]/, "South Korea"], [/^J[A-S]|^7[J-N]|^8[J-N]/, "Japan"],
    [/^VK9N/, "Norfolk I."], [/^VK9X/, "Christmas I."], [/^VK9C/, "Cocos (Keeling) Is."], [/^VK9L/, "Lord Howe I."],
    [/^VK9W/, "Willis I."], [/^VK9M/, "Mellish Reef"], [/^VK|^AX/, "Australia"], [/^ZL|^ZM/, "New Zealand"], [/^FK/, "New Caledonia"], [/^FO/, "French Polynesia"],
    [/^KH6|^NH6|^WH6|^AH6/, "Hawaii"], [/^KL7|^NL7|^WL7|^AL7/, "Alaska"], [/^KP4|^NP4|^WP4|^KP3|^NP3/, "Puerto Rico"], [/^KH2/, "Guam"],
    [/^(K|W|N|A[A-L])/, "United States"], [/^V[A-G]|^VO|^VY|^C[F-K]|^CY|^CZ|^X[J-O]/, "Canada"], [/^X[A-I]|^4[A-C]|^6[D-J]/, "Mexico"],
    [/^TI|^TE/, "Costa Rica"], [/^TG|^TD/, "Guatemala"], [/^HP|^H[O-P]|^3E|^3F/, "Panama"], [/^YN|^H6|^H7/, "Nicaragua"],
    [/^HR|^HQ/, "Honduras"], [/^YS|^HU/, "El Salvador"], [/^V3/, "Belize"], [/^CO|^CM|^CL|^T4/, "Cuba"], [/^6Y/, "Jamaica"],
    [/^HI/, "Dominican Rep."], [/^HH/, "Haiti"], [/^8P/, "Barbados"], [/^9Y|^9Z/, "Trinidad & Tobago"], [/^J3/, "Grenada"],
    [/^J6/, "St Lucia"], [/^J7/, "Dominica"], [/^J8/, "St Vincent"], [/^V2/, "Antigua"], [/^V4/, "St Kitts & Nevis"],
    [/^C6/, "Bahamas"], [/^VP9/, "Bermuda"], [/^VP5/, "Turks & Caicos"], [/^ZF/, "Cayman Is."], [/^PJ2|^PJ4/, "Curacao/Bonaire"],
    [/^P4/, "Aruba"], [/^FM/, "Martinique"], [/^FG/, "Guadeloupe"], [/^FY/, "French Guiana"], [/^PZ/, "Suriname"], [/^8R/, "Guyana"],
    [/^Y[V-Y]|^4M/, "Venezuela"], [/^HK|^HJ|^5[JK]/, "Colombia"], [/^HC|^HD/, "Ecuador"], [/^O[A-C]/, "Peru"], [/^CP/, "Bolivia"],
    [/^ZP/, "Paraguay"], [/^C[V-X]/, "Uruguay"], [/^CE0Y|^CE0Z/, "Easter I."], [/^C[A-E]|^3G|^XQ|^XR/, "Chile"],
    [/^L[O-W]|^AY|^AZ/, "Argentina"], [/^P[P-Y]|^Z[V-Z]/, "Brazil"], [/^VP8/, "Falkland Is."],
    [/^CN|^5C|^5D|^5E|^5F|^5G/, "Morocco"], [/^7X/, "Algeria"], [/^3V|^TS/, "Tunisia"], [/^5A/, "Libya"], [/^SU|^SS/, "Egypt"],
    [/^ST/, "Sudan"], [/^ET/, "Ethiopia"], [/^5Z|^5Y/, "Kenya"], [/^5H|^5I/, "Tanzania"], [/^5X/, "Uganda"], [/^9X/, "Rwanda"],
    [/^Z2/, "Zimbabwe"], [/^9J/, "Zambia"], [/^7Q/, "Malawi"], [/^C9/, "Mozambique"], [/^A2/, "Botswana"], [/^V5/, "Namibia"],
    [/^Z[R-U]|^S8/, "South Africa"], [/^7P/, "Lesotho"], [/^3DA/, "Eswatini"], [/^5R/, "Madagascar"], [/^3B8/, "Mauritius"],
    [/^FR/, "Reunion"], [/^S7/, "Seychelles"], [/^D4/, "Cape Verde"], [/^6W/, "Senegal"], [/^C5/, "Gambia"], [/^9L/, "Sierra Leone"],
    [/^EL|^5L|^6Z/, "Liberia"], [/^TU/, "Cote d'Ivoire"], [/^9G/, "Ghana"], [/^5V/, "Togo"], [/^TY/, "Benin"], [/^5N/, "Nigeria"],
    [/^TJ/, "Cameroon"], [/^TR/, "Gabon"], [/^TN/, "Congo"], [/^9Q|^9O|^9P|^9R|^9S|^9T/, "DR Congo"], [/^D2|^D3/, "Angola"],
    [/^ZD7/, "St Helena"], [/^ZD8/, "Ascension I."], [/^ZD9/, "Tristan da Cunha"], [/^3Y/, "Bouvet / Peter I"], [/^KC4|^DP0/, "Antarctica"],
  ];
  /** The country a callsign is in, by its prefix. EA8/G4ABC counts as EA8, M/DL1ABC as England, G4ABC/P as G4ABC. */
  function countryOf(call) {
    const parts = String(call || "").toUpperCase().trim().split("/").filter(Boolean);
    if (!parts.length) return OTHER;
    // At sea or in the air (/MM, /AM) counts for no country.
    if (parts.length > 1 && /^(MM|AM)$/.test(parts[parts.length - 1])) return OTHER;
    const main = parts.reduce((a, b) => (b.length > a.length ? b : a));
    const at = parts.indexOf(main);
    // A short part with a letter is a visited country, except /P, /M, /A and /QRP after the call.
    const visit = parts.find((p, i) => i !== at && p.length <= 4 && /[A-Z]/.test(p) && (i < at || !/^(P|M|A|QRP)$/.test(p)));
    const c = visit || main;
    for (const [re, name] of COUNTRY) if (re.test(c)) return name;
    return OTHER;
  }

  const gridOf = (q) => { const g = String(q.grid || "").slice(0, 4).toUpperCase(); return /^[A-R]{2}\d{2}$/.test(g) ? g : ""; };
  const bandKey = (b) => String(b || "").trim().toLowerCase();
  /** A band's wavelength in metres, for sorting: "20m" 20, "70cm" 0.7. */
  function metres(b) {
    const m = /^([\d.]+)\s*(cm|mm|m)?$/.exec(bandKey(b));
    return m ? Number(m[1]) * ({ cm: 0.01, mm: 0.001 }[m[2]] || 1) : -1;
  }

  /** The bands in the log, longest wavelength first. */
  function bands(qsos) {
    return [...new Set(qsos.map((q) => bandKey(q.band)).filter(Boolean))].sort((a, b) => metres(b) - metres(a) || a.localeCompare(b));
  }

  /**
   * Countries and grid squares on one band ("all" for every band).
   * Each is { name, qsos, confirmed }: confirmed is how many of its contacts LoTW has confirmed. Countries are
   * most contacts first. countryCount and countryOk leave out "Other" (a prefix HamShack doesn't know).
   */
  function summary(qsos, band) {
    const list = !band || band === "all" ? qsos : qsos.filter((q) => bandKey(q.band) === bandKey(band));
    const countries = new Map(), grids = new Map();
    const add = (map, name, q) => {
      const e = map.get(name) || { name, qsos: [], confirmed: 0 };
      e.qsos.push(q);
      if (q.lotwR) e.confirmed++;
      map.set(name, e);
    };
    for (const q of list) {
      add(countries, countryOf(q.call), q);
      const g = gridOf(q);
      if (g) add(grids, g, q);
    }
    const cs = [...countries.values()].sort((a, b) => b.qsos.length - a.qsos.length || a.name.localeCompare(b.name));
    const gs = [...grids.values()].sort((a, b) => a.name.localeCompare(b.name));
    const known = cs.filter((c) => c.name !== OTHER);
    return {
      contacts: list.length, contactsOk: list.filter((q) => q.lotwR).length,
      countries: cs, countryCount: known.length, countryOk: known.filter((c) => c.confirmed).length,
      grids: gs, gridOk: gs.filter((g) => g.confirmed).length,
    };
  }

  /** Keep the countries or grids to show: "ok" confirmed, "need" worked but not confirmed yet, anything else all. */
  function pick(entries, show) {
    if (show === "ok") return entries.filter((e) => e.confirmed);
    if (show === "need") return entries.filter((e) => !e.confirmed);
    return entries;
  }

  /**
   * The country-by-band table. Every band in the log is a column; each row is { name, cells }, where cells[band] is
   * { qsos, confirmed } or missing when that country hasn't been worked there. Rows are A to Z with "Other" last.
   * "ok" keeps the countries with a confirmed band, "need" those with a band still to confirm (so a country
   * confirmed on 20m but not on 40m is in both). A picked band looks at that band only, but keeps every column.
   * totals and slots (a country on a band) cover the whole log, whatever is shown, and leave out "Other".
   */
  function table(qsos, band, show) {
    const cols = bands(qsos), rows = new Map();
    for (const q of qsos) {
      const b = bandKey(q.band); if (!b) continue;
      const name = countryOf(q.call);
      const row = rows.get(name) || { name, cells: {} };
      const cell = row.cells[b] || (row.cells[b] = { qsos: [], confirmed: 0 });
      cell.qsos.push(q);
      if (q.lotwR) cell.confirmed++;
      rows.set(name, row);
    }
    const all = [...rows.values()].sort((a, b) => (a.name === OTHER) - (b.name === OTHER) || a.name.localeCompare(b.name));
    const totals = {};
    let slots = 0, slotsOk = 0;
    for (const b of cols) {
      const on = all.filter((r) => r.name !== OTHER && r.cells[b]).map((r) => r.cells[b]);
      totals[b] = { worked: on.length, confirmed: pick(on, "ok").length };
      slots += totals[b].worked; slotsOk += totals[b].confirmed;
    }
    const look = !band || band === "all" ? cols : [bandKey(band)];
    return { bands: cols, rows: all.filter((r) => pick(look.map((b) => r.cells[b]).filter(Boolean), show).length), totals, slots, slotsOk };
  }

  /** CW, Phone or Data, as the DXCC mode awards count them: the log's own mode words (SSB, FT8, RTTY…) or a DX
   * cluster spot's (CW, SSB, DIGI). "" when it can't be told. */
  function modeGroup(m) {
    const w = String(m || "").trim().toUpperCase();
    if (!w) return "";
    if (w === "CW") return "CW";
    if (["SSB", "USB", "LSB", "AM", "FM", "PHONE", "DIGITALVOICE", "DV", "C4FM", "DSTAR", "DMR"].includes(w)) return "Phone";
    return "Data";
  }

  /**
   * What the log has, for need(): country -> Set of bands (in the log's own words, like "20m"). The Map also carries
   * modes (country -> Set of "CW" / "Phone" / "Data"), ok (country -> Set of bands with a LoTW confirmation) and
   * anyOk (true once any contact is confirmed, so "Not confirmed" marks only show for people who use LoTW).
   */
  function haveIndex(qsos) {
    const have = new Map();
    have.modes = new Map();
    have.ok = new Map();
    have.anyOk = false;
    for (const q of qsos || []) {
      const name = countryOf(q.call);
      if (!have.has(name)) { have.set(name, new Set()); have.modes.set(name, new Set()); have.ok.set(name, new Set()); }
      const b = bandKey(q.band);
      if (b) have.get(name).add(b);
      const g = modeGroup(q.mode);
      if (g) have.modes.get(name).add(g);
      if (q.lotwR) {
        have.anyOk = true;
        if (b) have.ok.get(name).add(b);
      }
    }
    return have;
  }

  /**
   * Would a contact with this callsign on this band (and in this mode) be new for the log? { kind, country }, where
   * kind is "country" (never worked that country), "band" (worked, but not on this band), "mode" (worked, but never
   * in this mode: CW, Phone or Data), "confirm" (worked on this band, but LoTW hasn't confirmed any there yet; only
   * once the log has a confirmation at all) or "" (nothing to say, or HamShack can't tell: an unknown prefix, no
   * band, or an empty log, where everything would be new). have is haveIndex(qsos). "confirm" isn't "new": it's a
   * reminder that another contact could get the confirmation.
   */
  function need(have, call, band, mode) {
    const country = countryOf(call);
    if (!have || !have.size || country === OTHER) return { kind: "", country };
    const bands = have.get(country);
    if (!bands) return { kind: "country", country };
    const b = bandKey(band);
    if (b && !bands.has(b)) return { kind: "band", country };
    const g = modeGroup(mode);
    const modes = have.modes && have.modes.get(country);
    if (g && modes && modes.size && !modes.has(g)) return { kind: "mode", country, mode: g };
    const ok = have.ok && have.ok.get(country);
    if (b && have.anyOk && ok && !ok.has(b)) return { kind: "confirm", country };
    return { kind: "", country };
  }

  /** Changes whenever something the map shows changes (a contact, its band or square, or a confirmation). */
  function signature(qsos) {
    return qsos.map((q) => `${q.call}|${q.band}|${q.grid || ""}|${q.date}|${q.mode}|${q.lotwS ? 1 : 0}${q.lotwR ? 1 : 0}`).join(";");
  }

  return { OTHER, countryOf, bands, summary, pick, table, modeGroup, haveIndex, need, signature };
});
