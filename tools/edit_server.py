#!/usr/bin/env python3
"""페이지 편집 서버.

    cd ~/kotaiho/in-hand-page
    python3 tools/edit_server.py

브라우저에서 http://localhost:8000/?edit 가 열립니다. 화면에서 고치고 [저장]을 누르면
index.html에 바로 저장됩니다. 끝나면 이 터미널에서 Ctrl+C.

- 저장할 때마다 이전 index.html을 .edit_backups/에 남깁니다.
- 페이지에서 더 이상 쓰지 않는 static/images, static/videos 파일은 .edit_trash/로 옮깁니다.
  (되돌린 뒤 다시 저장하면 휴지통에서 자동으로 되살립니다.)
- 내 컴퓨터(127.0.0.1)에서만 접속됩니다. 표준 라이브러리만 씁니다.
"""
import argparse
import datetime
import glob
import json
import os
import re
import shutil
import webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, unquote, urlparse

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
INDEX = os.path.join(ROOT, "index.html")
BACKUPS = os.path.join(ROOT, ".edit_backups")
TRASH = os.path.join(ROOT, ".edit_trash")
MEDIA = {
    "images": {".png", ".jpg", ".jpeg", ".gif", ".webp", ".svg"},
    "videos": {".mp4", ".webm", ".mov", ".m4v", ".ogv"},
}
MAX_UPLOAD = 500 * 1024 * 1024
KEEP_BACKUPS = 30


def stamp():
    return datetime.datetime.now().strftime("%Y%m%d-%H%M%S")


def referenced(html):
    """index.html이 가리키는 static/images, static/videos 파일 ('videos/a.mp4' 꼴)."""
    pat = r"static/(images|videos)/([^\"'\s)>?#]+)"
    return {f"{m.group(1)}/{unquote(m.group(2))}" for m in re.finditer(pat, html)}


def tidy_media(html):
    refs = referenced(html)
    restored, missing, trashed = [], [], []
    for ref in sorted(refs):
        if os.path.exists(os.path.join(ROOT, "static", ref)):
            continue
        cands = sorted(glob.glob(os.path.join(TRASH, "*", ref)))
        if cands:
            dst = os.path.join(ROOT, "static", ref)
            os.makedirs(os.path.dirname(dst), exist_ok=True)
            shutil.move(cands[-1], dst)
            restored.append(ref)
        else:
            missing.append(ref)
    tdir = os.path.join(TRASH, stamp())
    for sub in MEDIA:
        d = os.path.join(ROOT, "static", sub)
        if not os.path.isdir(d):
            continue
        for name in sorted(os.listdir(d)):
            ref = f"{sub}/{name}"
            if ref in refs or not os.path.isfile(os.path.join(d, name)):
                continue
            os.makedirs(os.path.join(tdir, sub), exist_ok=True)
            shutil.move(os.path.join(d, name), os.path.join(tdir, sub, name))
            trashed.append(ref)
    return trashed, restored, missing


def backup_index():
    if not os.path.exists(INDEX):
        return None
    os.makedirs(BACKUPS, exist_ok=True)
    dst = os.path.join(BACKUPS, f"index-{stamp()}.html")
    shutil.copy2(INDEX, dst)
    old = sorted(glob.glob(os.path.join(BACKUPS, "index-*.html")))
    for p in old[:-KEEP_BACKUPS]:
        os.remove(p)
    return os.path.relpath(dst, ROOT)


def safe_name(name):
    base = os.path.basename(unquote(name))
    stem, ext = os.path.splitext(base)
    stem = re.sub(r"[^A-Za-z0-9._-]+", "_", stem).strip("._") or "file"
    return stem, ext.lower()


class Handler(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, fmt, *args):
        if self.command == "POST":
            super().log_message(fmt, *args)

    def _json(self, code, obj):
        data = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        u = urlparse(self.path)
        n = int(self.headers.get("Content-Length") or 0)
        if n > MAX_UPLOAD:
            return self._json(413, {"ok": False, "error": "파일이 너무 큽니다 (500MB 초과)"})
        if u.path == "/__save":
            return self.save(n)
        if u.path == "/__upload":
            return self.upload(n, parse_qs(u.query).get("name", ["file"])[0])
        return self._json(404, {"ok": False, "error": "unknown endpoint"})

    def save(self, n):
        html = self.rfile.read(n).decode("utf-8")
        head, tail = html[:200].lower(), html[-200:].lower()
        if not head.startswith("<!doctype html") or "</html>" not in tail or len(html) < 2000:
            return self._json(400, {"ok": False, "error": "저장할 내용이 올바른 HTML 페이지가 아닙니다"})
        backup = backup_index()
        tmp = INDEX + ".tmp"
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(html)
        os.replace(tmp, INDEX)
        trashed, restored, missing = tidy_media(html)
        print(f"  저장: index.html (백업 {backup})"
              + (f" · 휴지통으로 {len(trashed)}개" if trashed else "")
              + (f" · 되살림 {len(restored)}개" if restored else ""))
        return self._json(200, {"ok": True, "backup": backup, "trashed": trashed,
                                "restored": restored, "missing": missing})

    def upload(self, n, name):
        stem, ext = safe_name(name)
        sub = next((s for s, exts in MEDIA.items() if ext in exts), None)
        if sub is None:
            self.rfile.read(n)
            return self._json(400, {"ok": False, "error": f"그림이나 영상 파일만 올릴 수 있습니다 ({ext})"})
        d = os.path.join(ROOT, "static", sub)
        os.makedirs(d, exist_ok=True)
        fname, i = f"{stem}{ext}", 1
        while os.path.exists(os.path.join(d, fname)):
            fname, i = f"{stem}-{i}{ext}", i + 1
        left = n
        with open(os.path.join(d, fname), "wb") as f:
            while left > 0:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        print(f"  올림: static/{sub}/{fname} ({n / 1e6:.1f} MB)")
        return self._json(200, {"ok": True, "path": f"static/{sub}/{fname}", "size": n})


def main():
    ap = argparse.ArgumentParser(description="페이지 편집 서버")
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--no-browser", action="store_true", help="브라우저를 자동으로 열지 않음")
    a = ap.parse_args()
    srv = ThreadingHTTPServer(("127.0.0.1", a.port), partial(Handler, directory=ROOT))
    url = f"http://localhost:{a.port}/?edit"
    print(f"편집 모드:   {url}")
    print(f"미리보기:    http://localhost:{a.port}/")
    print("끝내려면 Ctrl+C")
    if not a.no_browser:
        try:
            webbrowser.open(url)
        except Exception:
            pass
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\n편집 서버를 끕니다.")


if __name__ == "__main__":
    main()
