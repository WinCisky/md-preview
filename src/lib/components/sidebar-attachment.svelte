<script lang="ts">
	import { Button } from "$lib/components/ui/button/index.js";
	import { fileTree } from "$lib/file-tree.svelte";
	import { KIND_ICONS, attachmentKind } from "$lib/attachment-kind";
	import type { AttachmentMeta } from "$lib/files-db";
	import { cn } from "$lib/utils";

	let { attachment }: { attachment: AttachmentMeta } = $props();

	const Icon = $derived(KIND_ICONS[attachmentKind(attachment.name, attachment.mimeType)]);
	const viewing = $derived(fileTree.viewingAttachment?.attachmentId === attachment.id);
</script>

<Button
	variant="ghost"
	size="sm"
	data-testid="tree-attachment"
	data-name={attachment.name}
	title={attachment.name}
	class={cn(
		"h-7 w-full justify-start px-1.5 font-normal",
		viewing && "bg-muted text-foreground",
	)}
	onclick={() => fileTree.openAttachment(attachment.nodeId!, attachment.id)}
>
	<Icon class="size-4 shrink-0" />
	<span class="truncate pl-1">{attachment.name}</span>
</Button>
