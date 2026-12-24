import { maxBytes, readDocument } from "../lib/ocr.js";

const reply = (body, status = 200, headers = {}) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });

export default { async fetch(request) {
  if (request.method !== "POST") return reply({ error: "POST the original file bytes." }, 405, { Allow: "POST" });
  const query = new URL(request.url).searchParams;
  const language = query.get("language") ?? "eng";
  const start_page = Number(query.get("start_page") ?? 1);
  const end_page = query.has("end_page") ? Number(query.get("end_page")) : undefined;
  if (!["eng", "fra", "ara"].includes(language) || !Number.isSafeInteger(start_page) || start_page < 1 ||
      (end_page !== undefined && (!Number.isSafeInteger(end_page) || end_page < start_page || end_page - start_page >= 5))) {
    return reply({ error: "Choose eng, fra, or ara and a range of one to five consecutive pages starting at 1 or later." }, 400);
  }
  if (!request.body) return reply({ error: "Supply a PDF or image as the request body." }, 400);
  const chunks = [];
  let size = 0;
  for await (const chunk of request.body) {
    size += chunk.byteLength;
    if (size > maxBytes) return reply({ error: "Maximum upload is 3 MiB." }, 413);
    chunks.push(chunk);
  }
  if (!size) return reply({ error: "The file is empty." }, 400);
  try {
    return reply(await readDocument(Buffer.concat(chunks, size), { language, start_page, end_page }));
  } catch (error) {
    if (error.message?.startsWith("Choose 1–5 pages")) return reply({ error: error.message }, 400);
    return reply({ error: "OCR could not process this file." }, 422);
  }
} };
