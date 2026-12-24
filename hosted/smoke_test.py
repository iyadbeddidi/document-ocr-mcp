"""Run against a freshly started hosted OCR container using synthetic documents."""
import asyncio
import base64
import io
import os
import secrets
import subprocess
import sys
import time

import httpx
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client
from PIL import Image, ImageDraw, ImageFont


def page(text):
    image = Image.new("RGB", (800, 160), "white")
    ImageDraw.Draw(image).text((20, 20), text, font=ImageFont.load_default(size=52), fill="black")
    return image


async def main():
    url = "http://127.0.0.1:10000/mcp"
    headers = {"Authorization": "Bearer " + os.environ["OCR_TOKEN"]}
    async with httpx.AsyncClient() as client:
        assert (await client.get("http://127.0.0.1:10000/health")).text == "ok"
        assert (await client.post(url)).status_code == 401
        assert (await client.post(url, headers=headers, content=b"x" * 6_300_000)).status_code == 413
    async with streamablehttp_client(url, headers=headers) as (r, w, _):
        async with ClientSession(r, w) as session:
            await session.initialize()
            assert [tool.name for tool in (await session.list_tools()).tools] == ["read_document"]
            for kind in ("PNG", "PDF"):
                buf = io.BytesIO()
                options = {"save_all": True, "append_images": [page("Second page")]} if kind == "PDF" else {}
                page("Invoice 123").save(buf, kind, **options)
                args = {"file_b64": base64.b64encode(buf.getvalue()).decode(), "language": "eng"}
                result = await session.call_tool("read_document", args)
                assert not result.isError, result.content
                data = result.structuredContent
                assert "123" in data["pages"][0]["text"], data
                if kind == "PDF":
                    assert data["page_count"] == 2 and "Second" in data["pages"][1]["text"], data
                    first = await session.call_tool("read_document", dict(args, end_page=1))
                    assert first.structuredContent["next_page"] == 2
                    result = await session.call_tool("read_document", dict(args, start_page=2))
                    assert [p["page"] for p in result.structuredContent["pages"]] == [2]
            invalid = await session.call_tool("read_document", {"file_b64": "!invalid!"})
            assert invalid.isError
    print("Passed authentication, size limit, MCP discovery, image OCR, PDF OCR and pagination.")


if __name__ == "__main__":
    if "--start-server" in sys.argv:
        os.environ["OCR_TOKEN"] = secrets.token_hex(32)
        server = subprocess.Popen([sys.executable, "app.py"])
        try:
            with httpx.Client(timeout=1, trust_env=False) as client:
                for _ in range(60):
                    if server.poll() is not None:
                        raise RuntimeError("Server exited during startup")
                    try:
                        if client.get("http://127.0.0.1:10000/health").is_success:
                            break
                    except httpx.ConnectError:
                        pass
                    time.sleep(0.25)
                else:
                    raise RuntimeError("Server startup timed out")
            asyncio.run(main())
        finally:
            server.terminate()
            server.wait(timeout=10)
    else:
        asyncio.run(main())
