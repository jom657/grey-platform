# Transcription Service (faster-whisper)

Self-hosted audio/video → text service for MagnetOS KB ingestion. Replaces the
paid OpenAI Whisper API (no per-minute cost, no 25 MB cap). Runs on the sidecar
VPS; MagnetOS calls it when `TRANSCRIBE_SERVICE_URL` + `TRANSCRIBE_SERVICE_TOKEN`
are set, and falls back to OpenAI otherwise.

## Endpoints

- `GET /health` → `{ "ok": true, "model": "small" }`
- `POST /transcribe` — bearer-auth'd (`Authorization: Bearer $TRANSCRIBE_TOKEN`),
  multipart `file` → `{ "text": "..." }`

## Env

| var | default | notes |
|-----|---------|-------|
| `TRANSCRIBE_TOKEN` | — | **required**; shared secret MagnetOS sends |
| `WHISPER_MODEL` | `small` | `base` / `small` / `medium` / `large-v3` |
| `WHISPER_COMPUTE_TYPE` | `int8` | `int8` (CPU) / `float16` (GPU) |

The model weights download on the **first** `/transcribe` call and cache under
`/root/.cache/huggingface` — mount a volume there so restarts don't re-download.

## Run (Docker)

```bash
docker build -t transcribe-service .
docker run -d --name transcribe -p 8000:8000 \
  -e TRANSCRIBE_TOKEN="$(openssl rand -hex 32)" -e WHISPER_MODEL=small \
  -v transcribe-cache:/root/.cache/huggingface transcribe-service
```

## Smoke test

```bash
curl https://<host>/health
curl -F file=@sample.mp3 -H "Authorization: Bearer $TRANSCRIBE_TOKEN" \
  https://<host>/transcribe
```

## Tests

```bash
python -m venv .venv && . .venv/bin/activate
pip install -r requirements.txt
pytest -v          # mocks the model — no weights download
```
