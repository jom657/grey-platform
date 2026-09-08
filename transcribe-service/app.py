import os
import tempfile
import threading

from fastapi import FastAPI, UploadFile, File, Header, HTTPException

MODEL_NAME = os.environ.get("WHISPER_MODEL", "small")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
TOKEN = os.environ.get("TRANSCRIBE_TOKEN", "")

app = FastAPI()

_model = None
_model_lock = threading.Lock()   # guards lazy model load
_run_lock = threading.Lock()     # one transcription at a time (CPU-bound)


def get_model():
    global _model
    if _model is None:
        with _model_lock:
            if _model is None:
                # Imported lazily so the app (and its tests) don't require the
                # heavy faster-whisper/ctranslate2 stack until a real transcription.
                from faster_whisper import WhisperModel

                _model = WhisperModel(MODEL_NAME, device="cpu", compute_type=COMPUTE_TYPE)
    return _model


@app.get("/health")
def health():
    return {"ok": True, "model": MODEL_NAME}


@app.post("/transcribe")
def transcribe(file: UploadFile = File(...), authorization: str = Header(default="")):
    if not TOKEN or authorization != f"Bearer {TOKEN}":
        raise HTTPException(status_code=401, detail="unauthorized")

    suffix = os.path.splitext(file.filename or "audio")[1] or ".bin"
    with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as tmp:
        tmp.write(file.file.read())
        tmp_path = tmp.name
    try:
        with _run_lock:
            segments, _info = get_model().transcribe(tmp_path, vad_filter=True)
            text = "".join(seg.text for seg in segments).strip()
        return {"text": text}
    finally:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
