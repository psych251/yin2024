#!/usr/bin/env node
/*
 * Connect the survey to its Prolific study: read the study's completion codes from Prolific (READ ONLY, nothing
 * on Prolific is changed) and set the survey's two redirects in Qualtrics.
 *
 *   node qualtrics/link-prolific.js                  the survey and Prolific study in qualtrics/surveys.json
 *   node qualtrics/link-prolific.js --study <id>     read the codes from another Prolific study
 *   node qualtrics/link-prolific.js --survey SV_x --study <id>   another survey (the Phase 2 copy, with the Phase 2 Prolific study)
 *   node qualtrics/link-prolific.js --clear          remove the redirects again
 *
 *   final end of the survey (after the debrief)   -> https://app.prolific.com/submissions/complete?cc=<COMPLETED code>
 *   declined consent (a screen-out)               -> https://app.prolific.com/submissions/complete?cc=<SCREENED_OUT code>
 * Reads `prolific_token` and `qualtrics_api_key` from .env. If a survey is active it publishes a new version, because
 * respondents are served the last published one.
 */
const fs = require("fs");
const path = require("path");
const cfg = require("./config");
const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const flag = (n) => argv.includes("--" + n);
const HOST = process.env.QUALTRICS_HOST || cfg.HOST;
const SURVEYS = JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8"));
const ENV = {};
for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) { const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/); if (m) ENV[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2"); }
const QT = process.env.qualtrics_api_key || ENV.qualtrics_api_key, PT = process.env.prolific_token || ENV.prolific_token;

async function q(method, p, body) {
  const r = await fetch(`https://${HOST}/API/v3/${p}`, { method, signal: AbortSignal.timeout(60000), headers: { "X-API-TOKEN": QT, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j.meta && j.meta.error || j).slice(0, 300)}`);
  return j;
}
async function prolificStudy(id) {
  const r = await fetch(`https://api.prolific.com/api/v1/studies/${id}/`, { signal: AbortSignal.timeout(60000), headers: { Authorization: "Token " + PT } });
  if (!r.ok) throw new Error(`Prolific study ${id} -> ${r.status}`);
  return r.json();
}
const url = (code) => `https://app.prolific.com/submissions/complete?cc=${code}`;
const redirect = (e, u, screenout) => { e.EndingType = "Advanced"; e.Options = { Advanced: "true", ...(screenout ? { Screenout: "Yes" } : {}), SurveyTermination: "Redirect", EOSRedirectURL: u }; };
const plain = (e, screenout) => { e.EndingType = "Advanced"; e.Options = { Advanced: "true", ...(screenout ? { Screenout: "Yes" } : {}), SurveyTermination: "DisplayMessage" }; };

async function link() {
  const sid = opt("survey", SURVEYS.survey);
  // Without --study the codes come from the Phase 1 Prolific study: never do that for another survey.
  if (sid !== SURVEYS.survey && !opt("study")) { console.error("--survey <another survey> needs --study <its Prolific study id>."); process.exit(1); }
  let done, out;
  if (flag("clear")) { done = null; out = null; }
  else {
    const study = opt("study", SURVEYS.prolific_study);
    const st = await prolificStudy(study);
    const codes = st.completion_codes || [];
    done = (codes.find((c) => c.code_type === "COMPLETED") || {}).code;
    out = (codes.find((c) => c.code_type === "SCREENED_OUT") || {}).code;
    if (!done) throw new Error(`The Prolific study ${study} has no COMPLETED completion code yet (add one in the study's Completion section).`);
    console.log(`Codes read from Prolific study ${study} ("${st.internal_name}", ${st.status}).`);
  }
  const flow = (await q("GET", `survey-definitions/${sid}/flow`)).result;
  const last = flow.Flow[flow.Flow.length - 1];
  if (last.Type !== "EndSurvey") throw new Error(`${sid}: the last flow element is not an end-of-survey; run build-survey.js first.`);
  const dec = flow.Flow.find((e) => e.Type === "Branch" && e.Description === "If consent declined");
  if (!dec || !dec.Flow || dec.Flow[0].Type !== "EndSurvey") throw new Error(`${sid}: no declined-consent branch; run build-survey.js first.`);
  if (done) redirect(last, url(done)); else { delete last.EndingType; delete last.Options; }
  if (done && out) redirect(dec.Flow[0], url(out), true); else plain(dec.Flow[0], true);
  await q("PUT", `survey-definitions/${sid}/flow`, flow);
  const def = (await q("GET", `survey-definitions/${sid}`)).result;
  if (def.SurveyStatus === "Active") { await q("POST", `survey-definitions/${sid}/versions`, { Description: "Set Prolific redirects", Published: true }); console.log("  survey is active: published a new version."); }
  console.log(`${sid} ("${def.SurveyName}"):`);
  if (!done) console.log("  redirects removed.");
  else {
    console.log(`  finished (after debrief) -> ${url(done)}`);
    console.log(out ? `  declined consent (screen-out) -> ${url(out)}` : "  declined consent -> plain end message (the Prolific study has no SCREENED_OUT code)");
  }
}

(async () => {
  if (!QT || (!flag("clear") && !PT)) throw new Error("Need qualtrics_api_key and prolific_token in .env.");
  await link();
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
