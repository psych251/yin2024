// Settings shared by the Qualtrics scripts. Change them here, then rebuild (node qualtrics/build-survey.js ...).
module.exports = {
  HOST: "pdx1.qualtrics.com", // the datacenter the API user belongs to (the survey itself is served from stanforduniversity.qualtrics.com)
  SURVEY_HOST: "stanforduniversity.qualtrics.com",
  CONTACT: "stanfordpsych251@gmail.com",
  MINUTES: 7,  // shown to participants; set from the pilot's median

  // The chat. Vegapunk (https://www.vegapunkdoc.dev) calls the model from its server, so the key is stored
  // ENCRYPTED in the survey (qualtrics/set-chat-key.js). The hosted Vegapunk server only accepts keys for
  // api.openai.com and openrouter.ai.
  APP_URL: "https://vegapunk-twoprompts.vercel.app/",
  BASE_URL: "https://api.openai.com/v1/",
  PROVIDER: "OpenAI",
  // GPT-6 Luna. It is a reasoning model: it rejects `max_tokens` and spends hidden reasoning tokens, so NO token cap is
  // sent (a cap of 300 returned an empty reply in testing). It has no dated snapshot id, so write the date range of data
  // collection in the preregistration and the report.
  MODEL: "gpt-6-luna",

  // The original study's prompt asks for [median] words; 57 is the median of its six batch medians.
  REPLY_WORDS: 57,
  SYSTEM: "Write the response as plain text in a single message, with no markdown, headings or lists.",
  MIN_WORDS: 30,

  // Every question that can be answered must be answered (Qualtrics "force response"). NOTE: the course consent text says
  // participants "may decline to answer any or all of the following questions"; forcing answers contradicts it. Set false to go back to optional.
  REQUIRE_ALL: true,

  // Wait before the reply is shown (seconds), the same for both labels.
  WAIT_MIN: 20,
  WAIT_MAX: 25,

  KEY_PLACEHOLDER: "PASTE_ENCRYPTED_KEY_HERE",

  // PHASE 2 (the extension; applied to a COPY of the Phase 1 survey by `apply-phase2-chat.js`, never by the Phase 1 build): a more
  // natural, conversational prompt (same in both label conditions) and a three-exchange chat. Exchange 1 is the description and
  // its reply, as in Phase 1; the participant then sends FOLLOWUP_MESSAGES more messages. The Phase 2 chat page draws the
  // conversation itself (js/chat-frame-phase2.js), with the same WAIT_MIN to WAIT_MAX wait before every reply. The original instruction (the hidden user message) is unchanged; the style change is in the
  // system message, where Phase 1 kept its formatting rule. It must stay free of double quotes and line breaks (it is
  // pasted into a JavaScript string).
  FOLLOWUP_MESSAGES: 2,
  SYSTEM_PHASE2: "Write each response as plain text, with no markdown, headings or lists. This is an ongoing chat. It is very important that your messages sound as much as possible like a real person typing in an everyday chat: use plain everyday words, a warm and casual tone, natural rhythm and contractions, and avoid stiff or formal phrasing, headings, lists and long summaries. Build on what the person has shared so far, including anything they add in later messages.",
  // Marker on the chat page while the first reply is awaited (the total wait is still WAIT_MIN to WAIT_MAX, as in Phase 1): for the
  // first PAIR_SECONDS it reads PAIR_HUMAN (human label) or PAIR_AI (AI label) with animated dots, then the usual
  // "is reading your message and writing a response..." text takes over.
  PAIR_HUMAN: "Pairing you with another participant now",
  PAIR_AI: "Loading the chatbot",
  PAIR_SECONDS: 10,
  // Shown above the chat, the same for both labels.
  INSTRUCTION_PHASE2: "You can now chat for a few turns about the situation you described. Type a message below and press Send to continue the conversation.",

  subs() {
    return { MIN_WORDS: this.MIN_WORDS, REPLY_WORDS: this.REPLY_WORDS, SYSTEM: this.SYSTEM, MODEL: this.MODEL, BASE_URL: this.BASE_URL,
      SYSTEM_PHASE2: this.SYSTEM_PHASE2, FOLLOWUP_MESSAGES: this.FOLLOWUP_MESSAGES,
      APP_URL: this.APP_URL, WAIT_MIN: this.WAIT_MIN, WAIT_MAX: this.WAIT_MAX,
      ENCRYPTED_KEY: "%%ENCRYPTED_KEY%%" };
  },
};
