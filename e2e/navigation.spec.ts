import { expect, test } from '@playwright/test';
import { createTreeNode, dropFiles, gotoEditor } from './helpers';

test.describe('Browser history', () => {
	test('back and forward walk through documents and attachments', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'file', 'second');
		await expect(page.getByTestId('active-file-name')).toHaveText('second');

		await dropFiles(page, [
			{ name: 'data.json', mimeType: 'application/json', base64: Buffer.from('{}').toString('base64') },
		]);
		await page.getByTestId('tree-attachments-toggle').click();
		await page.getByTestId('tree-attachment').click();
		await expect(page.getByTestId('attachment-viewer')).toBeVisible();

		await page.goBack();
		await expect(page.getByTestId('attachment-viewer')).toHaveCount(0);
		await expect(page.getByTestId('active-file-name')).toHaveText('second');

		await page.goBack();
		await expect(page.getByTestId('active-file-name')).toHaveText('welcome');

		await page.goForward();
		await expect(page.getByTestId('active-file-name')).toHaveText('second');
	});

	test('a reload keeps the document in the URL, an unknown id falls back', async ({ page }) => {
		await gotoEditor(page);
		await createTreeNode(page, 'file', 'second');
		await expect(page).toHaveURL(/\?doc=/);
		await page.reload();
		await expect(page.getByTestId('active-file-name')).toHaveText('second');

		await page.goto('./?doc=does-not-exist');
		await expect(page.getByTestId('active-file-name')).not.toHaveText('');
	});
});
