#!/usr/bin/env python3
"""Local Kokoro-82M text-to-speech worker for the Theory Lab.

Run with a Python 3.10-3.12 venv that has requirements.txt installed:  python tts_server.py [port]
Model files live in $KOKORO_DIR (default: this folder); fetch them with ./fetch-models.sh.
Listens on 127.0.0.1 only (default port 8001). The app server proxies /api/tts here.

POST /tts   {"text": "...", "voice": "af_heart", "speed": 1.0}  ->  audio/wav
GET  /voices                                                     ->  ["af_heart", ...]
Results are cached on disk by (text, voice, speed), so replaying a message is instant.
"""
import hashlib
import io
import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import onnxruntime as ort
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = os.path.dirname(os.path.abspath(__file__))
MODEL_DIR = os.path.abspath(os.path.expanduser(os.environ.get("KOKORO_DIR") or HERE))
CACHE = os.path.join(MODEL_DIR, "cache")
os.makedirs(CACHE, exist_ok=True)
MAX_TEXT = 2000
DEFAULT_VOICE = "af_heart"

# Full-precision model on the CPU. Benchmarked on an older dual-core Intel laptop for a 4.7 s sentence:
#   int8 CPU ~10-12 s, int8 CoreML/GPU ~7-8 s, fp32 CPU ~4-6 s (faster than real time).
#   fp32 on CoreML fails ("Failure dynamically resizing for sequence length").
# KOKORO_MODEL=int8 selects the small model.
MODEL = "kokoro-v1.0.int8.onnx" if os.environ.get("KOKORO_MODEL") == "int8" else "kokoro-v1.0.onnx"
_so = ort.SessionOptions()
_so.log_severity_level = 3
# Cap the threads so synthesis never takes the whole machine (the page stays responsive while it works).
_so.intra_op_num_threads = int(os.environ.get("KOKORO_THREADS", "2"))
_so.inter_op_num_threads = 1
_session = ort.InferenceSession(os.path.join(MODEL_DIR, MODEL), _so, providers=["CPUExecutionProvider"])
kokoro = Kokoro.from_session(_session, os.path.join(MODEL_DIR, "voices-v1.0.bin"))
VOICES = sorted(kokoro.get_voices())


class FifoLock:
    """One synthesis at a time (it already uses every core), granted in arrival order. A plain Lock wakes waiters
    in any order, so a message's chunks, requested together, could render out of sequence."""

    def __init__(self):
        self._cv = threading.Condition()
        self._next = 0    # next ticket to hand out
        self._serving = 0  # ticket allowed to run

    def __enter__(self):
        with self._cv:
            ticket = self._next
            self._next += 1
            self._cv.wait_for(lambda: self._serving == ticket)

    def __exit__(self, *exc):
        with self._cv:
            self._serving += 1
            self._cv.notify_all()


lock = FifoLock()


def synth(text, voice, speed):
    key = hashlib.sha256(f"{MODEL}|{voice}|{speed}|{text}".encode()).hexdigest()[:24]
    path = os.path.join(CACHE, key + ".wav")
    if os.path.exists(path):
        with open(path, "rb") as f:
            return f.read(), True
    with lock:
        if os.path.exists(path):  # rendered while we waited (playback and prefetch ask for the same chunks)
            with open(path, "rb") as f:
                return f.read(), True
        t0 = time.time()
        samples, rate = kokoro.create(text, voice=voice, speed=speed, lang="en-us")
        buf = io.BytesIO()
        sf.write(buf, samples, rate, format="WAV", subtype="PCM_16")
        data = buf.getvalue()
        print(f"tts {len(text):4d} chars -> {len(samples) / rate:5.1f}s audio in {time.time() - t0:4.1f}s", flush=True)
    with open(path, "wb") as f:
        f.write(data)
    return data, False


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):
        pass

    def _send(self, status, body, ctype):
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/voices":
            return self._send(200, json.dumps(VOICES).encode(), "application/json")
        self._send(404, b"not found", "text/plain")

    def do_POST(self):
        if self.path != "/tts":
            return self._send(404, b"not found", "text/plain")
        try:
            length = int(self.headers.get("Content-Length") or 0)
            data = json.loads(self.rfile.read(length))
            text = str(data.get("text", "")).strip()[:MAX_TEXT]
            voice = data.get("voice") if data.get("voice") in VOICES else DEFAULT_VOICE
            speed = min(1.5, max(0.7, float(data.get("speed", 1.0))))
        except (ValueError, TypeError, json.JSONDecodeError):
            return self._send(400, b"bad request", "text/plain")
        if not text:
            return self._send(400, b"empty", "text/plain")
        try:
            audio, _cached = synth(text, voice, speed)
        except Exception as err:  # noqa: BLE001 - report and keep serving
            print("tts error:", err, flush=True)
            return self._send(500, str(err).encode(), "text/plain")
        self._send(200, audio, "audio/wav")


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8001
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(f"Kokoro TTS on http://127.0.0.1:{port} ({len(VOICES)} voices, {MODEL})", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
