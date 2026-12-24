import base64
import binascii
import io
import re
import subprocess
import tempfile
from pathlib import Path

from PIL import Image, ImageOps, UnidentifiedImageError

MAX_BYTES = 4 * 1024 * 1024
LANGUAGES = {"eng", "fra", "ara"}


def run_command(args, timeout):
    try:
        return subprocess.run(
            ["prlimit", "--as=402653184", "--fsize=33554432", "--", *args],
            check=True, capture_output=True, timeout=timeout,
        ).stdout.decode("utf-8")
    except subprocess.TimeoutExpired:
        raise ValueError("Processing timed out. Try a smaller page or image.") from None
    except subprocess.CalledProcessError:
        raise ValueError("Could not process the document within the service limits.") from None


def recognize(file_b64, language, start_page, end_page):
    if not set(language.split("+")) <= LANGUAGES or len(language) > 11:
        raise ValueError("Use eng, fra, ara, or a combination such as fra+eng.")
    if len(file_b64) > 4 * ((MAX_BYTES + 2) // 3):
        raise ValueError("Maximum upload is 4 MiB.")
    try:
        raw = base64.b64decode(file_b64, validate=True)
    except (ValueError, binascii.Error):
        raise ValueError("Supply standard base64 file contents.") from None
    if len(raw) > MAX_BYTES:
        raise ValueError("Maximum upload is 4 MiB.")
    with tempfile.TemporaryDirectory() as directory:
        root = Path(directory)
        pdf = raw.startswith(b"%PDF-")
        page_count = 1
        if pdf:
            source = root / "document.pdf"
            source.write_bytes(raw)
            info = run_command(["pdfinfo", source], 8)
            pages_match = re.search(r"^Pages:\s+(\d+)", info, re.MULTILINE)
            if not pages_match:
                raise ValueError("Could not determine the PDF page count.")
            page_count = int(pages_match[1])
        last = min(page_count, start_page + 4) if end_page is None else end_page
        if not 1 <= start_page <= last <= page_count or last - start_page >= 5:
            raise ValueError(f"Choose 1–5 pages in the range 1–{page_count}.")
        image = root / "page.png"
        if not pdf:
            try:
                with Image.open(io.BytesIO(raw), formats=["PNG", "JPEG", "WEBP", "BMP", "TIFF"]) as im:
                    if im.width * im.height > 12_000_000:
                        raise ValueError("Image exceeds 12 megapixels.")
                    if getattr(im, "n_frames", 1) != 1:
                        raise ValueError("Convert multi-frame images to a PDF first.")
                    ImageOps.exif_transpose(im).convert("RGB").save(image)
            except (OSError, UnidentifiedImageError, Image.DecompressionBombError):
                raise ValueError("Unsupported, oversized or unreadable image.") from None
        pages = []
        for number in range(start_page, last + 1):
            if pdf:
                run_command(["pdftoppm", "-f", str(number), "-l", str(number),
                             "-scale-to", "2000", "-singlefile", "-png", source, root / "page"], 15)
            text = run_command(["tesseract", image, "stdout", "-l", language], 25)
            pages.append({"page": number, "text": text.strip()})
        return {"page_count": page_count, "pages": pages,
                "next_page": last + 1 if last < page_count else None}
