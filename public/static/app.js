"use strict";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const form = $("#form");
const fmt = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" });
const fmt0 = new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR", maximumFractionDigits: 0 });
const eur = (v, cents = true) => (v === null || v === undefined ? "–" : (cents ? fmt : fmt0).format(Number(v)));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

// ---------- dynamic form parts ------------------------------------------
function addParent(index, name, birthing) {
  const node = $("#tpl-parent").content.firstElementChild.cloneNode(true);
  node.dataset.index = index;
  $(".n", node).textContent = String(3 + index);
  $(".name", node).value = name;
  $("[name=birthing_parent]", node).checked = birthing;
  $("[name=steuerklasse]", node).addEventListener("change", (e) =>
    node.classList.toggle("has-faktor", e.target.value === "IV_FAKTOR"));
  $("[name=kv_art]", node).addEventListener("change", (e) => node.classList.toggle("is-private", e.target.value === "privat"));
  $("[name=bonus_payment]", node).addEventListener("change", (e) =>
    node.classList.toggle("bonus-monthly", e.target.value === "monthly"));
  $("[name=aufenthalt]", node).addEventListener("change", (e) =>
    node.classList.toggle("show-permit", e.target.value === "ae_humanitaer"));
  $("[name=birthing_parent]", node).addEventListener("change", (e) => {
    if (e.target.checked) $$(".parent [name=birthing_parent]").forEach((c) => { if (c !== e.target) c.checked = false; });
  });
  $("#parents").append(node);
  const syncPartTime = () => {
    const gross = Number($("[name=monthly_gross]", node).value || 0);
    const hours = Number($("[name=part_time_hours]", node).value || 0);
    const full = Number($("[name=weekly_hours]", node).value || 40);
    $("[name=part_time_gross]", node).placeholder = gross && hours ? `≈ ${eur(gross * hours / full, false)} from the hours` : "from the hours";
  };
  ["monthly_gross", "part_time_hours", "weekly_hours"].forEach((n) => $(`[name=${n}]`, node).addEventListener("input", syncPartTime));
  node.syncPartTime = syncPartTime;

  const z = $("#tpl-zve-person").content.firstElementChild.cloneNode(true);
  z.dataset.index = index;
  $("h3", z).textContent = `${name} – Lohnsteuerbescheinigung of the year before birth`;
  $(".name", node).addEventListener("input", (e) => {
    $("h3", z).textContent = `${e.target.value || name} – Lohnsteuerbescheinigung of the year before birth`;
  });
  $("#zve-persons").append(z);

  const ps = $("#tpl-payslip-person").content.firstElementChild.cloneNode(true);
  ps.dataset.index = index;
  const psTitle = (n) => `${n} – payslip`;
  $("h3", ps).textContent = psTitle(name);
  $(".name", node).addEventListener("input", (e) => { $("h3", ps).textContent = psTitle(e.target.value || name); });
  $("[name=month]", ps).value = String(Math.max(new Date().getMonth(), 1)); // last completed month
  $("#zve-payslips").append(ps);
}
addParent(0, "Parent A", true);
addParent(1, "Parent B", false);

let currentTimeline = null; // month plan from the planner; null = default starting plan
let currentHours = null; // weekly hours per parent and month; null entries = default for the month type
let classChanges = []; // planned tax class changes: {month: "YYYY-MM", classes: [A, B]}
let currentKez = null; // parent index credited with the Kindererziehungszeit (§ 56 SGB VI); null = default

function syncHousehold() {
  const h = form.household.value;
  document.body.classList.toggle("single", h === "single");
  document.body.classList.toggle("married", h === "married");
  const second = $$(".parent")[1];
  second.hidden = h === "single";
  $$("#zve-persons .zve-person")[1].hidden = h === "single";
  $$(".payslip-person")[1].hidden = h === "single";
  $("#n-cap").textContent = h === "single" ? "4" : "5";
}
function syncMode() {
  ["quick", "estimate", "bescheid", "payslip"].forEach((m) => document.body.classList.toggle(`mode-${m}`, form.zve_mode.value === m));
}
form.addEventListener("change", (e) => {
  if (e.target.name === "household") { syncHousehold(); currentTimeline = null; currentHours = null; currentKez = null; classChanges = []; }
  if (e.target.name === "zve_mode") syncMode();
});
function syncCapYear() {
  const year = Number((form.birth_date.value || "").slice(0, 4)) - 1;
  const ok = year >= 2025;
  $$(".cap-year").forEach((el) => { el.textContent = ok ? `for ${year}` : ""; });
  $$(".cap-year-plain").forEach((el) => { el.textContent = ok ? String(year) : "the year before birth"; });
  $("#cap-year-hint").textContent = ok
    ? `For this birth only the Steuerbescheid for ${year} counts. An assessment for ${year - 1} or earlier is not accepted, and if no ${year} assessment exists yet, Elterngeld is paid provisionally and reclaimed if the ${year} zvE exceeds the cap (§ 1 Abs. 8, § 8 Abs. 2 BEEG).`
    : "Use the Steuerbescheid of the calendar year before birth – an older one does not count (§ 1 Abs. 8 BEEG).";
}
form.birth_date.addEventListener("input", syncCapYear);

// ---------- filing dates in "How to apply" ---------------------------------
// Same month arithmetic as add_months in plan.py: the day is clamped to the month's length.
function addMonths(d, n) {
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), last)));
}
const addDays = (d, n) => new Date(d.getTime() + n * 864e5);
function syncApplyDates() {
  const birth = form.birth_date.valueAsDate;
  const ok = Boolean(birth) && birth.getUTCFullYear() >= 2026;
  $("#apply-empty").hidden = ok;
  $("#apply-dates").hidden = !ok;
  if (!ok) return;
  const due = form.due_date.valueAsDate || birth;
  // § 3 Abs. 2 MuSchG: 12 weeks after premature, multiple or disability births, else 8
  const weeks = form.premature_or_disability.checked || Number(form.children_expected.value) > 1 ? 12 : 8;
  const dates = {
    certificate: addDays(due, -49),
    protection: addDays(due, -42),
    "leave-birth": addDays(due, -49),
    // days not taken before an early birth are added after it (§ 3 Abs. 2 Satz 3 MuSchG)
    "leave-after": addDays(birth, (weeks - 7) * 7 + 1 + Math.max(0, Math.min(42, (due - birth) / 864e5))),
    elterngeld: addDays(addMonths(birth, 4), -1),
    kindergeld: new Date(Date.UTC(birth.getUTCFullYear(), birth.getUTCMonth() + 7, 0)),
  };
  Object.entries(dates).forEach(([k, d]) => { $(`[data-date="${k}"]`).textContent = d.toLocaleDateString("de-DE", { timeZone: "UTC" }); });
}
["birth_date", "due_date", "premature_or_disability", "children_expected"].forEach((n) => form[n].addEventListener("input", syncApplyDates));
syncHousehold();
syncMode();
syncCapYear();
syncApplyDates();

function addSibling(birthDate = "", disability = false) {
  const row = document.createElement("div");
  row.className = "sibling";
  row.innerHTML = `<label class="stacked"><span class="t">Birth date</span><input type="date" name="sibling_date" required></label>
    <label class="check"><input type="checkbox" name="sibling_disability"><span>Disability</span></label>
    <button type="button" class="link">Remove</button>`;
  $("[name=sibling_date]", row).value = birthDate;
  $("[name=sibling_disability]", row).checked = disability;
  $("button", row).addEventListener("click", () => row.remove());
  $("#siblings").append(row);
}
$("#add-sibling").addEventListener("click", () => addSibling());

// ---------- request -------------------------------------------------------
const num = (el) => (el && el.value !== "" ? Number(el.value) : null);

/** "2027-03 44000, 2028-03 45.000" -> [{month, amount}]; 44.000 / 44,000 are read as thousands. */
function parseOneOffs(text) {
  return [...text.matchAll(/(\d{4}-(?:0[1-9]|1[0-2]))\s*[:=]?\s*(\d(?:[\d.,]*\d)?)(?![\d-])/g)].map(([, month, raw]) => {
    const amount = /^\d{1,3}([.,]\d{3})+$/.test(raw) ? Number(raw.replace(/[.,]/g, "")) : Number(raw.replace(",", "."));
    return { month, amount };
  }).filter((x) => x.amount > 0);
}

function parentPayload(node) {
  const v = (n) => $(`[name=${n}]`, node);
  return {
    label: v("label").value.trim() || "Parent",
    birthing_parent: v("birthing_parent").checked,
    erwerbsart: v("erwerbsart").value,
    monthly_gross: num(v("monthly_gross")) ?? 0,
    raise_pct: num(v("raise_pct")) ?? 0,
    raise_from: v("raise_from").value.trim() || null,
    bonuses_annual: num(v("bonuses_annual")) ?? 0,
    bonus_payment: v("bonus_payment").value,
    bonuses_pending: v("bonus_payment").value === "one_off" ? num(v("bonuses_pending")) ?? 0 : 0,
    bav_monthly: num(v("bav_monthly")) ?? 0,
    steuerklasse: v("steuerklasse").value,
    faktor: num(v("faktor")) ?? 1,
    kirchensteuer: v("kirchensteuer").checked,
    kinderfreibetraege: num(v("kinderfreibetraege")) ?? 0,
    kv_art: v("kv_art").value,
    kv_pflichtversichert: v("kv_art").value === "gkv_pflicht",
    net_monthly: num(v("net_monthly")),
    vacation_days: num(v("vacation_days")),
    private_premium: num(v("private_premium")),
    part_time_gross: num(v("part_time_gross")),
    part_time_hours: num(v("part_time_hours")) ?? 0,
    weekly_hours: num(v("weekly_hours")) ?? 40,
    include_mutterschutz_months: v("include_mutterschutz_months").checked,
    part_time_other_employer: v("part_time_other_employer").checked,
    future_one_offs: parseOneOffs(v("future_one_offs").value),
    extra_excluded_months: v("extra_excluded_months").value.split(/[\s,;]+/).filter((s) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s)),
    // starting plan before the month planner is used: birthing parent 12 Basis, the other 2
    plan: { basis_months: v("birthing_parent").checked ? (form.single_parent_4c.checked ? 14 : 12) : 2 },
    basics: {
      wohnsitz_in_deutschland: v("wohnsitz").checked,
      lebt_mit_kind_im_haushalt: v("haushalt").checked,
      betreut_kind_selbst: v("haushalt").checked,
      aufenthalt: v("aufenthalt").value,
      erwerbstaetig_oder_elternzeit_oder_alg1: v("erwerbstaetig").checked,
      aufenthalt_seit_monaten: num(v("aufenthalt_seit_monaten")) ?? 0,
    },
  };
}

function zvePersonPayload(node) {
  const out = {};
  $$("input, select", node).forEach((i) => {
    if (i.type === "checkbox") out[i.name] = i.checked;
    else if (i.value !== "") out[i.name] = Number(i.value);
  });
  return out;
}

function buildRequest() {
  const single = form.household.value === "single";
  const parents = $$(".parent").filter((p) => !p.hidden).map(parentPayload);
  const mode = form.zve_mode.value;
  const zve = {
    mode: mode === "bescheid" || mode === "payslip" ? mode : "estimate",
    zusammenveranlagung: form.zusammenveranlagung.value === "joint",
    kinderfreibetrag_zaehler: num(form.kinderfreibetrag_zaehler) ?? 0,
    alleinerziehend: single && (num(form.kinder_im_haushalt) ?? 0) > 0, // § 24b EStG
    kinder_im_haushalt: num(form.kinder_im_haushalt) ?? 0,
  };
  if (mode === "bescheid") {
    zve.bescheid_values = [num(form.bescheid_0), single ? null : num(form.bescheid_1)].filter((x) => x !== null);
    zve.bescheid_kfb_abgezogen = form.bescheid_kfb_abgezogen.checked;
  }
  if (mode === "payslip") {
    const slips = $$(".payslip-person").filter((z) => !z.hidden).map(zvePersonPayload);
    // nothing entered -> quick estimate instead of a zvE of 0 €
    if (slips.some((p) => Object.entries(p).some(([k, v]) => k !== "month" && v))) zve.payslips = slips;
    else zve.mode = "estimate";
  }
  if (mode === "estimate") {
    const persons = $$("#zve-persons .zve-person").filter((z) => !z.hidden).map(zvePersonPayload);
    // all fields empty -> fall back to the quick estimate instead of a misleading zvE of 0 €
    const hasData = persons.some((p) => Object.values(p).some((v) => typeof v === "number" && v !== 0));
    if (hasData) zve.persons = persons;
  }
  return {
    birth_date: form.birth_date.value,
    due_date: form.due_date.value || null,
    household: form.household.value,
    single_parent_4c: form.single_parent_4c.checked,
    children_expected: Number(form.children_expected.value),
    premature_or_disability: form.premature_or_disability.checked,
    siblings: $$(".sibling").map((r) => ({ birth_date: $("[name=sibling_date]", r).value, disability: $("[name=sibling_disability]", r).checked })).filter((s) => s.birth_date),
    parents,
    zve,
    timeline: currentTimeline && currentTimeline.length === parents.length ? currentTimeline : null,
    hours: currentHours && currentHours.length === parents.length ? currentHours : null,
    kez_parent: currentKez !== null && currentKez < parents.length ? currentKez : null,
    class_changes: form.household.value === "married" ? classChanges : [],
    childcare: { ...childcareChoice },
  };
}

// Recent results by request: going back to an earlier plan needs no new server call.
const resultCache = new Map();
const RESULT_CACHE_SIZE = 30;

async function fetchAnalysis(payload) {
  if (resultCache.has(payload)) return { ok: true, body: resultCache.get(payload) };
  let res, body;
  try {
    res = await fetch("/api/analyse", { method: "POST", headers: { "Content-Type": "application/json" }, body: payload });
    body = await res.json();
  } catch {
    return { ok: false, body: { detail: "The calculation server did not answer. Check your connection and try again in a moment." } };
  }
  if (res.ok) {
    resultCache.set(payload, body);
    if (resultCache.size > RESULT_CACHE_SIZE) resultCache.delete(resultCache.keys().next().value);
  }
  return { ok: res.ok, body };
}

async function runAnalysis({ keepScroll = false } = {}) {
  const scroll = $("#results").scrollTop;
  const { ok, body } = await fetchAnalysis(JSON.stringify(buildRequest()));
  if (!ok) {
    const detail = Array.isArray(body.detail) ? body.detail.map((d) => `${d.loc.slice(1).join(" › ")}: ${d.msg}`).join("; ") : body.detail;
    renderError(detail);
    return false;
  }
  render(body);
  if (keepScroll) $("#results").scrollTop = scroll;
  return true;
}

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!form.birth_date.value) {
    renderError("Enter the birth date of your child (between 01.01.2026 and 31.12.2027).");
    form.birth_date.focus();
    return;
  }
  if (await runAnalysis() && window.matchMedia("(max-width: 960px)").matches) $("#results").scrollIntoView({ behavior: "smooth" });
});

// ---------- save / export / import ---------------------------------------
// Everything stays on this device: localStorage or a JSON file the user keeps.
const STORAGE_KEY = "elterngeld-check:v1";
const FILE_MARKER = "elterngeld-check";

function snapshot() {
  const request = buildRequest();
  // keep the month plan that is on screen, even if it was never edited
  const shown = window.__lastResult?.plan?.timeline;
  if (!request.timeline && shown && shown.length === request.parents.length) request.timeline = shown;
  const shownHours = window.__lastResult?.plan?.hours;
  if (!request.hours && shownHours?.length === request.parents.length) request.hours = shownHours.map((row) => row.map(Number));
  return { app: FILE_MARKER, version: 1, saved_at: new Date().toISOString(), zve_mode: form.zve_mode.value, request,
    ...(checklistText ? { checklist: checklistText } : {}) };
}

async function restore(data, message, { keepChecklist = false } = {}) {
  fillForm(data);
  // a file replaces the checklist; "Load" keeps the one on screen, whose ticks are newer than the last save
  if (typeof data.checklist === "string" && !(keepChecklist && checklistText)) setChecklist(data.checklist);
  notify(message);
  if (form.birth_date.value) await runAnalysis();
}

function setField(root, name, value) {
  const el = $(`[name=${name}]`, root);
  if (!el || value === undefined || value === null) return;
  if (el.type === "checkbox") el.checked = Boolean(value);
  else el.value = String(value);
}

function fillForm(data) {
  if (!data || data.app !== FILE_MARKER || !data.request) throw new Error("This is not an Elterngeld Check file.");
  const req = data.request;
  setField(form, "birth_date", req.birth_date);
  form.due_date.value = req.due_date || "";
  $$("[name=household]").forEach((r) => { r.checked = r.value === req.household; });
  setField(form, "single_parent_4c", req.single_parent_4c);
  setField(form, "children_expected", req.children_expected);
  setField(form, "premature_or_disability", req.premature_or_disability);
  $("#siblings").replaceChildren();
  (req.siblings || []).forEach((s) => addSibling(s.birth_date, s.disability));

  const nodes = $$(".parent");
  (req.parents || []).slice(0, 2).forEach((p, i) => {
    const node = nodes[i];
    ["label", "birthing_parent", "erwerbsart", "monthly_gross", "raise_pct", "raise_from", "bonuses_annual", "bonus_payment", "bonuses_pending", "bav_monthly", "steuerklasse",
      "faktor", "kirchensteuer", "include_mutterschutz_months", "part_time_other_employer", "kinderfreibetraege", "net_monthly", "vacation_days", "private_premium", "part_time_gross", "part_time_hours", "weekly_hours",
    ].forEach((k) => setField(node, k, p[k]));
    setField(node, "raise_pct", p.raise_pct ?? 0);
    setField(node, "raise_from", p.raise_from ?? "");
    setField(node, "extra_excluded_months", (p.extra_excluded_months || []).join(", "));
    setField(node, "future_one_offs", (p.future_one_offs || []).map((x) => `${x.month} ${x.amount}`).join(", "));
    setField(node, "kv_art", p.kv_art || (p.kv_pflichtversichert === false ? "gkv_freiwillig" : "gkv_pflicht"));
    const b = p.basics || {};
    setField(node, "wohnsitz", b.wohnsitz_in_deutschland);
    setField(node, "haushalt", b.lebt_mit_kind_im_haushalt);
    setField(node, "aufenthalt", b.aufenthalt);
    setField(node, "erwerbstaetig", b.erwerbstaetig_oder_elternzeit_oder_alg1);
    setField(node, "aufenthalt_seit_monaten", b.aufenthalt_seit_monaten);
    node.classList.toggle("has-faktor", p.steuerklasse === "IV_FAKTOR");
    node.classList.toggle("show-permit", b.aufenthalt === "ae_humanitaer");
    node.classList.toggle("is-private", p.kv_art === "privat");
    node.classList.toggle("bonus-monthly", p.bonus_payment === "monthly");
    $("[name=label]", node).dispatchEvent(new Event("input"));
    node.syncPartTime?.();
  });

  const z = req.zve || {};
  const mode = data.zve_mode || (z.mode === "bescheid" ? "bescheid" : z.payslips?.length ? "payslip"
    : z.persons?.length ? "estimate" : "quick");
  $$("[name=zve_mode]").forEach((r) => { r.checked = r.value === mode; });
  ["kinderfreibetrag_zaehler", "alleinerziehend", "kinder_im_haushalt"].forEach((k) => setField(form, k, z[k]));
  form.zusammenveranlagung.value = z.zusammenveranlagung === false ? "separate" : "joint";
  setField(form, "bescheid_0", z.bescheid_values?.[0] ?? "");
  setField(form, "bescheid_1", z.bescheid_values?.[1] ?? "");
  form.bescheid_kfb_abgezogen.checked = z.bescheid_kfb_abgezogen !== false;
  $$(".payslip-person").forEach((node, i) => {
    const slip = z.payslips?.[i] || {};
    $$("input, select", node).forEach((el) => { if (slip[el.name] !== undefined) el.value = slip[el.name]; });
  });
  const zNodes = $$("#zve-persons .zve-person");
  (z.persons || []).slice(0, 2).forEach((person, i) => {
    $$("input", zNodes[i]).forEach((el) => {
      if (el.type === "checkbox") el.checked = Boolean(person[el.name]);
      else el.value = person[el.name] ?? "";
    });
  });
  syncHousehold();
  syncMode();
  syncCapYear();
  syncApplyDates();
  currentTimeline = Array.isArray(req.timeline) ? req.timeline : null;
  currentHours = Array.isArray(req.hours) ? req.hours : null;
  currentKez = Number.isInteger(req.kez_parent) ? req.kez_parent : null;
  // an imported file is untrusted: keep only well-formed changes, their values end up in the page
  classChanges = (Array.isArray(req.class_changes) ? req.class_changes : []).filter((c) =>
    /^\d{4}-(0[1-9]|1[0-2])$/.test(c?.month) && ["IV,IV", "III,V", "V,III"].includes(String(c.classes)));
  childcareChoice = { ...(req.childcare || {}) };
}

let notifyTimer;
function notify(msg) {
  const el = $("#storage-status");
  el.textContent = msg;
  el.classList.remove("gone");
  clearTimeout(notifyTimer);
  notifyTimer = setTimeout(() => el.classList.add("gone"), 5000);
}

function readSaved() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function refreshLoadButton() {
  const saved = readSaved();
  const btn = $("#load");
  const when = saved ? new Date(saved.saved_at).toLocaleString("de-DE", { dateStyle: "short", timeStyle: "short" }) : "";
  btn.disabled = !saved;
  btn.title = saved ? `Saved ${when}` : "Nothing saved yet";
  btn.setAttribute("aria-label", saved ? `Load saved numbers from ${when}` : "Load saved – nothing saved yet");
  $(".dock-meta").textContent = saved ? `Saved ${when}` : "Not saved yet";
}


$("#save").addEventListener("click", () => {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(snapshot()));
    notify("Numbers and month plan saved in this browser.");
  } catch {
    notify("This browser blocks local storage. Use Export file instead.");
  }
  refreshLoadButton();
});

$("#load").addEventListener("click", async () => {
  const saved = readSaved();
  if (!saved) return;
  try {
    await restore(saved, "Saved numbers and month plan loaded.", { keepChecklist: true });
  } catch (err) {
    notify(err.message);
  }
});

$("#export").addEventListener("click", () => {
  const data = snapshot();
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `elterngeld-check-${data.request.birth_date || "draft"}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
  notify("File exported. It contains your salary data and checklist – store it safely.");
});

$("#import").addEventListener("click", () => $("#import-file").click());
$("#import-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    await restore(JSON.parse(await file.text()), `Imported ${file.name}.`);
  } catch (err) {
    notify(err instanceof SyntaxError ? "The file is not valid JSON." : err.message);
  }
});
refreshLoadButton();

// ---------- checklist page --------------------------------------------------
const CHECKLIST_KEY = "elterngeld-check:checklist";
let checklistText = "";
try { checklistText = localStorage.getItem(CHECKLIST_KEY) || ""; } catch { /* storage blocked: lives until reload */ }

function showProgress() {
  const { done, total } = Checklist.progress(checklistText);
  $("#checklist-progress").textContent = total ? `${done} of ${total} done` : "";
}

function setChecklist(text, { redraw = true } = {}) {
  checklistText = text;
  try {
    if (text) localStorage.setItem(CHECKLIST_KEY, text);
    else localStorage.removeItem(CHECKLIST_KEY);
  } catch {
    notify("This browser blocks local storage. Use Export file to keep your ticks.");
  }
  showProgress();
  if (!redraw) return;
  $("#checklist-pick").textContent = text ? "Replace from file" : "Add checklist file";
  $("#checklist-remove").hidden = !text;
  $("#checklist-body").innerHTML = text ? Checklist.render(text)
    : "<p>No checklist yet. Add a Markdown file (lines like <code>- [ ] task</code>), or import a saved file that contains one.</p>";
}

$("#checklist-pick").addEventListener("click", () => $("#checklist-file").click());
$("#checklist-file").addEventListener("change", async (e) => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  if (checklistText && !confirm("Replace the checklist on screen? Ticks of unchanged tasks are kept.")) return;
  setChecklist(Checklist.carryTicks(checklistText, await file.text()));
});
$("#checklist-remove").addEventListener("click", () => {
  if (confirm("Remove the checklist from this browser? Export a file first if you want to keep it.")) setChecklist("");
});
$("#checklist-body").addEventListener("change", (e) => {
  if (e.target.matches("input[data-line]")) setChecklist(Checklist.toggle(checklistText, Number(e.target.dataset.line), e.target.checked), { redraw: false });
});
setChecklist(checklistText);

function showView() {
  const onChecklist = location.hash === "#checklist";
  const wasOnChecklist = document.body.classList.contains("view-checklist");
  document.body.classList.toggle("view-checklist", onChecklist);
  if (onChecklist) scrollTo(0, 0);
  else if (wasOnChecklist) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  markCurrentSection();
}
addEventListener("hashchange", showView);

// ---------- rendering -----------------------------------------------------
function renderError(msg) {
  $("#plan-section").innerHTML = "";
  $("#results").innerHTML = `<div class="card error"><h2>Check your input</h2><p>${esc(msg)}</p></div>`;
  refreshNav();
}

const STATUS_TEXT = { met: "Eligible", not_met: "Not eligible", conditional: "Probably eligible – verify" };

function verdict(r) {
  const overall = r.eligibility.some((e) => e.overall === "not_met") ? "not_met"
    : r.eligibility.some((e) => e.overall === "conditional") ? "conditional" : "met";
  const zve = Number(r.income_cap.zve_total);
  const cap = Number(r.scope.income_cap);
  const max = Math.max(cap * 1.4, zve * 1.1);
  const capPct = (cap / max) * 100;
  const youPct = Math.min((zve / max) * 100, 100);
  const src = { steuerbescheid: "from your Steuerbescheid", estimate: "estimated from your Lohnsteuerbescheinigung", quick_estimate: "quick estimate from monthly pay and bonuses", payslip: "extrapolated from your payslip" }[r.income_cap.source];
  const failing = r.eligibility.flatMap((e) => e.checks.filter((c) => c.status !== "met").map((c) => ({ ...c, who: e.label })));
  const uniqueFailing = [...new Map(failing.map((c) => [c.id + (c.id === "income_cap" ? "" : c.who), c])).values()];
  return `<div class="card verdict ${overall}">
    <p class="headline">${STATUS_TEXT[overall]}</p>
    <p>${esc(r.income_cap.check.explanation)} <span class="hint">(${src}, year ${r.scope.tax_year_before_birth})</span></p>
    <div class="gauge" style="--cap:${capPct}%;--you:${youPct}%" role="img" aria-label="zvE ${eur(zve, false)} compared with the cap of ${eur(cap, false)}">
      <div class="track"><div class="capline"></div><div class="you"></div></div>
      <div class="scale"><span>0 €</span><span>Cap ${eur(cap, false)}</span><span>${eur(max, false)}</span></div>
    </div>
    ${uniqueFailing.filter((c) => c.id !== "income_cap").map((c) => `<p class="failing"><span class="dot ${c.status}"></span><span><strong>${esc(c.who)}: ${esc(c.title)}</strong> – ${esc(c.explanation)} <span class="hint">${esc(c.legal_basis)}</span></span></p>`).join("")}
    ${zveBreakdown(r.income_cap.detail)}
    ${gapBlock(r.income_cap.gap_analysis)}
  </div>`;
}

function zveBreakdown(d) {
  if (!d) return "";
  const lines = [
    ["Income from employment (gross − Werbungskosten)", d.einkuenfte_nichtselbstaendig, ""],
    ["Other income", d.andere_einkuenfte, ""],
    ["Single-parent relief", d.entlastungsbetrag_alleinerziehende, "−"],
    ["Pension contributions", d.altersvorsorge, "−"],
    ["Health and care insurance", d.kranken_pflege_sonstige_vorsorge, "−"],
    ["Other Sonderausgaben", d.uebrige_sonderausgaben, "−"],
    ["Extraordinary burdens", d.aussergewoehnliche_belastungen, "−"],
    ["Freibeträge für Kinder", d.freibetraege_fuer_kinder, "−"],
  ].filter(([, v]) => Number(v));
  return `<details class="zve-breakdown"><summary>How the zvE is calculated</summary>
    <table>${lines.map(([t, v, sign]) => `<tr><td>${sign} ${t}</td><td class="num">${eur(v, false)}</td></tr>`).join("")}
      <tr class="total"><td>= zvE</td><td class="num"><strong>${eur(d.zve, false)}</strong></td></tr></table>
    <ul>${d.hinweise.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></details>`;
}

function gapBlock(g) {
  if (!g) return "";
  const combo = g.suggested_combination.length
    ? `<div class="combo"><strong>A combination that closes the gap</strong> (incl. ${eur(g.safety_buffer, false)} safety margin for the estimate):<ul>${g.suggested_combination.map((c) => `<li>${esc(c.title)}: ${eur(c.amount, false)}</li>`).join("")}</ul></div>`
    : `<p>The quantified levers (${eur(g.quantified_levers, false)}) do not close the gap of ${eur(g.gap, false)} on their own${g.cap_year_open ? "" : " – the year is already closed"}. See the steps below.</p>`;
  return `<p><strong>Gap to the cap: ${eur(g.gap, false)}.</strong></p>${combo}`;
}

const TAKE_HOME_COLS = [["now", "Today"], ["new_year", "From January"], ["after_birth", "After the birth"]];

function takeHome(r) {
  const parents = r.parents.filter((p) => p.take_home?.length);
  if (!parents.length) return "";
  const cols = TAKE_HOME_COLS.filter(([k]) => parents.some((p) => p.take_home.some((x) => x.key === k)));
  const month = (m) => `${m.slice(5)}/${m.slice(0, 4)}`;
  const head = cols.map(([k, label]) => `<th class="num">${label}<small>${month(parents[0].take_home.find((x) => x.key === k).month)}</small></th>`).join("");
  const rows = parents.map((p) => `<tr><th>${esc(p.label)}${p.raise ? `<small>+${String(Number(p.raise.pct)).replace(".", ",")} % from ${month(p.raise.from)}</small>` : ""}</th>${cols.map(([k]) => {
    const x = p.take_home.find((t) => t.key === k);
    return `<td class="num"><strong>${eur(x.net)}</strong><small>${eur(x.gross, false)} gross</small></td>`;
  }).join("")}</tr>`).join("");
  return `<div class="card"><h2>Take-home pay</h2>
    <table class="amounts"><thead><tr><th></th>${head}</tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">Estimate at full contract hours, without one-off payments. From 2027: the 2027 contribution values (higher ceilings; care surcharge without children 0,9 %) with the 2026 wage-tax tables, which employers keep using until the 2027 tables are published. The 2027 income-tax reform has not been passed (as of 25.12.2026) and is not included.</p></div>`;
}

function amounts(r) {
  const rows = r.parents.map((p) => {
    const a = p.amounts;
    return `<tr><th>${esc(p.label)}</th>
      <td class="num">${eur(p.netto.brutto)}</td>
      <td class="num">${eur(a.elterngeld_netto)}</td>
      <td class="num">${(Number(a.ersatzrate) * 100).toFixed(1).replace(".", ",")} %</td>
      <td class="num"><strong>${eur(a.basis)}</strong></td>
      <td class="num">${eur(a.plus)}${a.plus_mit_teilzeit ? `<small>${eur(a.plus_mit_teilzeit)} with part-time</small>` : ""}</td></tr>`;
  }).join("");
  const breakdown = r.parents.filter((p) => Number(p.netto.brutto) > 0).map((p) => {
    const n = p.netto;
    return `<details><summary>How ${esc(p.label)}'s Elterngeld-Netto is calculated</summary><table class="breakdown">
      ${Number(p.bav_deducted) > 0 ? `<tr><td>Average monthly gross before company pension conversion</td><td class="num">${eur(p.gross_before_bav)}</td></tr>
      <tr><td>− Tax-free company pension conversion (§ 3 Nr. 63 EStG – not counted)</td><td class="num">${eur(p.bav_deducted)}</td></tr>` : ""}
      <tr><td>Elterngeld gross (Steuerbrutto, regular pay)</td><td class="num">${eur(n.brutto)}</td></tr>
      <tr><td>− Lohnsteuer (PAP ${r.scope.tax_year_before_birth}, Kinderfreibeträge ignored, § 2e Abs. 3, 6)</td><td class="num">${eur(n.steuern.lohnsteuer)}</td></tr>
      <tr><td>− Solidaritätszuschlag</td><td class="num">${eur(n.steuern.soli)}</td></tr>
      <tr><td>− Church tax (flat 8 %)</td><td class="num">${eur(n.steuern.kirchensteuer)}</td></tr>
      <tr><td>− Social contributions (flat 9 % / 10 % / 2 %, § 2f)</td><td class="num">${eur(n.sozialabgaben)}</td></tr>
      <tr><td>− 1/12 Arbeitnehmer-Pauschbetrag (§ 2c)</td><td class="num">${eur(n.werbungskostenpauschale)}</td></tr>
      <tfoot><tr><td>Elterngeld-Netto</td><td class="num">${eur(n.elterngeld_netto)}</td></tr></tfoot></table>
      ${p.part_time ? `<p class="hint">Part-time while on Elterngeld: ${esc(String(Number(p.part_time.hours)).replace(".", ","))} of ${esc(String(Number(p.part_time.weekly_hours)).replace(".", ","))} h/week, ${eur(p.part_time.gross)} gross ${p.part_time.source === "hours" ? "(pro rata from the hours)" : "(entered)"}, about ${eur(p.part_time.net_pay)} take-home pay per month. Elterngeld counts it as described in § 2 Abs. 3 BEEG.</p>` : ""}
      ${Number(p.bonuses_excluded) > 0 ? `<p class="hint">Bonuses and one-off payments (${eur(p.bonuses_excluded)} per year) are not counted for Elterngeld (§ 2c Abs. 1 Satz 2 BEEG) – they only count towards the income cap.</p>` : ""}
      <p class="hint">Bemessungszeitraum: ${esc(p.bemessungszeitraum[0])} to ${esc(p.bemessungszeitraum.at(-1))}${p.excluded_months.length ? `, skipped: ${esc(p.excluded_months.join(", "))}` : ""}.${p.minijob_midijob_note ? " Mini-/Midijob income: parameters as in the official calculator (approximation)." : ""}</p></details>`;
  }).join("");
  return `<div class="card"><h2>Monthly amounts</h2>
    <table class="amounts"><thead><tr><th></th><th class="num">Gross</th><th class="num">Netto</th><th class="num">Rate</th><th class="num">Basis</th><th class="num">Plus</th></tr></thead><tbody>${rows}</tbody></table>
    <p class="hint">Netto = Elterngeld-Netto, the notional net income the Elterngeld is based on.</p>
    ${r.geschwisterbonus ? '<p class="hint">Includes the Geschwisterbonus.</p>' : ""}
    ${breakdown}</div>`;
}

// ---------- month planner ---------------------------------------------------
const TYPE_LABEL = { none: "–", basis: "Basis", plus: "Plus", plus_tz: "Plus + work", bonus: "Bonus", ez: "Leave only" };
const TYPE_KEY = [
  ["basis", "Basis", "Basiselterngeld"],
  ["plus", "Plus", "ElterngeldPlus, not working"],
  ["plus_tz", "Plus + work", "ElterngeldPlus while working part-time"],
  ["bonus", "Bonus", "Partnerschaftsbonus (24–32 h)"],
  ["ez", "Leave only", "Elternzeit without Elterngeld"],
];
const shortDate = (iso) => new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "2-digit" });
const longDate = (iso) => new Date(iso).toLocaleDateString("de-DE");
let showAllMonths = false;

function prebirth(r) {
  const m = r.mutterschutz;
  if (!m || m.status === "none" || !m.days_before) return "";
  const what = m.status === "beamtin" ? "pay continues" : `Mutterschaftsgeld ${eur(m.before_birth)}`;
  return `<tr class="prebirth"><th>–</th><td class="period">${shortDate(m.start)}</td>
    <td colspan="${r.parents.length * 5 + (r.parents.length > 1 ? 1 : 0)}">${esc(m.label)}: Mutterschutz before birth, ${m.days_before} days, ${what}</td></tr>`;
}

function totals(r) {
  const p = r.plan;
  const m = r.mutterschutz;
  const preMg = m && ["gkv", "privat"].includes(m.status) ? Number(m.before_birth) + Number(m.bas_total) : 0;
  const rows = r.parents.map((x, i) => {
    const t = p.month_totals[i];
    return `<tr><th><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(x.label)}</th>
      <td class="num">${eur(t.net_pay)}</td><td class="num">${eur(t.elterngeld)}</td><td class="num">${eur(t.mutterschaftsgeld)}</td>
      <td class="num"><strong>${eur(t.total)}</strong></td></tr>`;
  }).join("");
  const sum = (k) => p.month_totals.reduce((a, t) => a + Number(t[k]), 0);
  const household = r.parents.length > 1 ? `<tr class="sum"><th>Household</th><td class="num">${eur(sum("net_pay"))}</td><td class="num">${eur(sum("elterngeld"))}</td><td class="num">${eur(sum("mutterschaftsgeld"))}</td><td class="num"><strong>${eur(sum("total"))}</strong></td></tr>` : "";
  return `<div class="plan-totals"><h3>Total net, months 1–${p.plan_end_lm}</h3>
    <div class="table-scroll"><table><thead><tr><th></th><th class="num">Salary (net)</th><th class="num">Elterngeld</th><th class="num">Mutterschaftsgeld</th><th class="num">Total</th></tr></thead>
    <tbody>${rows}${household}</tbody></table></div>
    ${preMg ? `<p class="hint">Plus ${eur(preMg)} Mutterschaftsgeld before birth${Number(m.bas_total) ? " (incl. the one-off from the BAS)" : ""}.</p>` : ""}
    <p class="hint">Salaries are estimated from your gross pay and hours with your Steuerklasse and social contributions (child born, no bonuses or company pension). Months marked "–" count as back at work with the hours shown. Each year uses its own contribution values; wage tax uses the 2026 tables (2027 ones are not published yet).</p>
  </div>`;
}

function meter(used, limit) {
  const pct = Math.min(100, (Number(used) / Number(limit)) * 100);
  return `<span class="meter" role="img" aria-label="${used} of ${limit}"><span style="width:${pct}%"></span></span>`;
}

const fmtMonths = (x) => String(Number(x)).replace(".", ",");

const PARENT_COLORS = ["var(--pa)", "var(--pb)"];

/** One bar for the shared pool: every slot is one Basis month (= 2 Plus months), coloured by parent. */
function poolBar(b) {
  const max = b.shared_max;
  const used = b.parents.map((q) => Number(q.equivalents_used));
  const slots = [];
  for (let k = 0; k < max; k++) {
    let from = 0;
    const stops = [];
    used.forEach((u, i) => {
      const before = used.slice(0, i).reduce((a, x) => a + x, 0);
      const part = Math.min(Math.max(before + u - k, 0), 1) - Math.min(Math.max(before - k, 0), 1);
      if (part > 0) { stops.push(`${PARENT_COLORS[i]} ${from * 100}% ${(from + part) * 100}%`); from += part; }
    });
    if (from < 1) stops.push(`transparent ${from * 100}% 100%`);
    const locked = k >= b.shared_limit && from === 0;
    const partner = max === 14 && k >= 12;
    slots.push(`<span class="slot${locked ? " locked" : ""}${partner ? " partner" : ""}" style="background:linear-gradient(90deg, ${stops.join(", ")})"></span>`);
  }
  return `<div class="pool" role="img" aria-label="${fmtMonths(b.shared_used)} of ${max} shared months used">${slots.join("")}</div>`;
}

/** Months on top of the shared pool: the Partnerschaftsbonus slots unlock as the plan earns them (§ 4b BEEG). */
function bonusBar(b) {
  const s = b.bonus;
  if (!s) return "";
  const slots = Array.from({ length: b.bonus_max }, (_, k) =>
    `<span class="slot bonus${k < s.claimed ? " used" : k < s.earned ? " earned" : " locked"}"></span>`).join("");
  return `<span class="pool-plus" aria-hidden="true">+</span><div class="pool-bonus" role="img" aria-label="Partnerschaftsbonus: ${s.earned} of ${b.bonus_max} months earned, ${s.claimed} taken">${slots}</div>`;
}

// ---------- tax class changes along the plan ----------
const ymNext = (ym) => { const [y, m] = ym.split("-").map(Number); return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`; };
const ymLabel = (ym) => { const [y, m] = ym.split("-"); return `${m}/${y}`; };
const thisMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };

/** A sensible next change: first after the Schutzfrist starts, then when the birthing parent earns again. */
function nextClassChange(r) {
  const birthing = r.plan.budget.birthing ?? 0;
  const earliest = ymNext(thisMonth());
  const last = classChanges.length ? classChanges.map((c) => c.month).sort().at(-1) : null;
  let month;
  let classes;
  if (!last) {
    month = r.mutterschutz?.start ? ymNext(r.mutterschutz.start.slice(0, 7)) : earliest;
    classes = birthing === 0 ? ["V", "III"] : ["III", "V"]; // III for the parent who keeps earning
  } else {
    const back = r.plan.rows.find((row) => row.lm > 2 && row.parents[birthing].gross_pay);
    // a Lebensmonat counts for the calendar month of its 15th day, as in the salary figures
    const mid = back && new Date(Date.parse(back.start) + 14 * 864e5).toISOString().slice(0, 7);
    month = mid || ymNext(last);
    classes = ["IV", "IV"];
    if (month <= last) month = ymNext(last);
  }
  return { month: month < earliest ? earliest : month, classes };
}

function classChangesBox(r) {
  if (!r.plan.classes) return ""; // only married couples and registered partners
  const months = [];
  for (let m = ymNext(thisMonth()), k = 0; k < 40; k++, m = ymNext(m)) months.push(m);
  const name = (i) => esc(r.parents[i].label);
  const rows = classChanges.map((c, k) => {
    const taken = new Set(classChanges.filter((_, j) => j !== k).map((x) => x.month));
    const list = months.includes(c.month) ? months : [c.month, ...months];
    return `<li><label>From <select data-change="${k}" data-field="month">${list.map((m) => `<option value="${esc(m)}"${m === c.month ? " selected" : ""}${taken.has(m) ? " disabled" : ""}>${esc(ymLabel(m))}</option>`).join("")}</select></label>
      <label>classes <select data-change="${k}" data-field="classes">${[["IV", "IV"], ["III", "V"], ["V", "III"]].map((o) => `<option value="${o.join()}"${o.join() === c.classes.join() ? " selected" : ""}>${name(0)} ${o[0]} · ${name(1)} ${o[1]}</option>`).join("")}</select></label>
      <button type="button" class="link" data-remove-change="${k}">Remove</button></li>`;
  }).join("");

  const effect = r.social?.tax_class?.changes;
  let result = "";
  if (effect?.months.length) {
    const total = Number(effect.total_difference);
    const span = `${ymLabel(effect.months[0].month)} to ${ymLabel(effect.months.at(-1).month)}`;
    const detail = effect.months.map((m) => `<tr><th>${ymLabel(m.month)}</th><td>${m.classes.map(className).join(" / ")}${m.one_off ? " <small>incl. one-off payment</small>" : ""}</td>
      ${m.in_hand.map((x) => `<td class="num">${Number(x) ? eur(x) : "–"}</td>`).join("")}
      <td class="num ${Number(m.difference) > 0 ? "pos" : Number(m.difference) < 0 ? "neg" : ""}">${Number(m.difference) > 0 ? "+" : ""}${Number(m.difference) ? eur(m.difference) : "–"}</td></tr>`).join("");
    const refStart = r.mutterschutz?.start?.slice(0, 7);
    const early = refStart && classChanges.some((c) => c.month < refStart);
    result = `<p class="pick">${total >= 0 ? `About ${eur(total, false)} more` : `About ${eur(-total, false)} less`} take-home pay from ${span} than with your current classes.</p>
      <p class="hint">Your income tax for the year stays the same: this amount comes out of your tax refund, or adds to a back payment. III/V makes a tax return mandatory.${early ? " A change before Mutterschutz also changes Mutterschaftsgeld; your employer may disregard it if it does not match your two incomes (BAG 5 AZR 378/20)." : ""}</p>
      <details><summary>Month by month, including the months before the birth</summary><div class="table-scroll"><table class="choice-table"><thead><tr><th>Month</th><th>Classes</th>${r.parents.map((_, i) => `<th class="num">${name(i)}</th>`).join("")}<th class="num">Change</th></tr></thead><tbody>${detail}</tbody></table></div>
      <p class="hint">Salary and one-off payments after tax; Elterngeld and Mutterschaftsgeld are not included.</p></details>`;
  }
  return `<section class="class-changes"><h3>Tax class changes</h3>
    <p class="hint">Now: ${name(0)} ${className(r.social.tax_class.options.find((o) => o.current).classes[0])}, ${name(1)} ${className(r.social.tax_class.options.find((o) => o.current).classes[1])}. Add a change and the salary figures below follow it. File each one with the Finanzamt in the month before it starts; for the current year until 30 November (§ 39 Abs. 6 EStG).</p>
    ${rows ? `<ul>${rows}</ul>` : ""}
    ${classChanges.length < 12 ? '<button type="button" class="link" data-add-change>Add a change</button>' : ""}
    ${result}</section>`;
}

function budget(r) {
  const b = r.plan.budget;
  if (!b || !b.parents) return "";
  const couple = b.parents.length === 2;
  const rows = b.parents.map((q, i) => {
    const left = Number(q.equivalents_left);
    const possible = left > 0
      ? [q.basis_possible ? `${q.basis_possible} Basis` : "", q.plus_possible ? `${q.plus_possible} Plus` : ""].filter(Boolean).join(" or ") || "–"
      : "–";
    const taken = [`${q.basis_used} Basis`, `${q.plus_used} Plus`].join("<br>");
    const takenNote = [q.mutterschutz_basis ? `${q.mutterschutz_basis} Basis in Mutterschutz` : "", q.plus_with_work_used ? `${q.plus_with_work_used} Plus with work` : ""].filter(Boolean).join(", ");
    return `<tr>
      <th class="name"><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(q.label)}</th>
      <td data-label="Taken">${taken}${takenNote ? `<small>${takenNote}</small>` : ""}</td>
      <td class="num" data-label="Share of ${b.shared_max}">${fmtMonths(q.equivalents_used)}<small>own max. ${q.equivalents_limit}</small></td>
      <td data-label="Still possible">${possible}</td>
      <td data-label="Bonus">${q.bonus_possible ? (q.bonus_used ? `<span class="chip bonus used">${q.bonus_used} of ${b.bonus_max} used</span>` : b.bonus?.earned ? `<span class="chip bonus">${b.bonus.earned} earned</span>` : "not earned yet") : "–"}</td>
      <td class="num" data-label="Elternzeit">${q.elternzeit_used === null ? "–" : `${q.elternzeit_used} of 36${meter(q.elternzeit_used, 36)}`}</td>
    </tr>`;
  }).join("");
  const other = couple ? b.parents.find((q) => q.basis_used + q.plus_used === 0) : null;
  const partner = {
    unlocked: "Both parents claim, so the 2 Partnermonate are unlocked.",
    available: `The last 2 months (Partnermonate) unlock only if ${other ? esc(other.label) : "the other parent"} takes at least 2 months.`,
    not_used: "Nobody claims Elterngeld yet.",
    unavailable: "No Partnermonate: they need earned income before birth that drops in 2 months, and neither parent had any (§ 4 Abs. 3 BEEG).",
  }[b.partnermonate] || "";
  const left = Number(b.shared_left);
  const shares = b.parents.map((q, i) => `<span class="share"><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(q.label)} ${fmtMonths(q.equivalents_used)}</span>`).join("");
  const poolName = couple ? `${b.shared_max} months shared by both parents` : `${b.shared_max} months`;
  const poolSplit = b.shared_max === 14 ? (couple ? "12 + 2 Partnermonate" : "single parent, § 4c BEEG") : "";
  return `<div class="budget">
    <h3>Months used and left</h3>
    <p class="pool-title"><strong>${poolName}</strong>${poolSplit ? ` <span class="hint">(${poolSplit})</span>` : ""}</p>
    <div class="pool-row">${poolBar(b)}${bonusBar(b)}</div>
    ${b.bonus ? `<p class="pool-bonus-status"><strong>On top of the ${b.shared_max} months (${2 * b.shared_max} as Plus) – Partnerschaftsbonus:</strong> ${b.bonus.earned} of ${b.bonus_max} extra Plus months earned${couple ? " for each parent" : ""}, ${b.bonus.claimed} taken</p>` : ""}
    <p class="pool-status">${shares}<span class="share left"><strong>${fmtMonths(left)} left</strong>${b.shared_limit < b.shared_max ? ` of ${b.shared_limit} until the Partnermonate unlock` : ""}</span></p>
    <p class="hint">${partner} One slot = 1 Basis month or 2 Plus months. The slots after the + are Partnerschaftsbonus months: each is 1 Plus month${couple ? " per parent" : ""}. Choices that would exceed a limit are greyed out in the table.</p>
    <table class="budget-table"><thead><tr><th></th><th>Taken</th><th class="num">Share${couple ? ` of ${b.shared_max}` : ""}</th><th>Still possible</th><th>Bonus</th><th class="num">Elternzeit</th></tr></thead>
    <tbody>${rows}</tbody></table>
  </div>`;
}

function mutterschutz(r) {
  const m = r.mutterschutz;
  if (!m || m.status === "none") return "";
  const total = m.total_days;
  const seg = (days, cls, label) => `<span class="seg ${cls}" style="flex:${days}" title="${label}"></span>`;
  const bar = `<div class="ms-bar" aria-hidden="true">${seg(m.days_before, "before", "before birth")}${seg(1, "day", "day of birth")}${seg(m.days_after, "after", "after birth")}</div>
    <div class="ms-dates"><span>${longDate(m.start)}</span><span>Birth ${longDate(m.birth)}</span><span>${longDate(m.end)}</span></div>`;
  const src = m.net_source === "input" ? "from your payslip" : '<span class="badge estimate">Estimate</span> enter your payslip net pay for the exact figure';
  let rows;
  if (m.status === "beamtin") {
    rows = `<tr><td>Your pay continues during Mutterschutz (civil-service rules); it is credited against Elterngeld after birth.</td><td class="num">${eur(m.net_monthly)} / month</td></tr>`;
  } else {
    rows = `<tr><td>Net pay per calendar day: ${eur(m.net_monthly)} × 3 / 90 <small>${src}</small></td><td class="num">${eur(m.daily_net)}</td></tr>
      ${m.status === "gkv" ? `<tr><td>Krankenkasse: ${eur(m.kk_per_day)} per day, ${total} days <small>§ 24i SGB V, max. 13 € per day</small></td><td class="num">${eur(m.kk_total)}</td></tr>` : `<tr><td>Bundesamt für Soziale Sicherung, one-off <small>§ 19 Abs. 2 MuSchG, max. 210 €; not deducted from Elterngeld</small></td><td class="num">${eur(m.bas_total)}</td></tr>`}
      <tr><td>Employer top-up: ${eur(m.employer_per_day)} per day, ${total} days <small>§ 20 MuSchG</small></td><td class="num">${eur(m.employer_total)}</td></tr>`;
  }
  if (m.raised) {
    rows += `<tr><td>From ${longDate(m.raise_from)} the raised pay counts (§ 21 Abs. 4 MuSchG): net ${eur(m.raised.net_monthly)} / month, ${m.status === "beamtin" ? "pay continues at the new rate" : `${eur(Number(m.raised.kk_per_day) + Number(m.raised.employer_per_day))} per day`}. The totals include this; the daily rates above apply until then.</td><td></td></tr>`;
  }
  const foot = m.status === "beamtin" ? "" : `<tfoot><tr><td>Total</td><td class="num">${eur(m.total)}</td></tr></tfoot>`;
  const split = m.status === "beamtin" ? "" : `<p class="hint">${eur(m.before_birth)} for the ${m.days_before} days before birth and ${eur(m.from_birth)} from the day of birth. Benefits from the day of birth are deducted from Elterngeld day by day, and those months count as Basis months (§ 3 Abs. 1, § 4 Abs. 4 BEEG). Mutterschaftsgeld is tax-free but raises the tax rate on other income (§ 3 Nr. 1 d, § 32b EStG).</p>`;
  const apply = { gkv: "Apply at your Krankenkasse with the doctor's or midwife's certificate of the expected date (§ 24i Abs. 3 SGB V); the employer top-up comes with your payroll.", privat: "Apply for the 210 € at the Bundesamt für Soziale Sicherung; the employer top-up comes with your payroll.", beamtin: "" }[m.status];
  return `<div class="card mutterschutz"><h2>Mutterschutz and Mutterschaftsgeld</h2>
    <p class="hint">${esc(m.label)}: ${m.days_before} days before birth, the day of birth and ${m.days_after} days after (${m.weeks_after} weeks${m.extension_days ? ` + ${m.extension_days} days for the early birth` : ""}) – § 3 MuSchG.</p>
    ${bar}
    <table class="breakdown">${rows}${foot}</table>
    ${split}
    ${apply ? `<p class="hint">${apply}</p>` : ""}
  </div>`;
}

// Basis-equivalents a month type uses (§ 4 Abs. 3 Satz 3 BEEG: 1 Basis = 2 Plus)
const EQ = { none: 0, basis: 1, plus: 0.5, plus_tz: 0.5, bonus: 0, ez: 0 };

/** Why switching this cell from `cur` to `next` is not allowed – or "" if it is. */
function blockedReason(p, i, lm, cur, next) {
  const b = p.budget;
  const q = b.parents[i];
  const tl = p.timeline;
  if (i === b.birthing && b.mutterschutz_months.includes(lm)) return "Mutterschutz month";
  if (next === "basis" && lm > 14) return "only until month 14";
  if (EQ[next] - EQ[cur] > Number(q.equivalents_left) + 1e-9) return "none left";
  if (next === "bonus") {
    if (!q.bonus_possible) return "needs a second parent";
    if (cur !== "bonus" && q.bonus_used >= b.bonus_max) return `${b.bonus_max} of ${b.bonus_max} used`;
  }
  if (next === "basis" && tl.length === 2 && !b.simultaneous_basis_allowed) {
    const other = tl[1 - i];
    if (other[lm - 1] === "basis") {
      const together = tl[i].filter((t, k) => t === "basis" && other[k] === "basis" && k !== lm - 1).length;
      if (together >= 1 || lm > 12) return "both on Basis only once";
    }
  }
  return "";
}

/** Partnerschaftsbonus as earned by the plan: parallel 24–32 h months in one block (§ 4b BEEG). */
function bonusNotice(r) {
  const p = r.plan;
  const s = p.budget?.bonus;
  if (!s) return "";
  const couple = r.parents.length > 1;
  const span = (a, b) => (a === b ? `month ${a}` : `months ${a}–${b}`);
  const found = s.parallel.length
    ? `${couple ? "You both work" : "You work"} 24–32 h in ${s.parallel.map((x) => span(x.from, x.to)).join(", ")}.`
    : `Your plan has no month in which ${couple ? "you both work" : "you work"} 24–32 h.`;
  const rule = `<p class="hint">Rule (§ 4b BEEG): ${couple ? "months in which both work 24–32 h/week at the same time" : "months in which you work 24–32 h/week"}, in one unbroken block: 1 → 0, 2 → 2, 3 → 3, 4 or more → 4 bonus months${couple ? " for each parent" : ""}.</p>`;
  const box = (cls, title, body) => `<div class="bonus-notice${cls}"><p><strong>Partnerschaftsbonus: ${title}</strong></p>${body}${rule}</div>`;
  if (!s.earned) {
    const how = `${s.longest === 1 ? "One month alone earns nothing. " : ""}Set h/week to 24–32 for ${couple ? "both parents" : "yourself"} in at least 2 consecutive months (this also works when no months are left); the button to take them then appears here.`;
    return box(" inactive", "not earned yet", `<p>${found} ${how}</p>`);
  }
  if (s.claimed >= s.earned) {
    return box(" done", `${s.claimed} month${s.claimed > 1 ? "s" : ""}${couple ? " each" : ""} in your plan`, `<p>${found}</p>`);
  }
  const perMonth = r.parents.reduce((sum, x) => sum + Number(x.amounts.plus_mit_teilzeit || x.amounts.plus), 0);
  const open = s.earned - s.claimed;
  const action = s.claim
    ? `<p><button type="button" class="bonus-add" data-bonus-claim="${s.claim.from}-${s.claim.to}">Take ${span(s.claim.from, s.claim.to)} as bonus months</button></p>`
    : "<p>They can't be taken over automatically: change the month types in the table (bonus months must not replace Basis months or break another rule).</p>";
  const onPlus = s.claim && p.timeline.some((row) => row.slice(s.claim.from - 1, s.claim.to).includes("plus_tz"));
  return box("", `${s.earned} months earned${couple ? " for each parent" : ""}`,
    `<p>${found} ${s.claimed ? `${s.claimed} of them already count as bonus months. ` : ""}Bonus months don't use up your Elterngeld months: ${open} more${couple ? " each" : ""}, about ${eur(perMonth * open, false)}.${onPlus ? ' Your "Plus + work" months are freed by this – you receive the extra amount once you use them elsewhere.' : ""}</p>${action}`);
}

const FIX_TYPE = { none: "nothing", basis: "Basis", plus: "Plus", plus_tz: "Plus + work", bonus: "Bonus", ez: "leave only" };

function fixText(r, f) {
  return f.changes.map((c) => `${esc(r.parents[c.parent].label)}, month ${c.lm}: ${FIX_TYPE[c.from]} → <strong>${FIX_TYPE[c.to]}</strong>`).join("; ");
}

/** Invalid month plan: the broken rules and the best one-month changes that fix it. */
function planAlert(r, inPlanner) {
  const p = r.plan;
  if (p.valid) return "";
  const errs = p.errors.map((e) => `<li><span class="dot not_met"></span>${esc(e)}</li>`).join("");
  const fixes = p.fixes.map((f, k) => `<li><span>${fixText(r, f)} – household ${eur(f.household_total, false)}</span>
      <button type="button" class="fix-apply" data-fix="${k}">${k === 0 ? "Apply best fix" : "Apply"}</button></li>`).join("");
  return `<div class="${inPlanner ? "" : "card "}plan-alert" role="alert">
    <p class="plan-alert-title">This month plan is not possible – the amounts below are provisional</p>
    <ul class="checks">${errs}</ul>
    ${fixes ? `<p><strong>Suggested fix${p.fixes.length > 1 ? "es" : ""}</strong> (changes one month, keeps the rules):</p><ul class="fixes">${fixes}</ul>`
      : "<p>No single-month change fixes it. Pick a starting point in the planner and adjust from there.</p>"}
    ${inPlanner ? "" : '<p><a href="#plan">Open the planner</a></p>'}
  </div>`;
}

function planner(r) {
  const p = r.plan;
  const n = r.parents.length;
  const valid = p.presets.filter((x) => x.valid);
  const best = (f) => valid.reduce((a, b) => (!a || f(b) > f(a) ? b : a), null);
  const mostEg = best((x) => Number(x.household_total));
  const mostMoney = best((x) => Number(x.household_net_24));
  const mostTime = best((x) => x.home_months.reduce((s, m) => s + m, 0));
  const current = JSON.stringify(p.timeline);
  const atHome = (x) => x.home_months.map((m, i) => (n > 1 ? `${esc(r.parents[i].label)} ${m}` : `${m}`)).join(" · ");
  const presets = p.presets.map((x) => {
    const tags = [x === mostEg ? "Most Elterngeld" : "", x === mostMoney ? "Most money overall" : "",
      x === mostTime ? "Most time at home" : "", JSON.stringify(x.timeline) === current ? "Your plan" : ""].filter(Boolean);
    return `<button type="button" class="preset${x.valid ? "" : " invalid"}${JSON.stringify(x.timeline) === current ? " current" : ""}" data-preset="${esc(x.id)}" aria-pressed="${JSON.stringify(x.timeline) === current}">
      <strong>${esc(x.name)}</strong>
      <span class="sum">${eur(x.household_total, false)}</span>
      <span class="months">${x.months_with_elterngeld} months with Elterngeld</span>
      <span class="net">${eur(x.household_net_24, false)} household net, first 24 months</span>
      <span class="months">At home${n > 1 ? "" : ":"} ${atHome(x)} months</span>
      <small>${esc(x.description)}${x.valid ? "" : `<span class="warn"><br>Not possible yet: ${esc(x.errors[0])}</span>`}</small>
      <span class="tags">${tags.map((t) => `<span class="tag">${t}</span>`).join("")}</span>
    </button>`;
  }).join("");

  const options = (sel, lm, i) => Object.entries(TYPE_LABEL)
    .filter(([k]) => !(lm > 32 && k !== "none" && k !== "ez"))
    .map(([k, v]) => {
      const why = k === sel ? "" : blockedReason(p, i, lm, sel, k);
      return `<option value="${k}"${k === sel ? " selected" : ""}${why ? " disabled" : ""}>${v}${why ? ` (${why})` : ""}</option>`;
    }).join("");
  const lastShown = Math.max(p.plan_end_lm + 1, 14);
  const rows = p.rows.map((row) => {
    const hidden = !showAllMonths && row.lm > lastShown;
    const household = row.parents.reduce((a, c) => a + Number(c.total_net || 0), 0);
    const cells = row.parents.map((c, i) => {
      const locked = (i === p.budget.birthing && p.budget.mutterschutz_months.includes(row.lm)) || !r.parents[i].works;
      const eg = ["basis", "plus", "plus_tz", "bonus"].includes(c.type);
      return `<td class="t-${c.type}">
        <select data-parent="${i}" data-lm="${row.lm}" aria-label="${esc(r.parents[i].label)}, Lebensmonat ${row.lm}">${options(c.type, row.lm, i)}</select></td>
        <td class="hrs-cell t-${c.type}"><input class="hrs" type="number" inputmode="decimal" min="0" max="60" step="0.5" value="${Number(c.hours ?? 0)}" data-parent="${i}" data-lm="${row.lm}" aria-label="${esc(r.parents[i].label)}, hours per week in Lebensmonat ${row.lm}"${locked ? " disabled" : ""}></td>
        <td class="num">${c.net_pay ? `${eur(c.net_pay)}<small>gross ${eur(c.gross_pay, false)}</small>${classChanges.length && p.classes ? `<small>class ${className(p.classes[row.lm - 1][i])}</small>` : ""}` : ""}</td>
        <td class="num t-${c.type}"${c.mutterschutz_days ? ` title="${c.mutterschutz_days} days of Mutterschutz: Elterngeld ${eur(c.elterngeld_before_credit)} minus credited Mutterschaftsgeld"` : ""}>${eg ? eur(c.amount) : ""}${c.mutterschaftsgeld ? `<small class="mg">+${eur(c.mutterschaftsgeld)} MG</small>` : ""}</td>
        <td class="num total">${Number(c.total_net) ? eur(c.total_net) : ""}</td>`;
    }).join("");
    return `<tr${hidden ? " hidden" : ""}><th title="${shortDate(row.start)} – ${shortDate(row.end)}">${row.lm}</th><td class="period" title="${shortDate(row.start)} – ${shortDate(row.end)}">${shortDate(row.start)}</td>${cells}${n > 1 ? `<td class="num household">${household ? eur(household) : ""}</td>` : ""}</tr>`;
  }).join("");

  const head1 = r.parents.map((x, i) => `<th colspan="5" class="parent-head"><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(x.label)}</th>`).join("") + (n > 1 ? '<th class="parent-head">Household</th>' : "");
  const head2 = r.parents.map(() => '<th>Type</th><th>h/week</th><th class="num">Salary net</th><th class="num">Elterngeld</th><th class="num">Total net</th>').join("") + (n > 1 ? '<th class="num">Total net</th>' : "");
  const shownRows = p.rows.filter((row) => showAllMonths || row.lm <= lastShown);
  const colSum = (i, f) => shownRows.reduce((a, row) => a + Number(f(row.parents[i]) || 0), 0);
  const foot = r.parents.map((_, i) => `<td></td><td></td><td class="num">${eur(colSum(i, (c) => c.net_pay))}</td><td class="num">${eur(colSum(i, (c) => (["basis", "plus", "plus_tz", "bonus"].includes(c.type) ? Number(c.amount) : 0) + Number(c.mutterschaftsgeld || 0)))}</td><td class="num total">${eur(colSum(i, (c) => c.total_net))}</td>`).join("")
    + (n > 1 ? `<td class="num household">${eur(r.parents.reduce((a, _, i) => a + colSum(i, (c) => c.total_net), 0))}</td>` : "");
  const cols = `<colgroup><col class="c-lm"><col class="c-period">${r.parents.map(() => '<col class="c-sel"><col class="c-hrs"><col class="c-amt"><col class="c-amt"><col class="c-amt">').join("")}${n > 1 ? '<col class="c-amt">' : ""}</colgroup>`;
  const mgKey = r.mutterschutz && ["gkv", "privat"].includes(r.mutterschutz.status)
    ? `<li><span class="swatch mg-swatch">+</span><span><strong>+ … MG</strong> Mutterschaftsgeld incl. employer top-up; Elterngeld is reduced by it</span></li>` : "";
  const payKey = "";
  const key = `<ul class="legend-key">${TYPE_KEY.map(([k, short, long]) => `<li><span class="swatch t-${k}"></span><span><strong>${short}</strong> ${long}</span></li>`).join("")}${mgKey}${payKey}</ul>`;
  const notes = p.notes.map((e) => `<li><span class="dot conditional"></span>${esc(e)}</li>`).join("");

  return `<div class="card planner" id="plan"><h2>Plan Elterngeld and Elternzeit</h2>
    <p class="hint">Pick a starting point, then change single months and the hours you work. Salary is calculated from your gross pay and contract hours; Elterngeld in months with work uses the average income of all Basis months, or of all Plus and Bonus months, with work (§ 2 Abs. 3 BEEG). 1 Basis month = 2 Plus months.</p>
    <p class="hint">Bundles to start from, calculated with your inputs – pick one and change single months or hours below. "Household net" adds Elterngeld, Mutterschaftsgeld and both salaries after tax over the first 24 months; "at home" counts months on Elterngeld or Elternzeit without work. Your current plan: ${eur(p.household_total, false)} Elterngeld, ${eur(p.household_net_24, false)} household net, at home ${atHome(p)} months.</p>
    <div class="presets">${presets}</div>
    ${planAlert(r, true)}
    ${notes ? `<ul class="checks">${notes}</ul>` : ""}
    ${budget(r)}
    ${bonusNotice(r)}
    ${classChangesBox(r)}
    ${key}
    <p class="hint scroll-hint">Swipe the table sideways to see both parents.</p>
    <div class="table-scroll"><table class="timeline">${cols}<thead><tr><th rowspan="2">#</th><th rowspan="2">From</th>${head1}</tr><tr>${head2}</tr></thead>
      <tbody>${prebirth(r)}${rows}</tbody>
      <tfoot><tr><td colspan="2">Sum</td>${foot}</tr></tfoot></table></div>
    <button type="button" class="link" id="toggle-months">${showAllMonths ? `Show months 1–${lastShown} only` : "Show all months up to 36"}</button>
    ${totals(r)}
  </div>` + elternzeit(p);
}

function elternzeit(p) {
  const parts = p.elternzeit.map((e) => {
    const blocks = e.blocks.map((b) => `<tr><td>Month ${b.from_lm}–${b.to_lm}<br><small>${b.months} months</small></td>
      <td>${longDate(b.start)} – ${longDate(b.end)}${b.note ? `<br><small>${esc(b.note)}</small>` : ""}</td>
      <td><strong>${longDate(b.request_by)}</strong></td>
      <td>${longDate(b.protection_from)}</td></tr>`).join("");
    return `<h3>${esc(e.label)}</h3>
      ${blocks ? `<table><thead><tr><th>Lebensmonate</th><th>Elternzeit</th><th>Request by</th><th>Dismissal protection from</th></tr></thead><tbody>${blocks}</tbody></table>` : `<p class="hint">No Elternzeit in this plan.</p>`}
      ${e.notes.length ? `<ul>${e.notes.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : ""}`;
  }).join("");
  return `<div class="card elternzeit"><h2>Elternzeit requests</h2>
    <p class="hint">Elternzeit is the job-protected leave towards your employer; Elterngeld is the money. Dismissal protection applies from your request, at the earliest 8 weeks before the start (§ 18 BEEG).</p>${parts}</div>`;
}

function hoursFromResult() {
  const shown = window.__lastResult?.plan?.hours || [];
  return currentHours ? currentHours.map((row) => row.slice()) : shown.map((row) => row.map(() => null));
}

$("#plan-section").addEventListener("change", (e) => {
  if (!window.__lastResult) return;
  if (e.target.id === "kez-parent") {
    currentKez = Number(e.target.value);
    runAnalysis({ keepScroll: true });
    return;
  }
  const care = e.target.closest("[data-care]");
  if (care) {
    const key = care.dataset.care;
    if (care.type === "checkbox") childcareChoice[key] = care.checked;
    else if (care.value === "") delete childcareChoice[key];
    else childcareChoice[key] = ["type", "start"].includes(key) ? care.value : Number(care.value);
    runAnalysis({ keepScroll: true });
    return;
  }
  const change = e.target.closest("select[data-change]");
  if (change) {
    const next = classChanges.map((c) => ({ ...c }));
    next[Number(change.dataset.change)][change.dataset.field] = change.dataset.field === "classes" ? change.value.split(",") : change.value;
    classChanges = next.sort((a, b) => a.month.localeCompare(b.month));
    runAnalysis({ keepScroll: true });
    return;
  }
  const sel = e.target.closest("select[data-lm]");
  const hrs = e.target.closest("input.hrs");
  const i = Number((sel || hrs)?.dataset.parent);
  const lm = Number((sel || hrs)?.dataset.lm);
  if (sel) {
    currentTimeline = window.__lastResult.plan.timeline.map((row) => row.slice());
    currentTimeline[i][lm - 1] = sel.value;
    currentHours = hoursFromResult();
    currentHours[i][lm - 1] = null; // new month type -> its default hours
  } else if (hrs) {
    currentTimeline = window.__lastResult.plan.timeline.map((row) => row.slice());
    currentHours = hoursFromResult();
    currentHours[i][lm - 1] = hrs.value === "" ? null : Math.min(60, Math.max(0, Number(hrs.value)));
  } else return;
  runAnalysis({ keepScroll: true });
});
$("#plan-section").addEventListener("click", (e) => {
  const kezBtn = e.target.closest("[data-kez]");
  if (kezBtn) {
    const sel = $("#kez-parent");
    if (!sel) return;
    sel.value = kezBtn.dataset.kez;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
    return;
  }
  const removed = e.target.closest("[data-remove-change]");
  if ((removed || e.target.closest("[data-add-change]")) && window.__lastResult) {
    classChanges = removed ? classChanges.filter((_, k) => k !== Number(removed.dataset.removeChange))
      : [...classChanges, nextClassChange(window.__lastResult)].sort((a, b) => a.month.localeCompare(b.month));
    runAnalysis({ keepScroll: true });
    return;
  }
  const claim = e.target.closest("[data-bonus-claim]");
  if (claim && window.__lastResult) {
    const [from, to] = claim.dataset.bonusClaim.split("-").map(Number);
    currentTimeline = window.__lastResult.plan.timeline.map((row) => row.slice());
    const worked = window.__lastResult.plan.hours;
    currentHours = hoursFromResult();
    currentTimeline.forEach((row) => { for (let lm = from; lm <= to; lm++) row[lm - 1] = "bonus"; });
    currentHours.forEach((row, i) => { for (let lm = from; lm <= to; lm++) row[lm - 1] = worked[i] ? Number(worked[i][lm - 1]) : null; });
    runAnalysis({ keepScroll: true });
    return;
  }
  const preset = e.target.closest("[data-preset]");
  if (preset && window.__lastResult) {
    const chosen = window.__lastResult.plan.presets.find((x) => x.id === preset.dataset.preset);
    currentTimeline = chosen.timeline.map((row) => row.slice());
    currentHours = chosen.hours.map((row) => row.map((h) => (h === null ? null : Number(h)))); // the bundle's working hours
    runAnalysis({ keepScroll: true });
  }
  if (e.target.id === "toggle-months") {
    showAllMonths = !showAllMonths;
    render(window.__lastResult, true);
  }
});

// ---------- childcare --------------------------------------------------------
let childcareChoice = {}; // what differs from the defaults: type, start, work_from_home, stays_home, monthly_fee, hourly_rate
const CARE_TYPES = [
  ["krippe", "City or city-funded nursery"],
  ["tagespflege", "City-funded childminder"],
  ["private", "Private nursery"],
  ["nanny", "Nanny at home"],
  ["none", "No childcare"],
];
const CARE_LINKS = [
  ["https://kitafinder.muenchen.de/elternportal/de/", "Register in kita finder+",
    "City and city-funded nurseries and childminders; you can list several."],
  ["https://stadt.muenchen.de/service/info/geschaftsbereich-kita/10110130/", "How kita finder+ and the waiting list work", ""],
  ["https://stadt.muenchen.de/service/info/beratung-zur-kindertagespflege/1064195/", "City advice on childminders (Kindertagespflege)",
    "Ask for a city-funded place."],
  ["https://stadt.muenchen.de/service/info/elternberatung/10239397/", "Elternberatung: free help finding a place", ""],
  ["https://stadt.muenchen.de/infos/kita-gebuehren-muenchen.html", "City nursery fees and reductions", ""],
];
const CARE_SERIES = [["capacity", "Both full time"], ["with", "With childcare"], ["without", "Without childcare"]];

function careChart(c) {
  const W = 720, H = 240, left = 48, right = 8, top = 10, bottom = 26;
  const max = Math.ceil(Math.max(1, ...c.rows.flatMap((r) => CARE_SERIES.map(([k]) => Number(r[k])))) / 2000) * 2000;
  const x = (i) => left + (i * (W - left - right)) / (c.rows.length - 1);
  const y = (v) => top + (H - top - bottom) * (1 - Math.max(v, 0) / max);
  const line = (k) => c.rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(Number(r[k])).toFixed(1)}`).join("");
  const grid = Array.from({ length: max / 2000 + 1 }, (_, n) => n * 2000)
    .map((v) => `<line class="grid" x1="${left}" x2="${W - right}" y1="${y(v)}" y2="${y(v)}"/><text x="${left - 6}" y="${y(v) + 4}" text-anchor="end">${v / 1000}k</text>`).join("");
  const ticks = [1, 7, 13, 19, 25, 31, 36].map((lm) => `<text x="${x(lm - 1)}" y="${H - 8}" text-anchor="${lm === 36 ? "end" : "middle"}">${lm}</text>`).join("");
  return `<ul class="care-legend">${CARE_SERIES.map(([k, name]) => `<li><span class="care-key ${k}"></span>${name}</li>`).join("")}</ul>
    <div class="care-chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Household net money per month of your child's life: both full time, with childcare and without. The month table below has every value.">
      ${grid}${ticks}<line class="cross" y1="${top}" y2="${H - bottom}" x1="-9" x2="-9"/>
      ${["capacity", "without", "with"].map((k) => `<path class="series ${k}" d="${line(k)}"/>`).join("")}
    </svg><div class="care-tip" hidden></div></div>
    <p class="hint">Net money per month, by month of your child's life (1–36).</p>`;
}

function childcareCard(r) {
  const c = r.childcare;
  if (!c) return "";
  const names = r.parents.map((p) => p.label);
  const t = c.totals;
  const gap = Number(t.without.lost);
  const share = gap > 0 ? Math.round((100 * Number(t.bridged)) / gap) : 0;
  const opt = (v, label, sel) => `<option value="${v}"${String(v) === String(sel) ? " selected" : ""}>${esc(label)}</option>`;
  const controls = `<div class="care-controls">
    <label>Childcare<select data-care="type">${CARE_TYPES.map(([v, l]) => opt(v, l, c.type)).join("")}</select></label>
    ${c.type === "none" ? "" : `<label>From<input type="month" data-care="start" value="${esc(c.start)}"></label>`}
    ${names.length > 1 && !childcareChoice.work_from_home ? `<label>Without care, at home<select data-care="stays_home">${opt("", `Automatic: ${names[c.stays_home]}`, childcareChoice.stays_home ?? "")}${names.map((n, i) => opt(i, n, childcareChoice.stays_home ?? "")).join("")}</select></label>` : ""}
    ${c.type === "private" ? `<label>Fee a month, €<input type="number" min="0" max="10000" step="50" data-care="monthly_fee" value="${Number(childcareChoice.monthly_fee ?? 1200)}"></label>` : ""}
    ${c.type === "nanny" ? `<label>Pay per hour, €<input type="number" min="1" max="200" step="1" data-care="hourly_rate" value="${Number(childcareChoice.hourly_rate ?? 19)}"></label>` : ""}
    <label class="care-check"><input type="checkbox" data-care="work_from_home"${childcareChoice.work_from_home ? " checked" : ""}> We work from home: nobody stops work without childcare</label>
  </div>`;
  const tile = (title, value, note) => `<div class="care-tile"><span>${title}</span><strong>${eur(value, false)}</strong><small>${note}</small></div>`;
  const tiles = `<div class="care-tiles">
    ${tile("Earning capacity", t.capacity, "both salaries at full contract hours, after tax")}
    ${tile("With childcare", t.with.left, `${eur(t.with.lost, false)} less than capacity · fees ${eur(t.with.fees, false)}`)}
    ${tile("Without childcare", t.without.left, `${eur(t.without.lost, false)} less than capacity`)}
  </div>
  <p class="care-bridge">${childcareChoice.work_from_home ? `Both keep the hours in your plan, so childcare only adds <strong>${eur(t.with.fees, false)}</strong> in fees. Without it you look after your child during working hours; check that your employers allow that.`
    : c.type === "none" ? "You chose no childcare. Pick a kind above to see how much of the gap it closes."
    : Number(t.bridged) >= 0 ? `Childcare leaves you <strong>${eur(t.bridged, false)}</strong> more after fees and closes <strong>${share} %</strong> of the gap.`
      : `This childcare costs <strong>${eur(-Number(t.bridged), false)}</strong> more than it lets you earn.`}</p>`;
  const sum = (rows, k) => rows.reduce((a, row) => a + Number(row[k]), 0);
  const years = [0, 1, 2].map((n) => {
    const rows = c.rows.slice(n * 12, n * 12 + 12);
    return `<tr><th>Year ${n + 1}<small>months ${n * 12 + 1}–${n * 12 + 12}</small></th><td class="num">${eur(sum(rows, "capacity"), false)}</td><td class="num">${eur(sum(rows, "fee"), false)}</td><td class="num">${eur(sum(rows, "with"), false)}</td><td class="num">${eur(sum(rows, "without"), false)}</td></tr>`;
  }).join("");
  const hrs = (h) => h.map((v) => Number(v)).join(" / ");
  const months = c.rows.map((row) => `<tr><th>${row.lm}</th><td>${shortDate(row.start)}</td><td class="num">${hrs(row.hours)}</td><td class="num">${Number(row.fee) ? eur(row.fee, false) : "–"}</td><td class="num">${eur(row.with, false)}</td><td class="num">${hrs(row.hours_without)}</td><td class="num">${eur(row.without, false)}</td><td class="num">${eur(row.capacity, false)}</td></tr>`).join("");
  const links = CARE_LINKS.map(([url, label, note]) => `<li><a href="${url}" target="_blank" rel="noopener">${label}</a>${note ? ` – ${note}` : ""}</li>`).join("");

  return `<div class="card childcare" id="childcare"><h2>Childcare until the third birthday</h2>
    <p class="hint">Uses the working hours in your month plan above; change hours there and this updates. ${childcareChoice.work_from_home ? "You work from home, so your hours and pay stay the same without childcare." : "Without childcare, one parent stays home whenever both would be at work (the other keeps the hours in your plan), and Elterngeld is recalculated."}</p>
    ${c.start?.startsWith("2027") ? `<p class="hint"><strong>Register by 3 March 2027</strong> for a city or city-funded place from September 2027.</p>` : ""}
    ${controls}${tiles}${careChart(c)}
    <div class="table-scroll"><table class="care-years"><thead><tr><th>Child's year</th><th class="num">Capacity</th><th class="num">Fees</th><th class="num">With childcare</th><th class="num">Without</th></tr></thead><tbody>${years}</tbody></table></div>
    <details><summary>All 36 months</summary><p class="hint">Hours a week${names.length > 1 ? `: ${names.map(esc).join(" / ")}` : ""}.</p>
      <div class="table-scroll"><table class="care-months"><thead><tr><th>#</th><th>From</th><th class="num">Hours with care</th><th class="num">Fee</th><th class="num">Left with care</th><th class="num">Hours without</th><th class="num">Net without</th><th class="num">Full time</th></tr></thead><tbody>${months}</tbody></table></div></details>
    <h3>Find a place in Munich</h3><ul class="care-links">${links}</ul>
    <p class="hint">City and city-funded nursery fees are the 2027/28 table plus 140 € meals, 4 % higher from September 2028 and again from September 2029. The city looks at income from two years before; this uses your current gross. Booked time is the shorter working week ÷ 5, plus 1¼ hours for breaks and travel. Childminder (about 100 €), private nursery and nanny figures are rough. A place is not guaranteed. Not included: Kindergeld, the tax return (80 % of fees up to 4,800 € a year are deductible), bonuses and pension.</p>
  </div>`;
}

$("#plan-section").addEventListener("pointermove", (e) => {
  const svg = e.target.closest(".care-chart svg");
  const c = window.__lastResult?.childcare;
  if (!svg || !c) return;
  const box = svg.getBoundingClientRect();
  const at = ((e.clientX - box.left) / box.width) * 720;
  const i = Math.max(0, Math.min(c.rows.length - 1, Math.round(((at - 48) / (720 - 56)) * (c.rows.length - 1))));
  const x = 48 + (i * (720 - 56)) / (c.rows.length - 1);
  const cross = $(".cross", svg);
  cross.setAttribute("x1", x);
  cross.setAttribute("x2", x);
  const tip = $(".care-tip", svg.parentElement);
  tip.hidden = false;
  tip.innerHTML = `<strong>Month ${i + 1}</strong>${CARE_SERIES.map(([k, name]) => `<span><span class="care-key ${k}"></span>${name}<b>${eur(c.rows[i][k], false)}</b></span>`).join("")}`;
  tip.style.left = `${Math.min(Math.max((x / 720) * box.width - tip.offsetWidth / 2, 0), box.width - tip.offsetWidth)}px`;
});

// ---------- vacation, pension, health insurance -------------------------------
const fmtNum = (x, d = 2) => Number(x).toLocaleString("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
const lmRange = (a, b) => (a === b ? `Month ${a}` : `Months ${a}–${b}`);

function vacationCard(r) {
  const v = r.social.vacation;
  if (!v.length) {
    return `<div class="card social" id="vacation"><h2>Vacation days</h2><p class="hint">Enter "Vacation days per year" for each parent in the form to see how Elternzeit affects them.</p></div>`;
  }
  const parts = v.map((x) => {
    const rows = x.years.map((y) => `<tr><td>${y.year}</td><td class="num">${y.entitlement}</td>
      <td>${y.full_months ? `${y.full_months}<small>${y.months.join(", ")}</small>` : "0"}</td>
      <td class="num">${Number(y.max_reduction) ? `−${fmtNum(y.max_reduction)}` : "0"}</td>
      <td class="num"><strong>${fmtNum(y.remaining_if_reduced)}</strong></td>
      <td>${y.part_time_months.length ? `<small>${y.part_time_months.join(", ")}</small>` : "–"}</td></tr>`).join("");
    return `<h3>${esc(x.label)}</h3>
      ${rows ? `<div class="table-scroll"><table class="vac"><thead><tr><th>Year</th><th class="num">Days</th><th>Full months of Elternzeit without work</th><th class="num">Max. reduction</th><th class="num">Left at worst</th><th>Part-time months (no reduction)</th></tr></thead><tbody>${rows}</tbody></table></div>`
        : '<p class="hint">No Elternzeit in this plan – no change to the vacation days.</p>'}
      ${x.civil_servant ? '<p class="hint">Civil servants: the leave regulations of the Bund or Land apply instead of § 17 BEEG.</p>' : ""}`;
  }).join("");
  return `<div class="card social" id="vacation"><h2>Vacation days</h2>
    <p class="hint">Mutterschutz never reduces vacation (§ 24 MuSchG). During Elternzeit the employer <em>may</em> cut 1/12 of the annual leave for each <strong>full calendar month</strong> without work – only by an explicit declaration to you, and never for months in which you work part-time for that employer (§ 17 BEEG; BAG 19.03.2019 – 9 AZR 362/18). Unused leave from before is kept and can be taken afterwards (§ 17 Abs. 2).</p>
    ${parts}
    <p class="hint">"Left at worst" assumes the employer declares the full reduction. How fractions of days are rounded depends on your contract or collective agreement.</p></div>`;
}

function pensionCard(r) {
  const p = r.social.pension;
  const options = r.parents.map((x, i) => `<option value="${i}"${i === p.kez_parent ? " selected" : ""}>${esc(x.label)}</option>`).join("");
  const rows = p.parents.map((x, i) => x.status === "beamt"
    ? `<tr><th>${esc(x.label)}</th><td colspan="7">Civil servant: no statutory pension; child-raising is credited under civil-service pension rules (Kindererziehungszuschlag).</td></tr>`
    : `<tr><th><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(x.label)}</th>
      <td class="num">${fmtNum(x.points_without_child, 4)}</td>
      <td class="num">${fmtNum(x.points_from_salary, 4)}</td>
      <td class="num">${Number(x.points_kez) ? `+${fmtNum(x.points_kez, 4)}` : "–"}${Number(x.points_kez) && x.points_kez !== x.points_kez_uncapped ? "<small>capped at the ceiling</small>" : ""}</td>
      <td class="num">${Number(x.points_kiberz) ? `+${fmtNum(x.points_kiberz, 4)}` : "–"}</td>
      <td class="num"><strong>${fmtNum(x.points_total, 4)}</strong></td>
      <td class="num ${Number(x.difference) >= 0 ? "pos" : "neg"}">${Number(x.difference) >= 0 ? "+" : ""}${fmtNum(x.difference, 4)}</td>
      <td class="num ${Number(x.difference) >= 0 ? "pos" : "neg"}">${Number(x.difference) >= 0 ? "+" : ""}${eur(x.pension_per_month_difference)}</td></tr>`).join("");
  const window = p.parents.find((x) => x.window)?.window || "";
  const estimated = [...new Set(p.parents.flatMap((x) => x.estimated_years || []))];
  return `<div class="card social" id="pension"><h2>Pension points</h2>
    <p class="hint">Points for the statutory pension from Mutterschutz until the end of the 36 months of Kindererziehungszeit (${esc(window)}), compared with working your contract hours without a child. Kindererziehungszeit adds 0,0833 points per month for 36 months from the month after birth, on top of points from salary up to the contribution ceiling (§§ 56, 70 SGB VI). Elterngeld and Mutterschaftsgeld themselves carry no pension contributions; Mutterschutz counts as Anrechnungszeit (§ 58). "Top-up to age 10": until the child's 10th birthday, the parent with the Kindererziehungszeit gets half the points from salary on top (max. 0,0278 per month, or 0,0278 for two children under 10 even without salary), up to 0,0833 per month in total – only with at least 25 years of pension-relevant periods at retirement (§§ 57, 70 Abs. 3a SGB VI). It assumes the pre-birth salary after the plan and older children credited to the same parent.</p>
    <label class="field kez"><span class="t">Kindererziehungszeit credited to</span><small>default: the mother; the other parent only by joint declaration to the Deutsche Rentenversicherung (§ 56 Abs. 2)</small><select id="kez-parent">${options}</select></label>
    <div class="table-scroll"><table><thead><tr><th></th><th class="num">Without child</th><th class="num">From salary</th><th class="num">Kindererziehungszeit</th><th class="num">Top-up to age 10</th><th class="num">With child</th><th class="num">Difference</th><th class="num">Pension / month</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">1 point = ${eur(p.rentenwert)} monthly pension (aktueller Rentenwert from 01.07.2026), shown in today's value. Average earnings: 2026 and 2027 provisional${estimated.length ? `; ${estimated.join(", ")} estimated with 2027 figures` : ""}. Months after the plan count as back at work with the hours in the table.</p></div>`;
}

function healthCard(r) {
  const h = r.social.health;
  const art = { gkv_pflicht: "statutory, compulsory", gkv_freiwillig: "statutory, voluntary", privat: "private" };
  const parts = h.parents.map((x, i) => `<h3><span class="who" style="--c:${PARENT_COLORS[i]}"></span>${esc(x.label)} <small class="hint">${art[x.kv_art]}</small></h3>
    <div class="table-scroll"><table class="phases"><tbody>${x.phases.map((ph) => `<tr class="hp-${ph.status}"><td>${lmRange(ph.from_lm, ph.to_lm)}</td><td>${esc(ph.text)}</td><td class="num">${ph.per_month === null ? "–" : `${eur(ph.per_month)} / month`}</td></tr>`).join("")}</tbody></table></div>`).join("");
  const pv = h.pv_childless_ends_for.length ? `<p class="hint">The 0,6 % childless surcharge to care insurance ends with the birth for ${h.pv_childless_ends_for.map((x) => esc(x.label)).join(" and ")} (§ 55 Abs. 3 SGB XI); from the second child the rate falls by 0,25 points per child under 25.</p>` : "";
  return `<div class="card social" id="health"><h2>Health insurance and the child</h2>
    <p class="hint">Compulsorily insured members stay insured without contributions while receiving Mutterschaftsgeld or Elterngeld and during Elternzeit (§§ 192, 224 SGB V). Voluntary members pay at least the minimum contribution unless they would qualify for the spouse's family insurance; their membership then continues free. Private premiums continue; the employer subsidy is only paid on salary. Amounts are the employee's own share, estimated with the average Zusatzbeitrag.</p>
    ${parts}
    <h3>The child</h3><p class="child-status ${esc(h.child.status)}">${esc(h.child.text)}</p>
    ${pv}</div>`;
}

const CLASS_NAME = { IV_FAKTOR: "IV with Faktor" };
const className = (k) => CLASS_NAME[k] || k;

const PHASE_REASON = {
  current: "Your current classes.",
  mutterschaftsgeld: "Mutterschaftsgeld is based on the net pay of these months – III for the birthing parent raises it.",
  one_earner: "Only one of you has a salary – III for the earner gives the most take-home.",
  both_earn: "Both of you earn – IV/IV keeps refunds and back payments small; IV with Faktor is the most precise.",
  no_salary: "No salary in these months – no change needed.",
  yours: "Your change.",
};
const monthLabel = (ym) => { const [y, m] = ym.split("-"); return `${m}/${y}`; };

/** Tax classes along the month plan: phases, filing dates and take-home per month. */
function taxPhases(r, t) {
  if (!t.phases?.length) return "";
  const dot = (i) => `<span class="who" style="--c:${PARENT_COLORS[i]}"></span>`;
  const rows = t.phases.map((ph) => {
    const who = ph.classes.map((k, i) => `${dot(i)}${className(k)}`).join(" / ");
    const money = (i) => `${Number(ph.take_home[i]) ? eur(ph.take_home[i]) : "–"}${Number(ph.benefits[i]) ? `<small>+ ${eur(ph.benefits[i])} Mutterschafts-/Elterngeld</small>` : ""}`;
    return `<tr><th>${monthLabel(ph.from)}${ph.to !== ph.from ? `–${monthLabel(ph.to)}` : ""}<small>${ph.months} month${ph.months > 1 ? "s" : ""}</small></th>
      <td>${who}<small>${esc(PHASE_REASON[ph.reason] || "")}</small>${(ph.one_offs || []).map((o) => `<small class="one-off">${dot(o.parent)}Bonus ${monthLabel(o.month)}: ${eur(o.amount, false)} in class ${className(o.class)} – about ${eur(o.withheld, false)} withheld${o.swapped_class ? ` (in ${o.swapped_class}: ${eur(o.withheld_swapped, false)})` : ""}</small>`).join("")}</td>
      <td>${ph.file_by ? `<strong>${new Date(ph.file_by).toLocaleDateString("de-DE")}</strong>` : "–"}</td>
      ${ph.take_home.map((_, i) => `<td class="num">${money(i)}</td>`).join("")}
      <td class="num"><strong>${eur(ph.household)}</strong></td></tr>`;
  }).join("");
  const heads = r.parents.map((x, i) => `<th class="num">${dot(i)}${esc(x.label)}</th>`).join("");
  return `<section class="choice tax-phases"><h3>Tax classes through the year</h3>
    <p class="hint">Along your month plan. You may switch as often as you like; each switch applies from the month after you file it with the Finanzamt (ELSTER), for the current year until 30 November (§ 39 Abs. 6 EStG). Amounts are average take-home per month.</p>
    <div class="table-scroll"><table><thead><tr><th>Months</th><th>Classes</th><th>File by</th>${heads}<th class="num">Household</th></tr></thead><tbody>${rows}</tbody></table></div>
    <p class="hint">The joint income tax for the year is the same in every combination – the classes only change what is withheld each month. III/V and Elterngeld make a tax return mandatory, and Mutterschaftsgeld and Elterngeld raise the tax rate on your other income (Progressionsvorbehalt, § 32b EStG): set money aside for a back payment. A one-off payment (bonus) is taxed with the class of the month it is paid in – in III less is withheld now and more is due with the return, in V the other way round.</p></section>`;
}

function choicesCard(r) {
  const s = r.social;
  const label = (i) => esc(r.parents[i].label);
  const dot = (i) => `<span class="who" style="--c:${PARENT_COLORS[i]}"></span>`;

  // Kindererziehungszeit
  let kez = "";
  const k = s.kez_advice;
  if (k) {
    const chosen = s.pension.kez_parent;
    const rows = k.options.map((o) => `<tr${o.parent === k.suggested ? ' class="best"' : ""}><th>${dot(o.parent)}${label(o.parent)}</th>
      <td class="num">${fmtNum(o.kez_points, 4)}</td><td class="num">${fmtNum(o.household_points, 4)}</td><td class="num">${eur(o.household_pension_per_month)}</td></tr>`).join("");
    const verdict = k.tie
      ? `Either parent: the household gets the same points. By default it goes to the mother.`
      : `Credit it to ${label(k.suggested)}: about ${eur(k.margin_per_month)} more monthly pension for the household (${fmtNum(k.margin_points, 4)} points).`;
    kez = `<section class="choice"><h3>Kindererziehungszeit – for the pension</h3>
      <p class="pick">${verdict}${!k.tie && chosen !== k.suggested ? ` <button type="button" class="link" data-kez="${k.suggested}">Show this in the pension card</button>` : ""}</p>
      <div class="table-scroll"><table class="choice-table"><thead><tr><th>Credited to</th><th class="num">Its points</th><th class="num">Household points</th><th class="num">Household pension / month</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Points from Kindererziehungszeit are capped at the contribution ceiling together with salary, so they are worth less to a high earner who keeps working. The credit goes to the mother unless you both declare otherwise to the Deutsche Rentenversicherung; the declaration counts for future months and up to 2 months back (§ 56 Abs. 2 SGB VI). The Kinderberücksichtigungszeit up to age 10 follows the same choice (§ 57).${k.excluded.length ? ` ${k.excluded.map(esc).join(", ")} cannot get it as a civil servant (§ 56 Abs. 4).` : ""} The points belong to that parent personally.</p></section>`;
  }

  // child's health insurance
  const c = s.child_insurance;
  const health = `<section class="choice"><h3>The child's health insurance</h3>
    <p class="pick">${c.suggested === null || c.suggested === undefined ? "" : dot(c.suggested)}${esc(c.text)}</p>
    <p class="hint">Who receives the Kindergeld changes nothing for pension or health insurance. The childless surcharge to care insurance ends for every statutory-insured parent of the child either way (§ 55 Abs. 3 SGB XI).</p></section>`;

  // tax class
  const t = s.tax_class;
  let tax;
  if (!t.applicable) {
    tax = `<section class="choice"><h3>Tax class</h3><p class="pick">Nothing to choose: tax classes III, IV and V are only for married couples and registered partners. Unmarried parents stay in class I; a single parent living alone with the child gets class II (relief for single parents, § 24b EStG).</p></section>`;
  } else {
    const best = t.options.find((o) => o.classes.join() === t.best.join());
    const rows = t.options.map((o) => `<tr${o === best ? ' class="best"' : ""}><th>${r.parents.map((_, i) => `${dot(i)}${className(o.classes[i])}`).join(" / ")}${o.current ? " <small>now</small>" : ""}</th>
      <td class="num">${eur(o.elterngeld_total)}</td>
      <td class="num ${Number(o.difference) > 0 ? "pos" : Number(o.difference) < 0 ? "neg" : ""}">${o.current ? "–" : `${Number(o.difference) > 0 ? "+" : ""}${eur(o.difference)}`}</td>
      <td class="num">${eur(o.net_pay_now_per_month)}</td></tr>`).join("");
    const deDate = (d) => (d ? new Date(d).toLocaleDateString("de-DE") : null);
    const deadline = deDate(t.deadline);
    const latest = deDate(t.deadline_latest);
    const timing = t.early_birth_risk
      ? ` If the child arrives as expected, ${latest} is the last day – but if it is born early, in an earlier calendar month, the switch may no longer count.`
      : latest && latest !== deadline
        ? ` This also covers a birth in the month before the expected one; if the child arrives as expected, ${latest} is the last day.`
        : "";
    const verdict = t.keep_current
      ? "Keep your current classes: no other combination raises the Elterngeld for this month plan."
      : t.too_late
        ? `${r.parents.map((_, i) => `${label(i)} ${className(best.classes[i])}`).join(" / ")} would have brought ${eur(best.difference)} more Elterngeld, but the deadline (${latest}) has passed for this child.`
        : `Switch to ${r.parents.map((_, i) => `${label(i)} ${className(best.classes[i])}`).join(" / ")}: ${eur(best.difference)} more Elterngeld for this month plan. Apply to the Finanzamt by ${deadline}.${timing}`;
    const mg = r.recommendations.find((x) => x.id === "steuerklasse_mutterschaftsgeld");
    const mgLine = mg ? `<p class="pick">Mutterschaftsgeld: class III for ${esc(mg.title.split(":")[0])} still adds about ${eur(mg.impact_eur, false)} after tax – file by ${new Date(mg.deadline).toLocaleDateString("de-DE")} (see the recommendations).</p>` : "";
    tax = `<section class="choice"><h3>Tax class – for the Elterngeld</h3>
      <p class="pick">${verdict}</p>${mgLine}
      <div class="table-scroll"><table class="choice-table"><thead><tr><th>Classes</th><th class="num">Elterngeld, this plan</th><th class="num">Difference</th><th class="num">Net pay now / month</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="hint">Elterngeld uses the class held in most of the 12 months before birth (Mutterschutz months excluded), so the parent who takes more Elterngeld months gains from class III (§ 2c Abs. 3 BEEG). The total income tax for the year stays the same: III/V only shifts it between the payslips and makes a tax return mandatory. "Net pay now" is the household's estimated take-home pay per month before the birth. After the birth the class no longer changes the Elterngeld, so you can switch to whatever suits your cash flow – but Elterngeld raises the tax rate on other income (§ 32b EStG), so expect a back-payment with the tax return.${t.plan_valid ? "" : " The month plan has errors, so these totals are provisional."}</p></section>` + taxPhases(r, t);
  }
  return `<div class="card social choices" id="choices"><h2>Who takes what</h2>
    <p class="hint">Suggestions based on your numbers and the month plan above. They change when you change the plan.</p>
    ${kez}${health}${tax}</div>`;
}

function socialCards(r) {
  if (!r.social) return "";
  return vacationCard(r) + pensionCard(r) + healthCard(r) + choicesCard(r);
}

const GROUPS = [
  ["eligibility", "How to get below the income cap"],
  ["amount", "How to get more Elterngeld"],
  ["process", "What to do next"],
  ["info", "Good to know"],
];
const CONF = { exact: "Exact", estimate: "Estimate", qualitative: "General" };

function recs(r) {
  return GROUPS.map(([key, title]) => {
    const list = r.recommendations.filter((x) => x.category === key);
    if (!list.length) return "";
    return `<div class="card"><h2>${title}</h2>${list.map((x) => `<div class="rec">
      <h3>${esc(x.title)}</h3>
      <p>${esc(x.detail)}</p>
      ${x.caveats.length ? `<ul>${x.caveats.map((c) => `<li>${esc(c)}</li>`).join("")}</ul>` : ""}
      <p class="meta"><span class="badge ${x.confidence}">${CONF[x.confidence]}</span>${x.impact_eur ? `<span class="impact">${eur(x.impact_eur, false)}</span>` : ""}${x.deadline ? `<span>Deadline ${new Date(x.deadline).toLocaleDateString("de-DE")}</span>` : ""}<span>${esc(x.legal_basis)}</span></p>
    </div>`).join("")}</div>`;
  }).join("");
}

function render(r) {
  window.__lastResult = r;
  $("#plan-section").innerHTML = planner(r) + childcareCard(r) + socialCards(r);
  $("#results").innerHTML = verdict(r) + planAlert(r, false) + amounts(r) + takeHome(r) + mutterschutz(r) + `<p class="plan-link"><a href="#plan">Plan months, hours and Elternzeit below</a></p>` + recs(r) +
    `<p class="hint">Calculated with the official BMF Lohnsteuer program ${r.scope.tax_year_before_birth}, average KV-Zusatzbeitrag ${String(r.scope.kv_zusatzbeitrag_used_pct).replace(".", ",")} %. This is not legal or tax advice; the Elterngeldstelle decides.</p>`;
  refreshNav();
}

/* ---------- top navigation: available sections and scroll spy ---------- */
const navLinks = $$(".topnav-links a");
function markCurrentSection() {
  if (document.body.classList.contains("view-checklist")) {
    navLinks.forEach((a) => (a.hash === "#checklist" ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
    return;
  }
  const live = navLinks.filter((a) => !a.hasAttribute("aria-disabled"));
  const atBottom = innerHeight + scrollY >= document.documentElement.scrollHeight - 4;
  // on wide screens the result column is sticky beside the form: both count as one section
  const sideBySide = getComputedStyle($("#results")).position === "sticky";
  const top = (a) => document.getElementById(sideBySide && a.hash === "#results" ? "form" : a.hash.slice(1)).getBoundingClientRect().top;
  const line = Math.max(120, innerHeight * 0.3);
  const passed = live.filter((a) => a.hash !== "#checklist" && top(a) <= line);
  const current = atBottom && scrollY > 0 ? live.filter((a) => a.hash !== "#checklist").at(-1) : passed.at(-1) || live[0];
  const pair = sideBySide && ["#form", "#results"].includes(current?.hash) ? ["#form", "#results"] : [current?.hash];
  navLinks.forEach((a) => (pair.includes(a.hash) && live.includes(a) ? a.setAttribute("aria-current", "true") : a.removeAttribute("aria-current")));
}
function refreshNav() {
  navLinks.forEach((a) => {
    const target = document.getElementById(a.hash.slice(1));
    const ready = target && (!a.hasAttribute("data-needs-result") || !$(".empty", document.getElementById("results")));
    a.toggleAttribute("aria-disabled", !ready);
    a.tabIndex = ready ? 0 : -1;
  });
  markCurrentSection();
}
let navFrame;
addEventListener("scroll", () => {
  cancelAnimationFrame(navFrame);
  navFrame = requestAnimationFrame(markCurrentSection);
}, { passive: true });
$(".topnav-links").addEventListener("click", (e) => {
  if (e.target.closest("a[aria-disabled]")) e.preventDefault();
});
refreshNav();
showView();

/* ---------- theme switch: automatic → light → dark ---------- */
const THEMES = ["auto", "light", "dark"];
const THEME_NAMES = { auto: "Auto", light: "Light", dark: "Dark" };
function applyTheme(t) {
  if (t === "auto") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  const btn = $("#theme-switch");
  btn.dataset.mode = t;
  $(".theme-name", btn).textContent = THEME_NAMES[t];
  btn.setAttribute("aria-label", `Theme: ${THEME_NAMES[t].toLowerCase()}. Switch theme`);
}
applyTheme(document.documentElement.dataset.theme || "auto");
$("#theme-switch").addEventListener("click", () => {
  const next = THEMES[(THEMES.indexOf($("#theme-switch").dataset.mode) + 1) % THEMES.length];
  applyTheme(next);
  try {
    if (next === "auto") localStorage.removeItem("theme");
    else localStorage.setItem("theme", next);
  } catch { /* the choice then lasts for this page view only */ }
});

// apply a suggested fix for an invalid month plan (banner in the results or in the planner)
document.addEventListener("click", (e) => {
  const btn = e.target.closest("[data-fix]");
  if (!btn || !window.__lastResult) return;
  const fix = window.__lastResult.plan.fixes[Number(btn.dataset.fix)];
  currentTimeline = fix.timeline.map((row) => row.slice());
  currentHours = fix.hours.map((row) => row.slice());
  runAnalysis({ keepScroll: true });
});
