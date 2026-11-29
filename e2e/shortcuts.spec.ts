import { expect, test } from '@playwright/test';
import { gotoEditor, waitForNodeContent } from './helpers';

test.describe('Keyboard shortcuts', () => {
	test('editor formatting', async ({ page }) => {
		await gotoEditor(page);
		const input = page.locator('#markdown-input');
		await input.fill('word');
		await input.press('Control+a');
		await input.press('Control+i');
		await expect(input).toHaveValue('*word*');
		await input.press('Control+i');
		await expect(input).toHaveValue('word');
		await input.press('Control+a');
		await input.press('Control+Shift+b');
		await expect(input).toHaveValue('**word**');

		await input.fill('- item');
		await input.press('Control+a');
		await input.press('Tab');
		await expect(input).toHaveValue('  - item');
		await input.press('Shift+Tab');
		await expect(input).toHaveValue('- item');
	});

	test('app shortcuts', async ({ page }) => {
		await gotoEditor(page);
		const input = page.locator('#markdown-input');
		await input.fill('saved quickly');
		await input.press('Control+s');
		await waitForNodeContent(page, 'welcome', /saved quickly/);

		await page.keyboard.press('Control+k');
		await expect(page.getByPlaceholder(/search/i).first()).toBeFocused();

		await page.keyboard.press('Control+/');
		await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
		await page.keyboard.press('Escape');
		await expect(page.getByTestId('shortcuts-dialog')).toBeHidden();

		// Layouts where "/" needs Shift (Italian: Shift+7) still open the help.
		await page.evaluate(() =>
			document.body.dispatchEvent(
				new KeyboardEvent('keydown', { key: '/', ctrlKey: true, shiftKey: true, bubbles: true })
			)
		);
		await expect(page.getByTestId('shortcuts-dialog')).toBeVisible();
	});
});
