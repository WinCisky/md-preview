<script lang="ts">
	import { onMount, tick, untrack } from "svelte";
	import { mode, ModeWatcher } from "mode-watcher";
	import DOMPurify from "dompurify";
	import { renderMarkdown } from "$lib/markdown";
	import { buildAnchorMap, syncedScrollTop, type AnchorMap } from "$lib/scroll-sync";
	import {
		boxWithin,
		editorWordBox,
		findCenterWord,
		locateInSource,
		type Box,
	} from "$lib/scroll-highlight";
	import TreeRenameInput from "$lib/components/tree-rename-input.svelte";
	import DownloadIcon from "@lucide/svelte/icons/download";
	import PaperclipIcon from "@lucide/svelte/icons/paperclip";
	import KeyboardIcon from "@lucide/svelte/icons/keyboard";
	import AttachmentViewer from "$lib/components/attachment-viewer.svelte";
	import ShortcutsDialog from "$lib/components/shortcuts-dialog.svelte";
	import { SHORTCUTS, matches } from "$lib/shortcuts";
	import { indentLines, insertLink, wrapSelection } from "$lib/editor-format";
	import * as Resizable from "$lib/components/ui/resizable/index.js";
	import * as Sidebar from "$lib/components/ui/sidebar/index.js";
	import { SIDEBAR_COOKIE_NAME } from "$lib/components/ui/sidebar/constants.js";
  	import AppSidebar from "$lib/components/app-sidebar.svelte";
	import { Textarea } from "$lib/components/ui/textarea/index.js";
	import { Button } from "$lib/components/ui/button/index.js";
	import { cn } from "$lib/utils";

	import {
		updateContent,
		saveAttachment,
		getAttachment,
		listAttachments,
		adoptAttachments,
		deleteAttachments,
		type FileNode,
	} from "$lib/files-db";
	import { fileTree, type Reveal } from "$lib/file-tree.svelte";
	import {
		MAX_ATTACHMENT_BYTES,
		SANITIZE_CONFIG,
		attachmentMarkdown,
		buildExportZip,
		extractAttachmentIds,
		resolveAttachmentUrls,
		type ResolvedAttachment,
	} from "$lib/attachments";

	// Idle time after which an in-progress edit is written to the active file
	// (IndexedDB).
	const SAVE_DEBOUNCE_MS = 1500;

	let markdownText = $state("");

	// Id of the file the editor is writing into. A local, non-reactive copy of
	// fileTree.activeFileId: it only serves to coordinate the writes to
	// IndexedDB, and has to stay the "old" one while switching to another file.
	let currentFileId: string | null = null;

	// Avoids saving when the text is set programmatically (opening a file)
	// rather than by a real user input.
	let suppressNextSave = false;

	// True once the user has really typed in the editor. The textarea value can
	// also change without them (the browser restoring form state on reload,
	// picked up by bind:value during hydration): that text must not be
	// mistaken for an edit and win over the file being opened.
	let userHasTyped = false;

	// Inline rename of the open file from the editor header (double click).
	let renamingTitle = $state(false);
	let shortcutsOpen = $state(false);

	let saveTimer: ReturnType<typeof setTimeout> | null = null;

	// Attachments saved before an active file existed (nodeId still null): they
	// are hooked up by adoptPendingAttachments as soon as the id is available.
	let pendingAttachmentIds: string[] = [];

	// Save state shown by the dot next to the file name. At startup it is
	// "saved": there is nothing waiting to be written.
	type SaveStatus = "saved" | "pending" | "saving" | "error";
	let saveStatus: SaveStatus = $state("saved");

	// Counter incremented on every user edit. It is captured before starting a
	// write to IndexedDB and compared again when the promise resolves: if a more
	// recent edit arrived in the meantime the result is stale and must not turn
	// the dot back to green.
	let saveGeneration = 0;

	const saveStatusClasses: Record<SaveStatus, string> = {
		saved: "bg-green-500",
		pending: "bg-red-500",
		saving: "bg-amber-500 animate-pulse",
		error: "bg-red-500",
	};
	const saveStatusLabels: Record<SaveStatus, string> = {
		saved: "Saved",
		pending: "Unsaved changes",
		saving: "Saving…",
		error: "Save failed",
	};
	const activeFileName = $derived(fileTree.activeFile?.name ?? "No file");
	let saveStatusClass = $derived(saveStatusClasses[saveStatus]);
	let saveStatusLabel = $derived(saveStatusLabels[saveStatus]);

	// Object URLs of the attachments referenced by the current text, by id.
	// Filled by the $effect below as the blobs are read from IndexedDB.
	let attachmentUrls: Record<string, ResolvedAttachment> = $state({});

	let rawHtml = $derived(renderMarkdown(markdownText));
	let resolvedHtml = $derived(resolveAttachmentUrls(rawHtml, attachmentUrls));
	let htmlContent = $state("");

	let textareaEl: HTMLTextAreaElement | null = $state(null);
	let previewEl: HTMLDivElement | null = $state(null);
	let editorWordEl: HTMLDivElement | null = $state(null);
	let previewWordEl: HTMLDivElement | null = $state(null);

	// Depth of the nested dragenter/dragleave events: without a counter the
	// overlay would disappear every time the cursor passes over a child of the
	// drop target.
	let dragDepth = $state(0);
	let isDraggingFiles = $derived(dragDepth > 0);

	// Below Tailwind's md breakpoint the two panes are stacked vertically
	// instead of side by side: on narrow screens two columns would both be
	// unusable.
	const NARROW_QUERY = "(max-width: 767px)";
	// Initialized synchronously during hydration so the horizontal layout
	// rendered on the server does not flicker on mobile.
	let isNarrow = $state(typeof window !== "undefined" && window.matchMedia(NARROW_QUERY).matches);

	$effect(() => {
		const mediaQuery = window.matchMedia(NARROW_QUERY);
		isNarrow = mediaQuery.matches;
		const onChange = (event: MediaQueryListEvent) => {
			isNarrow = event.matches;
		};
		mediaQuery.addEventListener("change", onChange);
		return () => mediaQuery.removeEventListener("change", onChange);
	});

	/**
	 * Sidebar.Provider already writes the `sidebar_state` cookie on every open
	 * or close from desktop (see its `setOpen`), but nobody reads it back: the
	 * site is static, so the restore has to happen here on the client.
	 *
	 * Desktop only: below the breakpoint the sidebar is a slide-out panel
	 * governed by `openMobile`, which always starts closed; reopening it by
	 * itself on load would cover the editor.
	 */
	function readStoredSidebarOpen(): boolean {
		if (typeof document === "undefined") return true;
		if (window.matchMedia(NARROW_QUERY).matches) return true;
		const stored = document.cookie
			.split("; ")
			.find((entry) => entry.startsWith(`${SIDEBAR_COOKIE_NAME}=`))
			?.slice(SIDEBAR_COOKIE_NAME.length + 1);
		return stored === undefined ? true : stored === "true";
	}

	// Read synchronously during hydration, like isNarrow: reading it from an
	// effect would make the sidebar flash into view before closing again.
	let sidebarOpen = $state(readStoredSidebarOpen());

	// Line-to-position map between the panes (see scroll-sync.ts). Measuring
	// it means a layout pass over the whole document, so it is cached and only
	// rebuilt, lazily on the next scroll, after the text or the sizes change.
	let anchorMap: AnchorMap | null = null;

	function invalidateAnchors() {
		anchorMap = null;
	}

	// The scrollTop we last assigned to each pane. The "scroll" event the
	// browser fires in response must not be synced back, or the two panes
	// would ping-pong forever.
	const programmaticScrollTop = new WeakMap<HTMLElement, number>();

	// Scroll highlight: the word nearest to the center of the preview is
	// highlighted in both panes (see scroll-highlight.ts), so the eye can
	// follow the same spot while the two sides scroll. Its opacity follows the
	// scroll speed (faster is more visible, with a floor so slow scrolling
	// still shows it) and fades out once scrolling stops. Everything goes
	// through inline styles in rAF callbacks, outside of Svelte's reactivity:
	// it changes on every frame.
	const HIGHLIGHT_MIN_OPACITY = 0.4;
	// Speed (px/ms) at which the highlight reaches its full opacity.
	const HIGHLIGHT_FULL_SPEED = 3;
	// Time constant of the fade out, in ms.
	const HIGHLIGHT_FADE_MS = 400;
	// How far the highlight box extends around the word, in px.
	const HIGHLIGHT_PAD_X = 3;
	const HIGHLIGHT_PAD_Y = 1;
	let highlightOpacity = 0;
	let fadeFrame: number | null = null;
	let fadeLastFrame = 0;
	let positionFrame: number | null = null;
	let lastScroll: { el: HTMLElement; top: number; time: number } | null = null;

	function paintOpacity() {
		const value = highlightOpacity < 0.01 ? "0" : highlightOpacity.toFixed(3);
		if (editorWordEl) editorWordEl.style.opacity = value;
		if (previewWordEl) previewWordEl.style.opacity = value;
	}

	function fadeHighlight(now: number) {
		const elapsed = now - fadeLastFrame;
		fadeLastFrame = now;
		highlightOpacity *= Math.exp(-elapsed / HIGHLIGHT_FADE_MS);
		paintOpacity();
		fadeFrame = highlightOpacity < 0.01 ? null : requestAnimationFrame(fadeHighlight);
	}

	function bumpHighlight(source: HTMLElement) {
		const now = performance.now();
		const previous = lastScroll;
		lastScroll = { el: source, top: source.scrollTop, time: now };
		if (!previous || previous.el !== source || now - previous.time > 200) return;
		const distance = Math.abs(source.scrollTop - previous.top);
		if (distance === 0) return;
		const speed = distance / Math.max(1, now - previous.time);
		const target =
			HIGHLIGHT_MIN_OPACITY + (1 - HIGHLIGHT_MIN_OPACITY) * Math.min(1, speed / HIGHLIGHT_FULL_SPEED);
		highlightOpacity = Math.max(highlightOpacity, target);
		paintOpacity();
		if (fadeFrame === null) {
			fadeLastFrame = now;
			fadeFrame = requestAnimationFrame(fadeHighlight);
		}
	}

	function placeBox(el: HTMLElement | null, box: Box | null) {
		if (!el) return;
		if (!box) {
			el.style.visibility = "hidden";
			return;
		}
		el.style.visibility = "visible";
		el.style.transform = `translate(${box.left - HIGHLIGHT_PAD_X}px, ${box.top - HIGHLIGHT_PAD_Y}px)`;
		el.style.width = `${box.width + 2 * HIGHLIGHT_PAD_X}px`;
		el.style.height = `${box.height + 2 * HIGHLIGHT_PAD_Y}px`;
	}

	function positionHighlight() {
		positionFrame = null;
		const textarea = textareaEl;
		const preview = previewEl;
		const previewWrapper = preview?.parentElement;
		if (!textarea || !preview || !previewWrapper || highlightOpacity < 0.01) return;

		const found = findCenterWord(preview);
		placeBox(previewWordEl, found ? boxWithin(found.rect, previewWrapper) : null);
		if (!found) {
			placeBox(editorWordEl, null);
			return;
		}
		anchorMap ??= buildAnchorMap(textarea, preview);
		const source = locateInSource(textarea.value, found);
		placeBox(editorWordEl, source ? editorWordBox(textarea, anchorMap.lineTops, source) : null);

		// What is highlighted, for debugging and tests.
		if (previewWordEl) previewWordEl.dataset.word = found.word;
		if (editorWordEl) {
			editorWordEl.dataset.word = source ? found.word : "";
			editorWordEl.dataset.line = source ? String(source.line) : "";
			editorWordEl.dataset.column = source ? String(source.column) : "";
		}
	}

	// Once per frame at most: both panes fire "scroll" in the same frame (one
	// by the user, the other by the sync).
	function scheduleHighlight() {
		if (positionFrame === null) positionFrame = requestAnimationFrame(positionHighlight);
	}

	// Scrolls `target` so that its center shows what is at the center of
	// `source` (see scroll-sync.ts).
	function syncScroll(source: HTMLElement, target: HTMLElement, sourceIsEditor: boolean) {
		const expected = programmaticScrollTop.get(source);
		if (expected !== undefined) {
			programmaticScrollTop.delete(source);
			if (Math.abs(source.scrollTop - expected) < 1) return;
		}

		bumpHighlight(source);
		if (!textareaEl || !previewEl) return;
		anchorMap ??= buildAnchorMap(textareaEl, previewEl);
		const next = syncedScrollTop(anchorMap, textareaEl, previewEl, sourceIsEditor);
		if (Math.abs(target.scrollTop - next) < 1) return;
		target.scrollTop = next;
		// Read back: the browser rounds/clamps the assigned value.
		programmaticScrollTop.set(target, target.scrollTop);
	}

	$effect(() => {
		const textarea = textareaEl;
		const preview = previewEl;
		if (!textarea || !preview) return;

		const onTextareaScroll = () => {
			syncScroll(textarea, preview, true);
			scheduleHighlight();
		};
		const onPreviewScroll = () => {
			syncScroll(preview, textarea, false);
			scheduleHighlight();
		};

		textarea.addEventListener("scroll", onTextareaScroll, { passive: true });
		preview.addEventListener("scroll", onPreviewScroll, { passive: true });

		// Any size change (pane resize, images loading, wrapping) moves the
		// anchors.
		const resizeObserver = new ResizeObserver(invalidateAnchors);
		resizeObserver.observe(textarea);
		resizeObserver.observe(preview);
		const article = preview.querySelector("article");
		if (article) resizeObserver.observe(article);

		return () => {
			textarea.removeEventListener("scroll", onTextareaScroll);
			preview.removeEventListener("scroll", onPreviewScroll);
			resizeObserver.disconnect();
			if (fadeFrame !== null) cancelAnimationFrame(fadeFrame);
			if (positionFrame !== null) cancelAnimationFrame(positionFrame);
			fadeFrame = null;
			positionFrame = null;
		};
	});

	// Sanitized synchronously: with an async step (the old dynamic import) an
	// older render resolving late could overwrite a newer one. Runs in an
	// effect, i.e. only in the browser and after hydration, so the server
	// markup ({@html ""}) always matches.
	$effect(() => {
		htmlContent = DOMPurify.sanitize(resolvedHtml, SANITIZE_CONFIG);
		invalidateAnchors();
		if (followEnd) {
			followEnd = false;
			tick().then(scrollPreviewToEnd);
		}
	});

	// Set by an edit made at the end of the document (only whitespace after
	// the caret): the content the user is writing is appended to the bottom of
	// the preview, which would otherwise stay where it was and hide it.
	let followEnd = false;

	function scrollPreviewToEnd() {
		const preview = previewEl;
		if (!preview) return;
		const bottom = preview.scrollHeight - preview.clientHeight;
		if (bottom - preview.scrollTop < 1) return;
		preview.scrollTop = bottom;
		// Not synced back to the editor: the caret is already where the user
		// wants it, the editor must not jump.
		programmaticScrollTop.set(preview, preview.scrollTop);
	}

	/**
	 * Keeps `attachmentUrls` aligned with the references present in the text:
	 * loads the missing blobs from IndexedDB and revokes the object URLs of the
	 * attachments that are no longer mentioned. By depending only on
	 * markdownText it also covers restoring a document or a revision with no
	 * extra code.
	 */
	$effect(() => {
		const referenced = new Set(extractAttachmentIds(markdownText));
		let cancelled = false;

		// untrack: the effect reads and writes the same map it updates, so
		// without this it would invalidate itself forever. The only dependency
		// we care about is markdownText, already read above.
		untrack(() => {
			for (const [id, attachment] of Object.entries(attachmentUrls)) {
				if (referenced.has(id)) continue;
				URL.revokeObjectURL(attachment.url);
				delete attachmentUrls[id];
			}

			for (const id of referenced) {
				if (attachmentUrls[id]) continue;
				getAttachment(id)
					.then((attachment) => {
						// The text may have changed while we were reading: without
						// this check we would create an object URL nobody revokes.
						if (cancelled || !attachment || attachmentUrls[id]) return;
						attachmentUrls[id] = {
							url: URL.createObjectURL(attachment.blob),
							name: attachment.name,
						};
					})
					.catch((err) => {
						console.error(`Could not load attachment ${id}:`, err);
					});
			}
		});

		return () => {
			cancelled = true;
		};
	});

	// When the component is destroyed no object URL must be left dangling.
	$effect(() => {
		return () => {
			for (const attachment of Object.values(attachmentUrls)) {
				URL.revokeObjectURL(attachment.url);
			}
		};
	});

	// Pasting text is a normal edit of the open file; only files in the
	// clipboard need special treatment, because they have to be saved as
	// attachments instead of being inserted literally.
	function handlePaste(event: ClipboardEvent) {
		if (!textareaEl) return;
		const files = Array.from(event.clipboardData?.files ?? []);
		if (files.length === 0) return;
		event.preventDefault();
		insertFiles(files);
	}

	function handleDragEnter(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		dragDepth++;
	}

	function handleDragOver(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		// Without preventDefault the browser refuses the drop and opens the file
		// on our behalf, leaving the page.
		event.preventDefault();
		event.dataTransfer.dropEffect = "copy";
	}

	function handleDragLeave(event: DragEvent) {
		if (!event.dataTransfer?.types.includes("Files")) return;
		dragDepth = Math.max(0, dragDepth - 1);
	}

	function handleDrop(event: DragEvent) {
		dragDepth = 0;
		const files = Array.from(event.dataTransfer?.files ?? []);
		if (files.length === 0) return;
		event.preventDefault();
		textareaEl?.focus();
		insertFiles(files);
	}

	/**
	 * Saves the files as attachments and inserts their markdown references at
	 * the caret. The insertion goes through execCommand("insertText"): writing
	 * markdownText directly would wipe the textarea's undo stack, whereas this
	 * way the browser emits a real "input" event and both bind:value and the
	 * saving $effect behave as they do for ordinary typing.
	 */
	async function insertFiles(files: File[]) {
		const textarea = textareaEl;
		if (!textarea) return;

		const accepted = files.filter((file) => {
			if (file.size === 0) return false;
			if (file.size > MAX_ATTACHMENT_BYTES) {
				console.warn(`Attachment "${file.name}" skipped: exceeds ${MAX_ATTACHMENT_BYTES} bytes.`);
				return false;
			}
			return true;
		});
		if (accepted.length === 0) return;

		try {
			const snippets: string[] = [];
			for (const file of accepted) {
				const attachment = await saveAttachment(file, currentFileId);
				if (currentFileId === null) pendingAttachmentIds.push(attachment.id);
				snippets.push(attachmentMarkdown(attachment));
			}
			if (currentFileId) fileTree.refreshAttachments(currentFileId).catch(() => {});

			// The reference goes on a line of its own: appended to an already
			// occupied line it would be absorbed by whatever precedes it (an
			// unclosed code block, a list, a paragraph).
			const caret = textarea.selectionStart ?? textarea.value.length;
			const leadingNewline = caret > 0 && textarea.value[caret - 1] !== "\n" ? "\n" : "";
			const text = `${leadingNewline}${snippets.join("\n")}\n`;
			textarea.focus();
			// Some engines return true without inserting anything: compare the
			// value before/after instead of trusting the return value alone.
			const before = textarea.value;
			if (!document.execCommand("insertText", false, text) || textarea.value === before) {
				const start = textarea.selectionStart ?? textarea.value.length;
				const end = textarea.selectionEnd ?? textarea.value.length;
				textarea.value = textarea.value.slice(0, start) + text + textarea.value.slice(end);
				textarea.setSelectionRange(start + text.length, start + text.length);
				textarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
		} catch (err) {
			console.error("Could not attach files:", err);
			saveStatus = "error";
		}
	}

	/** Hooks up to the active file the attachments inserted before one existed. */
	function adoptPendingAttachments(nodeId: string) {
		if (pendingAttachmentIds.length === 0) return;
		const ids = pendingAttachmentIds;
		pendingAttachmentIds = [];
		adoptAttachments(ids, nodeId)
			.then(() => fileTree.refreshAttachments(nodeId))
			.catch((err) => {
			console.error("Could not link attachments to the file:", err);
		});
	}

	// Updates the dot only if no other edits arrived in the meantime: the
	// outcome of an already superseded write must not overwrite the state.
	function settleSaveStatus(generation: number, status: SaveStatus) {
		if (generation !== saveGeneration) return;
		saveStatus = status;
	}

	/**
	 * Deletes the attachments of a file that the just-saved text no longer
	 * mentions: with no reference they are unreachable by any means, keeping
	 * them would only make IndexedDB grow.
	 *
	 * Runs after the save and not in the $effect that resolves the object URLs:
	 * that effect also fires when another file is opened, and would delete the
	 * previous file's attachments.
	 */
	async function collectUnusedAttachments(nodeId: string, savedText: string) {
		const used = new Set(extractAttachmentIds(savedText));
		const stale = (await listAttachments(nodeId)).filter((attachment) => !used.has(attachment.id));
		if (stale.length > 0) {
			await deleteAttachments(stale.map((attachment) => attachment.id));
		}
		await fileTree.refreshAttachments(nodeId);
	}

	function performPendingSave(nodeId: string | null, text: string) {
		// With no active file there is nowhere to write: this can only happen
		// after deleting the last file in the tree.
		if (!nodeId) {
			saveStatus = "saved";
			return;
		}
		const generation = saveGeneration;
		saveStatus = "saving";
		updateContent(nodeId, text)
			.then(() => {
				fileTree.syncContent(nodeId, text);
				settleSaveStatus(generation, "saved");
				return collectUnusedAttachments(nodeId, text);
			})
			.catch((err) => {
				console.error("Could not save the file:", err);
				settleSaveStatus(generation, "error");
			});
	}

	// Immediately saves any edit still waiting on the debounce (used on
	// beforeunload/pagehide and before opening another file).
	function flushPendingSave() {
		if (saveTimer === null) return;
		clearTimeout(saveTimer);
		saveTimer = null;
		performPendingSave(currentFileId, markdownText);
	}

	$effect(() => {
		const text = markdownText;

		if (suppressNextSave) {
			suppressNextSave = false;
			return;
		}

		// The initial run: nothing the user wrote, nothing to save.
		if (!userHasTyped) return;

		// Lets the content search see what was typed before it is saved.
		fileTree.setDraft(currentFileId, text);

		scheduleSave(text);
	});

	/** Marks `text` as an unsaved edit and starts the save debounce. */
	function scheduleSave(text: string) {
		if (saveTimer !== null) {
			clearTimeout(saveTimer);
			saveTimer = null;
		}

		// From here on there is a user edit not yet persisted: the dot turns red
		// and every older in-flight write is invalidated.
		saveGeneration++;
		saveStatus = "pending";

		// currentFileId is read when the debounce expires, not now: an edit
		// started before the tree had finished loading must still end up in the
		// file that was opened in the meantime.
		saveTimer = setTimeout(() => {
			saveTimer = null;
			performPendingSave(currentFileId, text);
		}, SAVE_DEBOUNCE_MS);
	}

	// Flags real user input. Capture phase, registered directly on the
	// textarea: it has to run before bind:value's own listener, because the
	// saving $effect can flush right after that one returns.
	$effect(() => {
		const textarea = textareaEl;
		if (!textarea) return;
		const markTyped = () => {
			userHasTyped = true;
			followEnd = textarea.value.slice(textarea.selectionEnd ?? 0).trim() === "";
		};
		textarea.addEventListener("input", markTyped, { capture: true });
		return () => textarea.removeEventListener("input", markTyped, { capture: true });
	});

	/**
	 * Opens a file in the editor. Pending edits on the previous file are written
	 * before changing `currentFileId`, otherwise they would end up in the
	 * just-opened file. The loaded text is by definition already persisted, so
	 * the saving $effect has to be silenced (suppressNextSave) and the dot stays
	 * green.
	 */
	function openFile(node: FileNode | null, reveal?: Reveal) {
		// Reopening the file already in the editor (e.g. a search match in it):
		// its saved content may be behind what is on screen, so keep the latter.
		if (node !== null && node.id === currentFileId) {
			if (reveal) revealRange(reveal);
			return;
		}

		// The first file comes from init(), which is async: if the user has
		// already typed something in the meantime we do not throw it away, their
		// text becomes the content of the file just opened.
		const keepUserText =
			node !== null && currentFileId === null && userHasTyped && markdownText !== "";

		// With keepUserText the running debounce must not be forced: it will fire
		// on its own and at that point write into the newly attached file.
		if (!keepUserText && node?.id !== currentFileId) flushPendingSave();
		currentFileId = node?.id ?? null;
		if (node) adoptPendingAttachments(node.id);
		if (keepUserText) {
			fileTree.setDraft(currentFileId, markdownText);
			return;
		}

		// A just-opened file starts from the top, whatever the last edit was.
		followEnd = false;
		const content = node?.content ?? "";
		// If the content already matches what is shown the $effect does not run
		// again: raising the flag would leave it pending and would end up
		// suppressing the save of the user's first real edit.
		if (content !== markdownText) {
			suppressNextSave = true;
			markdownText = content;
		}
		fileTree.setDraft(currentFileId, content);
		saveStatus = "saved";
		if (reveal) revealRange(reveal);
	}

	/**
	 * Selects `range` in the editor and scrolls it into view, a third of the way
	 * down the pane; the preview follows through the regular scroll sync. Waits
	 * for the text of a just-opened file to be rendered first.
	 */
	async function revealRange(range: Reveal) {
		await tick();
		await new Promise((resolve) => requestAnimationFrame(resolve));
		const textarea = textareaEl;
		if (!textarea) return;
		const length = textarea.value.length;
		const start = Math.min(Math.max(0, range.start), length);
		const end = Math.min(Math.max(start, range.end), length);
		textarea.focus({ preventScroll: true });
		textarea.setSelectionRange(start, end);

		const line = textarea.value.slice(0, start).split("\n").length - 1;
		anchorMap = previewEl ? buildAnchorMap(textarea, previewEl) : null;
		const lineTop = anchorMap?.lineTops[line];
		if (lineTop === undefined) return;
		const maxTop = textarea.scrollHeight - textarea.clientHeight;
		textarea.scrollTop = Math.max(0, Math.min(maxTop, lineTop - textarea.clientHeight / 3));
	}

	onMount(() => {
		// Text typed before hydration was picked up by bind:value without any
		// input event reaching us: it is still the user's, keep and save it.
		// (Form-state restoration by the browser, which would look the same, is
		// disabled with autocomplete="off" on the textarea.)
		if (markdownText !== "" && !userHasTyped) {
			userHasTyped = true;
			scheduleSave(markdownText);
		}

		// Loads the tree and reopens the last file being worked on, so reloading
		// the page does not lose the context. On the very first open the tree is
		// empty and init() creates the sample file.
		fileTree.setOpenFileHandler(openFile);
		fileTree.init().catch((err) => {
			console.error("Could not load the file tree:", err);
			saveStatus = "error";
		});

		// A file dropped outside the drop zone would make the browser navigate to
		// the file itself, throwing away the open document: here the drop is
		// neutralized everywhere except where we handle it ourselves.
		// This only concerns files dragged in from outside: a drag internal to
		// the file tree has to be able to stay "not accepted" where the drop is
		// illegal, otherwise the browser would show the release cursor anyway.
		const swallowStrayDrop = (event: DragEvent) => {
			if (event.defaultPrevented) return;
			if (!event.dataTransfer?.types.includes("Files")) return;
			event.preventDefault();
			if (event.type === "drop") dragDepth = 0;
		};
		window.addEventListener("dragover", swallowStrayDrop);
		window.addEventListener("drop", swallowStrayDrop);

		window.addEventListener("beforeunload", flushPendingSave);
		window.addEventListener("pagehide", flushPendingSave);
		return () => {
			window.removeEventListener("dragover", swallowStrayDrop);
			window.removeEventListener("drop", swallowStrayDrop);
			window.removeEventListener("beforeunload", flushPendingSave);
			window.removeEventListener("pagehide", flushPendingSave);
		};
	});

	function isTextField(target: EventTarget | null): boolean {
		return target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable);
	}

	function handleKeydown(event: KeyboardEvent) {
		if (event.defaultPrevented || event.isComposing) return;
		const is = (id: string) => matches(event, SHORTCUTS.find((s) => s.id === id)!.keys);
		const run = (action: () => void) => {
			event.preventDefault();
			action();
		};

		const textarea = event.target === textareaEl ? textareaEl : null;
		if (textarea) {
			if (is("italic")) return run(() => wrapSelection(textarea, "*"));
			if (is("bold")) return run(() => wrapSelection(textarea, "**"));
			if (is("code")) return run(() => wrapSelection(textarea, "`"));
			if (is("link")) return run(() => insertLink(textarea));
			if (is("indent")) return run(() => indentLines(textarea, false));
			if (is("outdent")) return run(() => indentLines(textarea, true));
		}

		if (is("save")) return run(flushPendingSave);
		if (is("search")) {
			return run(() => {
				sidebarOpen = true;
				window.dispatchEvent(new CustomEvent("md-preview:focus-search"));
			});
		}
		if (is("new-file")) return run(() => void fileTree.create("file").catch(console.error));
		// Not inside text fields: there Alt/Option+arrows move by word (macOS).
		if (is("back") && !isTextField(event.target)) return run(() => history.back());
		if (is("forward") && !isTextField(event.target)) return run(() => history.forward());
		if (is("help") || (event.key === "?" && !isTextField(event.target))) {
			return run(() => (shortcutsOpen = true));
		}
		if (is("export-md")) return run(() => void downloadMarkdown());
		if (is("print")) {
			return run(() => {
				fileTree.closeAttachment();
				tick().then(downloadPdf);
			});
		}
		if (is("close-attachment") && fileTree.viewingAttachment && !isTextField(event.target)) {
			return run(backFromAttachment);
		}
	}

	/** Back from the viewer: pops the history entry the viewer pushed. */
	function backFromAttachment() {
		if (history.state?.att) history.back();
		else fileTree.closeAttachment();
	}

	function downloadPdf() {
		window.print();
	}

	function triggerDownload(blob: Blob, fileName: string) {
		const url = URL.createObjectURL(blob);
		const link = document.createElement("a");
		link.href = url;
		link.download = fileName;
		link.click();
		// Revoked on the next tick: some browsers start reading the blob only
		// after the click handler returns.
		setTimeout(() => URL.revokeObjectURL(url), 0);
	}

	// True while a .docx is being built: avoids concurrent exports on double click.
	let exportingDocx = $state(false);

	/**
	 * Word export. The converter is loaded on demand (dynamic import), so it
	 * adds nothing to the initial bundle. Images are embedded: attachments are
	 * read from IndexedDB, remote ones fetched (alt text if that fails).
	 */
	async function downloadDocx() {
		if (exportingDocx) return;
		exportingDocx = true;
		try {
			const { buildDocx } = await import("$lib/docx");
			const base = exportBaseName().replace(/\.md$/i, "") || "document";
			const blob = await buildDocx(markdownText, {
				title: base,
				resolveAttachment: async (id) => (await getAttachment(id))?.blob,
			});
			triggerDownload(blob, `${base}.docx`);
		} catch (err) {
			console.error("Could not export the Word document:", err);
		} finally {
			exportingDocx = false;
		}
	}

	/**
	 * Tree nodes have no extension: it is the export that adds ".md", unless the
	 * user already put it in the name by hand.
	 */
	function exportBaseName(): string {
		return fileTree.activeFile?.name.trim() || "document";
	}

	function markdownFileName(): string {
		const base = exportBaseName();
		return base.toLowerCase().endsWith(".md") ? base : `${base}.md`;
	}

	/**
	 * With no attachments only the .md is downloaded, as always. With
	 * attachments a zip is needed: the "attachment:<id>" references mean nothing
	 * outside the app, so they are rewritten into paths relative to the
	 * "attachments/" folder.
	 */
	async function downloadMarkdown() {
		try {
			const attachments = currentFileId ? await listAttachments(currentFileId) : [];
			const used = new Set(extractAttachmentIds(markdownText));
			const referenced = attachments.filter((attachment) => used.has(attachment.id));
			if (referenced.length === 0) {
				triggerDownload(
					new Blob([markdownText], { type: "text/markdown;charset=utf-8" }),
					markdownFileName(),
				);
				return;
			}
			triggerDownload(
				await buildExportZip(markdownText, referenced, markdownFileName()),
				`${exportBaseName()}.zip`,
			);
		} catch (err) {
			console.error("Could not export the document:", err);
		}
	}
</script>

<ModeWatcher />
<svelte:window onkeydown={handleKeydown} />
<ShortcutsDialog bind:open={shortcutsOpen} />


<!-- h-svh (not h-screen/100vh): the "small" viewport height treats the mobile
     browser bars as visible, so the toolbar at the bottom is never covered
     when they appear.
     This is the node that pins the height: without the cap here the sidebar
     wrapper is only `min-h-svh`, the whole page scrolls and the two panes stop
     being scroll containers (no `scroll` event, no sync). -->
<Sidebar.Provider
  bind:open={sidebarOpen}
  class="h-svh overflow-hidden print:h-auto print:overflow-visible"
>
  <AppSidebar />
  <main class="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden print:min-h-0 print:overflow-visible">
		<div class="flex min-h-0 flex-1 flex-col print:h-auto print:min-h-0">
			{#if fileTree.viewingAttachment}
				<div class="min-h-0 flex-1 print:hidden">
					<AttachmentViewer attachmentId={fileTree.viewingAttachment.attachmentId} onback={backFromAttachment} />
				</div>
			{/if}
			<!-- Hidden, not unmounted, while an attachment is viewed: the editor keeps its state. -->
			<div class={cn("min-h-0 flex-1 print:hidden", fileTree.viewingAttachment && "hidden")}>
				<Resizable.PaneGroup
					direction={isNarrow ? "vertical" : "horizontal"}
					autoSaveId={isNarrow ? "markdown-previewer-layout-vertical" : "markdown-previewer-layout"}
				>
					<Resizable.Pane defaultSize={50} minSize={20}>
						<div class="flex h-full min-h-0 flex-col gap-2 p-2 sm:gap-4 sm:p-4">
							<div class="flex flex-wrap gap-2 items-center justify-between">
								<div class="flex flex-wrap gap-2 items-center">
									<Sidebar.Trigger />

									{#if renamingTitle && fileTree.activeFile}
										{@const file = fileTree.activeFile}
										<TreeRenameInput
											node={file}
											testId="active-file-rename-input"
											class="w-48 font-medium"
											oncommit={(value) => {
												renamingTitle = false;
												fileTree.rename(file.id, value).catch((err) => {
													console.error("Could not rename the file:", err);
												});
											}}
											oncancel={() => (renamingTitle = false)}
										/>
									{:else}
										<!-- svelte-ignore a11y_no_static_element_interactions -->
										<small
											class={cn(
												"text-sm leading-none font-medium select-none",
												fileTree.activeFile && "cursor-text",
											)}
											title={fileTree.activeFile ? "Double click to rename" : undefined}
											data-testid="active-file-name"
											ondblclick={() => {
												if (fileTree.activeFile) renamingTitle = true;
											}}>{activeFileName}</small
										>
									{/if}
									<div
										class={cn(
											"size-3 rounded-full",
											saveStatusClass,
										)}
										title={saveStatusLabel}
									></div>
								</div>
								<div class="flex flex-wrap gap-2 items-center">
									<Button
										size="sm"
										variant="outline"
										aria-label="Download Markdown"
										onclick={downloadMarkdown}
									>
										<DownloadIcon />
										.md
									</Button>
									<Button
										size="sm"
										variant="outline"
										aria-label="Download Word"
										disabled={exportingDocx}
										onclick={downloadDocx}
									>
										<DownloadIcon />
										.docx
									</Button>
									<Button size="sm" aria-label="Download PDF" onclick={downloadPdf}>
										<DownloadIcon />
										.pdf
									</Button>
									<Button
										size="sm"
										variant="ghost"
										aria-label="Keyboard shortcuts"
										title="Keyboard shortcuts"
										onclick={() => (shortcutsOpen = true)}
									>
										<KeyboardIcon />
									</Button>
								</div>
							</div>
							<!-- svelte-ignore a11y_no_static_element_interactions -->
							<div
								class="relative flex min-h-0 flex-1 flex-col"
								data-testid="editor-drop-zone"
								ondragenter={handleDragEnter}
								ondragover={handleDragOver}
								ondragleave={handleDragLeave}
								ondrop={handleDrop}
							>
								<Textarea
									id="markdown-input"
									class="min-h-0 flex-1 resize-none overflow-y-auto font-mono p-4 leading-relaxed field-sizing-fixed"
									placeholder="Type your markdown here..."
									bind:value={markdownText}
									bind:ref={textareaEl}
									autocomplete="off"
									onpaste={handlePaste}
								/>
								<div
									bind:this={editorWordEl}
									class="scroll-word-highlight"
									data-testid="editor-scroll-highlight"
									aria-hidden="true"
								></div>
								{#if isDraggingFiles}
									<div
										class="bg-background/80 border-primary text-primary pointer-events-none absolute inset-0 flex items-center justify-center gap-2 rounded-md border-2 border-dashed text-sm font-medium"
										data-testid="drop-overlay"
									>
										<PaperclipIcon class="size-4" />
										Drop to attach
									</div>
								{/if}
							</div>
						</div>
					</Resizable.Pane>
					<Resizable.Handle />
					<Resizable.Pane defaultSize={50} minSize={20}>
						<div class="relative h-full">
							<div id="preview-pane" class="h-full overflow-y-auto p-4 sm:p-8" bind:this={previewEl}>
								<article class="markdown-body">
									{@html htmlContent}
								</article>
							</div>
							<div
								bind:this={previewWordEl}
								class="scroll-word-highlight"
								data-testid="preview-scroll-highlight"
								aria-hidden="true"
							></div>
						</div>
					</Resizable.Pane>
				</Resizable.PaneGroup>
			</div>

			<!-- Print-only rendition: bypasses the resizable split view so the exported
				PDF contains the full, unclipped markdown output instead of a fixed-size pane.
				Uses a <div> rather than <article> so it stays out of the way of the
				single semantic <article> the app exposes to assistive tech and tests. -->
			<div class="markdown-body hidden print:block">
				{@html htmlContent}
			</div>
		</div>

  </main>
</Sidebar.Provider>
