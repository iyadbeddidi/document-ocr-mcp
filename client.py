import asyncio, os, sys, json, base64, time
from pathlib import Path
from mcp import ClientSession
from mcp.client.streamable_http import streamablehttp_client

async def main():
    headers = {"Authorization":"Bearer "+os.environ["MCP_TOKEN"]}
    async with streamablehttp_client("https://"+os.environ["DOMAIN"]+"/mcp",headers=headers) as (r,w,_):
        async with ClientSession(r,w) as c:
            await c.initialize()
            print([t.name for t in (await c.list_tools()).tools],file=sys.stderr)
            async def call(name, args):
                res = await c.call_tool(name,args)
                if res.isError:
                    raise RuntimeError(res.content[0].text)
                return json.loads(res.content[0].text)
            if len(sys.argv)==1: return
            if sys.argv[1]=="--resume":
                job = sys.argv[2]
            else:
                path=Path(sys.argv[1])
                if path.stat().st_size>4194304: raise ValueError("File exceeds 4 MiB")
                result=await call("submit_ocr",{"file_b64":base64.b64encode(path.read_bytes()).decode()})
                job=result["id"]
            print("Job",job,file=sys.stderr)
            for _ in range(120):
                result=await call("get_ocr",{"job_id":job})
                status=result["status"]
                print(status,file=sys.stderr)
                if status=="COMPLETED":
                    print(result["output"]["text"])
                    return
                if status not in ("IN_QUEUE","IN_PROGRESS"):
                    raise RuntimeError(result)
                await asyncio.sleep(10)
            raise TimeoutError("Use --resume with the job ID")
asyncio.run(main())
