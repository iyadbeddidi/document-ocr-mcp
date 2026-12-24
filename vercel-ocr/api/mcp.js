import { createMcpHandler } from "mcp-handler";
import { z } from "zod";
import { createWorker } from "tesseract.js";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createCanvas } from "@napi-rs/canvas";

const maxBytes = 3 * 1024 * 1024;
const languages = new Set(["eng", "fra", "ara"]);

async function downloadChatGPTFile(downloadUrl) {
  let url;
  try {
    url = new URL(downloadUrl);
  } catch {
    throw new Error("ChatGPT did not provide a valid file download URL.");
  }
  if (url.protocol !== "https:" || url.hostname !== "files.oaiusercontent.com" || url.port || url.username || url.password) {
    throw new Error("Only HTTPS file URLs supplied by ChatGPT are supported.");
  }

  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15000) });
  if (!response.ok || !response.body) throw new Error("Could not download the attached file from ChatGPT.");
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
    await response.body.cancel();
    throw new Error("Maximum upload is 3 MiB.");
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new Error("Maximum upload is 3 MiB.");
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks, total);
}

async function readDocument(bytes, { language, start_page, end_page }) {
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

const options = {
  language: z.enum(["eng", "fra", "ara"]).default("eng"),
  start_page: z.number().int().min(1).default(1),
  end_page: z.number().int().min(1).optional(),
};

async function ocrResult(bytes, args) {
  const result = await readDocument(bytes, args);
  return { content: [{ type: "text", text: JSON.stringify(result) }] };
}

const handler = createMcpHandler((server) => {
  server.registerTool(
    "read_document",
    {
      title: "Read Document",
      description: "Extract text from base64 image or PDF contents up to 3 MiB and five PDF pages per call. For a ChatGPT attachment use read_attachment.",
      inputSchema: z.object({ file_b64: z.string().max(4 * Math.ceil(maxBytes / 3)), ...options }),
    },
    async (args) => {
      const bytes = Buffer.from(args.file_b64, "base64");
      if (!bytes.length || bytes.length > maxBytes || bytes.toString("base64").replace(/=+$/, "") !== args.file_b64.replace(/=+$/, "")) {
        throw new Error("Provide valid standard base64 file contents up to 3 MiB.");
      }
      return ocrResult(bytes, args);
    },
  );
  server.registerTool(
    "read_attachment",
    {
      title: "Read ChatGPT Attachment",
      description: "Extract text from an attached image or PDF up to 3 MiB. Attach the file in ChatGPT and use this tool; do not ask for base64. Each PDF call handles up to five pages. Supports English, French, and Arabic.",
      inputSchema: z.object({
        file: z.object({
          download_url: z.string().url(),
          file_id: z.string(),
          mime_type: z.string().optional(),
          file_name: z.string().optional(),
        }).strict(),
        ...options,
      }),
      _meta: { "openai/fileParams": ["file"] },
    },
    async (args) => {
      return ocrResult(await downloadChatGPTFile(args.file.download_url), args);
    },
  );
}, {
  serverInfo: {
    name: "IYAD OCR",
    version: "1.0.0",
    icons: [{
      src: "https://document-ocr-mcp-me-a7b5.vercel.app/icon.png",
      mimeType: "image/png",
      sizes: ["1024x1024"],
    }],
  },
  verboseLogs: false,
});

export default { fetch: handler };
