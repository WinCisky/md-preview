<script lang="ts">
	import hljs from "highlight.js/lib/core";
	import "$lib/markdown"; // registers the highlight.js languages
	import DownloadIcon from "@lucide/svelte/icons/download";
	import ArrowLeftIcon from "@lucide/svelte/icons/arrow-left";
	import { Button } from "$lib/components/ui/button/index.js";
	import { fileTree } from "$lib/file-tree.svelte";
	import { getAttachment, type AttachmentRecord } from "$lib/files-db";
	import {
		KIND_ICONS,
		attachmentKind,
		extensionOf,
		formatBytes,
		type AttachmentKind,
	} from "$lib/attachment-kind";
	import { extractPptxSlides, type Slide } from "$lib/pptx-text";

	let { attachmentId, onback }: { attachmentId: string; onback: () => void } = $props();

	/** Text previews are capped: huge files would freeze the page. */
	const MAX_TEXT_CHARS = 2_000_000;
	const MAX_SHEET_ROWS = 1000;
	const HLJS_LANG: Record<string, string> = { js: "javascript", ts: "typescript", php: "php", json: "json" };

	let record = $state<AttachmentRecord | null>(null);
	let missing = $state(false);
	let error = $state<string | null>(null);
	let loading = $state(true);
	let url = $state<string | null>(null);

	let textHtml = $state<string | null>(null);
	let truncated = $state(false);
	let slides = $state<Slide[]>([]);
	let sheets = $state<{ name: string; rows: string[][]; more: boolean }[]>([]);
	let sheetIndex = $state(0);
	let docxHost = $state<HTMLElement | null>(null);

	const kind = $derived<AttachmentKind>(record ? attachmentKind(record.name, record.mimeType) : "other");
	const Icon = $derived(KIND_ICONS[kind]);
	const parent = $derived(record?.nodeId ? fileTree.nodes.find((n) => n.id === record!.nodeId) : undefined);

	function escapeHtml(text: string) {
		return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
	}

	async function renderBody(rec: AttachmentRecord, k: AttachmentKind, objectUrl: string) {
		if (k === "text" || k === "code" || k === "json") {
			let text = await rec.blob.text();
			if (text.length > MAX_TEXT_CHARS) {
				text = text.slice(0, MAX_TEXT_CHARS);
				truncated = true;
			}
			if (k === "json" && !truncated) {
				try {
					text = JSON.stringify(JSON.parse(text), null, 2);
				} catch {
					// Not valid JSON: show it as is.
				}
			}
			const lang = HLJS_LANG[k === "json" ? "json" : extensionOf(rec.name)];
			textHtml =
				lang && hljs.getLanguage(lang) && !truncated
					? hljs.highlight(text, { language: lang }).value
					: escapeHtml(text);
		} else if (k === "pptx") {
			slides = await extractPptxSlides(rec.blob);
		} else if (k === "sheet") {
			const XLSX = await import("xlsx");
			const workbook = XLSX.read(await rec.blob.arrayBuffer(), { type: "array" });
			sheets = workbook.SheetNames.map((name) => {
				const all = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], {
					header: 1,
					raw: false,
					defval: "",
				});
				return {
					name,
					rows: all.slice(0, MAX_SHEET_ROWS).map((row) => row.map(String)),
					more: all.length > MAX_SHEET_ROWS,
				};
			});
		} else if (k === "docx") {
			// Rendered by the effect below once the host element exists.
		}
		void objectUrl;
	}

	$effect(() => {
		const id = attachmentId;
		let cancelled = false;
		let objectUrl: string | null = null;
		record = null;
		missing = false;
		error = null;
		loading = true;
		url = null;
		textHtml = null;
		truncated = false;
		slides = [];
		sheets = [];
		sheetIndex = 0;

		(async () => {
			const rec = await getAttachment(id);
			if (cancelled) return;
			if (!rec) {
				missing = true;
				loading = false;
				return;
			}
			const k = attachmentKind(rec.name, rec.mimeType);
			// PDFs need the right type to render inside an iframe.
			const blob = k === "pdf" && rec.blob.type !== "application/pdf"
				? new Blob([rec.blob], { type: "application/pdf" })
				: rec.blob;
			objectUrl = URL.createObjectURL(blob);
			record = rec;
			url = objectUrl;
			try {
				await renderBody(rec, k, objectUrl);
			} catch (err) {
				if (!cancelled) error = err instanceof Error ? err.message : String(err);
			}
			if (!cancelled) loading = false;
		})().catch((err) => {
			if (!cancelled) {
				error = String(err);
				loading = false;
			}
		});

		return () => {
			cancelled = true;
			if (objectUrl) URL.revokeObjectURL(objectUrl);
		};
	});

	$effect(() => {
		const rec = record;
		const host = docxHost;
		if (!rec || !host || kind !== "docx") return;
		let cancelled = false;
		host.replaceChildren();
		import("docx-preview")
			.then(({ renderAsync }) => (cancelled ? undefined : renderAsync(rec.blob, host)))
			.catch((err) => {
				if (!cancelled) error = err instanceof Error ? err.message : String(err);
			});
		return () => {
			cancelled = true;
		};
	});
</script>

<div class="flex h-full min-h-0 flex-col gap-3 p-2 sm:p-4" data-testid="attachment-viewer">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<div class="flex min-w-0 items-center gap-2">
			<Button size="sm" variant="outline" onclick={onback} data-testid="attachment-back">
				<ArrowLeftIcon /> Back to document
			</Button>
			<Icon class="size-5 shrink-0" />
			<span class="truncate font-medium" data-testid="attachment-name">{record?.name ?? ""}</span>
		</div>
		{#if record && url}
			<Button size="sm" variant="outline" href={url} download={record.name} data-testid="attachment-download">
				<DownloadIcon /> Download
			</Button>
		{/if}
	</div>

	{#if record}
		<dl class="text-muted-foreground flex flex-wrap gap-x-6 gap-y-1 text-xs" data-testid="attachment-details">
			<div><dt class="inline">Type: </dt><dd class="inline">{record.mimeType}</dd></div>
			<div><dt class="inline">Size: </dt><dd class="inline">{formatBytes(record.size)}</dd></div>
			<div><dt class="inline">Added: </dt><dd class="inline">{new Date(record.createdAt).toLocaleString()}</dd></div>
			{#if parent}<div><dt class="inline">Attached to: </dt><dd class="inline">{parent.name}</dd></div>{/if}
		</dl>
	{/if}

	<div class="bg-muted/30 min-h-0 flex-1 overflow-auto rounded-md border">
		{#if missing}
			<p class="p-6 text-sm">This attachment no longer exists.</p>
		{:else if loading && !record}
			<p class="text-muted-foreground p-6 text-sm">Loading…</p>
		{:else if error}
			<p class="p-6 text-sm text-red-600" role="alert">Could not preview this file: {error}</p>
		{:else if record && url}
			{#if kind === "pdf"}
				<iframe src={url} title={record.name} class="h-full w-full" data-testid="viewer-pdf"></iframe>
			{:else if kind === "image"}
				<div class="flex h-full items-center justify-center p-4">
					<img src={url} alt={record.name} class="max-h-full max-w-full object-contain" data-testid="viewer-image" />
				</div>
			{:else if kind === "audio"}
				<div class="flex h-full items-center justify-center p-6">
					<audio src={url} controls class="w-full max-w-xl" data-testid="viewer-audio"></audio>
				</div>
			{:else if kind === "video"}
				<div class="flex h-full items-center justify-center p-2">
					<video src={url} controls class="max-h-full max-w-full" data-testid="viewer-video"><track kind="captions" /></video>
				</div>
			{:else if kind === "docx"}
				<div bind:this={docxHost} class="docx-host p-4" data-testid="viewer-docx"></div>
			{:else if kind === "text" || kind === "code" || kind === "json"}
				<pre class="hljs m-0 p-4 text-xs leading-relaxed whitespace-pre-wrap break-words" data-testid="viewer-text">{@html textHtml ?? ""}</pre>
				{#if truncated}<p class="text-muted-foreground p-4 text-xs">Preview truncated.</p>{/if}
			{:else if kind === "pptx"}
				<div class="flex flex-col gap-3 p-4" data-testid="viewer-pptx">
					{#each slides as slide (slide.number)}
						<section class="bg-background rounded-md border p-4">
							<h3 class="text-muted-foreground mb-2 text-xs font-medium">Slide {slide.number}</h3>
							{#each slide.paragraphs as paragraph, i (i)}<p class="text-sm">{paragraph}</p>{/each}
						</section>
					{:else}
						<p class="text-sm">No text found in this presentation.</p>
					{/each}
				</div>
			{:else if kind === "sheet"}
				<div class="flex h-full flex-col" data-testid="viewer-sheet">
					{#if sheets.length > 1}
						<div class="flex gap-1 border-b p-2" role="tablist">
							{#each sheets as sheet, i (sheet.name)}
								<Button size="sm" variant={i === sheetIndex ? "secondary" : "ghost"} role="tab" aria-selected={i === sheetIndex} onclick={() => (sheetIndex = i)}>{sheet.name}</Button>
							{/each}
						</div>
					{/if}
					{#if sheets[sheetIndex]}
						<div class="min-h-0 flex-1 overflow-auto">
							<table class="w-full border-collapse text-xs">
								<tbody>
									{#each sheets[sheetIndex].rows as row, r (r)}
										<tr>{#each row as cell, c (c)}<td class="border px-2 py-1">{cell}</td>{/each}</tr>
									{/each}
								</tbody>
							</table>
							{#if sheets[sheetIndex].more}<p class="text-muted-foreground p-3 text-xs">Showing the first {MAX_SHEET_ROWS} rows.</p>{/if}
						</div>
					{/if}
				</div>
			{:else}
				<div class="flex h-full flex-col items-center justify-center gap-2 p-6 text-center" data-testid="viewer-other">
					<Icon class="text-muted-foreground size-16" />
					<p class="text-sm">No preview available for this file type.</p>
				</div>
			{/if}
		{/if}
	</div>
</div>
