# IYAD OCR MCP

Hosted MCP endpoint: `https://document-ocr-mcp-me-a7b5.vercel.app/api/mcp`

## Connect another AI agent

In the agent app's MCP settings, choose **Add MCP server** (or **Add remote server**) and enter the hosted endpoint above. The client must support remote **Streamable HTTP MCP** servers. If the app uses an `mcpServers` JSON configuration, add:

```json
{
  "mcpServers": {
    "document-ocr": {
      "url": "https://document-ocr-mcp-me-a7b5.vercel.app/api/mcp"
    }
  }
}
```

After saving the configuration, reconnect to the MCP server or restart the agent app if it requires that. Ask the agent to use its `read_document` tool to OCR a file.

## Tool input

The agent must read the image or PDF and send its raw file contents encoded as standard base64. Do not include a `data:` URL prefix. The tool returns OCR text. It supports files up to 3 MiB, up to five PDF pages per call, and English (`eng`), French (`fra`), or Arabic (`ara`).

Example tool input:

```json
{
  "file_b64": "<base64-encoded image or PDF>",
  "language": "eng",
  "start_page": 1
}
```

`end_page` is optional. For PDFs with more than five pages, make another call with `start_page` set to the previous response's `next_page`.

The endpoint is public and does not require Vercel Authentication. Anyone with the URL can call OCR, so public requests can use the project's Vercel Hobby quota.

Requests are processed in memory; the app does not save uploaded files. The Vercel Hobby deployment is subject to Vercel's free plan limits.

## Clients and file access

Use `read_attachment` for ChatGPT attachments. For clients that can read files and call HTTP, POST the original binary contents to `/api/ocr`. For example, from PowerShell:

```powershell
curl.exe --fail-with-body --data-binary "@newspaper.jpg" -H "Content-Type: application/octet-stream" "https://document-ocr-mcp-me-a7b5.vercel.app/api/ocr?language=eng"
```

The response contains `page_count`, `pages`, and `next_page`. For a longer PDF, resend the same file with `start_page` set to the cursor. MCP clients can also call `read_document` with base64 generated directly from file bytes. If the agent has no access to the original bytes, open [the upload page](https://document-ocr-mcp-me-a7b5.vercel.app/upload.html), select the original file, then copy the returned text into the chat.
