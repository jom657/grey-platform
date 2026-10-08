#!/usr/bin/env python3
"""Transcribe audio/video files or URLs with faster-whisper (local, CPU, free).

Usage:
  transcribe.py INPUT [INPUT ...] [options]

INPUT is a local path or an http(s) URL (e.g. a Discord attachment link).
Anything ffmpeg/PyAV can decode works: mp3, wav, m4a, ogg, opus, webm, mp4, mov.

Options:
  --model NAME        tiny | base | small | medium | large-v3   (default: $WHISPER_MODEL or "small")
  --language CODE     force a language, e.g. "en" (default: auto-detect)
  --format FMT        txt | json | srt | vtt                    (default: txt)
  --timestamps        prefix each txt line with [hh:mm:ss]
  --out DIR           also write <name>.<format> into DIR and print its path
  --header "K: V"     extra HTTP header for URL downloads (repeatable)
  --remote URL        send the file to a faster-whisper HTTP service instead of
                      running locally (POST URL/transcribe, bearer $TRANSCRIBE_TOKEN)
  --no-vad            disable silence filtering (VAD is on by default)

Exit codes: 0 ok, 1 some inputs failed, 2 bad usage.
"""

import argparse
import json
import os
import shutil
import sys
import tempfile
import time
import urllib.parse
import urllib.request

DEFAULT_MODEL = os.environ.get("WHISPER_MODEL", "small")
COMPUTE_TYPE = os.environ.get("WHISPER_COMPUTE_TYPE", "int8")
MAX_DOWNLOAD_BYTES = int(os.environ.get("TRANSCRIBE_MAX_BYTES", str(500 * 1024 * 1024)))

_model = None


def log(msg):
    print(f"[transcribe] {msg}", file=sys.stderr, flush=True)


def is_url(s):
    return s.startswith("http://") or s.startswith("https://")


def download(url, headers, dest_dir):
    name = os.path.basename(urllib.parse.urlparse(url).path) or "audio"
    dest = os.path.join(dest_dir, name)
    req = urllib.request.Request(url, headers={"User-Agent": "call-transcriber/1.0", **headers})
    with urllib.request.urlopen(req, timeout=120) as res, open(dest, "wb") as f:
        total = 0
        while True:
            chunk = res.read(1024 * 1024)
            if not chunk:
                break
            total += len(chunk)
            if total > MAX_DOWNLOAD_BYTES:
                raise RuntimeError(f"download exceeds {MAX_DOWNLOAD_BYTES} bytes")
            f.write(chunk)
    return dest


def get_model(name):
    global _model
    if _model is None:
        from faster_whisper import WhisperModel  # heavy import, only when needed

        log(f"loading model '{name}' ({COMPUTE_TYPE}) — first run downloads weights")
        _model = WhisperModel(name, device="cpu", compute_type=COMPUTE_TYPE)
    return _model


def transcribe_local(path, args):
    segments, info = get_model(args.model).transcribe(
        path, language=args.language, vad_filter=not args.no_vad
    )
    segs = [{"start": s.start, "end": s.end, "text": s.text.strip()} for s in segments]
    return {
        "language": info.language,
        "duration": round(info.duration, 1),
        "segments": segs,
        "text": " ".join(s["text"] for s in segs).strip(),
    }


def transcribe_remote(path, args):
    import requests  # installed by setup.sh

    token = os.environ.get("TRANSCRIBE_TOKEN", "")
    if not token:
        raise RuntimeError("--remote needs TRANSCRIBE_TOKEN in the environment")
    with open(path, "rb") as f:
        res = requests.post(
            args.remote.rstrip("/") + "/transcribe",
            headers={"Authorization": f"Bearer {token}"},
            files={"file": (os.path.basename(path), f)},
            timeout=3600,
        )
    if not res.ok:
        raise RuntimeError(f"remote service {res.status_code}: {res.text[:200]}")
    # The service returns plain text only (no segments/timestamps).
    return {"language": None, "duration": None, "segments": [], "text": res.json().get("text", "")}


def ts(seconds, sep="."):
    ms = int(round(seconds * 1000))
    h, ms = divmod(ms, 3_600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def render(result, fmt, timestamps):
    segs = result["segments"]
    if fmt == "json":
        return json.dumps(result, ensure_ascii=False, indent=2)
    if fmt in ("srt", "vtt"):
        if not segs:
            raise RuntimeError(f"{fmt} needs segments (not available with --remote)")
        sep = "," if fmt == "srt" else "."
        blocks = [
            (f"{i}\n" if fmt == "srt" else "")
            + f"{ts(s['start'], sep)} --> {ts(s['end'], sep)}\n{s['text']}"
            for i, s in enumerate(segs, 1)
        ]
        body = "\n\n".join(blocks) + "\n"
        return ("WEBVTT\n\n" + body) if fmt == "vtt" else body
    if timestamps and segs:
        return "\n".join(f"[{ts(s['start'])[:8]}] {s['text']}" for s in segs)
    return result["text"]


def main():
    p = argparse.ArgumentParser(add_help=True)
    p.add_argument("inputs", nargs="+")
    p.add_argument("--model", default=DEFAULT_MODEL)
    p.add_argument("--language", default=None)
    p.add_argument("--format", default="txt", choices=["txt", "json", "srt", "vtt"])
    p.add_argument("--timestamps", action="store_true")
    p.add_argument("--out", default=None)
    p.add_argument("--header", action="append", default=[])
    p.add_argument("--remote", default=None)
    p.add_argument("--no-vad", action="store_true")
    args = p.parse_args()

    headers = {}
    for h in args.header:
        if ":" not in h:
            p.error(f"bad --header {h!r}, expected 'Key: Value'")
        k, v = h.split(":", 1)
        headers[k.strip()] = v.strip()

    if args.out:
        os.makedirs(args.out, exist_ok=True)

    failures = 0
    tmpdir = tempfile.mkdtemp(prefix="transcribe-")
    try:
        for src in args.inputs:
            started = time.time()
            try:
                path = download(src, headers, tmpdir) if is_url(src) else src
                if not os.path.isfile(path):
                    raise FileNotFoundError(f"file not found: {path}")
                run = transcribe_remote if args.remote else transcribe_local
                result = run(path, args)
                out = render(result, args.format, args.timestamps)
                took = time.time() - started
                meta = f"lang={result['language']} duration={result['duration']}s took={took:.0f}s"

                print(f"===== {src} ({meta}) =====")
                if args.out:
                    base = os.path.splitext(os.path.basename(path))[0]
                    dest = os.path.join(args.out, f"{base}.{args.format}")
                    with open(dest, "w", encoding="utf-8") as f:
                        f.write(out)
                    print(f"saved: {dest}")
                print(out if out.strip() else "(no speech detected)")
                print()
            except Exception as e:  # keep going with the other inputs
                failures += 1
                print(f"===== {src} =====\nERROR: {e}\n")
                log(f"{src} failed: {e}")
    finally:
        shutil.rmtree(tmpdir, ignore_errors=True)

    sys.exit(1 if failures else 0)


if __name__ == "__main__":
    main()
