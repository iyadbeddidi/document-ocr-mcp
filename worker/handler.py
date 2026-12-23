import base64, io, tempfile, os
from pathlib import Path
import torch, runpod, pymupdf
from PIL import Image
from transformers import AutoModel, AutoTokenizer

opts = dict(revision=os.environ["MODEL_REVISION"], trust_remote_code=True)
name = "baidu/Unlimited-OCR-2"
tok = AutoTokenizer.from_pretrained(name, **opts)
model = AutoModel.from_pretrained(name, use_safetensors=True, torch_dtype=torch.bfloat16, **opts).eval().cuda()

@torch.inference_mode()
def handler(job):
    raw = base64.b64decode(job["input"]["file"], validate=True)
    if len(raw)>4194304:
        raise ValueError("Too large")
    with tempfile.TemporaryDirectory() as tmp:
        pages = []
        if raw.startswith(b"%PDF-"):
            with pymupdf.open(stream=raw,filetype="pdf") as pdf:
                if pdf.needs_pass or not 1 <= len(pdf) <= 5:
                    raise ValueError("Use 1-5 unlocked pages")
                for page in pdf:
                    scale = min(2.5, 2200/max(page.rect.width,page.rect.height))
                    path = str(Path(tmp)/f"{len(pages)}.png")
                    page.get_pixmap(matrix=pymupdf.Matrix(scale,scale)).save(path)
                    pages.append(path)
        else:
            with Image.open(io.BytesIO(raw), formats=["PNG","JPEG"]) as im:
                if im.width*im.height>16000000:
                    raise ValueError("Maximum 16 megapixels")
                pages.append(str(Path(tmp)/"image.png"))
                im.convert("RGB").save(pages[0])
        args = dict(output_path=tmp+"/output",save_results=True)
        if len(pages)==1:
            text = model.infer(tok,image_file=pages[0],**args)
        else:
            text,_ = model.infer_multi(tok,image_files=pages,**args)
        if not isinstance(text,str) or not text.strip():
            raise RuntimeError("No OCR text returned")
        return {"pages":len(pages),"text":text}

runpod.serverless.start({"handler":handler})
