<script lang="ts">
	import { Button } from "$lib/components/ui/button/index.js";
	import * as ContextMenu from "$lib/components/ui/context-menu/index.js";
	import FileIcon from "@lucide/svelte/icons/file";
	import FileClockIcon from "@lucide/svelte/icons/file-clock";
	import PaperclipIcon from "@lucide/svelte/icons/paperclip";
	import { slide } from "svelte/transition";
	import SidebarAttachment from "./sidebar-attachment.svelte";
	import TreeMenuItems from "./tree-menu-items.svelte";
	import TreeRenameInput from "./tree-rename-input.svelte";
	import { fileTree, isOldFile, type TreeNode } from "$lib/file-tree.svelte";
	import { cn } from "$lib/utils";

	let { node }: { node: TreeNode } = $props();

	const renaming = $derived(fileTree.renamingId === node.id);
	// A file is not a target: the drop is redirected to the folder containing
	// it, so releasing over any row does the expected thing. The highlight
	// however stays on the destination folder alone: lighting it up here too
	// would light up every file inside that folder. The transparent border is
	// only there to keep these rows aligned with the folder rows, which do show
	// that border when they receive a drop.
	const dropParentId = $derived(node.parentId);
	// Not updated over time while the page stays open: good enough for a
	// "not touched in a month" hint.
	const old = $derived(isOldFile(node));
	const attachments = $derived(fileTree.attachmentsOf(node.id));
	const attachmentsOpen = $derived(fileTree.isAttachmentsExpanded(node.id));

	function handleDragStart(event: DragEvent) {
		fileTree.startDrag(node.id);
		event.dataTransfer?.setData("application/x-md-node", node.id);
		if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
	}

	function handleDragOver(event: DragEvent) {
		if (fileTree.dragOver(event, dropParentId)) event.stopPropagation();
	}

	function handleDrop(event: DragEvent) {
		event.stopPropagation();
		fileTree.dropEvent(event, dropParentId);
	}
</script>

<ContextMenu.Root>
	<ContextMenu.Trigger
		draggable={!renaming}
		data-testid="tree-file"
		data-name={node.name}
		data-old={old ? "" : undefined}
		class={cn("block rounded-md border border-transparent", old && "opacity-60")}
		ondragstart={handleDragStart}
		ondragend={() => fileTree.endDrag()}
		ondragover={handleDragOver}
		ondrop={handleDrop}
		onpointerdown={() => fileTree.select(node.id)}
	>
		{#if renaming}
			<TreeRenameInput {node} />
		{:else}
			<Button
				variant="ghost"
				size="sm"
				class={cn(
					"h-7 w-full justify-start px-1.5 font-normal",
					fileTree.selectedId === node.id && "bg-muted text-foreground",
				)}
				onclick={() => fileTree.open(node.id)}
			>
				{#if old}
					<FileClockIcon class="size-4" />
				{:else}
					<FileIcon class="size-4" />
				{/if}
				<span class="truncate pl-1">{node.name}</span>
				{#if attachments.length > 0}
					<span
						role="button"
						tabindex="0"
						aria-label="Show attachments"
						aria-expanded={attachmentsOpen}
						title="{attachments.length} attachment{attachments.length === 1 ? '' : 's'}"
						data-testid="tree-attachments-toggle"
						class="text-muted-foreground hover:text-foreground ml-auto shrink-0 rounded p-0.5"
						onclick={(event) => {
							event.stopPropagation();
							fileTree.toggleAttachments(node.id);
						}}
						onkeydown={(event) => {
							if (event.key === "Enter" || event.key === " ") {
								event.preventDefault();
								event.stopPropagation();
								fileTree.toggleAttachments(node.id);
							}
						}}
					>
						<PaperclipIcon class="size-3.5" />
					</span>
				{/if}
			</Button>
		{/if}
	</ContextMenu.Trigger>
	<TreeMenuItems {node} />
</ContextMenu.Root>
{#if attachmentsOpen && attachments.length > 0}
	<ul transition:slide={{ duration: 200 }} class="ml-2 flex flex-col border-l pl-3">
		{#each attachments as attachment (attachment.id)}
			<li class="flex flex-col"><SidebarAttachment {attachment} /></li>
		{/each}
	</ul>
{/if}
