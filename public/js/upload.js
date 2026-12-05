/* Logbook: the upload helper for LoTW and Club Log (the rules are in upload-data.js). HamShack never signs in
   to either site and never asks for a password: it saves a file of the new contacts, the user uploads it, then
   presses "mark as sent". A LoTW report file marks the contacts LoTW has confirmed. */
"use strict";

const UPLOAD_STORE = "bw-upload";
// The contacts in the last file saved for each service, waiting for "mark as sent".
const upl = { pending: { lotw: [], clublog: [] } };

const UPLOAD_HELP = {
  lotw: {
    title: "LoTW (Logbook of The World)",
    steps: [
      "Open <b>TQSL</b>, ARRL's free program that signs your contacts with your LoTW certificate.",
      "Choose <b>Sign a log and upload it automatically to LoTW</b> (or <b>File &gt; Sign and upload</b>) and pick the file HamShack just saved.",
      "Pick your <b>Station Location</b> and press OK. TQSL sends the contacts to LoTW. It skips any contact it has signed before, so sending one twice does no harm.",
    ],
    after: "To see which contacts are confirmed, download a report of your QSOs from the LoTW website (an .adi file) and press <b>Load LoTW report</b>.",
  },
  clublog: {
    title: "Club Log",
    steps: [
      'Sign in at <a href="https://clublog.org/" target="_blank" rel="noopener">clublog.org</a> in your browser, as you usually do.',
      "Open <b>Upload</b> and choose the file HamShack just saved.",
      "Club Log adds the new contacts and leaves the ones it already has, so sending one twice does no harm.",
    ],
    after: "",
  },
};

function loadUpload() {
  try {
    const v = JSON.parse(load(UPLOAD_STORE) || "{}");
    for (const s of Object.keys(upl.pending)) if (v.pending && Array.isArray(v.pending[s])) upl.pending[s] = v.pending[s].filter((x) => typeof x === "string");
  } catch { /* none yet */ }
}
function saveUpload() {
  store(UPLOAD_STORE, { pending: upl.pending });
}

/** Save a file of the contacts not sent to this service yet. */
function uploadSave(svc) {
  const s = LogUpload.SERVICES[svc];
  const todo = LogUpload.unsent(log.qsos, svc);
  if (!todo.length) { $("ulMsg").textContent = `Every contact has been sent to ${s.name} already.`; return; }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([toAdif(todo)], { type: "text/plain" }));
  a.download = `hamshack-${s.file}-${utcDate()}-${todo.length}.adi`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  upl.pending[svc] = todo.map((q) => q.id);
  saveUpload();
  $("ulMsg").textContent = `Saved ${todo.length} new contact${todo.length === 1 ? "" : "s"} as ${a.download}. Upload it to ${s.name} (the steps are below), then press "I've uploaded them".`;
  renderUpload();
}

/** The user says the file went up: mark the contacts in it as sent. */
function uploadDone(svc) {
  const s = LogUpload.SERVICES[svc];
  const n = LogUpload.markSent(log.qsos, upl.pending[svc], svc, utcDate());
  upl.pending[svc] = [];
  saveUpload();
  saveLog();
  $("ulMsg").textContent = n ? `Marked ${n} contact${n === 1 ? "" : "s"} as sent to ${s.name}. Next time, only newer contacts go in the file.` : `Nothing to mark: those contacts were already marked as sent to ${s.name}.`;
  renderLog();
}

/** Forget what was sent to this service, so the next file holds the whole log. */
function uploadReset(svc) {
  const s = LogUpload.SERVICES[svc];
  if (!confirm(`Mark every contact as not sent to ${s.name}? The next file will hold your whole log. (${s.name} skips contacts it already has.)`)) return;
  const n = LogUpload.clearSent(log.qsos, svc);
  upl.pending[svc] = [];
  saveUpload();
  saveLog();
  $("ulMsg").textContent = `${n} contact${n === 1 ? "" : "s"} marked as not sent to ${s.name}.`;
  renderLog();
}

/** A LoTW report (already read into records): mark what LoTW has and what it has confirmed. */
function uploadLotwReport(recs, name) {
  const r = LogUpload.applyLotwReport(log.qsos, recs, utcDate());
  saveLog();
  const parts = [];
  parts.push(r.confirmed ? `${r.confirmed} new confirmation${r.confirmed === 1 ? "" : "s"} (${r.calls.slice(0, 8).join(", ")}${r.calls.length > 8 ? "…" : ""})` : "no new confirmations");
  if (r.already) parts.push(`${r.already} confirmed before`);
  if (r.accepted) parts.push(`${r.accepted} in LoTW, waiting for the other station`);
  if (r.notFound) parts.push(`${r.notFound} not in this log`);
  const text = `LoTW report ${name}: ${parts.join(", ")}.`;
  $("ulMsg").textContent = text;
  if ($("lgMsg")) $("lgMsg").textContent = text;
  $("ulBox").open = true;
  renderLog();
  if (typeof renderXota === "function") renderXota();
}

async function uploadReportFile(file) {
  if (!file) return;
  const recs = LogUpload.parseAdif(await file.text());
  if (!LogUpload.isLotwReport(recs)) {
    $("ulMsg").textContent = `${file.name} doesn't look like a LoTW report. To add contacts from another logger, use Import ADIF.`;
    return;
  }
  uploadLotwReport(recs, file.name);
}

function renderUpload() {
  if (!$("ul-lotw-count")) return;
  const sum = LogUpload.summary(log.qsos);
  for (const svc of Object.keys(LogUpload.SERVICES)) {
    const s = LogUpload.SERVICES[svc];
    const n = svc === "lotw" ? sum.lotwNew : sum.clublogNew;
    let line = log.qsos.length ? (n ? `${n} contact${n === 1 ? "" : "s"} not sent yet.` : "Everything has been sent.") : "No contacts logged yet.";
    if (svc === "lotw" && sum.confirmed) line += ` ${sum.confirmed} confirmed on LoTW.`;
    $(`ul-${svc}-count`).textContent = line;
    $(`ul-${svc}-save`).textContent = n ? `Save ${n} new for ${s.name}` : `Save new for ${s.name}`;
    const waiting = upl.pending[svc].length;
    $(`ul-${svc}-steps`).hidden = !waiting;
    $(`ul-${svc}-done`).hidden = !waiting;
    $(`ul-${svc}-done`).textContent = `I've uploaded them: mark ${waiting} as sent`;
  }
  const total = sum.lotwNew + sum.clublogNew;
  $("ulSum").textContent = total ? ` (${sum.lotwNew} new for LoTW, ${sum.clublogNew} for Club Log)` : "";
}

function setupUpload() {
  if (!$("ulSvcs")) return;
  loadUpload();
  $("ulSvcs").innerHTML = Object.keys(LogUpload.SERVICES).map((svc) => {
    const h = UPLOAD_HELP[svc];
    return `<div class="ulsvc">
      <h3 class="small">${h.title}</h3>
      <p class="small" id="ul-${svc}-count"></p>
      <div class="qlrow">
        <button type="button" class="tune" id="ul-${svc}-save" data-ulsave="${svc}"></button>
        ${svc === "lotw" ? '<button type="button" class="lbtn" id="ulLotwReportBtn">Load LoTW report</button><input type="file" id="ulLotwReport" accept=".adi,.adif,text/plain" hidden>' : ""}
        <button type="button" class="linkbtn" data-ulreset="${svc}">Start again</button>
      </div>
      <ol class="small ulsteps" id="ul-${svc}-steps" hidden>${h.steps.map((x) => `<li>${x}</li>`).join("")}</ol>
      <button type="button" class="lbtn" id="ul-${svc}-done" data-uldone="${svc}" hidden></button>
      ${h.after ? `<p class="small muted">${h.after}</p>` : ""}
    </div>`;
  }).join("");
  $("ulSvcs").addEventListener("click", (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.ulsave) uploadSave(b.dataset.ulsave);
    else if (b.dataset.uldone) uploadDone(b.dataset.uldone);
    else if (b.dataset.ulreset) uploadReset(b.dataset.ulreset);
    else if (b.id === "ulLotwReportBtn") $("ulLotwReport").click();
  });
  $("ulLotwReport").addEventListener("change", () => { uploadReportFile($("ulLotwReport").files[0]); $("ulLotwReport").value = ""; });
  renderUpload();
}
