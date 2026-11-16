// Hidden question that stores one chunk of the chat history (the chat page keeps it in localStorage).
// Replaces the template's script, which looked for CSS classes that newer Qualtrics layouts no longer use:
// this one works on its own question container, hides it, and fills it in a way the survey registers.
Qualtrics.SurveyEngine.addOnReady(function () {
	var idx = %%IDX%%;
	var c = this.getQuestionContainer();
	var input = c.querySelector("input[type='text'], textarea");
	var appData = [];
	try { appData = JSON.parse(localStorage.getItem("appData") || "[]"); } catch (e) {}
	if (input && appData[idx]) {
		var setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set;
		setter.call(input, JSON.stringify(appData[idx]));
		["input", "change", "blur"].forEach(function (ev) { input.dispatchEvent(new Event(ev, { bubbles: true })); });
	}
	c.style.display = "none";
	// the final data are saved now, so clear the partial copy kept while the chat was running
	if (idx === 0) Qualtrics.SurveyEngine.setJSEmbeddedData("chatPartialData1", "");
});
