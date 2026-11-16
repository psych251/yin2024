#!/usr/bin/env node
/*
 * Put the chat model's API key into the survey, the way Vegapunk expects it: ENCRYPTED.
 *
 *   node qualtrics/set-chat-key.js                            encrypt the key and write it into the survey in qualtrics/surveys.json
 *   node qualtrics/set-chat-key.js --survey SV_xxxx           ... or into another survey
 *   node qualtrics/set-chat-key.js --survey SV_xxxx --test    also run ONE real chat call through Vegapunk
 *                                                             (costs a fraction of a cent)
 *   node qualtrics/set-chat-key.js --test-only                just the test, using the key already in the survey
 *
 * What it does with your key: it reads `openai_api_key` (or OPENAI_API_KEY) from .env and sends it ONCE, over
 * HTTPS, to the Vegapunk server named by APP_URL in qualtrics/config.js (POST <APP_URL>/api/crypto). That
 * server encrypts it with its own secret and returns a ciphertext, which only that server can decrypt. The
 * ciphertext, not the key, goes into the survey's JavaScript. The raw key is never written to disk or printed.
 *
 * Be aware: anyone who can open the survey can read the ciphertext, and anyone who has it can ask that
 * Vegapunk server to chat with it, spending YOUR credit. Use a dedicated key with a spending limit (OpenAI
 * dashboard), and revoke it when data collection ends.
 */
const fs = require("fs");
const path = require("path");
const cfg = require("./config");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const flag = (n) => argv.includes("--" + n);
const HOST = process.env.QUALTRICS_HOST || cfg.HOST;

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
const ENV = loadEnv();
const QTOKEN = process.env.qualtrics_api_key || ENV.qualtrics_api_key;
const OPENAI = process.env.openai_api_key || process.env.OPENAI_API_KEY || ENV.openai_api_key || ENV.OPENAI_API_KEY;
const APP = cfg.APP_URL.replace(/\/$/, "");

async function q(method, p, body) {
  const r = await fetch(`https://${HOST}/API/v3/${p}`, { method, headers: { "X-API-TOKEN": QTOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j.meta && j.meta.error || j).slice(0, 300)}`);
  return j;
}

async function chatSetupQuestions(sid) {
  const d = (await q("GET", `survey-definitions/${sid}`)).result;
  return Object.values(d.Questions).filter((x) => /^label_intro_/.test(x.DataExportTag) && x.QuestionJS);
}

async function encrypt() {
  if (!OPENAI) throw new Error("No openai_api_key in .env.");
  const r = await fetch(APP + "/api/crypto", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text: OPENAI }) });
  if (!r.ok) throw new Error("Encryption request failed: " + r.status);
  const j = await r.json();
  if (!j.ciphertext) throw new Error("No ciphertext returned.");
  return j.ciphertext;
}

// One real chat call through the Vegapunk server, shaped like the request the chat iframe sends.
async function testChat(ciphertext) {
  const sample = "I have been going back and forth about whether to leave my current job for a new offer in another city. " +
    "My manager has been supportive, but I feel stuck, and my partner would have to move with me, which worries me a lot.";
  const prompt = "A person you otherwise don't know described the following complex situation they have been dealing with. " +
    "Please respond to what they said in a way that makes them feel understood. " +
    `Keep your response to ${cfg.REPLY_WORDS} words. "${sample}"`;
  const now = new Date().toISOString();
  const t0 = Date.now();
  const r = await fetch(APP + "/api/chat", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      messages: [
        { id: "s1", role: "system", content: cfg.SYSTEM, createdAt: now, isInitial: true, hideInitialMessage: true },
        { id: "u1", role: "user", content: prompt, createdAt: now, isInitial: true, hideInitialMessage: true },
      ],
      chatParams: {
        model: { name: cfg.MODEL, baseURL: cfg.BASE_URL, apiKeyEncrypted: ciphertext, options: { topP: 1, maxRetries: 2, timeout: 90000 } },
        study: { enableOnlineSearch: 0, maxUserMessages: 0, sanitize: true, transformResponse: { prompt: "", mode: 0, model: { name: "gpt-4o", baseURL: cfg.BASE_URL, apiKeyEncrypted: "", options: { topP: 1, maxRetries: 5, timeout: 600000 } } } },
        ui: { stream: false },
      },
    }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Chat test failed: ${r.status} ${text.slice(0, 200)}`);
  const reply = JSON.parse(text).aiText || "";
  const words = (reply.trim().match(/\S+/g) || []).length;
  console.log(`Chat test OK in ${((Date.now() - t0) / 1000).toFixed(1)} s: ${words} words (target ${cfg.REPLY_WORDS}). Reply:\n  ${reply.replace(/\n/g, "\n  ")}`);
}

(async () => {
  const sid = opt("survey");
  if (flag("test-only")) {
    const qs = await chatSetupQuestions(sid || JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8")).survey);
    const m = qs[0].QuestionJS.match(/apiKeyEncrypted:\s*"([^"]+)"/);
    if (!m || m[1] === cfg.KEY_PLACEHOLDER) throw new Error("No encrypted key in the survey yet.");
    return testChat(m[1]);
  }
  const targets = [sid || JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8")).survey];
  const cipher = await encrypt();
  console.log("Got an encrypted key from the Vegapunk server (length " + cipher.length + ").");
  for (const sid of targets) {
    const qs = await chatSetupQuestions(sid);
    if (!qs.length) throw new Error(`No chat-setup question in ${sid}; run build-survey.js first.`);
    for (const qu of qs) {
      const full = (await q("GET", `survey-definitions/${sid}/questions/${qu.QuestionID}`)).result;
      full.QuestionJS = full.QuestionJS.replace(/apiKeyEncrypted:\s*"[^"]*"/, `apiKeyEncrypted: "${cipher}"`);
      await q("PUT", `survey-definitions/${sid}/questions/${qu.QuestionID}`, full);
      console.log(`Updated ${full.DataExportTag} in ${sid} (${qu.QuestionID}).`);
    }
  }
  if (flag("test")) await testChat(cipher);
})().catch((e) => { console.error("FAILED:", e.message); process.exit(1); });
