#!/usr/bin/env node
/*
 * Build the study in a Qualtrics survey, through the Qualtrics API. REPLACES everything in the target
 * survey (all questions, blocks and the flow); the old definition is first saved to
 * private-note/qualtrics-backup/ (gitignored).
 *
 *   node qualtrics/build-survey.js                                builds the survey named in qualtrics/surveys.json
 *   node qualtrics/build-survey.js --survey SV_xxxxxxxx           builds it into another survey
 *   node qualtrics/build-survey.js --new                          creates a scratch survey and builds that
 *   ... --dry-run                                                 prints what it would do, changes nothing
 *
 * One survey, one Prolific study: the label (AI vs. human) is assigned at random by a Qualtrics randomizer set to "evenly
 * present", after the participant has described the situation and rated six emotions.
 *
 * Reads `qualtrics_api_key` from the repository's .env (never printed). The datacenter host defaults to
 * stanforduniversity.qualtrics.com; override with QUALTRICS_HOST. It does NOT activate the survey, set the
 * Prolific completion code (qualtrics/set-prolific-code.js) or the chat key (qualtrics/set-chat-key.js).
 *
 * The design (one session, live chat, label told in advance, random label) is in docs/study-design.md.
 */
const fs = require("fs");
const path = require("path");
const cfg = require("./config");

const ROOT = path.join(__dirname, "..");
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf("--" + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith("--") ? argv[i + 1] : d; };
const flag = (n) => argv.includes("--" + n);
const HOST = process.env.QUALTRICS_HOST || cfg.HOST;
const DRY = flag("dry-run");
const SURVEYS = JSON.parse(fs.readFileSync(path.join(__dirname, "surveys.json"), "utf8"));

function loadEnv() {
  const o = {};
  try {
    for (const line of fs.readFileSync(path.join(ROOT, ".env"), "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/);
      if (m) o[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
    }
  } catch (e) { /* no .env */ }
  return o;
}
const TOKEN = process.env.qualtrics_api_key || loadEnv().qualtrics_api_key;
if (!TOKEN) { console.error("No qualtrics_api_key in .env."); process.exit(1); }

let calls = 0;
async function api(method, p, body, query) {
  if (DRY && method !== "GET") { console.log(`  [dry-run] ${method} ${p}`); return { result: {}, meta: {} }; }
  const url = `https://${HOST}/API/v3/${p}${query ? "?" + new URLSearchParams(query) : ""}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const r = await fetch(url, { method, headers: { "X-API-TOKEN": TOKEN, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
    calls++;
    let j = null; try { j = await r.json(); } catch (e) { /* empty body */ }
    if (r.status === 429 || r.status >= 500) { await new Promise((s) => setTimeout(s, 1500 * (attempt + 1))); continue; }
    if (!r.ok) {
      const err = new Error(`${method} ${p} -> ${r.status} ${JSON.stringify(j && j.meta && j.meta.error || j).slice(0, 500)}`);
      err.status = r.status; throw err;
    }
    return j || {};
  }
  throw new Error(`${method} ${p}: gave up after retries`);
}

// ---------------------------------------------------------------------------------------------
// Question builders
// ---------------------------------------------------------------------------------------------
const esc = (s) => s; // texts below are trusted HTML written in this file
const baseQ = (tag, text, type, selector, extra = {}) => ({
  QuestionText: text, DataExportTag: tag, QuestionType: type, Selector: selector,
  Configuration: { QuestionDescriptionOption: "UseText" },
  Validation: { Settings: { ForceResponse: "OFF", Type: "None" } },
  Language: [], DataVisibility: { Private: false, Hidden: false }, ...extra,
});
const withJS = (q, file, subs = {}) => {
  let js = fs.readFileSync(path.join(__dirname, "js", file), "utf8");
  for (const [k, v] of Object.entries({ ...cfg.subs(), ...subs })) js = js.split(`%%${k}%%`).join(String(v));
  return { ...q, QuestionJS: js };
};
const DB = (tag, html) => baseQ(tag, html, "DB", "TB");
const TE = (tag, html, ml = false, extra = {}) => baseQ(tag, html, "TE", ml ? "ML" : "SL", extra);
const mc = (tag, html, labels, { horizontal = false, force = false, textEntryLast = false, recode } = {}) => {
  const Choices = {}, ChoiceOrder = [];
  labels.forEach((l, i) => { Choices[i + 1] = { Display: l }; ChoiceOrder.push(i + 1); });
  if (textEntryLast) Choices[labels.length].TextEntry = "true";
  const q = baseQ(tag, html, "MC", horizontal ? "SAHR" : "SAVR", { SubSelector: "TX", Choices, ChoiceOrder });
  if (force) q.Validation = { Settings: { ForceResponse: "ON", ForceResponseType: "ON", Type: "None" } };
  if (recode) q.RecodeValues = recode;
  return q;
};
// A Likert matrix: rows = [[exportTag, text], ...], columns = [text, ...] (recoded to `values`, default 1..n).
const matrix = (tag, html, rows, columns, values) => {
  const Choices = {}, ChoiceOrder = [], ChoiceDataExportTags = {}, Answers = {}, AnswerOrder = [], RecodeValues = {};
  rows.forEach(([t, text], i) => { Choices[i + 1] = { Display: text }; ChoiceOrder.push(i + 1); ChoiceDataExportTags[i + 1] = t; });
  columns.forEach((text, i) => { Answers[i + 1] = { Display: text }; AnswerOrder.push(i + 1); RecodeValues[i + 1] = values ? values[i] : i + 1; });
  return baseQ(tag, html, "Matrix", "Likert", {
    SubSelector: "SingleAnswer",
    Configuration: { QuestionDescriptionOption: "UseText", TextPosition: "inline", ChoiceColumnWidth: 30, RepeatHeaders: "none", WhiteSpace: "OFF", MobileFirst: true },
    Choices, ChoiceOrder, ChoiceDataExportTags, Answers, AnswerOrder, RecodeValues, Randomization: { Type: "None", Advanced: null, TotalRandSubset: "" },
  });
};
const timing = (tag) => baseQ(tag, "Timing", "Timing", "PageTimer", { Configuration: { QuestionDescriptionOption: "UseText", MinSeconds: "0", MaxSeconds: "0" } });

// scales (SI pp. 15 to 22)
const COLS_NOT_VERY = ["1<br>Not at all", "2", "3", "4", "5", "6", "7<br>Very much"];
const COLS_AGREE = ["1<br>Strongly disagree", "2<br>Disagree", "3<br>Somewhat disagree", "4<br>Neither disagree nor agree", "5<br>Somewhat agree", "6<br>Agree", "7<br>Strongly agree"];
const COLS_FREQ = ["1<br>Never", "2<br>Very rarely", "3<br>Rarely", "4<br>Occasionally", "5<br>Often", "6<br>Most of the time"];
const COLS_USE = ["1<br>Never", "2", "3", "4", "5", "6", "7<br>All the time"];
const COLS_ATTITUDE = ["-3<br>Very negative", "-2", "-1", "0<br>Neutral", "1", "2", "3<br>Very positive"];
const ATT_VALUES = [-3, -2, -1, 0, 1, 2, 3];

const EMOTIONS_6 = ["Happiness", "Sadness", "Fear", "Anger", "Surprise", "Disgust"];
const EMOTIONS_19 = ["distressed", "excited", "upset", "guilty", "scared", "enthusiastic", "ashamed", "nervous", "happy", "sad", "surprised", "hopeful", "optimistic", "ambivalent", "uneasy", "unnerved", "creeped out", "uncomfortable", "bothered"];
const MIND_ITEMS = [
  ["conveying", "capable of conveying thoughts or feelings"], ["experiences", "capable of having experiences and being aware of things"],
  ["longing", "capable of longing or hoping for things"], ["embarrassment", "capable of experiencing embarrassment"],
  ["understanding_others", "capable of understanding how others are feeling"], ["fear", "capable of feeling afraid or fearful"],
  ["hunger", "capable of feeling hungry"], ["joy", "capable of experiencing joy"], ["memory", "capable of remembering things"],
  ["morality", "capable of telling right from wrong and trying to do the right thing"], ["pain", "capable of experiencing physical or emotional pain"],
  ["personality", "capable of having personality traits that make it unique from others"], ["planning", "capable of making plans and working toward goal"],
  ["pleasure", "capable of experiencing physical or emotional pleasure"], ["pride", "capable of experiencing pride"],
  ["anger", "capable of experiencing violent or uncontrolled anger"], ["self_restraint", "capable of exercising self-restraint over desires, emotions, or impulses"],
  ["thinking", "capable of thinking"],
];
const AI_ROWS = (p) => [[p + "_copilot", "Microsoft Copilot (formerly Bing Chat)"], [p + "_chatgpt", "ChatGPT"], [p + "_gemini", "Google Gemini (formerly Bard)"]];

const P = (s) => `<p>${s}</p>`;
const mail = `<a href="mailto:${cfg.CONTACT}">${cfg.CONTACT}</a>`;

// ---------------------------------------------------------------------------------------------
// The blocks: [{ key, name, items: [question | "PAGEBREAK"] }]
// ---------------------------------------------------------------------------------------------
function blocks() {
  const exchange = (id) => `<div style="max-width:720px;margin:0 auto;font-size:16px">
    <div style="margin:0 0 10px;padding:8px 12px;background:#f3f1ed;border-radius:8px"><span style="font-size:22px">\${e://Field/partner_icon}</span> <b>\${e://Field/partner_name}</b></div>
    <div style="margin:8px 0;padding:10px 14px;background:#1e293b;color:#fff;border-radius:14px;margin-left:15%"><div style="font-size:12px;opacity:.8">You said the following in your description:</div><div id="ex-you" style="white-space:pre-wrap"></div></div>
    <div style="margin:8px 0;padding:10px 14px;background:#fff;color:#000;border:1px solid #ddd;border-radius:14px;margin-right:15%"><div style="font-size:12px;opacity:.7">Below is \${e://Field/partner_possessive} response to what you said:</div><div id="ex-bot" style="white-space:pre-wrap"></div></div></div>`;

  const labelIntro = (who, whoPossessive, tag) => withJS(DB(tag,
    P(`Next, you will have a live chat with ${who.long}. What you just wrote will be sent to ${who.short}, and we will ask ${who.short} to respond to what you said.`) +
    P(`On the next page, we will show you what you said in your description, along with ${whoPossessive} response to what you said. We are interested in your impressions of the response.`)),
    "chat-setup.js");

  return [
    { key: "consent", name: "Consent", items: [mc("consent",
      `<h3>Consent</h3>` + P(`By answering the following questions, you are participating in a study being performed by cognitive scientists in the Stanford Department of Psychology. If you have questions about this research, please contact us at ${mail}. You must be at least 18 years old to participate. Your participation in this research is voluntary. You may decline to answer any or all of the following questions. You may decline further participation, at any time, without adverse consequences. Your anonymity is assured; the researchers who have requested your participation will not receive any personal information about you.`),
      ["I agree to participate", "I do not agree"], { force: true })] },
    { key: "pid", name: "Prolific ID (only if not in the URL)", items: [TE("prolific_id_typed", "Please enter your Prolific ID. We need it only to approve your submission and pay you; it is stored separately from your answers.", false,
      { Validation: { Settings: { ForceResponse: "ON", ForceResponseType: "ON", Type: "None" } } })] },
    { key: "instr", name: "Instructions", items: [
      DB("instructions_2",
        P("Please take a moment to think about a complex situation that you are grappling with. This might involve a challenging decision or issue in either your personal or professional life, characterized by numerous interwoven factors. You might be dealing with an interpersonal conflict involving colleagues, family members, or friends, and are uncertain about the best course of action. You might be wrestling with a profound question or thought.") +
        P("On the next page, you will be asked to type a message to tell us about the situation. Provide as many details as possible; for example, tell us what happened, what you think and feel, and any other details that are relevant to the situation.") +
        P("Before moving to the next page to type your message, please take a moment to identify in your mind the situation you would like to discuss. Once you have a situation or issue in mind, move to the following page to begin typing.")),
    ] },
    { key: "describe", name: "Describe the situation", items: [
      withJS(TE("description",
        P("Now please tell us about the complex situation you are currently grappling with, by typing in the box below. Please make sure to describe the situation the way you would as if you are discussing the situation with someone. Provide as many details as possible.") +
        P("Don't worry about sounding perfect or smooth in your message. Just imagine you're discussing your circumstances with someone you are confiding in. All data shared will be kept anonymous."), true), "describe.js"),
      timing("t_describe")] },
    { key: "emotions", name: "Emotions in the situation (Part 1)", items: [matrix("emotion_self", "In the situation you just described, how much did you feel the following emotions?",
      EMOTIONS_6.map((e) => ["emotion_" + e.toLowerCase(), e]), COLS_NOT_VERY)] },
    { key: "intro_ai", name: "Label intro: AI", items: [labelIntro({ long: "an AI chatbot", short: "the chatbot", pronoun: "it" }, "the AI chatbot's", "label_intro_ai")] },
    { key: "intro_human", name: "Label intro: human", items: [labelIntro({ long: "another participant on Prolific who is taking part in this study right now", short: "the participant", pronoun: "them" }, "another Prolific participant's", "label_intro_human")] },
    { key: "chat", name: "Live chat", items: [
      withJS(DB("chat",
        `<div style="max-width:720px;margin:0 auto;font-size:16px">
         <div style="margin:0 0 10px;padding:8px 12px;background:#f3f1ed;border-radius:8px"><span style="font-size:22px">\${e://Field/partner_icon}</span> <b>\${e://Field/partner_name}</b></div>
         <div style="margin:8px 0;padding:10px 14px;background:#1e293b;color:#fff;border-radius:14px;margin-left:15%"><div style="font-size:12px;opacity:.8">You said</div><div id="you-text" style="white-space:pre-wrap"></div></div>
         <div id="chat-status" style="margin:8px 0;color:#555;font-style:italic">\${e://Field/connecting_text}</div>
         <iframe id="chatframe" style="border:none;width:100%;height:42vh" title="chat"></iframe></div>`), "chat-frame.js"),
      timing("t_chat")] },
    { key: "tech", name: "Technical issues + saved chat history (hidden)", items: [
      mc("tech_issues", "Did you experience any technical issues with the chat?", ["No", "Yes"]),
      withJS(TE("chathistory01", "chat history (hidden)"), "chat-history.js", { IDX: 0 }),
      withJS(TE("chathistory02", "chat history (hidden)"), "chat-history.js", { IDX: 1 }),
      withJS(TE("chathistory03", "chat history (hidden)"), "chat-history.js", { IDX: 2 })] },
    { key: "ratings", name: "Ratings of the response (feeling heard etc.)", items: [
      withJS(DB("exchange", exchange()), "exchange.js"),
      matrix("agree", "We are interested in how you think of the response above. Please indicate the extent to which you agree with the following statements.", [
        ["heard_understood", "Reading this response makes me feel understood."], ["heard_validated", "Reading this response makes me feel validated."],
        ["heard_affirmed", "Reading this response makes me feel affirmed."], ["heard_seen", "Reading this response makes me feel seen."],
        ["heard_accepted", "Reading this response makes me feel accepted."], ["heard_cared_for", "Reading this response makes me feel cared for."],
        ["acc_captures", "The response accurately captures what I mean."], ["acc_summarizes", "The response correctly summarizes what I said."],
        ["und_knew", "${e://Field/Responder} knew exactly what I meant."], ["und_understood", "${e://Field/Responder} understood what I was thinking and feeling."],
      ], COLS_AGREE),
      matrix("connect", "Please answer the following questions about ${e://Field/responder}.", [
        ["conn_close", "How close do you feel to ${e://Field/responder}?"], ["conn_connected", "How connected do you feel to ${e://Field/responder}?"],
        ["conn_trust", "How much do you feel you trust ${e://Field/responder}?"],
      ], COLS_NOT_VERY),
      timing("t_ratings")] },
    { key: "feelings", name: "Loneliness and emotions (exploratory)", items: [
      matrix("state_loneliness", "Please answer the following questions about how you feel right now.", [["lonely_now", "How lonely do you feel right now?"], ["connected_others_now", "How connected do you feel to others right now?"]], COLS_NOT_VERY),
      matrix("emotion_now", "To what extent do you feel the following right now?", EMOTIONS_19.map((e) => ["emo_" + e.replace(" ", "_"), e]), COLS_NOT_VERY),
      matrix("trait_loneliness", "The next set of questions is about how often you have certain feelings generally in life.", [
        ["trait_companionship", "How often do you feel that you lack companionship?"], ["trait_left_out", "How often do you feel left out?"],
        ["trait_isolated", "How often do you feel isolated from others?"]], COLS_FREQ)] },
    { key: "mind", name: "Mind perception (exploratory)", items: [matrix("mind",
      "We are interested in how you think of AI chatbots, chatbots that generate their responses using a large language model (LLM), such as ChatGPT. Please indicate your level of agreement with the following statements. There are no right or wrong answers; we are just interested in what you think. Please indicate the extent to which you agree or disagree that an AI chatbot has the following mental capacities.",
      MIND_ITEMS.map(([k, t]) => ["mind_" + k, t]), COLS_AGREE)] },
    { key: "attitudes", name: "Familiarity, use and attitude toward generative AI", items: [
      matrix("familiar", "To what extent are you familiar with the following generative AI?", AI_ROWS("familiar"), COLS_NOT_VERY),
      matrix("use", "How often do you use the following generative AI in your personal and professional life?", AI_ROWS("use"), COLS_USE),
      matrix("attitude", "What is your general attitude towards the following generative AI?", AI_ROWS("attitude"), COLS_ATTITUDE, ATT_VALUES)] },
    { key: "suspicion", name: "Suspicion (manipulation check)", items: [
      DB("suspicion_intro", P("We are interested in your thoughts on the response when you were reporting your impressions of the response, before you saw the last sets of questions about generative AI.")),
      mc("suspicion", "${e://Field/suspicion_text}", COLS_NOT_VERY, { horizontal: true })] },
    { key: "demo", name: "Demographics", items: [
      withJS(TE("age", "How old are you?", false, { Validation: { Settings: { ForceResponse: "OFF", Type: "ContentType", ContentType: "ValidNumber" } } }), "no-paste.js"),
      mc("gender", "What is your gender?", ["Woman", "Man", "Non-binary", "Other", "Prefer not to say"], { textEntryLast: false }),
      mc("race", "What is your race or ethnicity?", ["White", "Black", "Asian", "Hispanic", "Native American", "Mixed race", "Other", "Prefer not to say"])] },
    { key: "feedback", name: "Feedback", items: [
      mc("instructions_clear", "How clear were the instructions?", ["Very unclear", "Unclear", "Neutral", "Clear", "Very clear"], { horizontal: true }),
      withJS(TE("comments", "Any comments about the study? (Optional.)", true), "no-paste.js")] },
    { key: "debrief", name: "Debrief", items: [DB("debrief",
      `<h3>Debrief</h3>` +
      P("Thank you. In this study we tested whether people feel less heard when they are told that a response comes from an AI than when they are told it comes from a human, even when the response is the same. <strong>Every response you saw was written by an AI chatbot (a large language model), whichever source you were told.</strong> Some participants were told they were chatting with another Prolific participant and others that they were chatting with an AI chatbot, assigned at random. No other participant read what you wrote, and no other participant wrote a response. We are sorry that we could not tell you this beforehand: knowing the true source would have defeated the purpose of the study.") +
      P(`What you wrote was sent to an AI service (${cfg.PROVIDER}, through a chat tool run by a third party) only to generate the response, and is stored without your name. If thinking about the situation you described was upsetting, please consider talking to someone you trust or a counselor; in the US you can call or text 988. If you have questions about this research, contact ${mail}. Press the arrow to finish.`))] },
  ];
}

// ---------------------------------------------------------------------------------------------
// Flow
// ---------------------------------------------------------------------------------------------
let fl = 100;
const FL = () => "FL_" + ++fl;
const ed = (fields, custom) => ({ Type: "EmbeddedData", FlowID: FL(), EmbeddedData: fields.map((f) => custom
  ? { Description: f[0], Type: "Custom", Field: f[0], VariableType: "String", DataVisibility: [], AnalyzeText: false, Value: f[1] }
  : { Description: f, Type: "Recipient", Field: f, VariableType: "String", DataVisibility: [], AnalyzeText: false }) });
const blk = (id) => ({ Type: "Standard", ID: id, FlowID: FL(), Autofill: [] });
const endDefault = () => ({ Type: "EndSurvey", FlowID: FL() });
// Only the FINAL end of the survey sends people back to Prolific with the completion code.
// Declining consent is a SCREEN-OUT: counted as one in Qualtrics, and sent to Prolific with the study's screen-out code
// (Prolific pays its fixed screen-out amount; no completion code).
const endScreen = (redirectUrl) => ({ Type: "EndSurvey", FlowID: FL(), EndingType: "Advanced",
  Options: { Advanced: "true", Screenout: "Yes", ...(redirectUrl ? { SurveyTermination: "Redirect", EOSRedirectURL: redirectUrl } : { SurveyTermination: "DisplayMessage" }) } });
const endFinal = (redirectUrl) => redirectUrl
  ? { Type: "EndSurvey", FlowID: FL(), EndingType: "Advanced", Options: { Advanced: "true", SurveyTermination: "Redirect", EOSRedirectURL: redirectUrl } }
  : endDefault();
const branchEmbedded = (field, op, value, flow) => ({
  Type: "Branch", FlowID: FL(), Description: `If ${field} ${op} ${value}`, Flow: flow,
  BranchLogic: { 0: { 0: { LogicType: "EmbeddedField", LeftOperand: field, Operator: op, ...(op === "Empty" ? {} : { RightOperand: value }), Type: "Expression", Description: `If ${field} ${op} ${value}` }, Type: "If" }, Type: "BooleanExpression" },
});
const branchChoice = (qid, choiceNo, flow) => ({
  Type: "Branch", FlowID: FL(), Description: "If consent declined", Flow: flow,
  BranchLogic: { 0: { 0: { LogicType: "Question", QuestionID: qid, QuestionIsInLoop: "no", ChoiceLocator: `q://${qid}/SelectableChoice/${choiceNo}`, Operator: "Selected", QuestionIDFromLocator: qid, LeftOperand: `q://${qid}/SelectableChoice/${choiceNo}`, Type: "Expression", Description: "If consent is 'I do not agree'" }, Type: "If" }, Type: "BooleanExpression" },
});

function buildFlow(ids, qids, redirects) {
  fl = 100;
  const arms = {
    ai: [["label", "ai"], ["responder", "the AI chatbot"], ["Responder", "The AI chatbot"], ["partner_name", "AI chatbot"], ["partner_possessive", "the AI chatbot's"], ["partner_icon", "&#129302;"],
      ["connecting_text", "The AI chatbot is reading your message and writing a response..."],
      ["suspicion_text", "When reporting your impressions of the response, how much did you suspect that the response you received was actually from another human participant rather than from an AI chatbot?"]],
    human: [["label", "human"], ["responder", "the other participant"], ["Responder", "The other participant"], ["partner_name", "Another Prolific participant"], ["partner_possessive", "another Prolific participant's"], ["partner_icon", "&#128100;"],
      ["connecting_text", "Another participant is reading your message and writing a response..."],
      ["suspicion_text", "When reporting your impressions of the response, how much did you suspect that the response you received was actually from an AI chatbot rather than from another human participant?"]],
  };
  const declared = ["PROLIFIC_PID", "STUDY_ID", "SESSION_ID", "label", "responder", "Responder", "partner_name", "partner_possessive", "partner_icon", "connecting_text", "suspicion_text",
    "__js_desc_words", "__js_desc_keystrokes", "__js_desc_paste_attempts", "__js_desc_typing_ms", "__js_desc_total_ms",
    "__js_wait_ms", "__js_reply_text", "__js_reply_n_words", "__js_chatPartialData1"];
  const elements = [
    ed(declared, false),
    blk(ids.consent),
    branchChoice(qids.consent, 2, [endScreen(redirects.screenout)]),
    branchEmbedded("PROLIFIC_PID", "Empty", "", [blk(ids.pid), ed([["PROLIFIC_PID", "${q://" + qids.prolific_id_typed + "/ChoiceTextEntryValue}"]], true)]),
    blk(ids.instr), blk(ids.describe), blk(ids.emotions),
    // The label is assigned only now, after the participant has described the situation, at random (evenly presented).
    { Type: "BlockRandomizer", FlowID: FL(), SubSet: 1, EvenPresentation: true, Flow: [ed(arms.ai, true), ed(arms.human, true)] },
    branchEmbedded("label", "EqualTo", "ai", [blk(ids.intro_ai)]),
    branchEmbedded("label", "EqualTo", "human", [blk(ids.intro_human)]),
    blk(ids.chat), blk(ids.tech), blk(ids.ratings), blk(ids.feelings), blk(ids.mind), blk(ids.attitudes), blk(ids.suspicion), blk(ids.demo), blk(ids.feedback), blk(ids.debrief),
    endFinal(redirects.final),
  ];
  return { Type: "Root", FlowID: "FL_1", Flow: elements, Properties: { Count: fl } };
}

// ---------------------------------------------------------------------------------------------
async function main(sidArg) {
  let sid = sidArg;
  if (flag("new")) {
    const r = await api("POST", "survey-definitions", { SurveyName: "yin2024-scratch-" + Date.now(), Language: "EN", ProjectCategory: "CORE" });
    sid = r.result.SurveyID; console.log("Created scratch survey", sid);
  }
  if (!sid) { console.error("No survey id: put it in qualtrics/surveys.json, or pass --survey SV_... or --new"); process.exit(1); }
  console.log(`\n=== Building the study into ${sid} ===`);

  const def = (await api("GET", `survey-definitions/${sid}`)).result;
  // keep an already-set encrypted chat key across rebuilds (only from a question we built ourselves)
  let keptKey = null;
  for (const q of Object.values(def.Questions || {})) {
    if (/^label_intro_/.test(q.DataExportTag || "") && q.QuestionJS) {
      const m = q.QuestionJS.match(/apiKeyEncrypted:\s*"([^"]+)"/);
      if (m && m[1] !== cfg.KEY_PLACEHOLDER) keptKey = m[1];
    }
  }
  // keep the Prolific redirects (completion at the end; screen-out for declined consent) across rebuilds, but never
  // ones from the original template (only ones set by link-prolific.js, recognised by our own "Describe the situation" block)
  const kept = { final: null, screenout: null };
  { const fl0 = def.SurveyFlow && def.SurveyFlow.Flow || [];
    const isProlific = (e) => e && e.Type === "EndSurvey" && e.Options && /app\.prolific\.com\/submissions\/complete/.test(e.Options.EOSRedirectURL || "") && Object.values(def.Blocks || {}).some((b) => b.Description === "Describe the situation");
    const last = fl0[fl0.length - 1];
    if (isProlific(last)) kept.final = last.Options.EOSRedirectURL;
    const dec = fl0.find((e) => e.Type === "Branch" && e.Description === "If consent declined");
    if (dec && isProlific(dec.Flow && dec.Flow[0])) kept.screenout = dec.Flow[0].Options.EOSRedirectURL; }
  const backupDir = path.join(ROOT, "private-note", "qualtrics-backup");
  fs.mkdirSync(backupDir, { recursive: true });
  const backup = path.join(backupDir, `${sid}-before-build-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  if (!DRY) fs.writeFileSync(backup, JSON.stringify({ result: def }, null, 1));
  console.log(`Backed up the current definition (${Object.keys(def.Questions || {}).length} questions) to ${path.relative(ROOT, backup)}`);

  // 1. new blocks. The survey's "Default" block must exist, so the first new block reuses it.
  const oldBlocks = Object.entries(def.Blocks || {});
  const defaultBlock = oldBlocks.find(([, b]) => b.Type === "Default");
  const defs = blocks();
  const ids = {}, qids = {}, qidByTag = {};
  for (let i = 0; i < defs.length; i++) {
    if (i === 0 && defaultBlock) { ids[defs[i].key] = defaultBlock[0]; continue; }
    const r = await api("POST", `survey-definitions/${sid}/blocks`, { Type: "Standard", Description: defs[i].name, BlockElements: [] });
    ids[defs[i].key] = r.result.BlockID;
  }
  // 2. delete every old question, and old blocks other than Default / Trash
  for (const [bid, b] of oldBlocks) {
    for (const el of b.BlockElements || []) if (el.QuestionID) { try { await api("DELETE", `survey-definitions/${sid}/questions/${el.QuestionID}`); } catch (e) { if (e.status !== 404) throw e; } }
    if (b.Type !== "Default" && b.Type !== "Trash" && !Object.values(ids).includes(bid)) { try { await api("DELETE", `survey-definitions/${sid}/blocks/${bid}`); } catch (e) { console.warn("  could not delete block", b.Description, e.message.slice(0, 120)); } }
  }
  // 3. new questions
  for (const b of defs) {
    const elements = [];
    for (const item of b.items) {
      if (item === "PAGEBREAK") { elements.push({ Type: "Page Break" }); continue; }
      let q = item;
      // Answerable questions are required (cfg.REQUIRE_ALL), except optional comments. Descriptive pages and timers have nothing to answer, and the hidden
      // chat-history boxes must stay optional or nobody could get past that page.
      if (cfg.REQUIRE_ALL && ["MC", "TE", "Matrix"].includes(q.QuestionType) && !/^chathistory/.test(q.DataExportTag) && q.DataExportTag !== "comments") {
        q = { ...q, Validation: { Settings: { ...((q.Validation && q.Validation.Settings) || {}), ForceResponse: "ON", ForceResponseType: "ON" } } };
      }
      if (q.QuestionJS) {
        q = { ...q, QuestionJS: q.QuestionJS.split("%%ENCRYPTED_KEY%%").join(keptKey || cfg.KEY_PLACEHOLDER) };
      }
      const r = await api("POST", `survey-definitions/${sid}/questions`, q, { blockId: ids[b.key] });
      qidByTag[q.DataExportTag] = r.result.QuestionID;
      elements.push({ Type: "Question", QuestionID: r.result.QuestionID });
    }
    // set the block's order and page breaks
    await api("PUT", `survey-definitions/${sid}/blocks/${ids[b.key]}`, { Type: ids[b.key] === (defaultBlock && defaultBlock[0]) ? "Default" : "Standard", Description: b.name, BlockElements: elements, Options: { BlockLocking: "false", RandomizeQuestions: "false", BlockVisibility: "Expanded" } });
    process.stdout.write(`  built ${b.name} (${elements.filter((e) => e.QuestionID).length} questions)\n`);
  }
  qids.consent = qidByTag.consent; qids.prolific_id_typed = qidByTag.prolific_id_typed;

  // 4. flow and options
  await api("PUT", `survey-definitions/${sid}/flow`, buildFlow(ids, qids, kept));
  // The options endpoint replaces the whole object, so start from the current options and change only what we need.
  const current = (await api("GET", `survey-definitions/${sid}`)).result.SurveyOptions;
  await api("PUT", `survey-definitions/${sid}/options`, {
    ...current, BackButton: "false", SaveAndContinue: "true", ProgressBarDisplay: "None", SurveyTitle: "Research study",
    SurveyTermination: "DisplayMessage", EOSRedirectURL: "", BallotBoxStuffingPrevention: "true", PartialData: "+1 week",
  });
  // On an ACTIVE survey, respondents are served the last PUBLISHED version, so publish what we just built.
  // (On an inactive survey this is skipped: activating it in Qualtrics publishes the current definition.)
  const pre = (await api("GET", `survey-definitions/${sid}`)).result;
  if (pre.SurveyStatus === "Active") {
    await api("POST", `survey-definitions/${sid}/versions`, { Description: "Rebuilt by qualtrics/build-survey.js", Published: true });
    console.log("Survey is active: published a new version.");
  }
  const after = pre;
  console.log(`\nDone (${calls} API calls). Survey ${sid}: ${Object.keys(after.Questions).length} questions, ${Object.keys(after.Blocks).length} blocks, status ${after.SurveyStatus}.`);
  console.log(keptKey ? "Kept the encrypted chat key already in the survey." : "Chat key NOT set yet: run  node qualtrics/set-chat-key.js --survey " + sid);
  console.log(kept.final ? "Kept the Prolific completion redirect." : "No Prolific completion redirect yet: run  node qualtrics/link-prolific.js");
  if (!flag("new") && !DRY) fs.writeFileSync(path.join(ROOT, "qualtrics", "survey-ids.json"), JSON.stringify({ survey: sid, host: HOST, blocks: ids, questions: qidByTag }, null, 1));
  if (flag("new")) console.log("Scratch survey id:", sid, "(delete it when done: node qualtrics/build-survey.js --delete", sid + ")");
}

if (opt("delete")) {
  (async () => { await api("DELETE", `survey-definitions/${opt("delete")}`); console.log("Deleted", opt("delete")); })().catch((e) => { console.error(e.message); process.exit(1); });
} else {
  main(opt("survey") || (!flag("new") && SURVEYS.survey)).catch((e) => { console.error("\nFAILED:", e.message); process.exit(1); });
}
