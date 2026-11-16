// Free-response box: copy, cut, paste, drag-and-drop and the right-click menu are disabled, so what is entered is typed.
Qualtrics.SurveyEngine.addOnReady(function () {
	var boxes = this.getQuestionContainer().querySelectorAll("textarea, input[type=text]");
	var block = function (e) { e.preventDefault(); };
	for (var i = 0; i < boxes.length; i++) {
		["paste", "copy", "cut", "drop", "contextmenu"].forEach(function (ev) { boxes[i].addEventListener(ev, block); });
	}
});
