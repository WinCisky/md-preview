import { expect, test } from '@playwright/test';
import {
	confirmTreeName,
	createTreeNode,
	createTreeNodeFrom,
	dragTreeNode,
	gotoEditor,
	hoverTreeNode,
	readNodes,
	treeContextMenu,
	waitForHydration,
	waitForNodeContent,
} from './helpers';

test.describe('File tree', () => {
	test('seeds a single example file on the very first load', async ({ page }) => {
		await gotoEditor(page);

		const file = page.getByTestId('tree-file');
		await expect(file).toHaveCount(1);
		await expect(file).toHaveAttribute('data-name', 'welcome');
		await expect(page.getByTestId('active-file-name')).toHaveText('welcome');

		const nodes = await readNodes(page);
		expect(nodes).toHaveLength(1);
		expect(nodes[0]).toMatchObject({ type: 'file', parentId: 'root', name: 'welcome' });
	});

	test('the header buttons create a file and a folder in the root', async ({ page }) => {
		await gotoEditor(page);

		// The just-created node enters rename mode straight away: confirming
		// without changing the name leaves it with the default one.
		await page.getByRole('button', { name: 'New folder' }).click();
		await confirmTreeName(page, 'new folder');
		await expect(page.getByTestId('tree-folder')).toHaveCount(1);

		// With the empty area selected the new file ends up in the root.
		await page.getByTestId('tree-root').click();
		await createTreeNode(page, 'file', 'notes');

		const nodes = await readNodes(page);
		expect(nodes.filter((node) => node.parentId === 'root')).toHaveLength(3);
	});

	test('creates a child inside the folder picked with the context menu', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		await createTreeNodeFrom(page, 'drafts', 'file', 'draft');

		const nodes = await readNodes(page);
		const folder = nodes.find((node) => node.name === 'drafts')!;
		expect(nodes.find((node) => node.name === 'draft')!.parentId).toBe(folder.id);
	});

	test('creates a sibling when the context menu is opened on a file', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		await createTreeNodeFrom(page, 'drafts', 'file', 'draft');
		// From the file inside the folder: the new node is a sibling, not a child.
		await createTreeNodeFrom(page, 'draft', 'file', 'other');

		const nodes = await readNodes(page);
		const folder = nodes.find((node) => node.name === 'drafts')!;
		expect(nodes.find((node) => node.name === 'other')!.parentId).toBe(folder.id);
	});

	test('renames a file from the context menu and keeps it open', async ({ page }) => {
		await gotoEditor(page);

		await treeContextMenu(page, 'welcome', 'Rename');
		await confirmTreeName(page, 'readme');

		await expect(page.getByTestId('active-file-name')).toHaveText('readme');
	});

	test('escape cancels a rename', async ({ page }) => {
		await gotoEditor(page);

		await treeContextMenu(page, 'welcome', 'Rename');
		await page.getByTestId('tree-rename-input').fill('nope');
		await page.getByTestId('tree-rename-input').press('Escape');

		await expect(page.locator('[data-name="welcome"]')).toBeVisible();
		await expect(page.locator('[data-name="nope"]')).toHaveCount(0);
	});

	test('deletes a folder and everything inside it', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		await createTreeNodeFrom(page, 'drafts', 'file', 'draft');
		expect(await readNodes(page)).toHaveLength(3);

		page.once('dialog', (dialog) => dialog.accept());
		await treeContextMenu(page, 'drafts', 'Delete');

		await expect(page.getByTestId('tree-folder')).toHaveCount(0);
		await expect(async () => {
			expect(await readNodes(page)).toHaveLength(1);
		}).toPass();
		// With the open file deleted, the editor falls back to the remaining one.
		await expect(page.getByTestId('active-file-name')).toHaveText('welcome');
	});

	test('moves a file into a folder with drag and drop, and back to the root', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');

		expect(await dragTreeNode(page, 'welcome', 'drafts')).toBe(true);
		await expect(async () => {
			const nodes = await readNodes(page);
			const folder = nodes.find((node) => node.name === 'drafts')!;
			expect(nodes.find((node) => node.name === 'welcome')!.parentId).toBe(folder.id);
		}).toPass();

		// The folder opens by itself on drop, so the row is visible again, this
		// time inside it. Waiting for the nested row (not just any "welcome" row)
		// makes sure the tree has reloaded: the database is written first, and a
		// drag started before the reload would still see the file in the root.
		await expect(
			page.locator('[data-testid="tree-folder"][data-name="drafts"] ~ ul [data-name="welcome"]')
		).toBeVisible();
		expect(await dragTreeNode(page, 'welcome', null)).toBe(true);
		await expect(async () => {
			const nodes = await readNodes(page);
			expect(nodes.find((node) => node.name === 'welcome')!.parentId).toBe('root');
		}).toPass();
	});

	test('refuses to drop a folder inside its own descendant', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'outer');
		await createTreeNodeFrom(page, 'outer', 'folder', 'inner');

		const outerBefore = (await readNodes(page)).find((node) => node.name === 'outer')!;

		expect(await dragTreeNode(page, 'outer', 'inner')).toBe(false);

		const nodesAfter = await readNodes(page);
		expect(nodesAfter.find((node) => node.name === 'outer')!.parentId).toBe(outerBefore.parentId);
	});

	test('switching file saves the outgoing one and loads the other', async ({ page }) => {
		await gotoEditor(page);
		await page.getByTestId('tree-root').click();
		await createTreeNode(page, 'file', 'notes');

		const input = page.locator('#markdown-input');
		await expect(input).toHaveValue('');
		await input.fill('# Notes');

		// The file switch happens before the debounce expires: the pending edit
		// must still end up in notes.
		await page.locator('[data-name="welcome"]').click();
		await expect(input).toHaveValue(/Hello Markdown/);
		await waitForNodeContent(page, 'notes', /# Notes/);

		await page.locator('[data-name="notes"]').click();
		await expect(input).toHaveValue('# Notes');
	});

	test('restores which folders were open after a reload', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		// Creating a child opens the folder receiving it.
		await createTreeNodeFrom(page, 'drafts', 'file', 'draft');

		await page.goto('./');
		await expect(page.locator('[data-name="draft"]')).toBeVisible();
		expect((await readNodes(page)).find((node) => node.name === 'drafts')!.expanded).toBe(true);

		await page.locator('[data-name="drafts"]').click();
		await expect(page.locator('[data-name="draft"]')).toHaveCount(0);

		await page.goto('./');
		await expect(page.getByTestId('tree-folder')).toHaveCount(1);
		await expect(page.locator('[data-name="draft"]')).toHaveCount(0);
		expect((await readNodes(page)).find((node) => node.name === 'drafts')!.expanded).toBe(false);
	});

	test('highlights only the destination folder while dragging, not the files in it', async ({
		page,
	}) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		await createTreeNodeFrom(page, 'drafts', 'file', 'draft');

		// A drop on a file is redirected to the folder containing it, but only
		// that folder must light up.
		await hoverTreeNode(page, 'welcome', 'draft');

		await expect(page.locator('[data-name="drafts"]')).toHaveAttribute('data-drop-target', '');
		await expect(page.locator('[data-testid="tree-file"][data-drop-target]')).toHaveCount(0);
		// The highlight is actually painted, not just an attribute.
		const border = await page
			.locator('[data-name="drafts"]')
			.evaluate((el) => getComputedStyle(el).borderTopColor);
		expect(border).not.toMatch(/\/ 0\)|transparent/);
	});

	test('restores whether the sidebar is open after a reload', async ({ page }) => {
		await gotoEditor(page);
		const sidebar = page.locator('[data-slot="sidebar"][data-state]');
		await expect(sidebar).toHaveAttribute('data-state', 'expanded');

		await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
		await expect(sidebar).toHaveAttribute('data-state', 'collapsed');

		await page.goto('./');
		await expect(sidebar).toHaveAttribute('data-state', 'collapsed');

		await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
		await page.goto('./');
		await expect(sidebar).toHaveAttribute('data-state', 'expanded');
	});

	test.describe('small screens', () => {
		test.use({ viewport: { width: 360, height: 640 } });

		// On mobile the sidebar is a slide-out panel that covers the editor: it
		// stays closed on load whatever the cookie says, and while closed it is
		// not even mounted.
		test('ignores the stored sidebar state', async ({ page, context }) => {
			for (const value of ['false', 'true']) {
				await context.addCookies([
					{ name: 'sidebar_state', value, url: 'http://localhost:4321' },
				]);
				await page.goto('./');
				await waitForHydration(page);
				await expect(page.getByTestId('tree-file')).toHaveCount(0);
			}

			// Opening it by hand makes the panel appear, so the absence above is
			// really the closed panel and not a tree that fails to load.
			await page.getByRole('button', { name: 'Toggle Sidebar' }).click();
			await expect(page.getByTestId('tree-file')).toHaveCount(1);
		});
	});

	test('reopens the last edited file after a reload', async ({ page }) => {
		await gotoEditor(page);
		await page.getByTestId('tree-root').click();
		await createTreeNode(page, 'file', 'notes');
		await page.locator('#markdown-input').fill('# Persisted');
		await waitForNodeContent(page, 'notes', /# Persisted/);

		await page.goto('./');

		await expect(page.getByTestId('active-file-name')).toHaveText('notes');
		await expect(page.locator('#markdown-input')).toHaveValue('# Persisted');
	});
	test('reopens the last opened file after a reload, even if not edited', async ({ page }) => {
		await gotoEditor(page);
		await page.getByTestId('tree-root').click();
		await createTreeNode(page, 'file', 'notes');
		await page.locator('#markdown-input').fill('# Notes');
		await waitForNodeContent(page, 'notes', /# Notes/);

		// welcome is older (by updatedAt) but it is the one opened last.
		await page.locator('[data-name="welcome"]').click();
		await expect(page.getByTestId('active-file-name')).toHaveText('welcome');

		await page.goto('./');
		await expect(page.getByTestId('active-file-name')).toHaveText('welcome');
		await expect(page.getByRole('heading', { name: 'Hello Markdown', level: 1 })).toBeVisible();
	});

	test('a freshly created node keeps its rename field when focus is stolen', async ({ page }) => {
		await gotoEditor(page);
		await page.getByRole('button', { name: 'New file' }).click();
		const input = page.getByTestId('tree-rename-input');
		await expect(input).toBeFocused();

		// Something else grabbing the focus (as a closing menu does) must not
		// confirm the provisional name.
		await page.locator('#markdown-input').evaluate((el: HTMLElement) => el.focus());
		await expect(input).toBeFocused();

		await input.fill('kept');
		await input.press('Enter');
		await expect(page.locator('[data-name="kept"]')).toBeVisible();
	});

	test('double clicking the open file name renames it in the tree too', async ({ page }) => {
		await gotoEditor(page);
		await page.getByTestId('active-file-name').dblclick();
		const input = page.getByTestId('active-file-rename-input');
		await expect(input).toBeFocused();
		await input.fill('renamed');
		await input.press('Enter');

		await expect(page.getByTestId('active-file-name')).toHaveText('renamed');
		await expect(page.locator('[data-name="renamed"]')).toBeVisible();
		await expect(page.locator('[data-name="welcome"]')).toHaveCount(0);
	});

	test('dropping markdown files from the OS adds them to the folder under the pointer', async ({
		page,
	}) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');

		// Synthetic events: the DataTransfer is kept on window between the
		// dragover and the drop so the highlight can be asserted in between.
		// Like a real drag, "dragover" keeps firing (every 50ms) until the drop:
		// the app clears the highlight shortly after the last one, so a single
		// event would let it vanish before a slow browser gets to the assertion.
		type DragState = { __dt: DataTransfer; __dragover: ReturnType<typeof setInterval> };
		const accepted = await page.evaluate(() => {
			const target = document.querySelector<HTMLElement>('[data-name="drafts"]')!;
			const dataTransfer = new DataTransfer();
			dataTransfer.items.add(new File(['# Imported\n\nfrom disk'], 'notes.md', { type: '' }));
			dataTransfer.items.add(new File(['ignored'], 'photo.png', { type: 'image/png' }));
			const state = window as unknown as DragState;
			state.__dt = dataTransfer;
			const fire = () => {
				const event = new DragEvent('dragover', { dataTransfer, bubbles: true, cancelable: true });
				target.dispatchEvent(event);
				return event.defaultPrevented;
			};
			state.__dragover = setInterval(fire, 50);
			return fire();
		});
		expect(accepted).toBe(true);
		await expect(page.locator('[data-name="drafts"]')).toHaveAttribute('data-drop-target', '');

		await page.evaluate(() => {
			const target = document.querySelector<HTMLElement>('[data-name="drafts"]')!;
			const state = window as unknown as DragState;
			clearInterval(state.__dragover);
			target.dispatchEvent(
				new DragEvent('drop', { dataTransfer: state.__dt, bubbles: true, cancelable: true })
			);
		});

		await expect(page.getByTestId('active-file-name')).toHaveText('notes');
		await expect(page.getByRole('heading', { name: 'Imported', level: 1 })).toBeVisible();
		await expect(page.locator('[data-drop-target]')).toHaveCount(0);

		const nodes = await readNodes(page);
		const folder = nodes.find((node) => node.name === 'drafts')!;
		expect(nodes.find((node) => node.name === 'notes')).toMatchObject({
			parentId: folder.id,
			content: '# Imported\n\nfrom disk',
		});
		expect(nodes.find((node) => node.name.startsWith('photo'))).toBeUndefined();
	});

	test('files not updated for over a month are shown as old', async ({ page }) => {
		await gotoEditor(page);
		const row = page.locator('[data-name="welcome"]');
		await expect(row).not.toHaveAttribute('data-old');

		await page.evaluate(
			() =>
				new Promise<void>((resolve, reject) => {
					const request = indexedDB.open('md-preview-files', 1);
					request.onerror = () => reject(request.error);
					request.onsuccess = () => {
						const db = request.result;
						const store = db.transaction('nodes', 'readwrite').objectStore('nodes');
						const all = store.getAll();
						all.onsuccess = () => {
							for (const node of all.result) {
								store.put({ ...node, updatedAt: Date.now() - 40 * 24 * 60 * 60 * 1000 });
							}
							store.transaction.oncomplete = () => {
								db.close();
								resolve();
							};
						};
					};
				})
		);
		await page.reload();
		await waitForHydration(page);

		await expect(row).toHaveAttribute('data-old', '');
		await expect(row).toHaveCSS('opacity', '0.6');
		await expect(row.locator('svg.lucide-file-clock')).toBeVisible();
	});
	test('the search button filters the tree by file name', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'folder', 'drafts');
		await createTreeNodeFrom(page, 'drafts', 'file', 'chapter-one');
		await page.getByTestId('tree-root').click();
		await createTreeNode(page, 'file', 'notes');

		await expect(page.getByTestId('tree-search')).toHaveCount(0);
		await page.getByRole('button', { name: 'Search files' }).click();
		const search = page.getByTestId('tree-search');
		await expect(search).toBeFocused();

		// Matching is case-insensitive and keeps the folders leading to the match.
		await search.fill('CHAPTER');
		await expect(page.getByTestId('tree-file')).toHaveCount(1);
		await expect(page.getByTestId('tree-file')).toHaveAttribute('data-name', 'chapter-one');
		await expect(page.getByTestId('tree-folder')).toHaveAttribute('data-name', 'drafts');

		await search.fill('nothing-matches');
		await expect(page.getByTestId('tree-file')).toHaveCount(0);
		await expect(page.getByTestId('tree-search-empty')).toBeVisible();

		// Escape closes the bar and brings the whole tree back.
		await search.press('Escape');
		await expect(page.getByTestId('tree-search')).toHaveCount(0);
		await expect(page.getByTestId('tree-file')).toHaveCount(3);
	});
});
