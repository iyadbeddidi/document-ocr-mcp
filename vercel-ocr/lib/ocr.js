import { createWorker } from "tesseract.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";

export const maxBytes = 3 * 1024 * 1024;
const languages = new Set(["eng", "fra", "ara"]);

export async function readDocument(bytes, { language, start_page, end_page }) {
  if (!languages.has(language)) throw new Error("Choose eng, fra, or ara.");
  if (!bytes.length) throw new Error("The attached file is empty.");

  const worker = await createWorker(language, 1, {
    langPath: "https://tessdata.projectnaptha.com/4.0.0",
    cacheMethod: "none",
  });
  try {
    const pages = [];
    if (bytes.subarray(0, 5).toString() === "%PDF-") {
      const pdf = await getDocument({ data: new Uint8Array(bytes), useSystemFonts: false }).promise;
      const last = end_page ?? Math.min(pdf.numPages, start_page + 4);
      if (!Number.isInteger(start_page) || !Number.isInteger(last) ||
          start_page < 1 || last > pdf.numPages || start_page > last || last - start_page >= 5) {
        throw new Error(`Choose 1–5 pages in the range 1–${pdf.numPages}.`);
      }
      for (let pageNumber = start_page; pageNumber <= last; pageNumber += 1) {
        const page = await pdf.getPage(pageNumber);
        const baseViewport = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 2000 / Math.max(baseViewport.width, baseViewport.height)) });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext("2d"), viewport }).promise;
        const { data } = await worker.recognize(await canvas.encode("png"));
        pages.push({ page: pageNumber, text: data.text.trim() });
      }
      return { page_count: pdf.numPages, pages, next_page: last < pdf.numPages ? last + 1 : null };
    }

    const { data } = await worker.recognize(bytes);
    return { page_count: 1, pages: [{ page: 1, text: data.text.trim() }], next_page: null };
  } finally {
    await worker.terminate();
  }
}
