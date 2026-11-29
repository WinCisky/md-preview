/** Declarative keyboard shortcut list shared by the handler and the help dialog. */

export type ShortcutGroup = "App" | "Editor" | "Export";

export interface Shortcut {
	id: string;
	/** Display form, e.g. "Ctrl+Shift+S" (Ctrl means Cmd on Mac). */
	keys: string;
	label: string;
	group: ShortcutGroup;
}

export const SHORTCUTS: Shortcut[] = [
	{ id: "toggle-sidebar", keys: "Ctrl+B", label: "Toggle sidebar", group: "App" },
	{ id: "save", keys: "Ctrl+S", label: "Save now", group: "App" },
	{ id: "search", keys: "Ctrl+K", label: "Search files", group: "App" },
	{ id: "new-file", keys: "Ctrl+Alt+N", label: "New file", group: "App" },
	{ id: "back", keys: "Alt+ArrowLeft", label: "Previous document", group: "App" },
	{ id: "forward", keys: "Alt+ArrowRight", label: "Next document", group: "App" },
	{ id: "help", keys: "Ctrl+/", label: "Show shortcuts", group: "App" },
	{ id: "close-attachment", keys: "Escape", label: "Close attachment viewer", group: "App" },
	{ id: "italic", keys: "Ctrl+I", label: "Italic", group: "Editor" },
	{ id: "bold", keys: "Ctrl+Shift+B", label: "Bold", group: "Editor" },
	{ id: "code", keys: "Ctrl+E", label: "Inline code", group: "Editor" },
	{ id: "link", keys: "Ctrl+Shift+K", label: "Link", group: "Editor" },
	{ id: "indent", keys: "Tab", label: "Indent lines", group: "Editor" },
	{ id: "outdent", keys: "Shift+Tab", label: "Outdent lines", group: "Editor" },
	{ id: "export-md", keys: "Ctrl+Shift+S", label: "Download .md", group: "Export" },
	{ id: "print", keys: "Ctrl+P", label: "Print / PDF", group: "Export" },
];

const isMac = () => typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);

/** Shows "Ctrl" as "⌘" on Mac and arrows as symbols. */
export function displayKeys(keys: string): string {
	return keys
		.replace(/Ctrl/g, isMac() ? "⌘" : "Ctrl")
		.replace("ArrowLeft", "←")
		.replace("ArrowRight", "→");
}

/** True if the event matches `keys` exactly (Ctrl and Cmd are interchangeable). */
export function matches(event: KeyboardEvent, keys: string): boolean {
	const parts = keys.split("+");
	const key = parts[parts.length - 1];
	const mods = new Set(parts.slice(0, -1));
	if ((event.ctrlKey || event.metaKey) !== mods.has("Ctrl")) return false;
	if (event.altKey !== mods.has("Alt")) return false;
	// Punctuation like "/" needs Shift on many layouts (e.g. Italian, German):
	// for those keys Shift is ignored, the produced character is what counts.
	const punctuation = key.length === 1 && !/[a-z0-9]/i.test(key);
	if (!punctuation && event.shiftKey !== mods.has("Shift")) return false;
	return event.key.length === 1 ? event.key.toLowerCase() === key.toLowerCase() : event.key === key;
}
