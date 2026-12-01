// PHASE 2 chat page, used only by `apply-phase2-chat.js` (the Phase 1 survey keeps chat-frame.js).
//
// The conversation is drawn by THIS page, not by the Vegapunk chat window, for two reasons:
//  1. every reply must wait the same time (%%WAIT_MIN%% to %%WAIT_MAX%% seconds, counted from when the participant sends
//     the message), so that a human-label reply never arrives instantly; the chat window shows a reply the moment it arrives;
//  2. the whole conversation stays on the page (the chat window scrolls, which hid earlier replies and locked its input
//     until the participant scrolled down).
// Vegapunk is used only to get the model's reply: for each turn a hidden iframe is given the whole conversation so far
// (the system prompt, the original hidden instruction, then every message) and answers it, exactly as it answered the single
// reply in Phase 1. The last turn's history is saved in the same format as before, so the chat-history questions, the
// ratings page and the export work unchanged. Same wait for both labels.
Qualtrics.SurveyEngine.addOnload(function () {

	const self = this;
	const FOLLOWUPS = %%FOLLOWUP_MESSAGES%%;       // messages the participant sends after the first reply
	const TOTAL_REPLIES = FOLLOWUPS + 1;
	const base = JSON.parse(localStorage.getItem("chatParams"));
	const sys = base.initialMessages[0], prompt = base.initialMessages[1];

	const log = document.getElementById("chat-log");
	const status = document.getElementById("chat-status");
	const you = document.getElementById("you-text");
	const row = document.getElementById("chat-input-row");
	const input = document.getElementById("chat-input");
	const sendBtn = document.getElementById("chat-send");
	if (you) you.textContent = localStorage.getItem("description") || "";
	const baseStatus = status ? status.textContent : "";
	const partnerIsHuman = /participant/i.test(baseStatus);

	self.disableNextButton();
	self.hideNextButton();
	const skinInner = document.querySelectorAll(".SkinInner")[0];
	if (skinInner) skinInner.style.paddingTop = "5px";

	const waitFor = () => (%%WAIT_MIN%% + Math.random() * (%%WAIT_MAX%% - %%WAIT_MIN%%)) * 1000;
	const convo = [];            // what has been said after the participant's description: {role, content, createdAt}
	let replies = 0, lastAppData = null, pairingTimer = null, pairingDone = null;
	const listeners = [], frames = [];

	function setStatus(t) { if (!status) return; status.style.display = t ? "" : "none"; status.textContent = t || ""; }
	// Typing indicator: three bouncing dots in a grey bubble on the partner's side, shown for the whole wait of every reply.
	let typingEl = null;
	function showTyping() {
		if (typingEl) return;
		if (!document.getElementById("typing-css")) {
			const st = document.createElement("style"); st.id = "typing-css";
			st.textContent = "@keyframes typingbounce{0%,60%,100%{transform:translateY(0);opacity:.4}30%{transform:translateY(-4px);opacity:1}}" +
				"#typing-bubble span{display:inline-block;width:8px;height:8px;margin:0 2px;border-radius:50%;background:#8e8e93;animation:typingbounce 1.2s infinite}" +
				"#typing-bubble span:nth-child(2){animation-delay:.2s}#typing-bubble span:nth-child(3){animation-delay:.4s}";
			document.head.appendChild(st);
		}
		typingEl = document.createElement("div");
		typingEl.style.cssText = "margin:8px 15% 8px 0";
		const who = "${e://Field/partner_name}" || "The other participant";
		typingEl.innerHTML = "<div id=\"typing-bubble\" style=\"padding:12px 16px;border-radius:18px;background:#e9e9eb;display:inline-block\"><span></span><span></span><span></span></div>" +
			"<div style=\"font-size:12px;color:#8e8e93;margin:3px 0 0 6px\">" + who + " is typing...</div>";
		log.appendChild(typingEl);
		typingEl.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}
	function hideTyping() { if (typingEl) { typingEl.remove(); typingEl = null; } }
	function bubble(role, text) {
		const d = document.createElement("div");
		const mine = role === "user";
		d.style.cssText = "margin:8px 0;padding:10px 14px;border-radius:14px;white-space:pre-wrap;" +
			(mine ? "background:#1e293b;color:#fff;margin-left:15%" : "background:#fff;color:#000;border:1px solid #ddd;margin-right:15%");
		if (!mine) {   // name tag above every reply, so the label (AI chatbot or another participant) stays visible next to the text
			const tag = document.createElement("div");
			tag.style.cssText = "font-size:12px;color:#666;margin-bottom:3px";
			tag.innerHTML = "${e://Field/partner_icon} <b>${e://Field/partner_name}</b>";
			d.appendChild(tag);
		}
		const body = document.createElement("div");
		body.textContent = text;
		d.appendChild(body);
		log.appendChild(d);
		d.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}

	// Pairing / loading marker while the FIRST reply is awaited: PAIR_SECONDS of "pairing ..." (human label) or "loading the
	// chatbot ..." (AI label) with animated dots, then the usual "is reading your message" text. The total wait is unchanged.
	function startPairingMarker() {
		const text = partnerIsHuman ? %%PAIR_HUMAN_JSON%% : %%PAIR_AI_JSON%%;
		let n = 0;
		setStatus(text);
		const timer = setInterval(function () { n = (n + 1) % 4; setStatus(text + ".".repeat(n)); }, 400);
		pairingTimer = setTimeout(function () { clearInterval(timer); setStatus(""); showTyping(); }, %%PAIR_SECONDS%% * 1000);
		pairingDone = function () { clearInterval(timer); clearTimeout(pairingTimer); };
	}

	// Ask Vegapunk for the next reply to the conversation so far, through a hidden iframe. Resolves with the reply and the
	// history in the chunked format the chat-history questions read.
	function ask(messages) {
		return new Promise(function (resolve, reject) {
			const params = JSON.parse(JSON.stringify(base));
			params.initialMessages = messages;
			params.study.maxUserMessages = 0;
			params.study.allowStopAfterNUserMessages = 0;
			params.appearance.showInputElement = false;
			const f = document.createElement("iframe");
			f.setAttribute("aria-hidden", "true");
			f.tabIndex = -1;
			f.style.cssText = "position:absolute;left:-9999px;top:0;width:600px;height:400px;border:0;visibility:hidden";
			f.src = base.appURL_;
			document.body.appendChild(f);
			frames.push(f);
			let settled = false;
			const done = function (fn, v) {
				if (settled) return; settled = true;
				window.removeEventListener("message", h); clearTimeout(to);
				const i = listeners.indexOf(h); if (i >= 0) listeners.splice(i, 1);
				setTimeout(function () { f.remove(); }, 500);
				fn(v);
			};
			const h = function (event) {
				if (event.origin !== base.appURL_ || event.source !== f.contentWindow) return;
				let a; try { a = JSON.parse(event.data); } catch (e) { return; }
				if (a.requestData) { f.contentWindow.postMessage(JSON.stringify(params), "*"); return; }
				if (a.constructor === Array) {
					let o; try { o = JSON.parse(a.join("")); } catch (e) { return; }
					const m = o.messages || [];
					if (m.length > messages.length && m[m.length - 1].role === "assistant" && m[m.length - 1].content) {
						done(resolve, { text: m[m.length - 1].content, appData: a });
					}
				}
			};
			const to = setTimeout(function () { done(reject, new Error("timeout")); }, 90000);
			listeners.push(h);
			window.addEventListener("message", h);
		});
	}

	// One turn: ask for the reply now, but show it only when the wait (counted from t0) is over. A failed request is retried
	// quietly (twice for the first reply, once otherwise); if it still fails the participant gets their message back to resend.
	// Reply length varies from turn to turn: each reply gets its own word target, drawn from three bands (short, medium, long), never the
	// same band twice in a row. The target is added to the last message the model sees, not to what the participant sees.
	// Persona pipeline (variant E of the chat-tuning prototype): a persona card is invented from the description, each reply is told one move and a word target.
	const usePersona = true;
	let lastBand = -1, turnTarget = 40, persona = "";
	const PERSONA_SYS = "You invent a realistic ordinary person for an online chat. You will be given a situation that someone wrote about their own life. Invent one person, different from the writer, who has been through something related but not identical, so that they can relate. The persona's experience must be clearly different from the writer's: a different kind of event, a different part of life and a different time, and it must not reuse any specific thing the writer mentioned (their job, deadline, event, people, place or object). It should share only the underlying feeling, for example feeling stretched, torn between two things, or unsure what to choose. Write a short persona card in plain text, under 130 words, with: a first name, an age, what they do (a job or what they study), one specific related experience from the past with concrete details (when it was, what they chose, what happened, how they felt, including one mixed feeling or small regret), two or three other everyday facts they could mention if asked (for example where they live, what they studied, a hobby), and how they text (casual, mostly lowercase, one small quirk). Keep it ordinary and believable, with no dramatic or extreme events. Output only the card.";
	// Step 1 of the pipeline: a persona card invented from the participant's description (one hidden call, same for both labels).
	function makePersona() {
		const desc = localStorage.getItem("description") || "";
		const msgs = [Object.assign({}, sys, { content: PERSONA_SYS }), Object.assign({}, prompt, { role: "user", content: "Today is " + new Date().toDateString() + ". The situation the person wrote: " + desc })];
		return Promise.race([ask(msgs).then(function (r) { return r.text; }), new Promise(function (_, rej) { setTimeout(function () { rej(new Error("persona timeout")); }, 45000); })])
			.catch(function () { return ""; });
	}
	function personaSys() { return persona ? Object.assign({}, sys, { content: sys.content + " Today is " + new Date().toDateString() + ". If it fits naturally you may mention something genuinely coming up, like a holiday, a break or a weekend, but only if it is true for that date. Your own past experience must stay different from theirs: never reuse their specific job, task, deadline, event or people. PERSONA CARD (you are this person; never mention the card): " + persona }) : sys; }
	// Each reply in variant E is told ONE conversational move, never the same one twice in a row, and a personal story at most once, so the
	// replies do not all follow reaction + story + question.
	const MOVES = {
		relate: "Mention briefly something from your own life that is similar, in a sentence or two, with no lesson and no advice. No question.",
		reframe: "Point to something good or coming up soon, like a break, a weekend or the deadline ending, and say it helps you keep going. No question.",
		cheer: "Give short, warm encouragement, like good luck or i believe you can do it. No advice, no steps and no question.",
		react: "Give your quick, honest reaction to what they just said, like that sounds not bad, at least you know where to start. No plan, no advice and no question.",
		banter: "Make a relatable, slightly funny remark about it, then one short real comment. No question.",
		free: "No particular move this time. Just reply short and casual to what they just said, the way a friend would, and keep it relevant to what they actually said. No question unless it comes up naturally.",
		ask: "React in a few words, then ask one short, specific question about a detail they gave."
	};
	let lastMove = "", usedRelate = false;
	function pickMove() {
		if (Math.random() < 0.45) return "free";   // no particular move: just a short, casual, relevant reply
		const pool = Object.keys(MOVES).filter(function (k) { return k !== lastMove && !(k === "relate" && usedRelate); });
		const k = pool[Math.floor(Math.random() * pool.length)];
		lastMove = k; if (k === "relate") usedRelate = true;
		return k;
	}
	function turnNote() {
		const lastUser = convo.length ? convo[convo.length - 1].content : "";
		let n = " (Write about " + turnTarget + " words this time, in whatever way feels natural.";
		if (usePersona) n += " For this reply: " + MOVES[pickMove()] + " Do not repeat any story or detail you already told.";
		if (usePersona && lastUser.indexOf("?") >= 0) n += " They asked you something, so answer it directly in your own words first, from your persona, with your honest view, and then you may follow the move above.";
		return n + ")";
	}
	function pickTarget() {
		const bands = [[20, 32], [36, 52], [56, 80]], weights = [0.45, 0.35, 0.2];
		let b; do { const r = Math.random(); b = r < weights[0] ? 0 : (r < weights[0] + weights[1] ? 1 : 2); } while (b === lastBand);
		lastBand = b;
		turnTarget = Math.round(bands[b][0] + Math.random() * (bands[b][1] - bands[b][0]));
	}
	function takeTurn(t0, wait, tries) {
		tries = tries || 0;
		// No timestamps are sent: the chat app orders its history by createdAt, and earlier timestamps would put these messages
		// BEFORE the system prompt, so the model would answer the original description again instead of the latest message.
		const messages = [personaSys(), prompt].concat(convo.map(function (m) { return { role: m.role, content: m.content }; }));
		const li = messages.length - 1;
		messages[li] = { role: messages[li].role, content: messages[li].content + turnNote() };
		ask(messages).then(function (r) {
			setTimeout(function () { showReply(r); }, Math.max(0, t0 + wait - Date.now()));
		}, function () {
			if (tries < (convo.length === 0 ? 2 : 1)) { takeTurn(t0, wait, tries + 1); return; }
			if (pairingDone) pairingDone();
			hideTyping();
			const last = convo.pop();
			if (last && log.lastChild) log.removeChild(log.lastChild);
			setStatus("Something went wrong. Please send your message again.");
			if (last) input.value = last.content;
			enableInput();
		});
	}

	function showReply(r) {
		if (pairingDone) { pairingDone(); pairingDone = null; }
		replies += 1;
		hideTyping();
		bubble("assistant", r.text);
		convo.push({ role: "assistant", content: r.text, createdAt: new Date().toISOString() });
		lastAppData = r.appData;
		setStatus("");
		if (replies >= TOTAL_REPLIES) return finish(r.text);
		enableInput();
	}

	function enableInput() {
		row.style.display = "";
		input.disabled = false; sendBtn.disabled = false;
		input.focus({ preventScroll: true });
		row.scrollIntoView({ block: "nearest", behavior: "smooth" });
	}

	function finish(lastText) {
		row.style.display = "none";
		try {
			localStorage.setItem("appData", JSON.stringify(lastAppData));
			Qualtrics.SurveyEngine.setJSEmbeddedData("chatPartialData1", JSON.stringify(lastAppData));
		} catch (e) { console.error("qualtrics: error saving the chat history"); }
		try {
			Qualtrics.SurveyEngine.setJSEmbeddedData("reply_text", lastText);
			Qualtrics.SurveyEngine.setJSEmbeddedData("reply_n_words", String((lastText.trim().match(/\S+/g) || []).length));
		} catch (e) {}
		self.enableNextButton();
		self.showNextButton();
	}

	function send() {
		const text = input.value.trim();
		if (!text || input.disabled) return;
		input.disabled = true; sendBtn.disabled = true;
		input.value = "";
		const now = new Date().toISOString();
		convo.push({ role: "user", content: text, createdAt: now });
		bubble("user", text);
		setStatus("");                            // the typing indicator below replaces the "is reading your message" line
		setTimeout(showTyping, 600);
		pickTarget();
		takeTurn(Date.now(), waitFor());          // the same wait as for the first reply, from this moment
	}

	// No pasting, as on the description page and in Phase 1's chat.
	["paste", "drop"].forEach(function (ev) { input.addEventListener(ev, function (e) { e.preventDefault(); }); });
	input.addEventListener("keydown", function (e) { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } });
	sendBtn.addEventListener("click", send);

	// First reply: same wait as every other reply, counted from the page load, with the pairing / loading marker.
	const t0 = Date.now(), w = waitFor();
	Qualtrics.SurveyEngine.setJSEmbeddedData("wait_ms", String(Math.round(w)));
	startPairingMarker();
	pickTarget();
	(usePersona ? makePersona() : Promise.resolve("")).then(function (p) { persona = p; try { Qualtrics.SurveyEngine.setJSEmbeddedData("persona", persona); } catch (e) {} takeTurn(t0, w); });

	window.__phase2Cleanup = function () {
		listeners.forEach(function (h) { window.removeEventListener("message", h); });
		frames.forEach(function (f) { f.remove(); });
	};
});

Qualtrics.SurveyEngine.addOnUnload(function () {
	if (window.__phase2Cleanup) { window.__phase2Cleanup(); window.__phase2Cleanup = null; }
});
