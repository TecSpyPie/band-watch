/* DX cluster: who's being spotted on the air around the world right now, from HamQTH.com's DX cluster
   (data provided by HamQTH.com, free for other programs; see public/js/dxc-data.js). Filter by band, mode and
   the continent of the DX station, or just the ones that would be a new country or band for your log; click a frequency to tune Listen (and your radio, if it's connected) there.
   Receive only: nothing here sends anything to the cluster. */
"use strict";

const DXC_REFRESH = 60 * 1000; // the server keeps one answer a minute for everybody, so this asks HamQTH nothing extra
const dxc = { spots: [], at: 0, loading: false, error: "", stale: false, timer: null, band: "all", mode: "all", cont: "all", onScope: true, newOnly: false };

function loadDxc() {
  try {
    const s = JSON.parse(load("bw-dxc") || "{}");
    if (typeof s.band === "string") dxc.band = s.band;
    if (["all", "cw", "ssb", "data"].includes(s.mode)) dxc.mode = s.mode;
    if (s.cont === "all" || DxcData.CONTINENTS[s.cont]) dxc.cont = s.cont;
    if (typeof s.onScope === "boolean") dxc.onScope = s.onScope;
    if (typeof s.newOnly === "boolean") dxc.newOnly = s.newOnly;
  } catch { /* defaults */ }
}
function saveDxc() {
  store("bw-dxc", { band: dxc.band, mode: dxc.mode, cont: dxc.cont, onScope: dxc.onScope, newOnly: dxc.newOnly });
}

const dxcKey = (s) => `${s.call}|${Math.round(s.kHz)}`;
/** Would this spot be a new country, a country on a new band or in a new mode, or one LoTW hasn't confirmed on this
 * band yet, for your logbook? Uses the Worked map's countries
 * (WorkedData), so the two always agree. have is WorkedData.haveIndex(the log), made once for a whole list. */
function dxcNeed(s, have) {
  if (typeof WorkedData === "undefined" || typeof log === "undefined") return { kind: "", country: "" };
  const b = bandForKHz(s.kHz);
  return WorkedData.need(have, s.call, b ? `${b}m` : "", s.mode);
}
// Made once and kept until the logbook changes (renderLog calls dxcLogChanged), as the band scope redraws often.
let dxcHaveCache = null;
function dxcHave() {
  if (typeof WorkedData === "undefined" || typeof log === "undefined") return null;
  if (!dxcHaveCache) dxcHaveCache = WorkedData.haveIndex(log.qsos);
  return dxcHaveCache;
}
function dxcLogChanged() {
  dxcHaveCache = null;
  renderDxc();
}
function dxcShown(have = dxcHave()) {
  const list = DxcData.shown(dxc.spots, { band: dxc.band, mode: dxc.mode, cont: dxc.cont, bandOf: bandForKHz });
  return dxc.newOnly ? list.filter((s) => dxcIsNew(dxcNeed(s, have))) : list;
}
/** "Only new for me" keeps new countries, bands and modes; "Not confirmed" is a reminder, not something new. */
const dxcIsNew = (n) => n.kind === "country" || n.kind === "band" || n.kind === "mode";
const dxcModeName = { CW: "CW", Phone: "phone (SSB, AM or FM)", Data: "a data mode (FT8, RTTY and so on)" };
/** The "New country" / "New band" / "New mode" / "Not confirmed" mark after a callsign. */
function dxcNeedTag(n, kHz) {
  const b = bandForKHz(kHz);
  if (n.kind === "country") return ` <span class="dxnew country" title="You haven't worked ${esc(n.country)} yet">New country</span>`;
  if (n.kind === "band") return ` <span class="dxnew band" title="You've worked ${esc(n.country)}, but not on ${esc(b ? bandName(b) : "this band")}">New band</span>`;
  if (n.kind === "mode") return ` <span class="dxnew mode" title="You've worked ${esc(n.country)}, but never in ${esc(dxcModeName[n.mode] || n.mode)}">New mode</span>`;
  if (n.kind === "confirm") return ` <span class="dxnew confirm" title="You've worked ${esc(n.country)} on ${esc(b ? bandName(b) : "this band")}, but LoTW hasn't confirmed any of those contacts yet">Not confirmed</span>`;
  return "";
}
const dxcModeWord = (m) => ({ CW: "CW", SSB: "Phone", DIGI: "Data" }[m] || "");

function renderDxc() {
  const list = $("dxList");
  if (!list) return;
  $("dxBand").value = dxc.band;
  $("dxMode").value = dxc.mode;
  $("dxCont").value = dxc.cont;
  $("dxScope").checked = dxc.onScope;
  $("dxNew").checked = dxc.newOnly;
  const have = dxcHave();
  const shown = dxcShown(have);
  const now = Date.now();
  list.innerHTML = shown.slice(0, 80).map((s) => {
    const min = s.time ? Math.max(0, Math.round((now - Date.parse(s.time)) / 60000)) : null;
    const by = s.spotters.length > 1 ? `spotted by ${s.spotters.slice(0, 3).join(", ")}${s.spotters.length > 3 ? ` and ${s.spotters.length - 3} more` : ""}` : s.by ? `spotted by ${s.by}` : "";
    const where = [s.country, DxcData.CONTINENTS[s.cont]].filter(Boolean).join(", ");
    const worked = typeof workedBefore === "function" && workedBefore(s.call) ? ' <span class="worked" title="Already in your log">✓ worked</span>' : "";
    const need = dxcNeedTag(dxcNeed(s, have), s.kHz);
    return `<li class="dxrow">
      <span class="dxcall">${callLink(s.call)}${worked}${need}</span>
      <button type="button" class="tune dxtune" data-key="${esc(dxcKey(s))}" title="Tune to ${esc(s.call)}">${s.kHz.toLocaleString()} kHz ${esc(dxcModeWord(s.mode))}</button>
      <span class="dxwhere small">${esc(where)}${s.lotw ? ' <span class="sktag" title="This station uses Logbook of The World">LoTW</span>' : ""}</span>
      <button type="button" class="linkbtn dxlog" data-key="${esc(dxcKey(s))}">Log</button>
      <span class="dxmore small muted">${min == null ? "" : ago(min)}${by ? ` · ${esc(by)}` : ""}${s.note ? ` · ${esc(s.note)}` : ""}</span>
    </li>`;
  }).join("") || `<li class="small muted">${dxc.loading && !dxc.at ? "Loading DX spots…" : dxc.error && !dxc.spots.length ? "" : dxc.newOnly && have && !have.size ? "Your logbook is empty, so HamShack can't tell what's new for you yet. Log some contacts (or import your ADIF) first." : dxc.newOnly ? "Nothing new for you with these filters just now." : "No DX spots with these filters just now."}</li>`;
  const note = dxc.error
    ? dxc.error
    : `${shown.length} of ${dxc.spots.length} spots${dxc.stale ? " (HamQTH couldn't be reached just now, so these are from a little earlier)" : ""}. Updated every minute. Click a frequency to tune there.`;
  $("dxNote").textContent = note;
}

async function refreshDxc() {
  dxc.loading = true;
  try {
    const r = await fetch("/api/dxspots");
    if (!r.ok) throw new Error(NetWords.fromStatus(r.status, "HamQTH's DX cluster"));
    const d = await r.json();
    dxc.spots = DxcData.merge(Array.isArray(d.spots) ? d.spots : []);
    dxc.at = d.at || Date.now();
    dxc.stale = Boolean(d.stale);
    dxc.error = "";
  } catch (e) {
    dxc.error = NetWords.friendly(e, "HamQTH's DX cluster");
  } finally {
    dxc.loading = false;
    renderDxc();
    if (dxc.onScope && typeof drawScope === "function") drawScope();
  }
}

function dxcFind(key) { return dxc.spots.find((s) => dxcKey(s) === key); }

/** DX spots on the band scope: a small flag below the POTA ones, at their frequency. */
function dxcScopeMarks(g, lo, hi, fx, top, colour) {
  if (!dxc.onScope) return;
  for (const s of dxcShown()) {
    const mhz = s.kHz / 1000;
    if (mhz < lo || mhz > hi) continue;
    const px = fx(mhz);
    g.fillStyle = colour;
    g.fillRect(px - 0.5, top, 1, 9);
    g.beginPath(); g.moveTo(px, top); g.lineTo(px + 6, top + 3); g.lineTo(px, top + 6); g.closePath(); g.fill();
    g.fillText(s.call, px + 8, top + 8);
  }
}

function setupDxc() {
  if (!$("dxList")) return;
  loadDxc();
  const bands = BANDS.filter((b) => FT8[b]);
  $("dxBand").innerHTML = `<option value="all">All bands</option>${bands.map((b) => `<option value="${b}">${bandName(b)}</option>`).join("")}`;
  $("dxCont").innerHTML = `<option value="all">From anywhere</option>${Object.entries(DxcData.CONTINENTS).map(([k, v]) => `<option value="${k}">In ${v}</option>`).join("")}`;
  const changed = () => { saveDxc(); renderDxc(); if (typeof drawScope === "function") drawScope(); };
  $("dxBand").addEventListener("change", () => { dxc.band = $("dxBand").value; changed(); });
  $("dxMode").addEventListener("change", () => { dxc.mode = $("dxMode").value; changed(); });
  $("dxCont").addEventListener("change", () => { dxc.cont = $("dxCont").value; changed(); });
  $("dxScope").addEventListener("change", () => { dxc.onScope = $("dxScope").checked; changed(); });
  $("dxNew").addEventListener("change", () => { dxc.newOnly = $("dxNew").checked; changed(); });
  $("dxList").addEventListener("click", (e) => {
    const t = e.target.closest(".dxtune");
    if (t) {
      const s = dxcFind(t.dataset.key);
      if (s) tuneTo(s.kHz, DxcData.listenMode(s) || modeForFreq(s.kHz), { scroll: false });
    }
    const l = e.target.closest(".dxlog");
    if (l) {
      const s = dxcFind(l.dataset.key);
      if (s) {
        const mode = DxcData.logMode(s);
        const rst = mode === "CW" ? "599" : mode === "SSB" ? "59" : "";
        logPrefill({ call: s.call, kHz: s.kHz, mode: mode || undefined, rstS: rst, rstR: rst });
      }
    }
  });
  renderDxc();
  refreshDxc();
  dxc.timer = setInterval(() => { if (!document.hidden) refreshDxc(); }, DXC_REFRESH);
}
