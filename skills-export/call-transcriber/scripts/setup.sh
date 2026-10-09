#!/usr/bin/env bash
# One-time install: Python venv with faster-whisper, then pre-download the model
# so the first real transcription isn't slow. Safe to re-run.
#   bash setup.sh            # model "small" (default)
#   WHISPER_MODEL=medium bash setup.sh
set -euo pipefail

VENV="${TRANSCRIBER_VENV:-$HOME/.local/share/call-transcriber/venv}"
MODEL="${WHISPER_MODEL:-small}"

command -v python3 >/dev/null || { echo "python3 not found (apt install python3 python3-venv)"; exit 1; }

if [ ! -x "$VENV/bin/python" ]; then
  echo "Creating venv at $VENV"
  python3 -m venv "$VENV" || { echo "venv failed — try: apt install python3-venv"; exit 1; }
fi

"$VENV/bin/pip" install --quiet --upgrade pip
"$VENV/bin/pip" install --quiet "faster-whisper==1.1.1" "requests==2.32.3"

echo "Downloading model '$MODEL' (cached in ~/.cache/huggingface)…"
"$VENV/bin/python" -c "from faster_whisper import WhisperModel; WhisperModel('$MODEL', device='cpu', compute_type='int8')"

chmod +x "$(dirname "$0")/transcribe"
echo "Done. Try: $(dirname "$0")/transcribe /path/to/call.mp3"
