/** Textarea formatting helpers that keep the native undo stack where possible. */

function replaceRange(el: HTMLTextAreaElement, start: number, end: number, text: string) {
	el.focus();
	el.setSelectionRange(start, end);
	// execCommand keeps native undo/redo working. It is deprecated but still
	// the only way to do that; fall back to setRangeText when it is refused.
	if (!document.execCommand("insertText", false, text)) {
		el.setRangeText(text, start, end, "end");
		el.dispatchEvent(new Event("input", { bubbles: true }));
	}
}

/** Wraps the selection in `before`/`after`, or unwraps it if already wrapped. */
export function wrapSelection(el: HTMLTextAreaElement, before: string, after = before) {
	const { selectionStart: start, selectionEnd: end, value } = el;
	const selected = value.slice(start, end);

	// Markers just outside the selection: remove them.
	if (value.slice(start - before.length, start) === before && value.slice(end, end + after.length) === after) {
		replaceRange(el, start - before.length, end + after.length, selected);
		el.setSelectionRange(start - before.length, end - before.length);
		return;
	}
	// Markers inside the selection: remove them.
	if (
		selected.length >= before.length + after.length &&
		selected.startsWith(before) &&
		selected.endsWith(after)
	) {
		const inner = selected.slice(before.length, selected.length - after.length);
		replaceRange(el, start, end, inner);
		el.setSelectionRange(start, start + inner.length);
		return;
	}
	replaceRange(el, start, end, before + selected + after);
	el.setSelectionRange(start + before.length, end + before.length);
}

/** `[selection](url)` with `url` selected, ready to be typed over. */
export function insertLink(el: HTMLTextAreaElement) {
	const { selectionStart: start, selectionEnd: end, value } = el;
	const text = value.slice(start, end) || "text";
	replaceRange(el, start, end, `[${text}](url)`);
	const urlStart = start + text.length + 3;
	el.setSelectionRange(urlStart, urlStart + 3);
}

const INDENT = "  ";

/** Indents or outdents every line touched by the selection. */
export function indentLines(el: HTMLTextAreaElement, outdent: boolean) {
	const { selectionStart: start, selectionEnd: end, value } = el;
	const blockStart = value.lastIndexOf("\n", start - 1) + 1;
	const nl = value.indexOf("\n", end > start && value[end - 1] === "\n" ? end - 1 : end);
	const blockEnd = nl === -1 ? value.length : nl;
	const lines = value.slice(blockStart, blockEnd).split("\n");

	let firstDelta = 0;
	let total = 0;
	const out = lines.map((line, i) => {
		let next: string;
		if (outdent) {
			const m = /^( {1,2}|\t)/.exec(line);
			next = m ? line.slice(m[0].length) : line;
		} else {
			next = INDENT + line;
		}
		const delta = next.length - line.length;
		if (i === 0) firstDelta = delta;
		total += delta;
		return next;
	});

	replaceRange(el, blockStart, blockEnd, out.join("\n"));
	el.setSelectionRange(Math.max(blockStart, start + firstDelta), end + total);
}
