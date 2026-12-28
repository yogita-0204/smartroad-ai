# Slim single-worker FastAPI + ONNX Runtime + FAISS container for cloud deployment
FROM python:3.13-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SMARTROAD_ENV=production

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    fonts-dejavu-core \
    ffmpeg \
    libgomp1 \
    && rm -rf /var/lib/apt/lists/*

COPY requirements-api.txt .
RUN pip install --no-cache-dir -r requirements-api.txt

COPY backend ./backend
COPY computer_vision ./computer_vision
COPY database ./database
COPY inspection ./inspection
COPY rag ./rag
COPY configs ./configs

# Bake models/best.onnx + metrics + RAG docs/index if present in build context
COPY models ./models
COPY data/rag_docs ./data/rag_docs
COPY data/rag_index ./data/rag_index

EXPOSE 8000

HEALTHCHECK --interval=30s --timeout=10s --start-period=25s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/ready', timeout=5)" || exit 1

CMD ["uvicorn", "backend.api:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1"]
