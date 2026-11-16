// Ratings page: shows the participant's message and the response again, above the questions
// ("the response above"), read back from what the chat page stored.
Qualtrics.SurveyEngine.addOnReady(function () {
	var you = document.getElementById("ex-you"), bot = document.getElementById("ex-bot");
	var desc = localStorage.getItem("description") || "";
	var reply = "";
	try {
		var appData = JSON.parse(localStorage.getItem("appData") || "[]");
		var msgs = (JSON.parse(appData.join("")).messages) || [];
		var last = msgs.filter(function (m) { return m.role === "assistant" && m.content; }).pop();
		if (last) reply = last.content;
	} catch (e) {}
	if (you) you.textContent = desc;
	if (bot) bot.textContent = reply || "(The response could not be displayed. Please continue with the questions.)";
});
