# Self-Hosted Transcription — Deploy & Use Runbook

> **Purpose of this doc:** a self-contained handoff for an agent/engineer with no
> prior context. It explains the self-hosted audio/video transcription feature in
> MagnetOS, how to stand up the service, how to wire it, and how any process can
> use it. Follow it top to bottom.

---

## 1. What this is

MagnetOS transcribes audio/video (for Knowledge-Base ingestion and the
`transcribe_audio` skill) by calling a small **self-hosted `faster-whisper`
service** running on the sidecar VPS — instead of the paid OpenAI Whisper API.

- **Why:** no per-minute API cost, and no 25 MB upload cap.
- **Same accuracy** as OpenAI Whisper (it *is* Whisper, self-hosted).
- **Safety net:** if the service is unset or errors, MagnetOS automatically falls
  back to the OpenAI `whisper-1` API (as long as `OPENAI_API_KEY` is set).

**Status at handoff:** the MagnetOS application code is DONE and committed (branch
`staging`). The Python service code exists in the repo folder `transcribe-service/`
but is NOT yet deployed. The remaining work is: deploy the service on the VPS, set
two env vars in MagnetOS (Railway), and verify. That is what this runbook covers.

---

## 2. Architecture

```
MagnetOS ingestion worker (Node, on Railway)
  └─ extractVideo()/extractAudio()  [src/lib/agents/ingestion/extractors/video.ts]
       └─ ffmpeg-static extracts audio to 16kHz mono mp3 (video only)
       └─ transcribeFile()          [.../extractors/transcribe.ts]  ← the resolver
            ├─ if TRANSCRIBE_SERVICE_URL + _TOKEN set →
            │     POST multipart to  {URL}/transcribe  (Bearer token)
            │        → faster-whisper on the VPS → { text }
            ├─ on service error + OPENAI_API_KEY present → fall back to OpenAI
            └─ if service NOT configured → OpenAI whisper-1 directly
```

**Key MagnetOS files (already committed, do not rewrite):**
- `src/lib/agents/ingestion/extractors/transcribe.ts` — the resolver
  (`transcribeFile(filePath): Promise<string>`). **This is the single entry point
  any consumer should use.**
- `src/lib/agents/ingestion/extractors/transcribe-service.ts` — the HTTP client
  (`isTranscribeServiceConfigured()`, `transcribeViaService(filePath)`).
- `src/lib/agents/ingestion/extractors/openai-transcribe.ts` — the fallback.
- `src/lib/agents/ingestion/extractors/ffmpeg.ts` — `extractAudioToMp3()`.
- `src/lib/agents/ingestion/extractors/video.ts` — `extractVideo()` /
  `extractAudio()`, both routed through `transcribeFile()`.

**The Python service (deploy target):** `transcribe-service/` — `app.py`
(FastAPI), `requirements.txt`, `Dockerfile`, `test_app.py`, `README.md`. It has
two endpoints:
- `GET /health` → `{ "ok": true, "model": "<name>" }`
- `POST /transcribe` — bearer-auth'd, multipart `file` → `{ "text": "..." }`

---

## 3. Deploy the service (on the sidecar VPS)

The sidecar VPS already runs Docker (and typically Traefik for TLS). Deploy the
transcription service the same way as the existing Claude sidecar.

### 3.1 Copy the code to the VPS
From the MagnetOS repo root:
```bash
scp -r transcribe-service/ <user>@<vps-host>:/opt/transcribe-service
```
(Or add the folder to whatever repo/compose project already runs on the VPS.)

### 3.2 Generate a shared secret
```bash
openssl rand -hex 32
```
Save this value — it goes in BOTH the service (`TRANSCRIBE_TOKEN`) and MagnetOS
(`TRANSCRIBE_SERVICE_TOKEN`). They MUST match.

### 3.3a Run behind Traefik (preferred — gives HTTPS)
Add this service to the VPS `docker-compose.yml` (replace the host and the
`certresolver` name with the ones the existing sidecar uses):
```yaml
  transcribe:
    build: ./transcribe-service          # or context: /opt/transcribe-service
    restart: unless-stopped
    environment:
      TRANSCRIBE_TOKEN: "<PASTE_SECRET>"
      WHISPER_MODEL: "small"             # base | small | medium | large-v3
      WHISPER_COMPUTE_TYPE: "int8"       # int8 (CPU) | float16 (GPU)
    volumes:
      - transcribe-cache:/root/.cache/huggingface   # persists model weights
    labels:
      - traefik.enable=true
      - "traefik.http.routers.transcribe.rule=Host(`transcribe.<your-domain>`)"
      - traefik.http.routers.transcribe.entrypoints=websecure
      - traefik.http.routers.transcribe.tls.certresolver=<your-resolver>
      - traefik.http.services.transcribe.loadbalancer.server.port=8000

volumes:
  transcribe-cache:
```
Then bring it up:
```bash
docker compose up -d --build transcribe
```
Point a DNS `A` record for `transcribe.<your-domain>` at the VPS if not already.

### 3.3b Run without Traefik (plain Docker)
```bash
cd /opt/transcribe-service
docker build -t transcribe-service .
docker run -d --name transcribe --restart unless-stopped -p 8000:8000 \
  -e TRANSCRIBE_TOKEN="<PASTE_SECRET>" -e WHISPER_MODEL=small \
  -v transcribe-cache:/root/.cache/huggingface transcribe-service
```
In this case MagnetOS will use `http://<vps-ip>:8000` (open the firewall port, and
prefer 3.3a so traffic is encrypted).

### 3.4 Confirm the container is healthy
```bash
curl https://transcribe.<your-domain>/health
```
Expect: `{"ok":true,"model":"small"}`.

> Note: the model weights (~450 MB for `small`) download on the FIRST
> `/transcribe` call, not at boot — so `/health` responds instantly, but the
> first transcription is slow. The `transcribe-cache` volume keeps the weights
> across restarts.

### 3.5 Smoke-test a real transcription
```bash
curl -F file=@sample.mp3 \
  -H "Authorization: Bearer <PASTE_SECRET>" \
  https://transcribe.<your-domain>/transcribe
```
Expect a JSON body with the transcript text.

---

## 4. Wire MagnetOS to the service

In the MagnetOS host environment (Railway → the service → Variables), set:
```
TRANSCRIBE_SERVICE_URL=https://transcribe.<your-domain>     # ORIGIN ONLY, no /transcribe suffix
TRANSCRIBE_SERVICE_TOKEN=<PASTE_SECRET>                     # same value as the service
AGENTS_VIDEO_INGESTION_ENABLED=true                         # gates audio/video ingestion
```
Keep `OPENAI_API_KEY` set so the fallback still works. Redeploy MagnetOS so the new
env + the committed code are live.

- If `TRANSCRIBE_SERVICE_URL`/`_TOKEN` are BOTH unset, MagnetOS behaves exactly as
  before (OpenAI Whisper). So it is safe to deploy the code before the service.
- `AGENTS_VIDEO_INGESTION_ENABLED` must be `true` or audio/video ingestion throws
  "Video ingestion is disabled".

---

## 5. Verify end to end (in the app)

1. Open `/agents/clients/[clientId]/knowledge`.
2. Upload an **audio or video** file (mp3/wav/m4a/mp4/webm…).
3. Watch the document status: `QUEUED → PROCESSING → READY`.
4. Confirm success signals:
   - The doc reaches `READY` and its chunks are searchable (RAG).
   - There is **no OpenAI transcription spend** for this doc.
   - A file **larger than 25 MB** succeeds (the old OpenAI path capped at 25 MB).
5. On the VPS, `docker compose logs -f transcribe` should show the `/transcribe`
   request during processing.

If a run fails and falls back to OpenAI, the MagnetOS logs print
`[transcribe] service failed, falling back to OpenAI Whisper: <reason>` — use that
to debug the service (wrong token, bad URL, container down, model OOM).

---

## 6. How any process uses the transcriber

**You do not call the VPS directly from feature code.** Always go through the
resolver so the fallback + config detection are handled for you:

```ts
import { transcribeFile } from '@/lib/agents/ingestion/extractors/transcribe'

// filePath = a local path to an AUDIO file (mp3/wav/m4a/...). For VIDEO, extract
// audio first with extractAudioToMp3() from './ffmpeg', or just call
// extractVideo() from './video' which does both.
const transcript = await transcribeFile(localAudioPath)
```

Existing consumers that already benefit automatically (no change needed):
- **KB ingestion** — audio/video docs (`src/lib/agents/ingestion/…` →
  `extractVideo`/`extractAudio`).
- **The `transcribe_audio` no-code skill** and the **YouTube → social posts**
  recipe — their `file` input is pre-extracted through the same extractors.

To add a NEW process that needs transcription: get the media to a local file, call
`transcribeFile(path)`, use the returned string. Nothing else.

---

## 7. Tuning & ops

- **Model size** (accuracy vs CPU/RAM): set `WHISPER_MODEL` on the service and
  restart (`docker compose up -d transcribe`). `small` (~1 GB RAM) is the default;
  `medium` (~2–2.5 GB) is more accurate but slower on CPU; `base` is fastest/lightest.
  No MagnetOS change needed.
- **Concurrency:** the service transcribes one file at a time (a global lock);
  requests queue. Fine for background ingestion. If you need throughput, run more
  replicas behind the same host and raise limits.
- **GPU:** if the VPS gets a GPU, set `WHISPER_COMPUTE_TYPE=float16` and you can use
  `large-v3` fast.
- **First-run latency:** the model download happens on the first transcription;
  keep the `transcribe-cache` volume so it persists.

---

## 8. Environment variable reference

| Where | Variable | Required | Notes |
|-------|----------|----------|-------|
| MagnetOS | `TRANSCRIBE_SERVICE_URL` | to use the service | origin only, no `/transcribe` |
| MagnetOS | `TRANSCRIBE_SERVICE_TOKEN` | to use the service | must equal the service's `TRANSCRIBE_TOKEN` |
| MagnetOS | `AGENTS_VIDEO_INGESTION_ENABLED` | yes (`true`) | gates audio/video ingestion |
| MagnetOS | `OPENAI_API_KEY` | for fallback | used when the service is unset/errors |
| Service | `TRANSCRIBE_TOKEN` | yes | shared secret |
| Service | `WHISPER_MODEL` | no (`small`) | base / small / medium / large-v3 |
| Service | `WHISPER_COMPUTE_TYPE` | no (`int8`) | int8 (CPU) / float16 (GPU) |

---

## 9. Gotchas / checklist

- [ ] `TRANSCRIBE_SERVICE_TOKEN` (MagnetOS) == `TRANSCRIBE_TOKEN` (service). Mismatch → 401 → silent fallback to OpenAI.
- [ ] `TRANSCRIBE_SERVICE_URL` has NO trailing `/transcribe` (the client appends it).
- [ ] `AGENTS_VIDEO_INGESTION_ENABLED=true` in MagnetOS, or ingestion throws.
- [ ] The `transcribe-cache` volume is mounted, or the model re-downloads every restart.
- [ ] The VPS has enough RAM for the chosen model (`small` ≈ 1 GB).
- [ ] Deploy the service BEFORE flipping MagnetOS env, or the first runs fall back to OpenAI (harmless, just paid).
- [ ] Reference: full design in `docs/superpowers/specs/2026-09-08-self-hosted-transcription-design.md`; service details in `transcribe-service/README.md`.
```
