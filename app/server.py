#!/usr/bin/env python3
"""Theory Lab server: static files + a tiny chat API backed by a JSONL file.

    python3 server.py [port]          # default 8000, binds 127.0.0.1 only

API
    GET  /api/messages?since=<id>     -> {"messages": [...]} with id > since
    POST /api/messages                body: {"author": "you"|"claude", "text": str,
                                             "blocks": [...], "context": {...}}
Messages live in $THEORY_LAB_DATA/chat/messages.jsonl (one JSON object per line). THEORY_LAB_DATA defaults to
./data at the repo root (git-ignored). THEORY_LAB_SCENES adds a folder of private scenes, served under
/scenes/ alongside the built-in ones (the built-in ones win on a name clash).
"""
import json
import os
import re
import sys
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
import urllib.error
import urllib.request

TTS_URL = os.environ.get("THEORY_LAB_TTS", "http://127.0.0.1:8001")  # Kokoro worker (tts/tts_server.py)

APP_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.abspath(os.path.expanduser(os.environ.get("THEORY_LAB_DATA") or os.path.join(os.path.dirname(APP_DIR), "data")))
CHAT_DIR = os.path.join(DATA_DIR, "chat")
LOG = os.path.join(CHAT_DIR, "messages.jsonl")
AUTHORS = {"you", "claude", "lab"}  # lab = results posted by stage scenes
MAX_BODY = 2_000_000
lock = threading.Lock()


_cache = {"key": None, "msgs": []}


def read_messages():
    """The parsed log, re-read only when the file changes (the page and watcher poll every second or so).
    Callers get a fresh list, but must not mutate the message dicts."""
    try:
        st = os.stat(LOG)
    except FileNotFoundError:
        return []
    key = (st.st_mtime_ns, st.st_size)
    if _cache["key"] == key:
        return list(_cache["msgs"])
    out = []
    with open(LOG, encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if line:
                try:
                    out.append(json.loads(line))
                except json.JSONDecodeError:
                    pass
    _cache["key"], _cache["msgs"] = key, out
    return list(out)


def append_message(msg):
    with lock:
        msgs = read_messages()
        msg["id"] = (msgs[-1]["id"] + 1) if msgs else 1
        msg["ts"] = time.time()
        with open(LOG, "a", encoding="utf-8") as f:
            f.write(json.dumps(msg, ensure_ascii=False) + "\n")
    return msg


# ---- Conversation status ------------------------------------------------------
# state: idle -> sent (you posted) -> seen (Claude's watcher picked it up) -> thinking (Claude is
# working, with a note) -> idle (Claude replied). heartbeat: refreshed by Claude's watcher script;
# "listening" means a watcher has checked in within the last minute.
STATES = {"idle", "sent", "seen", "thinking"}
status = {"state": "idle", "note": "", "since": time.time(), "heartbeat": 0.0}


def set_status(state=None, note=None, presence=False):
    with lock:
        if presence:
            status["heartbeat"] = time.time()
        if state in STATES:
            if state != status["state"]:
                status["since"] = time.time()
            status["state"] = state
            status["note"] = (note or "")[:200] if state == "thinking" else ""
        elif note is not None and status["state"] == "thinking":
            status["note"] = note[:200]


def public_status():
    now = time.time()
    return {
        "state": status["state"],
        "note": status["note"],
        "since": status["since"],
        "now": now,
        "listening": now - status["heartbeat"] < 60,
    }


SCENES_DIR = os.path.join(APP_DIR, "scenes")
GLOSSARY = os.path.abspath(os.path.expanduser(os.environ.get("THEORY_LAB_GLOSSARY")
                                           or os.path.join(os.path.dirname(APP_DIR), "glossary", "glossary.md")))
_private = os.environ.get("THEORY_LAB_SCENES")
PRIVATE_SCENES_DIR = os.path.abspath(os.path.expanduser(_private)) if _private else None
SCENE_FILE_RE = re.compile(r"/scenes/([a-z0-9-]+\.html)")
# Images a private scene keeps in a folder beside it: /scenes/<name>/<file>.jpg|png|webp
SCENE_ASSET_RE = re.compile(r"/scenes/([a-z0-9-]+/[a-z0-9-]+\.(?:jpg|png|webp))")
ASSET_TYPES = {"jpg": "image/jpeg", "png": "image/png", "webp": "image/webp"}
# Piano samples (tools/fetch-piano.sh), kept outside the repo. Served with CORS so the sandboxed scene frames
# (opaque origin) can load them too, and cacheable because they never change.
SAMPLES_DIR = os.path.abspath(os.path.expanduser(os.environ.get("THEORY_LAB_SAMPLES")
                                               or os.path.join(DATA_DIR, "samples", "piano")))
SAMPLE_RE = re.compile(r"/samples/piano/([A-G]s?[0-8]\.mp3)")
TITLE_RE = re.compile(r"<title>(.*?)</title>", re.I | re.S)


def list_scenes():
    """Scenes are scenes/<name>.html; the <title> is the display name."""
    seen = {}
    for d in (SCENES_DIR, PRIVATE_SCENES_DIR):
        if not d or not os.path.isdir(d):
            continue
        for fn in sorted(os.listdir(d)):
            name, ext = os.path.splitext(fn)
            if ext != ".html" or not re.fullmatch(r"[a-z0-9-]+", name) or name in seen:
                continue
            with open(os.path.join(d, fn), encoding="utf-8") as f:
                m = TITLE_RE.search(f.read(4096))
            seen[name] = {"name": name, "title": m.group(1).strip() if m else name}
    return sorted(seen.values(), key=lambda s: s["title"].lower())


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        if not getattr(self, "_cacheable", False):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):  # keep the terminal quiet
        pass

    def _json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _tts(self):
        # Forward to the local Kokoro worker; 503 tells the page to fall back to the browser voice.
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= 20_000:
            return self._json(400, {"error": "bad length"})
        req = urllib.request.Request(TTS_URL + "/tts", data=self.rfile.read(length),
                                     headers={"Content-Type": "application/json"})
        try:
            with urllib.request.urlopen(req, timeout=120) as r:
                audio = r.read()
        except urllib.error.HTTPError as err:
            return self._json(502, {"error": f"tts worker: {err.code}"})
        except (urllib.error.URLError, OSError):
            return self._json(503, {"error": "tts worker not running"})
        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.end_headers()
        self.wfile.write(audio)

    def do_GET(self):
        self._cacheable = False
        url = urlparse(self.path)
        if url.path == "/api/tts/voices":
            try:
                with urllib.request.urlopen(TTS_URL + "/voices", timeout=2) as r:
                    return self._json(200, {"voices": json.loads(r.read())})
            except (urllib.error.URLError, OSError, ValueError):
                return self._json(503, {"error": "tts worker not running"})
        if url.path == "/api/samples":
            names = sorted(f for f in os.listdir(SAMPLES_DIR) if SAMPLE_RE.fullmatch("/samples/piano/" + f)) \
                if os.path.isdir(SAMPLES_DIR) else []
            return self._json(200, {"piano": names})
        sm = SAMPLE_RE.fullmatch(url.path)
        if sm:
            path = os.path.join(SAMPLES_DIR, sm.group(1))
            if not os.path.isfile(path):
                return self._json(404, {"error": "no such sample (run tools/fetch-piano.sh)"})
            with open(path, "rb") as f:
                body = f.read()
            self._cacheable = True
            self.send_response(200)
            self.send_header("Content-Type", "audio/mpeg")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Cache-Control", "public, max-age=31536000, immutable")
            self.end_headers()
            self.wfile.write(body)
            return None
        if url.path == "/api/scenes":
            return self._json(200, {"scenes": list_scenes()})
        if url.path == "/api/glossary":  # glossary/glossary.md in the repo (git-ignored), kept by the tutor
            path = GLOSSARY
            try:
                with open(path, encoding="utf-8") as f:
                    return self._json(200, {"text": f.read()})
            except FileNotFoundError:
                return self._json(200, {"text": ""})
        if url.path == "/api/messages":
            try:
                since = int(parse_qs(url.query).get("since", ["0"])[0])
            except ValueError:
                since = 0
            return self._json(200, {
                "messages": [m for m in read_messages() if m["id"] > since],
                "status": public_status(),
            })
        m = SCENE_FILE_RE.fullmatch(url.path)
        if m and PRIVATE_SCENES_DIR and not os.path.exists(os.path.join(SCENES_DIR, m.group(1))):
            path = os.path.join(PRIVATE_SCENES_DIR, m.group(1))
            if os.path.isfile(path):
                with open(path, "rb") as f:
                    body = f.read()
                self.send_response(200)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return None
        m = SCENE_ASSET_RE.fullmatch(url.path)
        if m and PRIVATE_SCENES_DIR and not os.path.exists(os.path.join(SCENES_DIR, m.group(1))):
            path = os.path.join(PRIVATE_SCENES_DIR, m.group(1))
            if os.path.isfile(path):
                with open(path, "rb") as f:
                    body = f.read()
                self.send_response(200)
                self.send_header("Content-Type", ASSET_TYPES[path.rsplit(".", 1)[1]])
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return None
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/tts":
            return self._tts()
        if path not in ("/api/messages", "/api/status"):
            return self._json(404, {"error": "not found"})
        length = int(self.headers.get("Content-Length") or 0)
        if not 0 < length <= MAX_BODY:
            return self._json(400, {"error": "bad length"})
        try:
            data = json.loads(self.rfile.read(length))
        except json.JSONDecodeError:
            return self._json(400, {"error": "bad json"})
        if not isinstance(data, dict):
            return self._json(400, {"error": "bad json"})

        if path == "/api/status":  # {state?, note?, presence?: "listening"}
            note = data.get("note")
            set_status(data.get("state"), note if isinstance(note, str) else None,
                       presence=data.get("presence") == "listening")
            return self._json(200, public_status())

        author = data.get("author", "you")
        text = data.get("text", "")
        blocks = data.get("blocks", [])
        if author not in AUTHORS or not isinstance(text, str) or not isinstance(blocks, list):
            return self._json(400, {"error": "bad message"})
        if not text.strip() and not blocks:
            return self._json(400, {"error": "empty message"})
        msg = {"author": author, "text": text, "blocks": blocks}
        if isinstance(data.get("context"), dict):
            msg["context"] = data["context"]
        saved = append_message(msg)
        if author in ("you", "lab"):
            set_status("sent")
        elif not data.get("working"):  # Claude's reply ends the cycle unless it's a progress update
            set_status("idle")
        return self._json(200, saved)


def main():
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 8000
    os.makedirs(CHAT_DIR, exist_ok=True)
    server = ThreadingHTTPServer(("127.0.0.1", port), partial(Handler, directory=APP_DIR))
    print(f"Theory Lab on http://localhost:{port}  (chat log: {LOG})", flush=True)
    server.serve_forever()


if __name__ == "__main__":
    main()
