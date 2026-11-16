#!/usr/bin/env node
/*
 * Fill in the DRAFT Prolific study so it matches the survey. It changes only a study that is still UNPUBLISHED, never publishes
 * anything (publishing spends money: you click that), and prints what it would change first.
 *
 *   node qualtrics/setup-prolific-drafts.js                 dry run: show the changes (study from qualtrics/surveys.json)
 *   node qualtrics/setup-prolific-drafts.js --apply         write them to the draft study
 *   node qualtrics/setup-prolific-drafts.js --study <id> --places 151 --reward 240 --minutes 12 --apply      (final run: change the numbers)
 *
 * Reads `prolific_token` from .env. One study, one survey, the label is randomised inside the survey.
 */
const fs = require("fs");
const path = require("path");
const cfg = require("./config");
const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const APPLY = argv.includes("--apply");
const SURVEYS = JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8"));
const ENV = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) { const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/); if (m) ENV[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2"); }
const PT = process.env.prolific_token || ENV.prolific_token;
const api = async (method, p, body) => {
  const r = await fetch("https://api.prolific.com/api/v1/" + p, { method, signal: AbortSignal.timeout(60000), headers: { Authorization: "Token " + PT, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j.error || j).slice(0, 400)}`);
  return j;
};

// Pilot defaults. Reward is in cents. Final run: pass --places / --reward / --minutes.
const PLACES = +opt("places", 6), REWARD = +opt("reward", 140), MINUTES = +opt("minutes", cfg.MINUTES);
const DESCRIPTION = `In this study you will type a message about a complex situation you are currently dealing with (for example, a difficult decision or a conflict with someone), rate how you felt, and then answer questions about the response you receive. It takes about ${MINUTES} minutes. Please complete the study in one sitting. You will be asked to write about a personal situation that you find challenging. You can stop at any time without penalty, and your answers are anonymous.`;
const surveyUrl = (sid) => `https://${cfg.SURVEY_HOST}/jfe/form/${sid}?PROLIFIC_PID={{%PROLIFIC_PID%}}&STUDY_ID={{%STUDY_ID%}}&SESSION_ID={{%SESSION_ID%}}`;

(async () => {
  if (!PT) throw new Error("No prolific_token in .env.");
  const study = opt("study", SURVEYS.prolific_study);
  const st = await api("GET", `studies/${study}/`);
  if (st.status !== "UNPUBLISHED") { console.log(`Study ${study} is ${st.status}, not a draft: nothing to do (change it on Prolific).`); return; }
  const patch = {
    description: DESCRIPTION,
    external_study_url: surveyUrl(SURVEYS.survey),
    prolific_id_option: "url_parameters",
    estimated_completion_time: MINUTES,
    maximum_allowed_time: Math.max(30, MINUTES * 4),
    reward: REWARD,
    total_available_places: PLACES,
    device_compatibility: ["desktop", "mobile", "tablet"],
    filters: [
      { filter_id: "current-country-of-residence", selected_values: ["1"] },   // United States
      { filter_id: "first-language", selected_values: ["18"] },                  // English
    ],
  };
  console.log(`Study ${study} ("${st.internal_name}", ${st.status}) -> survey ${SURVEYS.survey}`);
  for (const [k, v] of Object.entries(patch)) {
    const now = st[k], same = k === "filters"
      ? JSON.stringify((now || []).map((f) => [f.filter_id, f.selected_values])) === JSON.stringify(v.map((f) => [f.filter_id, f.selected_values]))
      : JSON.stringify(now) === JSON.stringify(v);
    const show = (x) => { const s = typeof x === "string" ? x : JSON.stringify(x); return s == null ? "(none)" : s.length > 90 ? s.slice(0, 87) + "..." : s; };
    console.log(`  ${same ? "same  " : "CHANGE"} ${k}: ${same ? show(v) : show(k === "filters" ? (now || []).map((f) => [f.filter_id, f.selected_values]) : now) + "  ->  " + show(v)}`);
  }
  if (APPLY) { await api("PATCH", `studies/${study}/`, patch); console.log("  applied."); }
  else console.log("\nDry run: nothing changed. Add --apply to write these to the draft study.");
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
