#!/usr/bin/env node
/*
 * Export the survey's responses from Qualtrics and split them for the report.
 *
 *   node qualtrics/export-data.js --id yin2024-label-pilot-b [--since 2026-11-01] [--include-preview]
 *   node qualtrics/export-data.js --id ... --survey SV_a,SV_b       (default: the survey in qualtrics/surveys.json; several are merged)
 *   --since keeps only responses that STARTED on or after that date or date-time, e.g. 2026-11-01 or "2026-11-01 14:30:00" (the times Qualtrics shows), so pilot and final responses in the same survey can be separated.
 *
 * The `label` column is the randomised condition (empty for people who stopped before it was assigned). Declined-consent
 * screen-outs stay in the file (column `declined_consent`, from the consent answer), so the funnel can be reported. If several
 * surveys are given they are merged, with a `survey` column naming the source.
 *
 * Writes (nothing is printed except counts):
 *   data/raw/<id>/responses.csv     numeric answers, label, timings. No identifiers, no free text. Safe to commit
 *                                   after you have looked at it (the report reads this file).
 *   data/raw/<id>/identifiers.csv   Prolific ID, study / session ids, IP address, location. GITIGNORED by name.
 *   data/private/qualtrics-<id>-text.csv    what participants typed (description, the reply, comments). GITIGNORED.
 *   data/private/qualtrics-<id>-raw.csv     the full export as Qualtrics gave it. GITIGNORED.
 *
 * Survey preview and test responses (Qualtrics "Status" other than 0) are dropped unless --include-preview.
 * Reads `qualtrics_api_key` from .env.
 */
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const cfg = require("./config");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const flag = (n) => argv.includes("--" + n);
const HOST = process.env.QUALTRICS_HOST || cfg.HOST;
const SURVEYS = JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8"));

function loadEnv() {
  const o = {};
  try {
    for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
      if (m) o[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch (e) { /* none */ }
  return o;
}
const TOKEN = process.env.qualtrics_api_key || loadEnv().qualtrics_api_key;

async function api(method, p, body, raw) {
  const r = await fetch(`https://${HOST}/API/v3/${p}`, { method, headers: { "X-API-TOKEN": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${(await r.text()).slice(0, 300)}`);
  return raw ? Buffer.from(await r.arrayBuffer()) : r.json();
}

// Minimal RFC 4180 CSV parser (quoted fields, doubled quotes, newlines inside quotes).
function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f !== "" || row.length) { row.push(f); rows.push(row); }
  return rows;
}
const cell = (v) => { const s = v == null ? "" : String(v); return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const writeCsv = (file, header, rows) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, [header, ...rows].map((r) => r.map(cell).join(",")).join("\n") + "\n"); };

// Download one survey's responses as { header, rows } (numeric codes, Qualtrics' two extra header rows removed).
async function fetchSurvey(sid) {
  const start = await api("POST", `surveys/${sid}/export-responses`, { format: "csv", useLabels: false, compress: true });
  const pid = start.result.progressId;
  let fileId = null;
  for (let i = 0; i < 90 && !fileId; i++) {
    const s = (await api("GET", `surveys/${sid}/export-responses/${pid}`)).result;
    if (s.status === "failed") throw new Error(`Qualtrics export failed for ${sid}.`);
    if (s.status === "complete") fileId = s.fileId; else await new Promise((r) => setTimeout(r, 1500));
  }
  if (!fileId) throw new Error(`Export timed out for ${sid}.`);
  const zip = await api("GET", `surveys/${sid}/export-responses/${fileId}/file`, null, true);
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "qx-"));
  fs.writeFileSync(path.join(tmp, "x.zip"), zip);
  const names = execFileSync("unzip", ["-Z1", path.join(tmp, "x.zip")], { encoding: "utf8" }).trim().split("\n");
  const csvText = execFileSync("unzip", ["-p", path.join(tmp, "x.zip"), names[0]], { encoding: "utf8", maxBuffer: 1 << 28 });
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(ROOT, "data", "private"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, "data", "private", `qualtrics-${opt("id")}-raw-${sid}.csv`), csvText);
  const all = parseCsv(csvText.replace(/^\ufeff/, ""));
  const header = all[0];
  return { header, rows: all.slice(3).filter((r) => r.length > 1) }; // rows 2 and 3 are question text and import ids
}

(async () => {
  const id = opt("id");
  const sids = (opt("survey") ? opt("survey").split(",") : [SURVEYS.survey]).map((x) => x.trim());
  if (!TOKEN) throw new Error("No qualtrics_api_key in .env.");
  if (!id) { console.error("Usage: node qualtrics/export-data.js --id <experiment id> [--survey SV_a,SV_b]"); process.exit(1); }
  const labelOfSurvey = (sid) => Object.keys(SURVEYS).find((k) => SURVEYS[k] && SURVEYS[k].survey === sid) || "";

  // 1. download each survey and turn its rows into objects (column name -> value), keeping only the rows we want
  let recs = [], dropped = 0, columns = [];
  for (const sid of sids) {
    const { header, rows: body } = await fetchSurvey(sid);
    const ix = Object.fromEntries(header.map((h, i) => [h, i]));
    let rows = body;
    if (!flag("include-preview") && ix.Status !== undefined) rows = rows.filter((r) => String(r[ix.Status]) === "0");
    if (opt("since") && ix.StartDate !== undefined) rows = rows.filter((r) => String(r[ix.StartDate]).slice(0, opt("since").length) >= opt("since"));
    dropped += body.length - rows.length;
    for (const h of header) if (!columns.includes(h)) columns.push(h);
    const expected = labelOfSurvey(sid);
    let mismatch = 0;
    for (const r of rows) {
      const o = Object.fromEntries(header.map((h) => [h, r[ix[h]]]));
      o.survey = expected || sid;
      const lab = o.label || o.__js_label || "";
      if (expected && lab && lab !== expected) mismatch++;
      recs.push(o);
    }
    if (mismatch) console.warn(`WARNING: ${mismatch} response(s) in ${sid} have a label different from the ${expected} label that survey should fix.`);
    console.log(`  ${sid}: ${rows.length} responses kept of ${body.length}`);
  }
  if (!columns.includes("survey")) columns.push("survey");
  const get = (o, h) => (o[h] == null ? "" : o[h]);

  // 2. column groups
  const identifierCols = ["PROLIFIC_PID", "prolific_id_typed", "STUDY_ID", "SESSION_ID", "IPAddress", "LocationLatitude", "LocationLongitude", "RecipientLastName", "RecipientFirstName", "RecipientEmail", "ExternalReference", "UserLanguage"].filter((c) => columns.includes(c));
  const textCols = ["description", "__js_reply_text", "comments", "chathistory01", "chathistory02", "chathistory03", "__js_chatPartialData1", "gender_4_TEXT", "race_7_TEXT"].filter((c) => columns.includes(c));
  const textLike = (h) => /_TEXT$/.test(h) || textCols.includes(h);
  const dropEntirely = new Set(["ResponseId", "Status", "DistributionChannel", "RecordedDate"]);
  const publicCols = columns.filter((h) => !identifierCols.includes(h) && !textLike(h) && !dropEntirely.has(h));
  const pubHeader = ["participant_id", ...publicCols.map((h) => h.replace(/^__js_/, "")), "declined_consent"];
  const pubRows = recs.map((o) => [o.ResponseId, ...publicCols.map((h) => get(o, h)), String(get(o, "consent")) === "2" ? 1 : 0]);
  const dir = path.join(ROOT, "data", "raw", id);
  writeCsv(path.join(dir, "responses.csv"), pubHeader, pubRows);
  writeCsv(path.join(dir, "identifiers.csv"), ["participant_id", "survey", ...identifierCols], recs.map((o) => [o.ResponseId, o.survey, ...identifierCols.map((h) => get(o, h))]));
  writeCsv(path.join(ROOT, "data", "private", `qualtrics-${id}-text.csv`), ["participant_id", "survey", ...textCols.map((h) => h.replace(/^__js_/, ""))], recs.map((o) => [o.ResponseId, o.survey, ...textCols.map((h) => get(o, h))]));

  // 3. the same Prolific ID twice (Qualtrics' ballot-box prevention should stop repeats; this checks)
  const pids = recs.map((o) => get(o, "PROLIFIC_PID") || get(o, "prolific_id_typed")).filter(Boolean);
  const byPid = {};
  recs.forEach((o) => { const p = get(o, "PROLIFIC_PID") || get(o, "prolific_id_typed"); if (p) (byPid[p] = byPid[p] || []).push(o.survey); });
  const both = Object.values(byPid).filter((v) => new Set(v).size > 1).length;
  const repeat = Object.values(byPid).filter((v) => v.length > 1).length;

  const fin = recs.filter((o) => String(o.Finished) === "1" && String(get(o, "consent")) !== "2").length;
  const screened = recs.filter((o) => String(get(o, "consent")) === "2").length;
  console.log(`Exported ${recs.length} responses (${fin} finished, ${screened} declined consent (screened out); ${dropped} preview, test or pre-${opt("since", "start")} rows dropped) from ${sids.length} survey(s).`);
  console.log(`  data/raw/${id}/responses.csv   (${pubHeader.length} columns, no identifiers or free text)`);
  console.log(`  data/raw/${id}/identifiers.csv (gitignored)   data/private/qualtrics-${id}-text.csv (gitignored)`);
  console.log(repeat ? `CHECK: ${repeat} Prolific ID(s) appear more than once (${pids.length} responses have an ID). Look in identifiers.csv and keep the first finished response of each.` : `Duplicate check: no Prolific ID appears more than once (${pids.length} responses have an ID).`);
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
