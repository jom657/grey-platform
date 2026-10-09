---
name: call-transcriber
description: Transcribe audio or video to text (call recordings, voicemails, voice notes, meetings, MP3/WAV/M4A/OGG/MP4) with local faster-whisper, at no per-minute cost. Use when someone shares a recording or a Discord attachment and asks to transcribe it, asks what was said on a call, wants call notes or a summary, or asks for subtitles (SRT/VTT).
---

# Call Transcriber

Turns audio or video into text with **faster-whisper** on this machine's CPU.
It costs nothing per minute, has no file-size cap, and sends nothing to a
third-party service.

The script lives next to this file: `scripts/transcribe` (a wrapper that runs
`scripts/transcribe.py` inside its venv). Below, `SKILL_DIR` is the folder
that contains this SKILL.md.

## First-time setup (once per machine)

If `scripts/transcribe` prints "Transcriber not installed", run:

```bash
bash "$SKILL_DIR/scripts/setup.sh"
```

This creates a venv in `~/.local/share/call-transcriber/venv` and downloads the
`small` model (~500 MB, cached in `~/.cache/huggingface`). Needs `python3` and
`python3-venv`. No ffmpeg is needed, because faster-whisper decodes through PyAV.

## Transcribing

```bash
# Local file
"$SKILL_DIR/scripts/transcribe" /path/to/call.mp3

# URL, e.g. a Discord attachment link (downloaded to a temp dir, then deleted)
"$SKILL_DIR/scripts/transcribe" "https://cdn.discordapp.com/attachments/.../call.mp3"

# Several at once; each gets its own ===== header =====
"$SKILL_DIR/scripts/transcribe" a.mp3 b.m4a

# Timestamps per line, English forced (faster and more accurate for US calls)
"$SKILL_DIR/scripts/transcribe" call.mp3 --language en --timestamps

# Save to a file as well as printing (txt | json | srt | vtt)
"$SKILL_DIR/scripts/transcribe" call.mp3 --format srt --out ~/transcripts
```

Other flags:
- `--model tiny|base|small|medium|large-v3` (default `small`). `medium` is more
  accurate but about 3× slower.
- `--header "Authorization: Bearer X"` is sent with URL downloads (repeatable).
- `--remote https://host` sends the file to a faster-whisper HTTP service
  instead of running locally (needs `TRANSCRIBE_TOKEN`). That path returns text only.
- `--no-vad` keeps silent sections. Leave VAD on for calls.

Exit code `0` means every input worked and `1` means at least one failed. The
others still run, and each failure prints `ERROR: …` under its header.

**Speed:** on CPU the `small` model runs at roughly 0.3–1× real time, so a
5-minute call takes about 2–5 minutes. Run long files with a generous Bash
timeout (up to 10 min), or in the background for anything over about 20 minutes
of audio. Only one transcription should run at a time, because they compete for CPU.

## How to answer

1. **Get the audio.** For a Discord attachment, pass its URL directly. For a
   file on the server, pass the path. Don't guess paths; ask if unclear.
2. **Run the script** with `--language en` unless the user says otherwise or
   the audio is clearly another language.
3. **Reply to fit what was asked:**
   - "Transcribe this": the transcript. Discord messages cap at 2000 characters,
     so for anything longer, save it with `--out` and attach or upload the
     `.txt` file, then post a short summary in the message instead of
     splitting the transcript across many messages.
   - "What happened on this call?" / "summarize": a short summary. Cover who
     called and why, what they need (service, location, urgency), the outcome
     (booked? quoted? callback?), and follow-ups. Quote key lines.
   - "Is this a good lead?": judge it from the transcript. It's a real job
     inquiry if the caller wants the service in the area. Spam, sales calls,
     wrong numbers, job seekers and existing-customer admin calls are not leads.
     Give the reason.
4. **Be honest about the limits.** Whisper doesn't label speakers. Infer
   "caller" and "business" from context and say it's inferred. Names,
   addresses and numbers can be misheard, so flag anything that matters.

## Privacy

Call recordings contain customer PII (names, phone numbers, addresses):
- Post transcripts only in the channel or DM where they were asked for.
- Don't save transcripts anywhere public, and don't keep copies unless asked.
  Without `--out`, the script stores nothing (URL downloads are deleted).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `Transcriber not installed` | Run `setup.sh` |
| `ensurepip is not available` | `apt install python3-venv`, then re-run setup |
| `HTTP Error 403/404` on a URL | The link expired (Discord CDN links do) or needs auth: ask for a fresh link, or use `--header` |
| `(no speech detected)` | Silent or very short audio. Retry with `--no-vad` |
| Killed / out of memory | Use `--model base`. `small` needs about 1 GB RAM |
| Wrong language output | Pass `--language en` (or the right code) |
