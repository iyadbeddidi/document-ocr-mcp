FROM python:3.12-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends \
    tesseract-ocr tesseract-ocr-eng tesseract-ocr-fra tesseract-ocr-ara \
    poppler-utils util-linux && rm -rf /var/lib/apt/lists/*
WORKDIR /app
RUN pip install --no-cache-dir 'mcp==1.30.0' 'Pillow>=12,<13'
COPY app.py recognition.py ./
ENV OMP_THREAD_LIMIT=1 PYTHONDONTWRITEBYTECODE=1
USER 65534:65534
COPY smoke_test.py ./
RUN python smoke_test.py --start-server
CMD ["python", "app.py"]
