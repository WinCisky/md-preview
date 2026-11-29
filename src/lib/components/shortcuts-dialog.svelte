<script lang="ts">
	import { SHORTCUTS, displayKeys, type ShortcutGroup } from "$lib/shortcuts";

	let { open = $bindable(false) }: { open: boolean } = $props();
	let dialog = $state<HTMLDialogElement | null>(null);

	const groups: ShortcutGroup[] = ["App", "Editor", "Export"];

	$effect(() => {
		if (!dialog) return;
		if (open && !dialog.open) dialog.showModal();
		else if (!open && dialog.open) dialog.close();
	});
</script>

<dialog
	bind:this={dialog}
	data-testid="shortcuts-dialog"
	class="bg-background text-foreground m-auto w-[min(32rem,calc(100vw-2rem))] rounded-lg border p-6 shadow-lg backdrop:bg-black/50"
	onclose={() => (open = false)}
	onclick={(event) => {
		if (event.target === dialog) open = false;
	}}
>
	<h2 class="mb-4 text-lg font-semibold">Keyboard shortcuts</h2>
	{#each groups as group (group)}
		<h3 class="text-muted-foreground mt-3 mb-1 text-xs font-medium uppercase">{group}</h3>
		<ul class="flex flex-col gap-1">
			{#each SHORTCUTS.filter((s) => s.group === group) as shortcut (shortcut.id)}
				<li class="flex items-center justify-between gap-4 text-sm">
					<span>{shortcut.label}</span>
					<kbd class="bg-muted rounded border px-1.5 py-0.5 font-mono text-xs">{displayKeys(shortcut.keys)}</kbd>
				</li>
			{/each}
		</ul>
	{/each}
	<form method="dialog" class="mt-5 flex justify-end">
		<button class="bg-primary text-primary-foreground rounded-md px-3 py-1.5 text-sm">Close</button>
	</form>
</dialog>
