// Description page: the text must be typed (paste, drop, cut, copy and the right-click menu are blocked), at least %%MIN_WORDS%% words.
// Saves the text where the chat page can read it, plus effort measures into embedded data.
Qualtrics.SurveyEngine.addOnReady(function () {
	var self = this, MIN = %%MIN_WORDS%%;
	var box = self.getQuestionContainer().querySelector("textarea");
	if (!box) return;
	var hint = document.createElement("div");
	hint.style.cssText = "margin-top:6px;font-size:14px;color:#a4262c;min-height:20px";
	box.parentNode.appendChild(hint);
	var t0 = performance.now(), firstKey = null, keys = 0, pastes = 0;
	var words = function () { return (box.value.trim().match(/\S+/g) || []).length; };
	var refresh = function () {
		var n = words();
		if (n >= MIN) { self.enableNextButton(); hint.textContent = ""; }
		else { self.disableNextButton(); hint.textContent = "Please describe your situation in a bit more detail: what happened, and what you think and feel. (" + n + " of at least " + MIN + " words)"; }
	};
	self.disableNextButton();
	box.addEventListener("keydown", function () { keys++; if (firstKey === null) firstKey = performance.now(); });
	var block = function (e) { e.preventDefault(); pastes++; hint.textContent = "Pasting is disabled. Please type your message in your own words."; };
	box.addEventListener("paste", block);
	box.addEventListener("drop", block);
	["cut", "copy", "contextmenu"].forEach(function (ev) { box.addEventListener(ev, function (e) { e.preventDefault(); }); });
	box.addEventListener("input", refresh);
	refresh();
	Qualtrics.SurveyEngine.addOnPageSubmit(function () {
		var text = box.value.trim();
		try { localStorage.setItem("description", text); } catch (e) {}
		Qualtrics.SurveyEngine.setJSEmbeddedData("desc_words", String(words()));
		Qualtrics.SurveyEngine.setJSEmbeddedData("desc_keystrokes", String(keys));
		Qualtrics.SurveyEngine.setJSEmbeddedData("desc_paste_attempts", String(pastes));
		Qualtrics.SurveyEngine.setJSEmbeddedData("desc_typing_ms", firstKey === null ? "" : String(Math.round(performance.now() - firstKey)));
		Qualtrics.SurveyEngine.setJSEmbeddedData("desc_total_ms", String(Math.round(performance.now() - t0)));
	});
});
