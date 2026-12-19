/* HamShack extras, round 2: quick log from a spot, worked map (grids and countries), contest calendar,
 * "heard me" map. Plain JavaScript, loaded after extras.js. Uses the page's own logbook (log, logPrefill),
 * spots (app) and land outline (BWLand). Never touches the radio. */
(function () {
  "use strict";
  if (window.__bwRound2) return;
  window.__bwRound2 = true;

  const byId = (id) => document.getElementById(id);
  const mk = (tag, attrs, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "text") el.textContent = v;
      else if (k === "class") el.className = v;
      else if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const c of kids.flat()) if (c != null && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
    return el;
  };
  const SVGNS = "http://www.w3.org/2000/svg";
  const sv = (tag, attrs) => { const el = document.createElementNS(SVGNS, tag); for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, String(v)); return el; };
  const A = () => (typeof app === "object" && app ? app : null);
  const nameOf = (b) => (typeof bandName === "function" ? bandName(b) : `${b} m`);
  const qsos = () => (typeof log === "object" && log && Array.isArray(log.qsos) ? log.qsos : []);
  /** Your callsign, or "" while the box is empty or holds something that isn't a callsign. */
  const myCall = () => {
    const a = A(), call = String((a && a.myCall) || (byId("mycall") && byId("mycall").value) || "").trim().toUpperCase();
    return typeof validCall === "function" && !validCall(call) ? "" : call;
  };
  const homeOf = () => { const a = A(); return a && a.home ? a.home : { lat: 53.5, lon: -1 }; };

  const css = `
.bwq-log{margin-left:6px;font:500 .72rem Barlow,sans-serif;color:var(--cool);background:none;border:1px solid var(--line);border-radius:4px;padding:0 5px;cursor:pointer;vertical-align:baseline}
.bwq-log:hover{border-color:var(--cool)}
.bwm-map{width:100%;height:auto;display:block;background:var(--surface);border:1px solid var(--line);border-radius:8px}
.bwm-land{fill:var(--grid);stroke:none}
.bwm-gridsq{fill:var(--cool);opacity:.75}
.bwm-gridsq.ok{fill:var(--warm);opacity:1;stroke:var(--text);stroke-width:.25}
.bwm-home{fill:var(--text);stroke:var(--surface);stroke-width:.6}
.bwm-path{stroke:var(--cool);stroke-width:.35;opacity:.45;fill:none}
.bwm-stats{display:flex;gap:24px;flex-wrap:wrap;margin:10px 0}
.bwm-stats div b{display:block;font:700 1.9rem/1 "Barlow Condensed",sans-serif}
.bwm-stats div small{color:var(--muted)}
.bwm-chips{display:flex;flex-wrap:wrap;gap:4px;margin:8px 0}
.bwm-chips span{font-size:.8125rem;border:1px solid var(--line);border-radius:999px;padding:1px 9px;background:var(--surface)}
.bwm-chips button{font:500 .8125rem Barlow,sans-serif;border:1px solid var(--line);background:var(--surface);color:var(--text);border-radius:999px;padding:3px 10px;cursor:pointer}
.bwm-chips button[aria-pressed="true"]{background:var(--cool);border-color:var(--cool);color:var(--bg)}
.bwm-chips button.ok{border-color:var(--warm)}
.bwm-chips button[aria-expanded="true"]{box-shadow:0 0 0 2px var(--cool)}
.bwm-stats .bwm-okn{display:block}
.bwm-key{display:flex;flex-wrap:wrap;gap:4px 16px;margin:6px 0;font-size:.8125rem;color:var(--muted)}
.bwm-key span{display:inline-flex;align-items:center;gap:6px}
.bwm-key i{width:14px;height:9px;background:var(--cool);opacity:.75}
.bwm-key i.ok{background:var(--warm);opacity:1;outline:1px solid var(--text)}
.bwm-detail{border:1px solid var(--line);border-radius:8px;background:var(--surface);padding:8px 12px;margin:8px 0;font-size:.875rem}
.bwm-detail ul{margin:4px 0;padding-left:18px}
.bwm-detail li{overflow-wrap:anywhere}
.bwm-scroll{overflow:auto;max-height:60vh;border:1px solid var(--line);border-radius:8px;background:var(--surface);margin:8px 0}
#bwmTable{font-size:.875rem;border-collapse:separate;border-spacing:0}
#bwmTable th,#bwmTable td{display:table-cell;padding:3px 6px;text-align:center;white-space:nowrap}
#bwmTable th:first-child{position:sticky;left:0;z-index:1;text-align:left;background:var(--surface);color:var(--text)}
#bwmTable thead th{position:sticky;top:0;z-index:1;background:var(--surface)}
#bwmTable thead th:first-child{z-index:2}
#bwmTable th.on{color:var(--cool);font-weight:700}
#bwmTable tfoot th,#bwmTable tfoot td{border-bottom:0;color:var(--muted)}
#bwmTable button{font:500 .8125rem Barlow,sans-serif;min-width:40px;min-height:26px;border:1px dashed var(--cool);background:none;color:var(--text);border-radius:6px;padding:2px 6px;cursor:pointer}
#bwmTable button.ok{border:1px solid var(--warm);font-weight:700}
#bwmTable button[aria-expanded="true"]{box-shadow:0 0 0 2px var(--cool)}
.bwk-list{list-style:none;margin:6px 0;padding:0}
.bwk-list li{display:flex;justify-content:space-between;gap:10px;padding:6px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.bwk-list li.on{box-shadow:inset 3px 0 0 var(--warm);padding-left:8px}
.bwk-when{color:var(--muted);font-variant-numeric:tabular-nums}
.bwk-tag{font-size:.72rem;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--warm);margin-right:6px}
`;
  document.head.append(mk("style", { id: "bwr2Style" }, css));

  function panel(id, title, ...body) {
    return mk("section", { class: "panel bwx-panel", id, "aria-labelledby": id + "T" },
      mk("div", { class: "phead" }, mk("h2", { id: id + "T", text: title })), ...body);
  }
  const note = (text) => mk("p", { class: "bwx-note", style: "font-size:.875rem;color:var(--muted);margin:6px 0", text });

  /** An equirectangular world map (360 x 180 user units) with the land outline. */
  function worldSvg(label) {
    const svg = sv("svg", { class: "bwm-map", viewBox: "0 0 360 180", role: "img", "aria-label": label });
    let d = "";
    try {
      for (const ring of (window.BWLand ? window.BWLand.rings() : [])) {
        d += "M" + ring.map(([lon, lat]) => `${(lon + 180).toFixed(1)},${(90 - lat).toFixed(1)}`).join("L") + "Z";
      }
    } catch { /* no outline: plain background */ }
    if (d) svg.append(sv("path", { class: "bwm-land", d, "fill-rule": "evenodd" }));
    return svg;
  }
  const X = (lon) => lon + 180, Y = (lat) => 90 - lat;

  /* ============================== 1. quick log from a spot ============================== */
  const LOGGABLE = new Set(["SSB", "CW", "FT8", "FT4", "WSPR", "AM", "FM", "RTTY", "PSK31", "JS8", "SSTV"]);
  function newestPair(call) {
    const a = A(); let best = null;
    for (const p of (a && a.allPairs) || []) if (p.c === call && (!best || p.ts > best.ts)) best = p;
    return best;
  }
  function quickLog(call) {
    if (typeof logPrefill !== "function") return;
    const p = newestPair(call);
    const mode = p ? String(p.m || "").toUpperCase().replace(/^PSK$/, "PSK31") : "";
    logPrefill({ call, kHz: p ? p.fq * 1000 : undefined, mode: LOGGABLE.has(mode) ? mode : undefined, grid: p ? p.g : "",
      rstR: p && p.snr != null ? String(p.snr) : "", note: p ? "Logged from a HamShack spot" : "" });
  }
  function addLogButtons(root) {
    if (!root || typeof logPrefill !== "function") return;
    const rows = root.id === "spots" ? root.querySelectorAll("li") : root.querySelectorAll("tr");
    for (const row of rows) {
      if (row.querySelector(".bwq-log")) continue;
      const link = row.querySelector("a.call[data-call]"); if (!link) continue;
      const call = link.textContent.trim().toUpperCase(); // the full call, as spotted
      const btn = mk("button", { type: "button", class: "bwq-log", title: `Open the logbook with ${call} filled in`, "aria-label": `Log a contact with ${call}`, text: "Log",
        onclick: (e) => { e.preventDefault(); e.stopPropagation(); quickLog(call); } });
      link.after(btn);
    }
  }
  function watchLists() {
    for (const id of ["spots", "actRows"]) {
      const el = byId(id); if (!el) continue;
      addLogButtons(el);
      new MutationObserver(() => addLogButtons(el)).observe(el, { childList: true });
    }
  }

  /* ============================== 2. worked map ============================== */
  // The sums (countries, squares, what's confirmed) are in worked-data.js. Confirmed means LoTW has confirmed it:
  // the lotwR mark that Load LoTW report puts on a contact in the logbook.
  const worked = { band: "all", show: "all", open: "", table: false, cell: "" };
  const WORKED_SHOW = [["all", "All worked"], ["ok", "Confirmed"], ["need", "Still to confirm"]];
  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  /** A chip button; after a press the panel is drawn again, and the keyboard stays on the same chip. */
  function workedChip(key, text, attrs, set) {
    return mk("button", { type: "button", "data-wk": key, ...attrs, onclick: () => {
      set(); renderWorked();
      const again = [...byId("bwmBody").querySelectorAll("[data-wk]")].find((b) => b.dataset.wk === key); if (again) again.focus();
    } }, text);
  }
  const niceDay = (d) => (/^\d{8}$/.test(d || "") ? new Date(Date.UTC(+d.slice(0, 4), +d.slice(4, 6) - 1, +d.slice(6, 8)))
    .toLocaleDateString([], { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
  /** The contacts behind a country (or a country on one band): confirmed, waiting, or still to send. */
  function workedDetail(c, id) {
    const MAX = 12;
    const rank = (q) => (q.lotwR ? 0 : q.lotwS ? 1 : 2);
    const list = c.qsos.slice().sort((a, b) => rank(a) - rank(b) || `${b.date}${b.time}`.localeCompare(`${a.date}${a.time}`));
    return mk("div", { class: "bwm-detail", id, role: "region", "aria-label": `Contacts with ${c.name}` },
      mk("b", { text: `${c.name}: ${plural(c.qsos.length, "contact", "contacts")}, ${c.confirmed ? `${c.confirmed} confirmed` : "none confirmed yet"}` }),
      mk("ul", {}, list.slice(0, MAX).map((q) => mk("li", { text:
        `${[q.call, q.band, q.mode, niceDay(q.date)].filter(Boolean).join(" · ")}: ${q.lotwR ? "confirmed on LoTW ✓" : q.lotwS ? "sent to LoTW, waiting for them" : "not sent to LoTW yet"}` }))),
      list.length > MAX ? mk("small", { text: `and ${list.length - MAX} more: search for them in the Logbook.` }) : null);
  }
  /** The country by band table, and the contacts behind the square that's open. */
  function workedTable(box, all, scroll) {
    const t = window.WorkedData.table(all, worked.band, worked.show);
    if (!t.rows.length) { box.append(note("Nothing to put in the table with these choices.")); return; }
    let open = null;
    const cell = (r, b) => {
      const c = r.cells[b]; if (!c) return mk("td");
      const key = `cell-${r.name}-${b}`, name = `${r.name} on ${b}`, isOpen = worked.cell === key;
      if (isOpen) open = { name, ...c };
      return mk("td", {}, workedChip(key, `${c.qsos.length}${c.confirmed ? " ✓" : ""}`, {
        class: c.confirmed ? "ok" : null, "aria-expanded": String(isOpen), "aria-controls": isOpen ? "bwmCell" : null,
        "aria-label": `${name}, ${plural(c.qsos.length, "contact", "contacts")}, ${c.confirmed ? "confirmed" : "not confirmed yet"}`,
      }, () => { worked.cell = isOpen ? "" : key; }));
    };
    const total = (label, what) => mk("tr", {}, mk("th", { scope: "row", text: label }), t.bands.map((b) => mk("td", { text: String(t.totals[b][what]) })));
    const wrap = mk("div", { class: "bwm-scroll", role: "region", tabindex: "0", "aria-label": "Countries by band" },
      mk("table", { id: "bwmTable" },
        mk("thead", {}, mk("tr", {}, mk("th", { scope: "col", text: "Country" }), t.bands.map((b) => mk("th", { scope: "col", class: b === worked.band ? "on" : null, text: b })))),
        mk("tbody", {}, t.rows.map((r) => mk("tr", {}, mk("th", { scope: "row", text: r.name }), t.bands.map((b) => cell(r, b))))),
        mk("tfoot", {}, total("Countries worked", "worked"), total("Countries confirmed", "confirmed"))));
    box.append(wrap);
    if (scroll) { wrap.scrollTop = scroll.top; wrap.scrollLeft = scroll.left; }
    if (open) box.append(workedDetail(open, "bwmCell"));
    box.append(note(`Each number is how many contacts you've had with that country on that band. ✓ means LoTW has confirmed at least one. Counting each country once on each band, that's ${t.slots.toLocaleString()} worked and ${t.slotsOk.toLocaleString()} confirmed. Still to confirm keeps a country here while any of its bands needs confirming.`));
  }
  function renderWorked() {
    const box = byId("bwmBody"); if (!box) return;
    const was = box.querySelector(".bwm-scroll"), scroll = was && { top: was.scrollTop, left: was.scrollLeft };
    const W = window.WorkedData, all = qsos();
    box.replaceChildren();
    if (!W) { box.append(note("The Worked map couldn't load. Reload the page to try again.")); return; }
    if (!all.length) { box.append(note("Your logbook is empty. Log some contacts (or import an ADIF file in the Logbook panel) and they'll show here.")); return; }
    const bandsInLog = W.bands(all);
    if (worked.band !== "all" && !bandsInLog.includes(worked.band)) worked.band = "all";
    const sum = W.summary(all, worked.band);
    const onBand = worked.band === "all" ? "" : ` on ${worked.band}`;
    box.append(mk("div", { class: "bwm-chips", role: "group", "aria-label": "Band" },
      ["all", ...bandsInLog].map((b) => workedChip(`band-${b}`, b === "all" ? "All bands" : b, { "aria-pressed": String(worked.band === b) }, () => { worked.band = b; }))));
    box.append(mk("div", { class: "bwm-chips", role: "group", "aria-label": "Show" },
      WORKED_SHOW.map(([id, label]) => workedChip(`show-${id}`, label, { "aria-pressed": String(worked.show === id) }, () => { worked.show = id; }))));
    const stat = (n, ok, label) => mk("div", {}, mk("b", { text: n.toLocaleString() }), mk("small", { text: label }), mk("small", { class: "bwm-okn", text: `${ok.toLocaleString()} confirmed` }));
    box.append(mk("div", { class: "bwm-stats", id: "bwmStats" },
      stat(sum.contacts, sum.contactsOk, "Contacts"), stat(sum.countryCount, sum.countryOk, "Countries"), stat(sum.grids.length, sum.gridOk, "Grid squares")));
    const grids = W.pick(sum.grids, worked.show), countries = W.pick(sum.countries, worked.show);
    const svg = worldSvg(`Map of ${plural(sum.grids.length, "grid square", "grid squares")} worked${onBand}, ${sum.gridOk} confirmed`);
    // Confirmed squares go on last, so a neighbour never hides one.
    for (const g of [...W.pick(grids, "need"), ...W.pick(grids, "ok")]) {
      const lon = (g.name.charCodeAt(0) - 65) * 20 - 180 + Number(g.name[2]) * 2, lat = (g.name.charCodeAt(1) - 65) * 10 - 90 + Number(g.name[3]);
      const r = sv("rect", { class: `bwm-gridsq${g.confirmed ? " ok" : ""}`, x: X(lon), y: Y(lat + 1), width: 2, height: 1 });
      r.append(Object.assign(sv("title"), { textContent: `${g.name}: ${plural(g.qsos.length, "contact", "contacts")}, ${g.confirmed ? "confirmed" : "not confirmed yet"}` }));
      svg.append(r);
    }
    const h = homeOf(); svg.append(sv("circle", { class: "bwm-home", cx: X(h.lon), cy: Y(h.lat), r: 2.2 }));
    box.append(svg);
    box.append(mk("p", { class: "bwm-key" }, mk("span", {}, mk("i", { class: "ok", "aria-hidden": "true" }), "Confirmed square"), mk("span", {}, mk("i", { "aria-hidden": "true" }), "Worked, not confirmed yet")));
    if (!all.some((q) => q.lotwR)) box.append(note("Nothing is confirmed yet. In the Logbook, open Upload to LoTW and Club Log and press Load LoTW report: the contacts LoTW has confirmed are then marked here."));
    if (!countries.length) {
      box.append(note(worked.show === "ok" ? `No confirmed countries${onBand} yet.` : `Every country you've worked${onBand} is confirmed.`));
    } else {
      const open = countries.find((c) => c.name === worked.open);
      box.append(mk("div", { class: "bwm-chips", id: "bwmCountries", role: "group", "aria-label": "Countries" }, countries.map((c) =>
        workedChip(`country-${c.name}`, `${c.name} ${c.qsos.length}${c.confirmed ? " ✓" : ""}`, {
          class: c.confirmed ? "ok" : null, "aria-expanded": String(c === open), "aria-controls": c === open ? "bwmDetail" : null,
          "aria-label": `${c.name}, ${plural(c.qsos.length, "contact", "contacts")}, ${c.confirmed ? "confirmed" : "not confirmed yet"}`,
        }, () => { worked.open = worked.open === c.name ? "" : c.name; }))));
      if (open) box.append(workedDetail(open, "bwmDetail"));
    }
    box.append(mk("div", { class: "bwm-chips" }, workedChip("table", "Country by band table", { "aria-expanded": String(worked.table) }, () => { worked.table = !worked.table; })));
    if (worked.table) workedTable(box, all, scroll);
    box.append(note("Press a country to see its contacts. ✓ means LoTW has confirmed at least one. Squares are 4-character grid squares from contacts with a locator. Countries come from callsign prefixes; it's a guide, not an official DXCC count."));
  }

  /* ============================== 3. contest calendar ============================== */
  const contests = { data: null, err: false };
  async function loadContests() {
    try { const r = await fetch("/api/contests", { cache: "no-store" }); if (!r.ok) throw new Error(r.status); contests.data = await r.json(); contests.err = false; }
    catch { contests.err = true; }
    renderContests();
  }
  function fmtRange(c) {
    if (!c.start) return c.when;
    const s = new Date(c.start), e = new Date(c.end);
    const day = (d) => d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
    const hm = (d) => d.toISOString().slice(11, 16).replace(":", "");
    return day(s) === day(e) ? `${day(s)} ${hm(s)}–${hm(e)}Z` : `${day(s)} ${hm(s)}Z – ${day(e)} ${hm(e)}Z`;
  }
  function renderContests() {
    const box = byId("bwkBody"); if (!box) return;
    box.replaceChildren();
    const d = contests.data;
    if (!d) { box.append(note(contests.err ? "The contest calendar couldn't be reached. HamShack will try again later." : "Loading contests…")); return; }
    const now = Date.now(), horizon = now + 8 * 24 * 3600e3;
    const list = d.contests.filter((c) => !c.start || (c.end > now && c.start < horizon)).sort((a, b) => (a.start || 0) - (b.start || 0)).slice(0, 40);
    const ul = mk("ul", { class: "bwk-list" });
    for (const c of list) {
      const on = c.start && c.start <= now && now < c.end;
      const soon = c.start && c.start > now && c.start - now < 3 * 3600e3;
      ul.append(mk("li", { class: on ? "on" : "" },
        mk("span", {}, on ? mk("span", { class: "bwk-tag", text: "On now" }) : soon ? mk("span", { class: "bwk-tag", text: `In ${Math.max(1, Math.round((c.start - now) / 6e4))} min` }) : null,
          mk("a", { href: c.link, target: "_blank", rel: "noopener noreferrer", text: c.name })),
        mk("span", { class: "bwk-when", text: fmtRange(c) })));
    }
    if (!list.length) box.append(note("No contests in the next 8 days."));
    else box.append(ul);
    box.append(mk("p", { class: "bwx-note", style: "font-size:.8125rem;color:var(--muted)" },
      "From the ", mk("a", { href: d.link || "https://www.contestcalendar.com/", target: "_blank", rel: "noopener noreferrer", text: "WA7BNM Contest Calendar" }),
      ". Times are UTC. Check each contest's rules page before you take part.", d.stale ? " (Couldn't refresh just now; this list may be a few hours old.)" : ""));
  }

  /* ============================== 4. heard-me map ============================== */
  const heard = { mins: 60, data: null, err: "", busy: false };
  const SNR_COL = (s) => (s >= 0 ? "var(--cool)" : s >= -10 ? "color-mix(in srgb,var(--cool) 70%,var(--warm))" : "var(--warm)");
  async function loadHeard() {
    const call = myCall();
    if (!call) { heard.data = null; heard.err = "Enter your callsign at the top of the page to see who's hearing you."; renderHeard(); return; }
    heard.busy = true; renderHeard();
    try {
      const r = await fetch(`/api/myreports?call=${encodeURIComponent(call)}&mins=${heard.mins}`, { cache: "no-store" });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || "PSK Reporter couldn't be reached.");
      heard.data = d; heard.err = "";
    } catch (e) { heard.err = e.message || "PSK Reporter couldn't be reached."; }
    heard.busy = false; renderHeard();
  }
  function renderHeard() {
    const box = byId("bwhBody"); if (!box) return;
    box.replaceChildren();
    box.append(mk("div", { class: "bwm-chips", role: "group", "aria-label": "Time window" },
      [[15, "15 min"], [60, "1 hour"], [360, "6 hours"], [1440, "24 hours"]].map(([m, t]) => mk("button", { type: "button", "aria-pressed": heard.mins === m ? "true" : "false", text: t, onclick: () => { heard.mins = m; loadHeard(); } })),
      mk("button", { type: "button", text: heard.busy ? "Checking…" : "Refresh", disabled: heard.busy || null, onclick: loadHeard })));
    if (heard.err) { box.append(note(heard.err)); return; }
    const d = heard.data; if (!d) { box.append(note("Loading reports…")); return; }
    const h = homeOf();
    const byRx = new Map();
    for (const r of d.reports || []) { const prev = byRx.get(r.c); if (!prev || r.snr > prev.snr) byRx.set(r.c, r); }
    const rx = [...byRx.values()].map((r) => ({ ...r, d: Math.round(distKm(h.lat, h.lon, r.lat, r.lon)), band: bandOfMHz(r.fq) }));
    const far = rx.reduce((m, r) => (r.d > (m ? m.d : -1) ? r : m), null);
    const bands = [...new Set(rx.map((r) => r.band).filter(Boolean))];
    box.append(mk("div", { class: "bwm-stats" },
      mk("div", {}, mk("b", { text: String(rx.length) }), mk("small", { text: "Stations heard you" })),
      mk("div", {}, mk("b", { text: far ? `${far.d.toLocaleString()} km` : "–" }), mk("small", { text: far ? `Farthest: ${far.c}` : "Farthest" })),
      mk("div", {}, mk("b", { text: bands.length ? bands.map(nameOf).join(", ") : "–" }), mk("small", { text: "Bands" }))));
    const svg = worldSvg(`Map of ${rx.length} stations that heard ${d.call}`);
    for (const r of rx) svg.append(sv("line", { class: "bwm-path", x1: X(h.lon), y1: Y(h.lat), x2: X(r.lon), y2: Y(r.lat) }));
    for (const r of rx) {
      const c = sv("circle", { cx: X(r.lon), cy: Y(r.lat), r: 1.7, fill: SNR_COL(r.snr), stroke: "var(--surface)", "stroke-width": 0.3 });
      c.append(Object.assign(sv("title"), { textContent: `${r.c} ${r.g} · ${r.m} ${r.band ? nameOf(r.band) : ""} · ${r.snr} dB · ${r.d.toLocaleString()} km` }));
      svg.append(c);
    }
    svg.append(sv("circle", { class: "bwm-home", cx: X(h.lon), cy: Y(h.lat), r: 2.2 }));
    box.append(svg);
    box.append(note(rx.length
      ? "Each dot is a station that decoded your FT8 or FT4 signal (best report per station). Blue is strong, orange is weak. The dark dot is you. Hover a dot for details. From PSK Reporter."
      : `No FT8 or FT4 reports of ${d.call} in this window. Call CQ for a few minutes, then refresh. Reports can take a few minutes to appear on PSK Reporter.`));
  }
  function distKm(a, b, c, d) { const R = Math.PI / 180, x = Math.sin((c - a) * R / 2) ** 2 + Math.cos(a * R) * Math.cos(c * R) * Math.sin((d - b) * R / 2) ** 2; return 12742 * Math.asin(Math.sqrt(x)); }
  function bandOfMHz(f) {
    if (typeof bandOf === "function") { try { return bandOf(f); } catch { /* fall through */ } }
    const L = { 160: [1.8, 2], 80: [3.5, 4], 60: [5.25, 5.45], 40: [7, 7.3], 30: [10.1, 10.15], 20: [14, 14.35], 17: [18.068, 18.168], 15: [21, 21.45], 12: [24.89, 24.99], 10: [28, 29.7], 6: [50, 54], 2: [144, 146] };
    return Object.keys(L).find((b) => f >= L[b][0] && f <= L[b][1]) || null;
  }

  /* ============================== start ============================== */
  function place(...els) {
    const after = byId("secChat") || byId("secCwTrain") || byId("secFcst") || byId("secAnt");
    if (after) after.after(...els); else (document.querySelector(".wrap") || document.body).append(...els);
  }
  function init() {
    place(
      panel("secHeard", "Who's hearing me", note("A map of the stations that have decoded your FT8 or FT4 signal, from PSK Reporter. It only reads reports and never transmits."), mk("div", { id: "bwhBody" })),
      panel("secWorked", "Worked map", note("Countries and grid squares from your HamShack logbook, and which of them LoTW has confirmed."), mk("div", { id: "bwmBody" })),
      panel("secContests", "Contests this week", mk("div", { id: "bwkBody" })));
    watchLists();
    renderWorked(); renderContests(); renderHeard();
    loadContests(); loadHeard();
    setInterval(loadContests, 60 * 60e3);
    setInterval(renderContests, 60e3);
    setInterval(() => { if (document.visibilityState === "visible") loadHeard(); }, 5 * 60e3);
    // Keep the worked map in step with the logbook (it is saved under "bw-log").
    // A new confirmation or an edit counts too, not just a new contact.
    const sign = () => (window.WorkedData ? window.WorkedData.signature(qsos()) : "");
    let sig = sign();
    setInterval(() => { const n = sign(); if (n !== sig) { sig = n; renderWorked(); } }, 3000);
    const mc = byId("mycall"); if (mc) mc.addEventListener("change", () => setTimeout(loadHeard, 50));
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.BWRound2 = { countryOf: window.WorkedData && window.WorkedData.countryOf, quickLog, renderWorked, loadHeard, loadContests };
})();
