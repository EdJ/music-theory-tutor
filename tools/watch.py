#!/usr/bin/env python3
"""Claude's chat watcher, run by Claude Code's Monitor tool.

Prints each new message from you (or a Lab exercise result) as one JSON line (one Monitor event each), marks it "seen" on
the page right away, and sends a heartbeat every 20 s so the page shows Claude is listening.

    python3 tools/watch.py [base-url]
"""
import json
import os
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.abspath(os.path.expanduser(os.environ.get("THEORY_LAB_DATA") or os.path.join(ROOT, "data")))
LOG = os.path.join(DATA, "chat", "messages.jsonl")
URL = (sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8000").rstrip("/")
HEARTBEAT = 20


def post_status(payload):
    req = urllib.request.Request(
        f"{URL}/api/status", data=json.dumps(payload).encode(),
        headers={"Content-Type": "application/json"}, method="POST")
    try:
        urllib.request.urlopen(req, timeout=3).read()
    except Exception:
        pass  # server down: keep watching, it may come back


def main():
    os.makedirs(os.path.dirname(LOG), exist_ok=True)
    open(LOG, "a").close()
    pos = os.path.getsize(LOG)  # only new messages
    buf = ""
    last_beat = 0.0
    while True:
        now = time.time()
        if now - last_beat >= HEARTBEAT:
            post_status({"presence": "listening"})
            last_beat = now
        size = os.path.getsize(LOG)
        if size < pos:  # file was truncated/replaced
            pos, buf = 0, ""
        if size > pos:
            with open(LOG, encoding="utf-8") as f:
                f.seek(pos)
                buf += f.read()
                pos = f.tell()
            *lines, buf = buf.split("\n")
            for line in lines:
                try:
                    msg = json.loads(line)
                except json.JSONDecodeError:
                    continue
                if msg.get("author") in ("you", "lab"):
                    post_status({"presence": "listening", "state": "seen"})
                    print(line, flush=True)
        time.sleep(0.5)


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
