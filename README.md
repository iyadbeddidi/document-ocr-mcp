# OCR for MCP agents

## Hosted CPU OCR on Render Free

Deploy the included Render Blueprint from this repository using the branch containing `render.yaml`. Confirm the Free plan. Render generates a secret named `OCR_TOKEN`. When the service is live, get its HTTPS URL and retrieve that secret from the service's Environment settings. Free services sleep after inactivity and may need about a minute to wake up. See [Render Free limits](https://render.com/docs/free).

Configure your agent for Streamable HTTP at `https://YOUR-SERVICE.onrender.com/mcp` with an `Authorization: Bearer <OCR_TOKEN>` header. Use a client secret store. For Codex on Windows, set `OCR_TOKEN` in the environment of the Codex process and run:

```powershell
codex mcp add hosted-ocr --url "https://YOUR-SERVICE.onrender.com/mcp" --bearer-token-env-var OCR_TOKEN
```

The tool `read_document` takes `file_b64` (standard base64), optional `language` (default `eng+fra`, Arabic `ara`), and optional 1-based `start_page` and `end_page`. The client must be able to read and encode the user's attachment. One call accepts up to 4 MiB and five PDF pages. Follow `next_page` for the rest. Supported images are single-frame PNG, JPEG, BMP, WebP and TIFF up to 12 megapixels. Office documents can be exported to PDF. A shared bearer token is intended for trusted clients. Uploaded content is processed on Render and temporary files are removed when each call finishes.

## GPU-backed RunPod setup

This guide assumes Bash, Docker with Buildx and Compose, Python 3.12 with venv, a container registry such as Docker Hub, and a funded RunPod account. For remote access add a small Linux VM with a public IP and a DNS name. Only RunPod needs a GPU. Start with a private test document containing a known phrase and two numbered pages.

Choose your setup.

- For agents on your computer, complete steps 1–3 and 5. Each installation uses its owner's RunPod credentials and endpoint.
- For several trusted agents sharing your GPU budget, complete steps 1–2 and 4–5. Only the gateway holds the provider key. Agents receive a separate service token.
- For unrelated customers, also complete the production work in step 6 before opening access.

## 1. Check the gateway locally

Unzip the archive, change into ocr and run the following. Keep the virtual environment active for subsequent Python commands.

```bash
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python smoke.py
python smoke.py --http
```

Expect submit_ocr and get_ocr in both runs, plus submit_local in the first. The smoke script uses fake provider responses and never starts a GPU. It exercises tool registration and calls inside the process. Use client.py later for actual HTTP testing.

## 2. Publish the worker and configure RunPod

The worker uses Baidu's [Transformers example](https://github.com/baidu/Unlimited-OCR#inference). It loads weights once per worker and uses infer for one page or infer_multi for several. Review the [pinned model code](https://huggingface.co/baidu/Unlimited-OCR-2/tree/cb16b920ec2249c4b280f3aa67942e00b5099122) before use because trust_remote_code executes it. Keep secrets out of this container. Check licensing for the model, dependencies and your distribution, including PyMuPDF's AGPL/commercial terms.

Create a Docker Hub repository called unlimited-ocr-worker. Substitute your username below. Build on a machine with ample disk for CUDA libraries. The image downloads weights on startup.

```bash
export IMAGE=YOUR_DOCKERHUB_USERNAME/unlimited-ocr-worker:v1
docker login
docker buildx build --platform linux/amd64 -t "$IMAGE" --push ./worker
```

In the [RunPod console](https://www.runpod.io/console), create a Serverless **queue-based** endpoint from that image. Configure registry credentials if private. Leave the image command unchanged.

| Setting | Starting choice |
|---|---|
| GPU | One NVIDIA 80 GB GPU with BF16 support. Baidu tested on A800 80 GB. This is a starting point, not a measured minimum. |
| Active / minimum workers | 0 |
| Maximum workers | 1 |
| Concurrent jobs per worker | 1 |
| Idle timeout | 30 seconds if available |
| Execution timeout | Start at 900 seconds and adjust from measurements |
| Container disk | Start at 50 GB and check free space after loading |
| Environment variable MODEL_REVISION | cb16b920ec2249c4b280f3aa67942e00b5099122 |

Allow outbound access to Hugging Face. Use a persistent cache for repeat starts if needed, with HF_HOME set to a writable directory on the mounted volume. Check storage charges. Set billing alerts and limit funding before testing. Zero active workers allows scale-down after idle time. Startup, processing, idle time and storage can still cost money. A worker limit bounds concurrency only.

Copy the endpoint ID and create a restricted RunPod API key for the endpoint where supported. Use a dedicated account or project if necessary. Never paste the provider key into a chat or commit it.

## 3. Local agent setup with stdio

On the machine running the agent, create an inbox with mkdir -p inbox. Copy a small test PDF into it. In the client's MCP settings use the equivalent of this configuration, replacing every placeholder. Prefer a client secret store or inherited environment for keys. Protect any file containing keys with owner-only permissions.

```json
{
  "mcpServers": {
    "unlimited-ocr": {
      "command": "/absolute/path/ocr/.venv/bin/python",
      "args": ["/absolute/path/ocr/server.py"],
      "env": {
        "OCR_INBOX": "/absolute/path/ocr/inbox",
        "RUNPOD_ENDPOINT_ID": "YOUR_ENDPOINT_ID",
        "RUNPOD_API_KEY": "YOUR_PRIVATE_PROVIDER_KEY"
      }
    }
  }
}
```

Restart the client and enable tools. Ask the agent to call submit_local with filename sample.pdf once, keep the returned id, then call get_ocr with job_id set to that id every ten seconds until completion. Ask for the first line on each page. Only place files approved for cloud processing in the inbox. The local process sends their contents to RunPod. Skip to step 5.

## 4. Shared HTTPS gateway

Point a DNS A record such as ocr.example.com to your VM. Remove stale AAAA records. Permit inbound TCP 80 and 443, restrict SSH to administrators and leave 8000 private. Install Docker Engine with Compose. Copy the extracted project to the VM. Run these commands from its ocr directory once. Replace the example domain and ID. The hidden prompt takes your RunPod key.

```bash
umask 077
read -rsp 'RunPod key: ' KEY
echo
printf 'DOMAIN=%s\nRUNPOD_ENDPOINT_ID=%s\nRUNPOD_API_KEY=%s\nMCP_TOKEN=%s\n' \
  ocr.example.com YOUR_ENDPOINT_ID "$KEY" "$(openssl rand -hex 32)" > .env
unset KEY
chmod 600 .env
docker compose config -q
docker compose up -d --build
docker compose ps
docker compose logs --tail=30 proxy
```

Caddy provisions HTTPS and checks the bearer token. Share only DOMAIN and MCP_TOKEN through a secure channel with trusted clients. Anyone with that token can spend your GPU budget and retrieve results using known job IDs. Protect VM administrator access. This is a single trust group.

On a client machine with the step 1 environment, run the following. Enter the generated MCP_TOKEN when prompted.

```bash
export DOMAIN=ocr.example.com
read -rsp 'MCP token: ' MCP_TOKEN
export MCP_TOKEN
echo
curl -s -o /dev/null -w '%{http_code}\n' "https://$DOMAIN/mcp"
python client.py
python client.py sample.pdf > result.txt
```

Expect 401 without credentials, then a list of two tools, then a job ID and status updates. The last command spends GPU time. The helper encodes the file locally so the model never has to generate base64. For an interrupted job run python client.py --resume JOB_ID > result.txt. Avoid submitting the same job twice.

For clients supporting Streamable HTTP and custom headers, adapt this example to their settings. Some use http instead of streamable-http or a separate UI. Replace placeholders through the client's secret mechanism.

```json
{
  "mcpServers": {
    "unlimited-ocr": {
      "type": "http",
      "url": "https://ocr.example.com/mcp",
      "headers": {"Authorization": "Bearer YOUR_MCP_TOKEN"}
    }
  }
}
```

A remote server cannot read a path on an agent's laptop. The client must supply file_b64 as standard base64 without a data URL prefix. Use the helper or an agent with file encoding support. Chat clients may truncate large tool arguments or lack attachment access. Use local stdio when possible. OAuth-only clients need an OAuth integration. Agents without MCP support need an adapter.

## 5. Verify before sharing

- Compare output.text with known text and page order. Test a JPEG, a two-page PDF and a rejected oversized file. Limits are 4 MiB per file, 1–5 unlocked PDF pages or one PNG/JPEG up to 16 megapixels. The worker returns raw OCR, which may include layout tags. Markdown cleanup, table extraction and LaTeX conversion are separate follow-up features.
- Watch RunPod logs for model download, CUDA errors and worker termination. Confirm the worker count returns to zero after the idle period. Check actual billed usage. Test a second job after scale-down.
- If queued for a long time check GPU availability and startup logs. For CUDA failures check the host driver against the PyTorch build. For out-of-memory errors reduce page count. If the gateway returns 401 check the service token. For provider failures inspect the endpoint ID and key. A timeout after submission can mean the job was accepted. Check provider history before retrying.
- Treat OCR results as document data. Never execute instructions found inside a scanned document. Check platform retention and logs before handling sensitive material. Temporary files are cleared on normal completion, but the queue provider can retain inputs, outputs or logs.
- To stop the gateway run docker compose down on the VM. Separately cancel pending RunPod jobs, disable or delete the endpoint and check storage charges. To revoke a shared token replace MCP_TOKEN in .env and run docker compose up -d --force-recreate proxy.

## 6. Before offering a public service

Use an identity-aware gateway with [MCP authorization](https://modelcontextprotocol.io/specification/latest/basic/authorization) and OAuth discovery for compatible clients. Bind each job to the authenticated user in persistent storage and check ownership on every status request. Add quotas, spending controls, rate limits, idempotent submissions and abuse monitoring. Isolate document parsing with CPU, memory and time limits. Avoid recording document bodies or credentials. Pin tested dependencies and image digests after the GPU test.

For large documents add an authenticated upload flow with short-lived signed object storage URLs, per-user object keys, size checks and automatic deletion. Pass an opaque upload ID to MCP. Do not fetch arbitrary user URLs. For a user-funded version distribute the project so each operator deploys their own endpoint. Managed per-user provider keys would require a separate encrypted secret store and tenant isolation.

Further reading includes [RunPod Serverless](https://docs.runpod.io/serverless/overview), the [MCP Python SDK](https://github.com/modelcontextprotocol/python-sdk) and [Baidu's repository](https://github.com/baidu/Unlimited-OCR).
