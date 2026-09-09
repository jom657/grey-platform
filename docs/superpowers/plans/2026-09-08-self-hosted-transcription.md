# Self-Hosted Transcription Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Transcribe KB audio/video with a self-hosted `faster-whisper` service on the sidecar VPS instead of the paid OpenAI Whisper API, with automatic OpenAI fallback.

**Architecture:** A small FastAPI + `faster-whisper` service runs on the VPS behind a bearer token. MagnetOS's ingestion extractor picks the service when `TRANSCRIBE_SERVICE_URL`/`_TOKEN` are set (falling back to OpenAI on error or when unset). The current `video.ts` is refactored into focused modules — shared ffmpeg helper, OpenAI transcriber, HTTP-service transcriber, and a resolver.

**Tech Stack:** MagnetOS side — Next.js 16 / Node 20 (global `fetch`/`FormData`/`Blob`), TypeScript strict, Jest, `ffmpeg-static`, `openai`. Service side — Python 3.11, FastAPI, uvicorn, `faster-whisper`, Docker.

## Global Constraints

- **Path alias:** `@/*` → `src/*`.
- **Default model:** `WHISPER_MODEL=small`, `WHISPER_COMPUTE_TYPE=int8`, `device="cpu"` — env-tunable.
- **Drop-in + fallback:** with `TRANSCRIBE_SERVICE_URL`/`TRANSCRIBE_SERVICE_TOKEN` unset, behavior is exactly as today (OpenAI `whisper-1`). Service error + `OPENAI_API_KEY` present → fall back to OpenAI.
- **Gate unchanged:** `AGENTS_VIDEO_INGESTION_ENABLED === 'true'` still required. `OPENAI_API_KEY` is required only when the service is not configured (or as fallback).
- **No 25 MB cap on the service path**; the OpenAI path keeps its 25 MB re-encode logic.
- **Commit prefixes:** `feat:` / `feat(scope):` / `refactor:` etc. MagnetOS commits end with the trailer `Co-Authored-By: Claude Opus 4.8 <noreply@anthropic.com>`. **Never push** as part of this plan.
- Spec: `docs/superpowers/specs/2026-09-08-self-hosted-transcription-design.md`.
- The Python service is a **separate repo/dir on the VPS** — its git commits (Tasks 5–6a) are in that repo, not mm-tracker.

---

## File Structure

**MagnetOS (this repo):**
- **Create** `src/lib/agents/ingestion/extractors/ffmpeg.ts` — shared ffmpeg helpers (moved out of `video.ts`).
- **Create** `src/lib/agents/ingestion/extractors/openai-transcribe.ts` — OpenAI `whisper-1` transcriber (moved out of `video.ts`).
- **Create** `src/lib/agents/ingestion/extractors/transcribe-service.ts` — VPS-service detection + HTTP call.
- **Create** `src/lib/agents/ingestion/extractors/transcribe.ts` — `transcribeFile` resolver (service → OpenAI fallback).
- **Modify** `src/lib/agents/ingestion/extractors/video.ts` — use the shared ffmpeg + `transcribeFile`; adjust env gates.
- **Tests** alongside in `__tests__/`.

**Transcription service (separate VPS repo, new dir `transcribe-service/`):**
- **Create** `app.py`, `requirements.txt`, `Dockerfile`, `test_app.py`, `README.md`.

**Docs:**
- **Modify** `CLAUDE.md` — env vars + the RAG/transcription note.

---

## Task 1: `transcribe-service.ts` — service detection + HTTP call

**Files:**
- Create: `src/lib/agents/ingestion/extractors/transcribe-service.ts`
- Test: `src/lib/agents/ingestion/extractors/__tests__/transcribe-service.test.ts`

**Interfaces:**
- Produces:
  - `isTranscribeServiceConfigured(): boolean` — true iff both `TRANSCRIBE_SERVICE_URL` and `TRANSCRIBE_SERVICE_TOKEN` are set.
  - `transcribeViaService(filePath: string): Promise<string>` — reads the file, POSTs multipart `file` to `${TRANSCRIBE_SERVICE_URL}/transcribe` with `Authorization: Bearer ${TRANSCRIBE_SERVICE_TOKEN}`, returns `json.text`. Throws on unset env, non-2xx, or missing `text`.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/agents/ingestion/extractors/__tests__/transcribe-service.test.ts
const readFileMock = jest.fn()
jest.mock('fs/promises', () => ({ readFile: (...a: unknown[]) => readFileMock(...a) }))

import { isTranscribeServiceConfigured, transcribeViaService } from '../transcribe-service'

const OLD = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD }
  readFileMock.mockResolvedValue(Buffer.from('audio-bytes'))
})
afterAll(() => { process.env = OLD })

describe('isTranscribeServiceConfigured', () => {
  it('is true only when both url and token are set', () => {
    delete process.env.TRANSCRIBE_SERVICE_URL
    delete process.env.TRANSCRIBE_SERVICE_TOKEN
    expect(isTranscribeServiceConfigured()).toBe(false)
    process.env.TRANSCRIBE_SERVICE_URL = 'https://x'
    expect(isTranscribeServiceConfigured()).toBe(false)
    process.env.TRANSCRIBE_SERVICE_TOKEN = 't'
    expect(isTranscribeServiceConfigured()).toBe(true)
  })
})

describe('transcribeViaService', () => {
  beforeEach(() => {
    process.env.TRANSCRIBE_SERVICE_URL = 'https://svc.example.com/'
    process.env.TRANSCRIBE_SERVICE_TOKEN = 'secret'
  })

  it('POSTs to /transcribe with the bearer token and returns text', async () => {
    const fetchMock = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ text: 'hello world' }),
    })
    global.fetch = fetchMock as unknown as typeof fetch
    const out = await transcribeViaService('/tmp/a.mp3')
    expect(out).toBe('hello world')
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://svc.example.com/transcribe')
    expect((init as RequestInit).method).toBe('POST')
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer secret' })
  })

  it('throws on a non-2xx response', async () => {
    global.fetch = jest.fn().mockResolvedValue({
      ok: false, status: 502, text: async () => 'upstream boom',
    }) as unknown as typeof fetch
    await expect(transcribeViaService('/tmp/a.mp3')).rejects.toThrow('502')
  })
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/transcribe-service.test.ts`
Expected: FAIL — cannot find module `../transcribe-service`.

- [ ] **Step 3: Write minimal implementation**

```ts
// src/lib/agents/ingestion/extractors/transcribe-service.ts
import { readFile } from 'fs/promises'
import path from 'path'

export function isTranscribeServiceConfigured(): boolean {
  return !!process.env.TRANSCRIBE_SERVICE_URL && !!process.env.TRANSCRIBE_SERVICE_TOKEN
}

// POST the file to the self-hosted faster-whisper service. Throws on any failure
// so the caller (transcribeFile) can fall back to OpenAI.
export async function transcribeViaService(filePath: string): Promise<string> {
  const url = process.env.TRANSCRIBE_SERVICE_URL
  const token = process.env.TRANSCRIBE_SERVICE_TOKEN
  if (!url || !token) throw new Error('Transcription service is not configured')

  const buffer = await readFile(filePath)
  const form = new FormData()
  form.append('file', new Blob([buffer]), path.basename(filePath))

  const res = await fetch(`${url.replace(/\/$/, '')}/transcribe`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: form,
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`Transcription service ${res.status}: ${body.slice(0, 200)}`)
  }
  const json = (await res.json()) as { text?: string }
  if (typeof json.text !== 'string') throw new Error('Transcription service returned no text')
  return json.text
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/transcribe-service.test.ts`
Expected: PASS (3 tests).

- [ ] **Step 5: Typecheck + commit**

Run: `npx tsc --noEmit`

```bash
git add src/lib/agents/ingestion/extractors/transcribe-service.ts src/lib/agents/ingestion/extractors/__tests__/transcribe-service.test.ts
git commit -m "feat(transcribe): add self-hosted transcription service client"
```

---

## Task 2: Extract shared `ffmpeg.ts` + `openai-transcribe.ts` from `video.ts`

Refactor: move the ffmpeg helper and the OpenAI transcription into focused modules so both `video.ts` and the resolver can reuse them. Behavior is preserved.

**Files:**
- Create: `src/lib/agents/ingestion/extractors/ffmpeg.ts`
- Create: `src/lib/agents/ingestion/extractors/openai-transcribe.ts`
- Test: `src/lib/agents/ingestion/extractors/__tests__/openai-transcribe.test.ts`

**Interfaces:**
- Produces:
  - `getFfmpegPath(): string` (from `ffmpeg.ts`).
  - `extractAudioToMp3(inputPath: string, outputPath: string): Promise<void>` — ffmpeg downmix to 16 kHz mono mp3 (from `ffmpeg.ts`).
  - `transcribeWithOpenAI(filePath: string): Promise<string>` (from `openai-transcribe.ts`) — sends the file to OpenAI `whisper-1`; if the file is > 25 MB it re-encodes via `extractAudioToMp3` and retries. Requires `OPENAI_API_KEY`.

- [ ] **Step 1: Create `ffmpeg.ts`**

```ts
// src/lib/agents/ingestion/extractors/ffmpeg.ts
import { spawn } from 'child_process'

export function getFfmpegPath(): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const ffmpegPath = require('ffmpeg-static') as string | null
  if (!ffmpegPath) throw new Error('ffmpeg-static binary not found')
  return ffmpegPath
}

// Downmix any audio/video file to a small 16 kHz mono mp3 (Whisper-optimal).
export function extractAudioToMp3(inputPath: string, outputPath: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const ffmpeg = spawn(getFfmpegPath(), [
      '-i', inputPath,
      '-vn', '-ar', '16000', '-ac', '1', '-b:a', '64k', '-f', 'mp3', '-y',
      outputPath,
    ])
    const stderr: string[] = []
    ffmpeg.stderr.on('data', (d: Buffer) => stderr.push(d.toString()))
    ffmpeg.on('error', reject)
    ffmpeg.on('close', (code) => {
      if (code !== 0) reject(new Error(`ffmpeg exited ${code}: ${stderr.slice(-5).join('')}`))
      else resolve()
    })
  })
}
```

- [ ] **Step 2: Write the failing test for `openai-transcribe.ts`**

```ts
// src/lib/agents/ingestion/extractors/__tests__/openai-transcribe.test.ts
const createMock = jest.fn()
const toFileMock = jest.fn(async (buf: unknown, name: string) => ({ buf, name }))
const readFileMock = jest.fn()

jest.mock('openai', () => {
  const OpenAI = jest.fn().mockImplementation(() => ({
    audio: { transcriptions: { create: (...a: unknown[]) => createMock(...a) } },
  }))
  return { __esModule: true, default: OpenAI, toFile: (...a: unknown[]) => toFileMock(...a) }
})
jest.mock('fs/promises', () => ({
  readFile: (...a: unknown[]) => readFileMock(...a),
  unlink: jest.fn().mockResolvedValue(undefined),
  mkdir: jest.fn().mockResolvedValue(undefined),
}))

import { transcribeWithOpenAI } from '../openai-transcribe'

const OLD = { ...process.env }
beforeEach(() => {
  jest.clearAllMocks()
  process.env = { ...OLD, OPENAI_API_KEY: 'sk-test' }
  readFileMock.mockResolvedValue(Buffer.from('small-audio'))
  createMock.mockResolvedValue('transcribed text')
})
afterAll(() => { process.env = OLD })

it('sends a small file to whisper-1 and returns the text', async () => {
  const out = await transcribeWithOpenAI('/tmp/a.mp3')
  expect(out).toBe('transcribed text')
  expect(createMock).toHaveBeenCalledTimes(1)
  expect(createMock.mock.calls[0][0]).toMatchObject({ model: 'whisper-1', response_format: 'text' })
})

it('throws when OPENAI_API_KEY is missing', async () => {
  delete process.env.OPENAI_API_KEY
  await expect(transcribeWithOpenAI('/tmp/a.mp3')).rejects.toThrow('OPENAI_API_KEY')
})
```

- [ ] **Step 3: Run test to verify it fails**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/openai-transcribe.test.ts`
Expected: FAIL — cannot find module `../openai-transcribe`.

- [ ] **Step 4: Write `openai-transcribe.ts`**

```ts
// src/lib/agents/ingestion/extractors/openai-transcribe.ts
import { readFile, unlink, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import OpenAI from 'openai'
import { extractAudioToMp3 } from './ffmpeg'

const WHISPER_MAX_BYTES = 25 * 1024 * 1024 // OpenAI Whisper API limit

const MIME_BY_EXT: Record<string, string> = {
  mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4',
  ogg: 'audio/ogg', webm: 'audio/webm', flac: 'audio/flac',
}

// Transcribe a local audio file via the OpenAI whisper-1 API. If the file is
// over the 25 MB API limit, re-encode it to a small mp3 and retry once.
export async function transcribeWithOpenAI(filePath: string): Promise<string> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new Error('OPENAI_API_KEY is required for transcription via OpenAI Whisper.')

  const buffer = await readFile(filePath)
  if (buffer.length > WHISPER_MAX_BYTES) {
    const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
    if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })
    const reEncoded = path.join(tmpDir, `${randomUUID()}.mp3`)
    try {
      await extractAudioToMp3(filePath, reEncoded)
      const smaller = await readFile(reEncoded)
      if (smaller.length > WHISPER_MAX_BYTES) {
        throw new Error(
          `Audio is ${(smaller.length / 1024 / 1024).toFixed(1)} MB after re-encode — exceeds the 25 MB OpenAI limit. Use the self-hosted service or a shorter clip.`,
        )
      }
      return await sendToOpenAI(apiKey, reEncoded, smaller)
    } finally {
      await unlink(reEncoded).catch(() => {})
    }
  }
  return sendToOpenAI(apiKey, filePath, buffer)
}

async function sendToOpenAI(apiKey: string, filePath: string, buffer: Buffer): Promise<string> {
  const client = new OpenAI({ apiKey })
  const { toFile } = await import('openai')
  const ext = path.extname(filePath).slice(1).toLowerCase() || 'mp3'
  const audioFile = await toFile(buffer, path.basename(filePath), { type: MIME_BY_EXT[ext] ?? 'audio/mpeg' })
  const response = await client.audio.transcriptions.create({
    model: 'whisper-1',
    file: audioFile,
    response_format: 'text',
  })
  return typeof response === 'string' ? response : (response as { text: string }).text
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/openai-transcribe.test.ts`
Expected: PASS (2 tests).

- [ ] **Step 6: Typecheck + commit**

Run: `npx tsc --noEmit`

```bash
git add src/lib/agents/ingestion/extractors/ffmpeg.ts src/lib/agents/ingestion/extractors/openai-transcribe.ts src/lib/agents/ingestion/extractors/__tests__/openai-transcribe.test.ts
git commit -m "refactor(transcribe): extract shared ffmpeg + openai transcriber modules"
```

---

## Task 3: `transcribe.ts` — the resolver (service → OpenAI fallback)

**Files:**
- Create: `src/lib/agents/ingestion/extractors/transcribe.ts`
- Test: `src/lib/agents/ingestion/extractors/__tests__/transcribe.test.ts`

**Interfaces:**
- Consumes: `isTranscribeServiceConfigured`, `transcribeViaService` (Task 1); `transcribeWithOpenAI` (Task 2).
- Produces: `transcribeFile(filePath: string): Promise<string>` — service when configured; on service error falls back to OpenAI iff `OPENAI_API_KEY` set (else rethrows); OpenAI when the service is unconfigured.

- [ ] **Step 1: Write the failing test**

```ts
// src/lib/agents/ingestion/extractors/__tests__/transcribe.test.ts
const isConfigured = jest.fn()
const viaService = jest.fn()
const viaOpenAI = jest.fn()

jest.mock('../transcribe-service', () => ({
  isTranscribeServiceConfigured: () => isConfigured(),
  transcribeViaService: (...a: unknown[]) => viaService(...a),
}))
jest.mock('../openai-transcribe', () => ({
  transcribeWithOpenAI: (...a: unknown[]) => viaOpenAI(...a),
}))

import { transcribeFile } from '../transcribe'

const OLD = { ...process.env }
beforeEach(() => { jest.clearAllMocks(); process.env = { ...OLD } })
afterAll(() => { process.env = OLD })

it('uses the service when configured and it succeeds', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockResolvedValue('svc text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('svc text')
  expect(viaOpenAI).not.toHaveBeenCalled()
})

it('falls back to OpenAI when the service throws and a key is set', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockRejectedValue(new Error('svc down'))
  process.env.OPENAI_API_KEY = 'sk-test'
  viaOpenAI.mockResolvedValue('openai text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('openai text')
})

it('rethrows the service error when no OpenAI key is set', async () => {
  isConfigured.mockReturnValue(true)
  viaService.mockRejectedValue(new Error('svc down'))
  delete process.env.OPENAI_API_KEY
  await expect(transcribeFile('/tmp/a.mp3')).rejects.toThrow('svc down')
  expect(viaOpenAI).not.toHaveBeenCalled()
})

it('uses OpenAI directly when the service is not configured', async () => {
  isConfigured.mockReturnValue(false)
  viaOpenAI.mockResolvedValue('openai text')
  const out = await transcribeFile('/tmp/a.mp3')
  expect(out).toBe('openai text')
  expect(viaService).not.toHaveBeenCalled()
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/transcribe.test.ts`
Expected: FAIL — cannot find module `../transcribe`.

- [ ] **Step 3: Write the implementation**

```ts
// src/lib/agents/ingestion/extractors/transcribe.ts
import { isTranscribeServiceConfigured, transcribeViaService } from './transcribe-service'
import { transcribeWithOpenAI } from './openai-transcribe'

// Transcribe a local audio file. Prefer the self-hosted service; on any service
// error fall back to OpenAI Whisper when a key is available. When the service is
// not configured at all, go straight to OpenAI.
export async function transcribeFile(filePath: string): Promise<string> {
  if (isTranscribeServiceConfigured()) {
    try {
      return await transcribeViaService(filePath)
    } catch (err) {
      if (process.env.OPENAI_API_KEY) {
        console.warn(
          '[transcribe] service failed, falling back to OpenAI Whisper:',
          err instanceof Error ? err.message : err,
        )
        return await transcribeWithOpenAI(filePath)
      }
      throw err
    }
  }
  return transcribeWithOpenAI(filePath)
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx jest src/lib/agents/ingestion/extractors/__tests__/transcribe.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Typecheck + commit**

Run: `npx tsc --noEmit`

```bash
git add src/lib/agents/ingestion/extractors/transcribe.ts src/lib/agents/ingestion/extractors/__tests__/transcribe.test.ts
git commit -m "feat(transcribe): resolver that prefers the service, falls back to OpenAI"
```

---

## Task 4: Wire `video.ts` to the resolver

**Files:**
- Modify: `src/lib/agents/ingestion/extractors/video.ts` (full rewrite of the file's body — it now composes the new modules).

**Interfaces:**
- Consumes: `extractAudioToMp3` (Task 2), `transcribeFile` (Task 3), `isTranscribeServiceConfigured` (Task 1).
- Produces (unchanged public API): `extractVideo(filePath: string): Promise<string>`, `extractAudio(filePath: string): Promise<string>`.

- [ ] **Step 1: Replace the file contents**

```ts
// src/lib/agents/ingestion/extractors/video.ts
import { unlink, mkdir } from 'fs/promises'
import { existsSync } from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { extractAudioToMp3 } from './ffmpeg'
import { transcribeFile } from './transcribe'
import { isTranscribeServiceConfigured } from './transcribe-service'

function ensureEnabled() {
  if (process.env.AGENTS_VIDEO_INGESTION_ENABLED !== 'true') {
    throw new Error('Video ingestion is disabled. Set AGENTS_VIDEO_INGESTION_ENABLED=true to enable.')
  }
  // A transcriber must be available: the self-hosted service OR an OpenAI key.
  if (!isTranscribeServiceConfigured() && !process.env.OPENAI_API_KEY) {
    throw new Error(
      'No transcriber configured. Set TRANSCRIBE_SERVICE_URL + TRANSCRIBE_SERVICE_TOKEN, or OPENAI_API_KEY.',
    )
  }
}

// Extract audio from a video file, then transcribe it.
export async function extractVideo(filePath: string): Promise<string> {
  ensureEnabled()
  const tmpDir = path.join(process.cwd(), 'uploads', 'tmp')
  if (!existsSync(tmpDir)) await mkdir(tmpDir, { recursive: true })
  const audioPath = path.join(tmpDir, `${randomUUID()}.mp3`)
  try {
    await extractAudioToMp3(filePath, audioPath)
    return await transcribeFile(audioPath)
  } finally {
    await unlink(audioPath).catch(() => {})
  }
}

// Transcribe a standalone audio file directly (the transcriber handles size).
export async function extractAudio(filePath: string): Promise<string> {
  ensureEnabled()
  return transcribeFile(filePath)
}
```

- [ ] **Step 2: Typecheck**

Run: `npx tsc --noEmit`
Expected: no errors. (If any other file imported the old `transcribeWithWhisper` from `video.ts`, repoint it — grep first: `npx grep`/ripgrep for `transcribeWithWhisper`.)

- [ ] **Step 3: Confirm no stale imports**

Run: search the repo for the old symbol names to ensure nothing else referenced them.
Command: `rg "transcribeWithWhisper|extractAudioFromFile" src` → expect **no matches** (both were internal to the old `video.ts`).

- [ ] **Step 4: Run the extractor test suite**

Run: `npx jest src/lib/agents/ingestion/extractors`
Expected: all Task 1–3 suites pass; no import errors from `video.ts`.

- [ ] **Step 5: Commit**

```bash
git add src/lib/agents/ingestion/extractors/video.ts
git commit -m "feat(transcribe): route video/audio extraction through the transcriber resolver"
```

---

## Task 5: The Python transcription service (separate VPS repo)

Create a new directory `transcribe-service/` (make it its own git repo on the VPS). All commits in this task are in **that** repo, not mm-tracker.

**Files:**
- Create: `transcribe-service/app.py`
- Create: `transcribe-service/requirements.txt`
- Create: `transcribe-service/test_app.py`
- Create: `transcribe-service/Dockerfile`
- Create: `transcribe-service/README.md`

**Interfaces:**
- Produces an HTTP service: `GET /health` → `{ ok: true, model }`; `POST /transcribe` (bearer `TRANSCRIBE_TOKEN`, multipart `file`) → `{ text }`.

- [ ] **Step 1: `requirements.txt`**

```
fastapi==0.115.6
uvicorn[standard]==0.34.0
python-multipart==0.0.20
faster-whisper==1.1.1
httpx==0.28.1
pytest==8.3.4
```

- [ ] **Step 2: `app.py`**

```python
import os
import tempfile
import threading

from fastapi import FastAPI, UploadFile, File, Header, HTTPException
from faster_whisper import WhisperModel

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
```

- [ ] **Step 3: `test_app.py`**

```python
from fastapi.testclient import TestClient
import app as appmod


def test_health():
    client = TestClient(appmod.app)
    r = client.get("/health")
    assert r.status_code == 200
    assert r.json()["ok"] is True


def test_transcribe_requires_auth(monkeypatch):
    monkeypatch.setattr(appmod, "TOKEN", "secret")
    client = TestClient(appmod.app)
    r = client.post("/transcribe", files={"file": ("a.mp3", b"x", "audio/mpeg")})
    assert r.status_code == 401


def test_transcribe_returns_joined_text(monkeypatch):
    monkeypatch.setattr(appmod, "TOKEN", "secret")

    class Seg:
        def __init__(self, t):
            self.text = t

    class FakeModel:
        def transcribe(self, path, vad_filter=True):
            return ([Seg("hello "), Seg("world")], {})

    monkeypatch.setattr(appmod, "get_model", lambda: FakeModel())
    client = TestClient(appmod.app)
    r = client.post(
        "/transcribe",
        files={"file": ("a.mp3", b"x", "audio/mpeg")},
        headers={"Authorization": "Bearer secret"},
    )
    assert r.status_code == 200
    assert r.json()["text"] == "hello world"
```

- [ ] **Step 4: Run the tests**

Run: `cd transcribe-service && python -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt && pytest -v`
Expected: 3 passing. (First install pulls `faster-whisper`; tests mock the model so no weights download.)

- [ ] **Step 5: `Dockerfile`**

```dockerfile
FROM python:3.11-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
ENV WHISPER_MODEL=small WHISPER_COMPUTE_TYPE=int8
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
```

- [ ] **Step 6: `README.md`** — document env (`TRANSCRIBE_TOKEN`, `WHISPER_MODEL`, `WHISPER_COMPUTE_TYPE`), that the model downloads on first `/transcribe` and is cached under `/root/.cache/huggingface` (mount a volume so restarts don't re-download), and the `curl` smoke test:

````markdown
```bash
curl -F file=@sample.mp3 -H "Authorization: Bearer $TRANSCRIBE_TOKEN" \
  https://<host>/transcribe
```
````

- [ ] **Step 7: Commit (in the transcribe-service repo)**

```bash
git init && git add . && git commit -m "feat: faster-whisper transcription service"
```

---

## Task 6: Deploy + wire env + docs

**Files:**
- Modify: `CLAUDE.md` (env vars + transcription note).

- [ ] **Step 1: Deploy the service on the VPS**

- Build/run the container (mount an HF cache volume; keep it on the internal network or behind Traefik with the bearer token):
  ```bash
  docker build -t transcribe-service transcribe-service/
  docker run -d --name transcribe -p 8000:8000 \
    -e TRANSCRIBE_TOKEN="$(openssl rand -hex 32)" -e WHISPER_MODEL=small \
    -v transcribe-cache:/root/.cache/huggingface transcribe-service
  ```
- Expose via Traefik on a `transcribe.` subdomain (same pattern as the Claude sidecar).
- Verify: `curl https://<host>/health` → `{"ok":true,"model":"small"}`, then the `curl … /transcribe` smoke test returns text (first call downloads the model — allow ~1–2 min).

- [ ] **Step 2: Set MagnetOS env (Railway)**

- `TRANSCRIBE_SERVICE_URL=https://<host>` (origin only, no trailing `/transcribe`).
- `TRANSCRIBE_SERVICE_TOKEN=<same TRANSCRIBE_TOKEN>`.
- Leave `OPENAI_API_KEY` set for fallback. Redeploy.

- [ ] **Step 3: Update `CLAUDE.md`**

Under the environment variables section, add:
```env
# Self-hosted transcription (faster-whisper on the sidecar VPS). When both are
# set, KB audio/video is transcribed there instead of the OpenAI Whisper API
# (no per-minute cost, no 25 MB cap). Unset → falls back to OPENAI_API_KEY.
TRANSCRIBE_SERVICE_URL="https://transcribe.example.com"
TRANSCRIBE_SERVICE_TOKEN="..."
```
And in the RAG/Vector note, add one line: transcription prefers the self-hosted `faster-whisper` service (`src/lib/agents/ingestion/extractors/transcribe.ts`), falling back to OpenAI `whisper-1`.

- [ ] **Step 4: Commit the docs (mm-tracker)**

```bash
git add CLAUDE.md
git commit -m "docs: self-hosted transcription env + note"
```

- [ ] **Step 5: End-to-end verify**

- Upload an audio/video KB doc in `/agents/clients/[id]/knowledge` (with `AGENTS_VIDEO_INGESTION_ENABLED=true`). Confirm it reaches READY with a real transcript, no OpenAI spend, and a > 25 MB file succeeds (which the OpenAI path would have rejected).

---

## Self-Review Notes

- **Spec coverage:** service (Task 5) ✓; resolver + fallback (Task 3) ✓; drop-in env gating + `ensureEnabled` (Task 4) ✓; keep ffmpeg-extract-for-video then transcribe (Task 4 `extractVideo`) ✓; OpenAI path keeps 25 MB re-encode (Task 2) ✓; model default `small`/int8/cpu env-tunable (Task 5 `app.py`) ✓; env vars + docs (Task 6) ✓; no-cap on service path (Task 4 `extractAudio` sends raw; service VAD-chunks) ✓.
- **Type/name consistency:** `transcribeFile`, `transcribeViaService`, `isTranscribeServiceConfigured`, `transcribeWithOpenAI`, `extractAudioToMp3`, `getFfmpegPath` are defined once and consumed with the same signatures across Tasks 1–4.
- **Placeholders:** none — every code step is complete.
- **Out of scope (per spec):** GPU/large-v3, diarization, streaming, autoscaling — not in any task.
