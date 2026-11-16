# Study design: mapping to Yin, Jia & Wakslak (2024)

The study runs as **one Qualtrics survey** (`SV_d0Cu80obbYNC9Vk`, in `qualtrics/surveys.json`), reached from one Prolific study. Every
reply is written live by a language model; the label (AI vs. human) is the manipulation, **assigned at random inside the survey**
by a Qualtrics randomizer set to "evenly present" (approximately balanced, not exact). This replaces the earlier two-session
jsPsych + Firebase design (see "Superseded" at the end). (A two-survey, two-study version was tried and dropped because it
could not randomise.)

| Original | This replication |
|---|---|
| Part 1: describe a complex situation by audio; rate 6 emotions | Same page order, but typed in a text box (min. 30 words, no paste), same 6 emotions |
| Part 2: another participant writes a response (or Bing Chat does) | **Dropped.** The model replies live, in a chat, with the original prompt (57-word target) |
| Part 3 (a day later): response labelled AI or human; ratings, moderators, suspicion | **Same sitting.** The label is announced first ("a live chat with another Prolific participant" / "with an AI chatbot"); the reply appears after a short wait; then the ratings and the rest |

## How a participant moves through it
1. Consent (the course-wide text, unchanged, first page; every question is required (`REQUIRE_ALL` in `config.js`), which conflicts with the consent line about declining questions; declining is a **screen-out**: counted as one in Qualtrics and sent to Prolific with the study's screen-out code), Prolific ID (asked only if Prolific did not supply it in the URL). Any device may be used.
2. Instructions, **description** (typed, paste blocked, at least 30 words), **six emotions**.
3. **Label assigned at random** by the Qualtrics randomizer (evenly presented), *after* the description and the six emotions. It is saved as `label` and shown to the participant on the announcement page and in the chat header.
4. Label intro page, then the **chat page**: the participant's message, the partner's name and icon (👤 Another Prolific participant / 🤖 AI chatbot), a status line, and the reply. The reply is revealed after a wait of 20 to 25 s, the same for both labels (`WAIT_MIN`/`WAIT_MAX` in `qualtrics/config.js`). One reply only: the chat ends after the first response.
5. Ratings of the response (feeling heard 6 items, accuracy 2, responder understood 2, connection 3), loneliness and emotions, mind perception (18), familiarity / use / attitude toward three chatbots, suspicion, demographics, feedback, debrief.

The chat is **Vegapunk** (https://www.vegapunkdoc.dev), embedded in the survey. It calls the model from its own server, so the
API key is stored in the survey only in **encrypted** form. Model: `gpt-6-luna` (GPT-6 Luna) through the OpenAI API. It is a reasoning model: no token cap is sent (it rejects `max_tokens`, and a small cap returned an empty reply), and it has no dated snapshot id, so record the collection dates. The prompt is the original's, sent as one hidden
user message with the participant's description in quotes; a one-line system message asks for plain text.

## The label announcement (new text, replaces the original's "earlier study" wording)
- AI: "Next, you will have a live chat with an AI chatbot. What you just wrote will be sent to the chatbot, and we will ask the chatbot to respond to what you said."
- Human: "Next, you will have a live chat with another participant on Prolific who is taking part in this study right now. What you just wrote will be sent to the participant, and we will ask the participant to respond to what you said."

The human-label arm is deceptive (the reply is the model's). The debrief says so. Make sure your ethics approval covers a live-chat
deception and sending participants' text to an AI provider.

## Files (all under `qualtrics/`)
| File | What it does |
|---|---|
| `surveys.json` | The survey id and the Prolific study whose codes are used. IDs only, no secrets. |
| `config.js` | Settings: Qualtrics host, model, base URL, reply words, wait, minutes shown, contact email. Edit, then rebuild. |
| `build-survey.js` | Rebuilds the whole survey from the code (questions, blocks, flow, options). **Replaces** what is in the survey and saves the old definition to `private-note/qualtrics-backup/` first. Keeps the chat key and the Prolific redirects; publishes a new version if the survey is already active. `--new` builds a scratch survey for testing. |
| `set-chat-key.js` | Encrypts the key from `.env` (`openai_api_key`) through the Vegapunk server and writes the ciphertext into the survey. `--test` runs one real chat call. |
| `link-prolific.js` | Reads the Prolific study's completion codes (read only) and sets the survey's redirects: the final end to the COMPLETED code, declined consent to the SCREENED_OUT code (and counted as a screen-out). |
| `setup-prolific-drafts.js` | Fills in the **draft** Prolific study (description, link, price, places, time, US + English). Dry run by default, `--apply` writes. Never publishes. |
| `export-data.js` | Exports the survey to `data/raw/<id>/responses.csv` (numeric, no identifiers, no free text; includes `label` and `declined_consent`), `identifiers.csv` and `data/private/qualtrics-<id>-text.csv` (both gitignored). |
| `js/*.js` | The JavaScript attached to questions (description box, chat setup, chat frame, hidden chat-history boxes, ratings page). |

## Running it
1. **Once:** `node qualtrics/build-survey.js`, then `node qualtrics/set-chat-key.js --test`.
2. In Qualtrics, preview the survey several times and check that both label pages, partner names and chat replies appear (Qualtrics' "evenly present" tends to alternate; there is no URL switch to force a label). Preview responses are dropped by the export script.
3. `node qualtrics/setup-prolific-drafts.js` (dry run), then `--apply`, to fill in the draft Prolific study.
4. `node qualtrics/link-prolific.js`, then **Publish** the survey in Qualtrics (activating is yours to click).
5. Preview the Prolific study, then publish it.
6. Export: `node qualtrics/export-data.js --id yin2024-label-pilot-b`, then render the report. `experiment_id` at the top of the report must equal that `--id`.
7. Use a new `--id` (and a fresh export, `--since <date>`) for the real run.

## Security notes
- The Vegapunk app used here is a third party's deployment (`vegapunk-twoprompts.vercel.app`). Your raw key is sent to it **once** to be encrypted; the survey holds the ciphertext. Anyone who can open the survey can read the ciphertext and ask that server to chat with it, spending your credit. Use a dedicated key with a spending limit and revoke it afterwards. For a cleaner setup, deploy your own copy of the MIT-licensed vegapunk-app (github.com/hauselin/vegapunk-app) so the key never leaves your accounts.
- The same server sees every participant's description. That deployment also supports an optional "transform response" step that rewrites replies with a second model call; it is switched off explicitly (`transformResponse.mode: 0`) in `qualtrics/js/chat-setup.js`.
- `.env` holds `qualtrics_api_key` and `openai_api_key`. It is gitignored. Never paste either into the report or the survey.

## Superseded: the jsPsych + Firebase version
`experiment.js`, `src/`, `firebase/`, `scripts/export.js`, `scripts/generate-replies.js`, `tests/` and the GitHub Pages site are the earlier two-session
version (describe in Session 1, reply pre-generated by a script, rate in Session 2). They are left in place, working, and are not used for data
collection any more. `npm test` still tests that old pipeline.
