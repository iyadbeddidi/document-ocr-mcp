import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { createWorker } from "tesseract.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";

const maxBytes = 3 * 1024 * 1024;
const languages = new Set(["eng", "fra", "ara"]);

async function readDocument({ file_b64, language, start_page, end_page }) {
  if (!languages.has(language)) throw new Error("Choose eng, fra, or ara.");
  if (file_b64.length > Math.ceil(maxBytes * 4 / 3)) throw new Error("Maximum upload is 3 MiB.");
  const bytes = Buffer.from(file_b64, "base64");
  if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64").replace(/=+$/, "") !== file_b64.replace(/=+$/, "")) {
    throw new Error("Provide valid standard base64 file contents up to 3 MiB.");
  }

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

const handler = createMcpHandler((server) => {
  server.registerTool(
    "read_document",
    {
      description: "OCR an uploaded image or PDF using CPU. Send standard base64 contents. PDF calls handle up to five pages. Supported languages: eng, fra, ara.",
      inputSchema: {
        file_b64: z.string(),
        language: z.enum(["eng", "fra", "ara"]).default("eng"),
        start_page: z.number().int().min(1).default(1),
        end_page: z.number().int().min(1).optional(),
      },
    },
    async (args) => {
      const result = await readDocument(args);
      return { content: [{ type: "text", text: JSON.stringify(result) }] };
    },
  );
}, { maxDuration: 300, verboseLogs: false });

export { handler as GET, handler as POST };
