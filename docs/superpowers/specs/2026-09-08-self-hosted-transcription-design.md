# Self-Hosted Transcription (faster-whisper on the VPS) — Design

**Date:** 2026-09-08
**Status:** Approved (design) — pending implementation plan
**Author:** Jom + Claude

## Goal

Replace the paid **OpenAI Whisper API** transcription in the KB ingestion
pipeline with a **self-hosted `faster-whisper`** service on the existing sidecar
VPS — same Whisper accuracy, **zero per-minute cost**, and **no 25 MB upload
cap**. Keep the OpenAI path as an automatic fallback so nothing breaks when the
service is unset or down.

Driver: cost (no per-minute API fees). Host: the sidecar VPS (CPU-only).

## Current state

`src/lib/agents/ingestion/extractors/video.ts`:
- `extractVideo(filePath)` — `ffmpeg-static` downmixes to 16 kHz mono mp3, then
  `POST` to OpenAI `whisper-1` (`client.audio.transcriptions.create`).
- `extractAudio(filePath)` — sends audio directly (re-encodes if > 25 MB).
- Both gated on `AGENTS_VIDEO_INGESTION_ENABLED === 'true'` and require
  `OPENAI_API_KEY`. Hard **25 MB** Whisper-API limit.
- Consumers: the ingestion pipeline (KB docs) and the `transcribe_audio` skill /
  YouTube→social recipe, which route files through these extractors.

## Architecture

A small Python HTTP service on the VPS, called by MagnetOS over HTTP — mirrors the
Claude Code sidecar pattern (bearer token, lives in the magnetos-claude-sidecar repo, deployed on the VPS — not in mm-tracker).

```
ingestion worker (Node, Railway)
    → ffmpeg-static extracts audio (video only)
    → POST multipart to  ${TRANSCRIBE_SERVICE_URL}/transcribe   (Bearer token)
        → faster-whisper (small, int8, CPU) on the VPS
        ← { text }
    → (on unset / error) fall back to OpenAI whisper-1
```

### The transcription service (in the magnetos-claude-sidecar repo, on the VPS)

- **Framework:** FastAPI + uvicorn. Endpoints:
  - `GET /health` → `{ ok: true, model }`.
  - `POST /transcribe` — bearer-auth'd (`Authorization: Bearer $TRANSCRIBE_TOKEN`),
    multipart `file`. Saves to a temp path, runs faster-whisper, returns
    `{ "text": "..." }`. Cleans up the temp file.
- **Engine:** `faster-whisper` (CTranslate2). Model loaded once at startup:
  `WhisperModel(os.environ["WHISPER_MODEL"], device="cpu", compute_type="int8")`.
  Default `WHISPER_MODEL=small` (env-tunable → base/medium/large-v3 later).
  `transcribe(path, vad_filter=True)` handles arbitrarily long files via VAD — no
  size cap. Language left auto-detect (English audio detects fine).
- **Concurrency:** a single global lock (one transcription at a time) — CPU-bound
  and the model isn't reentrant. Fine because ingestion is already a background
  job. Requests queue.
- **Packaging:** Docker (`python:3.11-slim` + `ffmpeg` + `pip install faster-whisper
  fastapi uvicorn[standard] python-multipart`). Model weights download on first
  run; cache them in a mounted volume so restarts don't re-download. Sits behind
  the existing Traefik (a `transcribe.` subdomain or a path on the sidecar host).
- **Env (service side):** `TRANSCRIBE_TOKEN` (shared secret), `WHISPER_MODEL`
  (default `small`), optional `WHISPER_COMPUTE_TYPE` (default `int8`).

### MagnetOS change (the only tracked code in this repo)

`src/lib/agents/ingestion/extractors/video.ts`:
- Add `transcribeViaService(filePath: string): Promise<string>` — POSTs the file
  (multipart, `undici`/`FormData` + `fetch`) to `${TRANSCRIBE_SERVICE_URL}/transcribe`
  with the bearer token; returns `json.text`. Throws on non-2xx.
- New resolution in both `extractVideo` and `extractAudio`:
  1. If `TRANSCRIBE_SERVICE_URL` + `TRANSCRIBE_SERVICE_TOKEN` are set → use the
     service. For **video**, keep the ffmpeg audio-extract step (smaller upload),
     then send the mp3; the **25 MB cap does not apply** on this path. For
     **audio**, send the raw file.
  2. Else → the existing OpenAI `whisper-1` path (unchanged, keeps its 25 MB cap).
  3. If the service call throws and `OPENAI_API_KEY` is present → fall back to
     OpenAI and log a warning; otherwise surface the service error.
- `AGENTS_VIDEO_INGESTION_ENABLED` gate stays. `OPENAI_API_KEY` becomes optional
  when the service is configured (only required for the fallback).
- **Env (MagnetOS side):** `TRANSCRIBE_SERVICE_URL`, `TRANSCRIBE_SERVICE_TOKEN`
  (both unset → behaves exactly as today).

## Deployment / ops

1. Provision the service on the VPS (Docker), set `TRANSCRIBE_TOKEN` + `WHISPER_MODEL=small`,
   mount a model-cache volume, expose via Traefik.
2. Set `TRANSCRIBE_SERVICE_URL` + `TRANSCRIBE_SERVICE_TOKEN` in Railway.
3. First real transcription downloads the `small` model (~450 MB) once.
4. Retune `WHISPER_MODEL` (→ `medium`) later if accuracy needs it and the VPS has
   headroom; single env var + restart.

## Testing

- Service: `GET /health`; `curl -F file=@sample.mp3 -H "Authorization: Bearer …"
  …/transcribe` returns text; a long (> 25 MB) file transcribes end-to-end.
- MagnetOS: unit-test the resolver picks the service when env is set and falls back
  to OpenAI when the service throws (mock `fetch` + the OpenAI client). Manual: KB
  upload of an audio/video doc transcribes via the VPS (confirm no OpenAI spend,
  no size error on a > 25 MB file).

## Out of scope (v1)

- GPU / large-v3 (VPS is CPU-only; `small` default, env-tunable).
- Speaker diarization, word-level timestamps, subtitle formats.
- Streaming/real-time transcription.
- Auto-scaling the service (single VPS worker, serialized).
- Migrating existing transcripts (nothing to backfill).
