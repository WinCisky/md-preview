/** Extracts the text of each slide of a .pptx (a zip of XML files). */

import { unzipSync } from "fflate";

export interface Slide {
	number: number;
	paragraphs: string[];
}

export async function extractPptxSlides(blob: Blob): Promise<Slide[]> {
	const files = unzipSync(new Uint8Array(await blob.arrayBuffer()), {
		filter: (file) => /^ppt\/slides\/slide\d+\.xml$/.test(file.name),
	});
	const decoder = new TextDecoder();
	const slides: Slide[] = [];
	for (const [path, bytes] of Object.entries(files)) {
		const number = Number(/slide(\d+)\.xml$/.exec(path)![1]);
		const doc = new DOMParser().parseFromString(decoder.decode(bytes), "application/xml");
		const paragraphs: string[] = [];
		for (const p of Array.from(doc.getElementsByTagName("a:p"))) {
			const text = Array.from(p.getElementsByTagName("a:t"))
				.map((t) => t.textContent ?? "")
				.join("");
			if (text.trim()) paragraphs.push(text);
		}
		slides.push({ number, paragraphs });
	}
	return slides.sort((a, b) => a.number - b.number);
}
