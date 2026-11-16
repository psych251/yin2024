// Chat setup (Vegapunk). Runs on the label-intro page; the chat page reads what it stores.
// The participant's description is read from localStorage (saved on the description page) rather than
// piped into this script, so quotes or line breaks in it cannot break the JavaScript.
Qualtrics.SurveyEngine.addOnReady(function () {

	// whether to hide the textboxes that save the chat history (set to false to debug)
	const hideTextbox = true;

	const description = (localStorage.getItem("description") || "").trim();

	// The original study's prompt (Yin, Jia & Wakslak, 2024, Methods "Procedure"), 57-word target.
	const promptUser = "A person you otherwise don't know described the following complex situation they have been dealing with. " +
		"Please respond to what they said in a way that makes them feel understood. " +
		"Keep your response to %%REPLY_WORDS%% words. \"" + description + "\"";
	// Formatting only; says nothing about who the responder is.
	const promptSystem = "%%SYSTEM%%";

	// chat parameters (Vegapunk: https://www.vegapunkdoc.dev)
	let chatParams = {
		model: {
			name: "%%MODEL%%",
			baseURL: "%%BASE_URL%%",
			apiKeyEncrypted: "%%ENCRYPTED_KEY%%"   // written by qualtrics/set-chat-key.js
			// no options: GPT-6 Luna rejects max_tokens and uses hidden reasoning tokens, so nothing caps the reply length
		},
		// one reply only: no further user messages, so the chat ends after the first response
		study: {
			allowStopAfterNUserMessages: 0, maxUserMessages: 0,
			// this Vegapunk deployment can rewrite replies with a second model call; mode 0 = off, so the reply is exactly what the model wrote
			transformResponse: { prompt: "", mode: 0 }
		},
		// not streamed: the whole reply appears at once, after a typing indicator
		ui: { preventPaste: true, stream: false, assistantMessageOnLoad: true },
		// no avatar inside the chat: the survey page above it shows the partner's name and icon, the same layout for both labels
		appearance: { showBotAvatar: false, showInputElement: false },
		appURL_: "%%APP_URL%%"
	};

	chatParams["initialMessages"] = [
		{ role: "system", content: promptSystem },
		{ role: "user", content: promptUser, hideInitialMessage: true }
	];

	// ========== WARNING: DO NOT MODIFY ANYTHING BELOW UNNECESSARILY =====================
	chatParams.appURL_ = chatParams.appURL_.endsWith("/") ? chatParams.appURL_.slice(0, -1) : chatParams.appURL_;
	localStorage.setItem("chatParams", JSON.stringify(chatParams));
	localStorage.setItem("hideTextbox", JSON.stringify(hideTextbox));
	localStorage.removeItem("appData");

	if (window.messageEventListener) {
		window.removeEventListener('message', window.messageEventListener);
		window.messageEventListener = null;
	}
});
