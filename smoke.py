import asyncio, os, base64
from unittest.mock import patch
os.environ.update(RUNPOD_ENDPOINT_ID="test",RUNPOD_API_KEY="test",OCR_INBOX=".")
from server import mcp
async def test():
    print([t.name for t in await mcp.list_tools()])
    with patch("server.httpx.request") as req:
        req.return_value.json.return_value = {"id":"abc","status":"IN_QUEUE"}
        print(await mcp.call_tool("submit_ocr",{"file_b64":base64.b64encode(b"%PDF-test").decode()}))
        req.return_value.json.return_value = {"status":"COMPLETED","output":{"text":"hello"}}
        print(await mcp.call_tool("get_ocr",{"job_id":"abc"}))
asyncio.run(test())
