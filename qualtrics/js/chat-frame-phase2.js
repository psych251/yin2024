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
	function bubble(role, text) {
		const d = document.createElement("div");
		const mine = role === "user";
		d.style.cssText = "margin:8px 0;padding:10px 14px;border-radius:14px;white-space:pre-wrap;" +
			(mine ? "background:#1e293b;color:#fff;margin-left:15%" : "background:#fff;color:#000;border:1px solid #ddd;margin-right:15%");
		d.textContent = text;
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
		pairingTimer = setTimeout(function () { clearInterval(timer); setStatus(baseStatus); }, %%PAIR_SECONDS%% * 1000);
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
	function takeTurn(t0, wait, tries) {
		tries = tries || 0;
		// No timestamps are sent: the chat app orders its history by createdAt, and earlier timestamps would put these messages
		// BEFORE the system prompt, so the model would answer the original description again instead of the latest message.
		const messages = [sys, prompt].concat(convo.map(function (m) { return { role: m.role, content: m.content }; }));
		ask(messages).then(function (r) {
			setTimeout(function () { showReply(r); }, Math.max(0, t0 + wait - Date.now()));
		}, function () {
			if (tries < (convo.length === 0 ? 2 : 1)) { takeTurn(t0, wait, tries + 1); return; }
			if (pairingDone) pairingDone();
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
		setStatus(baseStatus);                    // "... is reading your message and writing a response..."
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
	takeTurn(t0, w);

	window.__phase2Cleanup = function () {
		listeners.forEach(function (h) { window.removeEventListener("message", h); });
		frames.forEach(function (f) { f.remove(); });
	};
});

Qualtrics.SurveyEngine.addOnUnload(function () {
	if (window.__phase2Cleanup) { window.__phase2Cleanup(); window.__phase2Cleanup = null; }
});
