# SmartRoad AI — Road-Damage Inspection & Maintenance Decision-Support System

SmartRoad AI is a **human-verifiable road-damage inspection and maintenance decision-support prototype**. It detects four target road-damage categories (`D00` Longitudinal crack, `D10` Transverse crack, `D20` Alligator crack, `D40` Pothole) in images and short videos, separates immutable AI predictions from human review (`pending`, `confirmed`, `rejected`, `uncertain`), retrieves document-grounded maintenance guidance with verified page citations, persists history in SQLite, and exports CSV/PDF reports.

> **Scope notice:** SmartRoad AI is NOT an autonomous road auditor, certified engineering severity assessor, or government complaint-submission tool.

## Project Structure

- `computer_vision/` — RDD2022 Figshare downloader, VOC-to-YOLO converter & near-duplicate splitter, Kaggle packager, YOLO11n training/evaluation, image detector, and incremental OpenCV video processor.
- `rag/` — Approved-document registry, page-aware PyMuPDF chunking, `all-MiniLM-L6-v2` + FAISS dense index, grounded Gemini generator with similarity abstention, and retrieval evaluator.
- `inspection/` & `database/` — Immutable AI prediction vs. human review domain models, parameterized SQLite store, and CSV/PDF report exports.
- `backend/` & `frontend/` — FastAPI REST service and 5-tab Streamlit UI.
- `configs/`, `notebooks/`, `docs/`, `tests/` — Training/RAG configs, Kaggle GPU training notebook, glossary/walkthrough/interview docs, and `pytest` verification suite.

## Setup (Windows PowerShell, Python 3.13, CPU-Only Local)

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install torch==2.15.0+cpu torchvision==0.29.2+cpu --index-url https://download.pytorch.org/whl/cpu
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env
# Add your GEMINI_API_KEY in .env for LLM answer synthesis
```

## Step-by-Step Usage

### 1. Prepare RDD2022 Dataset (Phase 1 — already verified locally)

```powershell
.\.venv\Scripts\python.exe -m computer_vision.rdd_download --country India
.\.venv\Scripts\python.exe -m computer_vision.rdd_download --country Czech
.\.venv\Scripts\python.exe -m computer_vision.rdd_converter --countries India Czech
.\.venv\Scripts\python.exe -m computer_vision.package_for_kaggle
```

### 2. Fine-Tune YOLO11n on Kaggle GPU (Phase 2)

1. Upload `~/SmartRoad_data/exports/smartroad-rdd2022-yolo.zip` as a Kaggle Dataset (`smartroad-rdd2022-yolo`).
2. Upload and run [train_yolo11n_kaggle.ipynb](notebooks/train_yolo11n_kaggle.ipynb) on Kaggle GPU (`GPU T4 x2`).
3. Download the resulting `best.pt` and place it at `models/best.pt`.

### 3. Build & Evaluate the Local RAG Index (Phase 4)

```powershell
.\.venv\Scripts\python.exe -m rag.document_registry
.\.venv\Scripts\python.exe -m rag.retriever
.\.venv\Scripts\python.exe -m rag.evaluate
```

### 4. Run Tests, FastAPI Backend, Next.js Platform, or Internal Streamlit Tool

```powershell
# Backend & Frontend Tests
.\.venv\Scripts\python.exe -m pytest -v
Set-Location web; npm test; npm run lint; npm run build

# Primary Product UI (FastAPI + Next.js)
.\.venv\Scripts\uvicorn.exe backend.api:app --host 127.0.0.1 --port 8000
Set-Location web; npm run start

# Optional Internal ML Testing UI (Streamlit)
.\.venv\Scripts\streamlit.exe run frontend\app.py
```

## Verified Local Evidence & Current Limitations

- **Dataset (`v2 balanced India + Czech + Japan`):** `10,986` kept images across splits (`7,450` train with `80%` annotated / `20%` empty-background cap, `1,766` val, `1,770` test; `12,548` train boxes including `1,784` `D10` transverse-crack boxes; `0` cross-split exact/near-dup overlaps).
- **YOLO11n v2 model & ONNX FP32 runtime (`models/best.pt`, `models/best.onnx`):** Fine-tuned pretrained `yolo11n.pt` on Kaggle `GPU T4 x2` (`92` epochs w/ `patience=25`, `imgsz=800`, `batch=16`, `cos_lr=True`). Held-out test evaluation (`1,770` images): standard PR (`conf=0.001`) `mAP@50 = 0.4849`, `mAP@50-95 = 0.2083`; operating threshold (`conf=0.20`) `Precision = 0.5067`, `Recall = 0.5109`, `mAP@50 = 0.3906`, `mAP@50-95 = 0.1752`. Exported FP32 ONNX (`10,760,716` bytes, opset 18, `onnxruntime CPUExecutionProvider`) measured **`175.3 ms/image`** vs PyTorch `.pt` `456.3 ms/image` (**`2.60x` CPU speedup** across 20 held-out test images, identical `dets=8`), with 300-image empirical confidence calibration (`models/calibration.json`) and opt-in 2-tile Road-ROI scanning (`+16.4%` val recall).
- **Hybrid RAG & Playbooks (`8` FHWA Manuals + Org SOP Support):** `244` denoised, table- and symbol-cleaned chunks indexed in FAISS (`384`-D `all-MiniLM-L6-v2`) combined with `dense ∪ bm25` RRF and RDD2022 code expansion (`FHWA-RD-99-168`, `FHWA-RD-99-147`, plus Crack Seal, Chip Seal, Thin HMA Overlay, Full-Depth PCC Concrete Repair, Slurry Seal, and Microsurfacing checklists, plus local org SOP upload). On the `31`-question evaluation set (`configs/rag_eval_set.json`, `top_k=5`, `min_similarity=0.55`), retrieval achieved **`26/26` answerable passes (`0` false abstentions)**, **`5/5` unanswerable abstentions (`1.0`)**, **`MRR = 0.8301`**, and `Mean Recall@5 = 0.6058`.
- **Municipal Operations, UI, HITL & Verification:** Primary Next.js 15 + FastAPI + WAL SQLite web platform (`http://localhost:3000` / `http://127.0.0.1:8000`) featuring an uncluttered Operations Dashboard & Maintenance Assistant (`Past Questions` and `Verified Manual Pages` drawers), a FixMyStreet-style Public Hazard Intake Portal (`/report`) with automatic upper-scene privacy blur (`POST /citizen/report`), Dense Multi-Pothole Road-ROI scanning with tile-containment deduplication, pre-checked high-confidence batch approval, rule-based advisory triage (`Immediate` vs `Scheduled`), editable Agency Schedule-of-Rates (`SoR`) budget/crew calculator, `Before vs After` repair photo verification (`Open Repairs` / `Resolved Archive` + clickable Corridor Rollup + After-Repair FP dismissal), synced video box overlays with `track_id`-deduplicated budgets, `imageio-ffmpeg` H.264 MP4 browser transcoding, EXIF/decompression-bomb protection, opt-in Gemini Vision second opinion, PDF/CWE-1236-safe CSV/JSON worklist exports (`24/24` `pytest`, `6/6` web tests), and active-learning YOLO `.zip` export, plus preserved internal Streamlit UI (`frontend/app.py`).
