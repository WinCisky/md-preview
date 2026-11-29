/**
 * Classifies an attachment so the tree and the viewer can pick an icon and a
 * way of previewing it. The extension wins over the mime type: browsers often
 * report an empty or generic type for office files.
 */

import type { Component } from "svelte";
import FileBoxIcon from "@lucide/svelte/icons/file-box";
import FileBracesIcon from "@lucide/svelte/icons/file-braces-corner";
import FileCodeIcon from "@lucide/svelte/icons/file-code";
import FileImageIcon from "@lucide/svelte/icons/file-image";
import FileMusicIcon from "@lucide/svelte/icons/file-music";
import FilePlayIcon from "@lucide/svelte/icons/file-play";
import FilePresentationIcon from "@lucide/svelte/icons/presentation";
import FileSpreadsheetIcon from "@lucide/svelte/icons/file-spreadsheet";
import FileTextIcon from "@lucide/svelte/icons/file-text";

export type AttachmentKind =
	| "pdf"
	| "image"
	| "docx"
	| "text"
	| "pptx"
	| "sheet"
	| "audio"
	| "video"
	| "code"
	| "json"
	| "other";

const BY_EXTENSION: Record<string, AttachmentKind> = {
	pdf: "pdf",
	jpg: "image",
	jpeg: "image",
	png: "image",
	webp: "image",
	docx: "docx",
	txt: "text",
	pptx: "pptx",
	xlsx: "sheet",
	csv: "sheet",
	mp3: "audio",
	mp4: "video",
	js: "code",
	ts: "code",
	php: "code",
	json: "json",
};

export function extensionOf(name: string): string {
	const dot = name.lastIndexOf(".");
	return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

export function attachmentKind(name: string, mimeType = ""): AttachmentKind {
	const byExtension = BY_EXTENSION[extensionOf(name)];
	if (byExtension) return byExtension;
	if (mimeType === "application/pdf") return "pdf";
	if (mimeType === "application/json") return "json";
	if (mimeType === "text/plain") return "text";
	if (mimeType.startsWith("image/")) return "image";
	if (mimeType.startsWith("audio/")) return "audio";
	if (mimeType.startsWith("video/")) return "video";
	return "other";
}

export const KIND_ICONS: Record<AttachmentKind, Component> = {
	pdf: FileTextIcon,
	image: FileImageIcon,
	docx: FileTextIcon,
	text: FileTextIcon,
	pptx: FilePresentationIcon,
	sheet: FileSpreadsheetIcon,
	audio: FileMusicIcon,
	video: FilePlayIcon,
	code: FileCodeIcon,
	json: FileBracesIcon,
	other: FileBoxIcon,
};

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`;
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
	return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
