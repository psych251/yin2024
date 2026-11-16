// Chat page: the Vegapunk chat in an iframe, plus the participant's own message above it.
// The reply is revealed after a short, label-independent wait so that "another participant is
// writing a response" is not contradicted by an instant answer. Same wait in both conditions.
Qualtrics.SurveyEngine.addOnload(function () {

	let self = this;
	let chatParamsJson = localStorage.getItem('chatParams');
	let chatParams = JSON.parse(chatParamsJson);

	const frame = document.getElementById("chatframe");
	const status = document.getElementById("chat-status");
	const you = document.getElementById("you-text");
	if (you) you.textContent = localStorage.getItem("description") || "";

	// wait before showing the reply (%%WAIT_MIN%% to %%WAIT_MAX%% seconds), identical for both labels
	const wait = (%%WAIT_MIN%% + Math.random() * (%%WAIT_MAX%% - %%WAIT_MIN%%)) * 1000;
	Qualtrics.SurveyEngine.setJSEmbeddedData("wait_ms", String(Math.round(wait)));
	let revealed = false, chatDone = false;
	frame.style.visibility = "hidden";
	const finish = () => { if (revealed && chatDone) { self.enableNextButton(); self.showNextButton(); } };
	setTimeout(function () {
		revealed = true;
		frame.style.visibility = "visible";
		if (status) status.style.display = "none";
		finish();
	}, wait);

	frame.src = chatParams.appURL_;

	// styling
	self.disableNextButton();
	self.hideNextButton();
	const skinInner = document.querySelectorAll(".SkinInner")[0];
	if (skinInner) skinInner.style.paddingTop = "5px";

	// ========== WARNING: DO NOT MODIFY ANYTHING BELOW UNNECESSARILY =====================
	const messageEventListener = (event) => {

		if (event.origin !== chatParams.appURL_) return;

		let appData = JSON.parse(event.data);
		let nextSection = false;

		if (appData.requestData) {  // app is requesting chatParams: { requestData: true }
			const iframe = document.querySelector("iframe");
			iframe.contentWindow.postMessage(chatParamsJson, '*');
			return;
		} else if (appData.constructor === Array) {  // app sent chat history and other data: ["", "", ""]

			localStorage.setItem("appData", JSON.stringify(appData));
			const appDataObj = JSON.parse(appData.join(""));
			nextSection = appDataObj.nextSection;

			// save partial data as embedded data
			try {
				Qualtrics.SurveyEngine.setJSEmbeddedData("chatPartialData1", JSON.stringify(appData));
			} catch (error) {
				console.error("qualtrics: error saving embedded data chatPartialData1");
			}

			if (nextSection) {
				// keep the reply itself in the data, for the ratings page and the export
				try {
					const msgs = appDataObj.messages || [];
					const last = msgs.filter(function (m) { return m.role === "assistant" && m.content; }).pop();
					if (last) {
						Qualtrics.SurveyEngine.setJSEmbeddedData("reply_text", last.content);
						Qualtrics.SurveyEngine.setJSEmbeddedData("reply_n_words", String((last.content.trim().match(/\S+/g) || []).length));
					}
				} catch (e) {}
				chatDone = true;
				finish();
				window.removeEventListener('message', messageEventListener);
				localStorage.removeItem("chatParams");
			}
		}
	}

	window.messageEventListener = messageEventListener;
	window.addEventListener('message', messageEventListener);

});


Qualtrics.SurveyEngine.addOnUnload(function () {
	if (window.messageEventListener) {
		window.removeEventListener('message', window.messageEventListener);
		window.messageEventListener = null;
	}
});
