#!/usr/bin/env node
/*
 * Apply the Phase 2 chat changes to a COPY of the Phase 1 survey (never to the Phase 1 survey itself).
 *
 *   node qualtrics/apply-phase2-chat.js --survey SV_xxxx [--dry-run]
 *
 * The Phase 2 survey is an exact copy of the live Phase 1 survey (made with the Qualtrics QSF export/import, so the edits made
 * in the Qualtrics editor are kept). This script sets ONLY these things, from qualtrics/config.js:
 *   chat-setup questions (label_intro_ai, label_intro_human): the system prompt (SYSTEM_PHASE2: conversational, as human-like
 *     as possible). Everything else in them is put back to the Phase 1 values, because the Vegapunk chat is now used only to
 *     get each reply (one hidden request per turn), not to show the conversation.
 *   chat page question (chat): the Phase 2 page, js/chat-frame-phase2.js plus its HTML. It draws the whole conversation, keeps
 *     every earlier message on screen, gives every reply the same wait (WAIT_MIN to WAIT_MAX seconds from when the participant
 *     sends), lets the participant send FOLLOWUP_MESSAGES more messages (no Stop button), shows a pairing / loading marker for
 *     the first PAIR_SECONDS (PAIR_HUMAN / PAIR_AI), and a line above the chat (INSTRUCTION_PHASE2).
 * It sets a desired state, so running it again changes nothing. Do NOT rebuild a copy with build-survey.js: that rebuilds
 * from code and loses the editor changes. If the survey is Active, publish a new version afterwards (respondents see the last
 * published version). Reads `qualtrics_api_key` from .env (never printed).
 */
const fs = require("fs");
const path = require("path");
const cfg = require("./config");
const SURVEYS = JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8"));
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const DRY = argv.includes("--dry-run");
const sid = opt("survey");
const ENV = {};
for (const line of fs.readFileSync(path.join(__dirname, "..", ".env"), "utf8").split(/\r?\n/)) { const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/); if (m) ENV[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2"); }
const TOKEN = process.env.qualtrics_api_key || ENV.qualtrics_api_key;
if (!sid) { console.error("Give --survey SV_... (the Phase 2 copy)."); process.exit(1); }
if (sid === SURVEYS.survey) { console.error("Refusing: that is the Phase 1 survey."); process.exit(1); }
const B = `https://${process.env.QUALTRICS_HOST || cfg.HOST}/API/v3/`;
async function q(method, p, body) {
  const r = await fetch(B + p, { method, signal: AbortSignal.timeout(60000), headers: { "X-API-TOKEN": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j.meta && j.meta.error || j).slice(0, 200)}`);
  return j;
}
// replace exactly one match of a pattern with a literal string
const sub = (s, re, to, what) => { const n = (s.match(new RegExp(re.source, "g")) || []).length; if (n !== 1) throw new Error(`expected 1 match for ${what}, found ${n}`); return s.replace(re, () => to); };
const FILL = { ...cfg.subs(), PAIR_SECONDS: cfg.PAIR_SECONDS, PAIR_HUMAN_JSON: JSON.stringify(cfg.PAIR_HUMAN), PAIR_AI_JSON: JSON.stringify(cfg.PAIR_AI) };
const phase2Js = (() => {
  let js = fs.readFileSync(path.join(__dirname, "js", "chat-frame-phase2.js"), "utf8");
  for (const [k, v] of Object.entries(FILL)) js = js.split(`%%${k}%%`).join(String(v));
  const left = (js.match(/%%[A-Za-z_]+%%/g) || []);
  if (left.length) throw new Error("unfilled placeholders in chat-frame-phase2.js: " + left.join(", "));
  return js;
})();
const E = "${e://Field/";   // Qualtrics piped text
const phase2Html = `<div style="max-width:720px;margin:0 auto;font-size:16px">
         <div style="margin:0 0 10px;padding:8px 12px;background:#f3f1ed;border-radius:8px"><span style="font-size:22px">${E}partner_icon}</span> <b>${E}partner_name}</b><div style="font-size:13px;color:#555;margin-top:2px">${E}partner_sub}</div></div>
         <div style="margin:8px 0;padding:10px 14px;background:#1e293b;color:#fff;border-radius:14px;margin-left:15%"><div style="font-size:12px;opacity:.8">You said</div><div id="you-text" style="white-space:pre-wrap"></div></div>
         <div id="chat-instructions" style="margin:8px 0;color:#333">${cfg.INSTRUCTION_PHASE2}</div>
         <div id="chat-status" style="margin:8px 0;color:#555;font-style:italic">${E}connecting_text}</div>
         <div id="chat-log"></div>
         <div id="chat-input-row" style="display:none;margin:10px 0">
           <textarea id="chat-input" rows="3" placeholder="Say something..." style="width:100%;box-sizing:border-box;padding:10px 12px;border:1px solid #bbb;border-radius:10px;font:inherit;resize:vertical"></textarea>
           <button id="chat-send" type="button" style="margin-top:6px;padding:8px 22px;border:0;border-radius:8px;background:#1e293b;color:#fff;font:inherit;cursor:pointer">Send</button>
         </div></div>`;

(async () => {
  const def = (await q("GET", `survey-definitions/${sid}`)).result;
  console.log(`Survey ${sid}: ${def.SurveyName} (${def.SurveyStatus})`);
  const all = Object.values(def.Questions);
  const intro = all.filter((x) => /^label_intro_/.test(x.DataExportTag));
  const chat = all.filter((x) => x.DataExportTag === "chat");
  if (intro.length !== 2 || chat.length !== 1) throw new Error(`Expected 2 label_intro_* and 1 chat question, found ${intro.length} and ${chat.length}`);
  for (const qu of [...intro, ...chat]) {
    const full = (await q("GET", `survey-definitions/${sid}/questions/${qu.QuestionID}`)).result;
    const before = JSON.stringify([full.QuestionJS, full.QuestionText]);
    let js = full.QuestionJS || "", text = full.QuestionText || "";
    if (/^label_intro_/.test(qu.DataExportTag)) {
      js = sub(js, /const promptSystem = "[^"\n]*";/, `const promptSystem = "${cfg.SYSTEM_PHASE2}";`, "the system prompt");
      // Phase 1 values: the app is only a transport for the replies now (the Phase 2 page overrides these per request)
      js = sub(js, /allowStopAfterNUserMessages: \d+, maxUserMessages: \d+,/, "allowStopAfterNUserMessages: 0, maxUserMessages: 0,", "the message limits");
      js = sub(js, /showInputElement: (true|false)/, "showInputElement: false", "showInputElement");
      js = js.replace(/\/\/ (three exchanges:[^\n]*)/, "// one reply only: no further user messages, so the chat ends after the first response");
    } else {
      js = phase2Js; text = phase2Html;
    }
    if (JSON.stringify([js, text]) === before) { console.log(`  ${qu.DataExportTag}: already up to date`); continue; }
    if (DRY) { console.log(`  ${qu.DataExportTag}: [dry-run] would update`); continue; }
    full.QuestionJS = js; full.QuestionText = text;
    await q("PUT", `survey-definitions/${sid}/questions/${qu.QuestionID}`, full);
    console.log(`  ${qu.DataExportTag}: updated`);
  }
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
