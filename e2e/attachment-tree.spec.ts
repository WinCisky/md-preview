import { expect, test, type Page } from '@playwright/test';
import { PNG_1X1_BASE64, dropFiles, gotoEditor, waitForNodeContent } from './helpers';

const b64 = (text: string) => Buffer.from(text).toString('base64');

/**
 * Real (tiny) files for the media previews: WebKit's PDF and audio pipelines
 * stall the page for a long time on truncated junk, which a real PDF or MP3
 * never makes them do.
 */
function minimalPdf(): string {
	const objects = [
		'<</Type/Catalog/Pages 2 0 R>>',
		'<</Type/Pages/Kids[3 0 R]/Count 1>>',
		'<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>',
	];
	let pdf = '%PDF-1.4\n';
	const offsets = objects.map((object, index) => {
		const offset = pdf.length;
		pdf += `${index + 1} 0 obj${object}endobj\n`;
		return offset;
	});
	const xref = pdf.length;
	pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
	pdf += offsets.map((offset) => `${String(offset).padStart(10, '0')} 00000 n \n`).join('');
	pdf += `trailer<</Size ${objects.length + 1}/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF\n`;
	return b64(pdf);
}

/** Half a second of silence: MPEG-1 Layer III frames (128 kbit/s, 44.1 kHz) with zeroed data. */
function silentMp3(): string {
	const frame = Buffer.alloc(417);
	frame.set([0xff, 0xfb, 0x90, 0x64]);
	return Buffer.concat(Array(20).fill(frame)).toString('base64');
}

const FILES = [
	{ name: 'pic.png', mimeType: 'image/png', base64: PNG_1X1_BASE64 },
	{ name: 'spec.pdf', mimeType: 'application/pdf', base64: minimalPdf() },
	{ name: 'data.json', mimeType: 'application/json', base64: b64('{"a":1,"b":[2,3]}') },
	{ name: 'song.mp3', mimeType: 'audio/mpeg', base64: silentMp3() },
	{ name: 'bundle.zip', mimeType: 'application/zip', base64: b64('PK') },
	{ name: 'table.csv', mimeType: 'text/csv', base64: b64('a,b\n1,2\n') },
];

type Attachment = (typeof FILES)[number];
const file = (name: string): Attachment => FILES.find((candidate) => candidate.name === name)!;
const row = (page: Page, name: string) =>
	page.locator(`[data-testid="tree-attachment"][data-name="${name}"]`);

/** Attaches `files` to the open document and opens its attachment list. */
async function attachAndList(page: Page, files: Attachment[]) {
	await gotoEditor(page);
	await dropFiles(page, files);
	const toggle = page.getByTestId('tree-attachments-toggle');
	await expect(toggle).toBeVisible();
	await toggle.click();
	await expect(page.getByTestId('tree-attachment')).toHaveCount(files.length);
}

test.describe('Attachments in the tree', () => {
	// PDF and audio have tests of their own, each ending as soon as the player
	// is on the page: they start the browser's PDF and media machinery, which
	// can keep the page busy well after that, and must not hold up other checks.
	test('lists attachments under their document and previews them', async ({ page }) => {
		await attachAndList(page, FILES);

		await row(page, 'pic.png').click();
		await expect(page.getByTestId('viewer-image')).toBeVisible();
		await expect(page.getByTestId('attachment-details')).toContainText('image/png');

		await row(page, 'data.json').click();
		await expect(page.getByTestId('viewer-text')).toContainText('"b": [');

		await row(page, 'table.csv').click();
		await expect(page.getByTestId('viewer-sheet').locator('td').first()).toHaveText('a');

		await row(page, 'bundle.zip').click();
		await expect(page.getByTestId('viewer-other')).toBeVisible();
		await expect(page.getByTestId('attachment-download')).toBeVisible();

		// Back to the document: the editor is still there.
		await page.getByTestId('attachment-back').click();
		await expect(page.getByTestId('attachment-viewer')).toHaveCount(0);
		await expect(page.locator('#markdown-input')).toBeVisible();
	});

	test('previews a PDF in a frame', async ({ page }) => {
		await attachAndList(page, [file('spec.pdf')]);
		await row(page, 'spec.pdf').click();
		await expect(page.getByTestId('attachment-details')).toContainText('application/pdf');
		await expect(page.getByTestId('viewer-pdf')).toBeAttached();
	});

	test('plays audio with the native player', async ({ page }) => {
		await attachAndList(page, [file('song.mp3')]);
		await row(page, 'song.mp3').click();
		await expect(page.getByTestId('attachment-details')).toContainText('audio/mpeg');
		await expect(page.getByTestId('viewer-audio')).toBeAttached();
	});

	test('removing the reference removes the attachment from the tree', async ({ page }) => {
		await gotoEditor(page);
		await dropFiles(page, [file('bundle.zip')]);
		await expect(page.getByTestId('tree-attachments-toggle')).toBeVisible();

		await page.locator('#markdown-input').fill('nothing here');
		await waitForNodeContent(page, 'welcome', /nothing here/);
		await expect(page.getByTestId('tree-attachments-toggle')).toHaveCount(0);
	});
});
