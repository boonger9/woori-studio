#!/usr/bin/env python3
"""
이번 주 찬송·교독문 악보 PPT만 그림(webp)으로 바꿔 웹사이트 폴더에 넣습니다.

사용법:
  python3 tools/build_media.py <weekly.json> <악보PPT 저장소 폴더> <출력 폴더>

- <악보PPT 저장소 폴더>/hymns/54장_….ppt, /responsive/교독문115.pptx 형식을 찾습니다.
- 출력: <출력>/media/h054-1.webp …, r115-1.webp …, manifest.json
- 원본 PPT 전체는 비공개 저장소에만 남고, 여기서 만든 그림은 git 기록에 남지 않습니다
  (GitHub Actions가 배포할 때만 만들어 올림).
"""
import base64
import glob
import json
import os
import re
import subprocess
import sys
import tempfile
import urllib.request
from datetime import datetime, timezone

from PIL import Image, ImageSequence
import numpy as np

LONG_SIDE = 1440   # 4:3 악보는 1440×1080 → 1080p 프로젝터에 꽉 참
QUALITY = 80


def find_file(folder, number):
    """번호가 맞는 파일을 찾음 (pptx 우선).
    파일 이름 형식: '54장_제목_….ppt', '찬257장.ppt', '찬257장_제목….ppt', '교독문115.pptx'"""
    if not os.path.isdir(folder):
        return None
    hits = []
    for fn in os.listdir(folder):
        if not fn.lower().endswith((".ppt", ".pptx")):
            continue
        m = re.match(r"^(?:교독문|찬)?\s*(\d+)", fn)
        if m and int(m.group(1)) == int(number):
            hits.append(os.path.join(folder, fn))
    hits.sort(key=lambda p: (not p.lower().endswith(".pptx"), p))
    return hits[0] if hits else None


def to_pdf(ppt_path, work):
    """LibreOffice로 PDF 변환. 실패하면 한 번 더 시도하고, 원인을 남김."""
    last = ""
    for attempt in (1, 2):
        r = subprocess.run(["soffice", "--headless", "--convert-to", "pdf", "--outdir", work, ppt_path],
                           capture_output=True, text=True, timeout=300)
        pdfs = glob.glob(os.path.join(work, "*.pdf"))
        if pdfs and os.path.getsize(pdfs[0]) > 0:
            return pdfs[0]
        last = f"시도 {attempt}: code={r.returncode} {r.stdout.strip()[-300:]} {r.stderr.strip()[-300:]}"
    raise RuntimeError("PDF 변환 실패 — " + last)


def on_white(im):
    """바탕이 투명한 그림(PNG·GIF)은 흰 바탕에 얹음. 그냥 RGB로 바꾸면 투명한 곳이 검정이 되어 검은 음표가 안 보임"""
    if im.mode in ("RGBA", "LA", "PA") or "transparency" in im.info:
        im = im.convert("RGBA")
        bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
        bg.alpha_composite(im)
        return bg.convert("RGB")
    return im.convert("RGB")


def ppt_to_webps(ppt_path, out_dir, prefix, info=None):
    """PPT·PPTX·PDF·그림 → 페이지별 webp. 만든 장수를 돌려줌.
    info(dict)를 주면 분석용으로 페이지 그림 경로(pngs)와 pdf 경로를 담아 줌."""
    work = tempfile.mkdtemp(prefix="media-")
    ext = os.path.splitext(ppt_path)[1].lower()
    if ext in (".jpg", ".jpeg", ".png", ".webp", ".gif"):
        im = Image.open(ppt_path)
        if getattr(im, "is_animated", False) and getattr(im, "n_frames", 1) > 1:
            # 움직이는 그림(GIF 등) → 움직이는 webp (송출 화면에서 그대로 움직임)
            frames, durations = [], []
            for fr in ImageSequence.Iterator(im):
                f = fr.convert("RGBA"); f.thumbnail((LONG_SIDE, LONG_SIDE))
                frames.append(f); durations.append(max(20, int(fr.info.get("duration", im.info.get("duration", 100)) or 100)))
            frames[0].save(os.path.join(out_dir, f"{prefix}-1.webp"), "WEBP", save_all=True, append_images=frames[1:],
                           duration=durations, loop=0, quality=QUALITY, method=4)
            return 1
        im = on_white(im)
        im.thumbnail((LONG_SIDE, LONG_SIDE))
        im.save(os.path.join(out_dir, f"{prefix}-1.webp"), "WEBP", quality=QUALITY)
        return 1
    pdf = ppt_path if ext == ".pdf" else to_pdf(ppt_path, work)
    pdfs = [pdf]
    subprocess.run(["pdftoppm", "-png", "-scale-to", str(LONG_SIDE), pdfs[0], os.path.join(work, "p")],
                   check=True, capture_output=True, timeout=240)
    pngs = sorted(glob.glob(os.path.join(work, "p-*.png")),
                  key=lambda n: int(re.search(r"-(\d+)\.png$", n).group(1)))
    if not pngs:
        raise RuntimeError("그림 변환 결과 없음")
    for i, png in enumerate(pngs, 1):
        Image.open(png).convert("RGB").save(os.path.join(out_dir, f"{prefix}-{i}.webp"), "WEBP", quality=QUALITY)
    if info is not None:
        info.update(pngs=pngs, pdf=pdf)
    return len(pngs)


# ---------- 찬송가: 장마다 몇 절인지, 후렴인지 ----------
# 새찬송가 악보 PPT 오른쪽 아래 ①②③④ 중 '지금 절' 숫자만 빨간색 → 빨간 숫자의 가로 위치로 절 번호를 읽음.
# 후렴은 절마다 똑같은 그림(가사·악보 동일)이 같은 자리에 다시 나옴 → 같은 그림이면 후렴.
# 주의: 노을·바다·단풍처럼 바탕이 붉은 PPT가 있음 (예: 249장, 500장).
#   바탕은 모든 장에서 똑같이 붉고, 절 숫자는 절마다 자리가 바뀜
#   → 거의 모든 장에서 붉은 점(바탕)은 빼고, 장마다 달라지는 붉은 점(절 숫자)만 봄.

def _bottom_right(im):
    w, h = im.size
    return np.asarray(im.crop((int(w * 0.55), int(h * 0.84), w, h)).convert("RGB")).astype(int)


def _red_mask(c):
    r, g, b = c[..., 0], c[..., 1], c[..., 2]
    return (r > 150) & (g < 110) & (b < 100) & (r - g > 90)


def _red_xs(ims):
    """장마다 '절 숫자' 빨강의 가로 위치(0~1) 또는 None"""
    crops = [_bottom_right(im) for im in ims]
    shape = crops[0].shape
    if any(c.shape != shape for c in crops):
        return [None] * len(ims)
    masks = np.stack([_red_mask(c) for c in crops])
    moving = masks.sum(axis=0) < len(masks)   # 모든 장에서 붉은 곳(바탕)은 뺌
    xs = []
    for m in masks:
        mm = m & moving
        xs.append(float(np.nonzero(mm)[1].mean()) / shape[1] if mm.sum() >= 4 else None)
    return xs


def _sig(im):
    w, h = im.size  # 아래쪽(절 표시·쪽 번호)은 빼고 비교
    return np.asarray(im.convert("L").crop((0, 0, w, int(h * 0.86))).resize((96, 64))).astype(float)


def hymn_pages_meta(pngs):
    """['1','1','1R','2',…] — 숫자는 절, R은 후렴. 절 표시를 확실히 못 읽으면 None (틀린 절 번호보다 쪽 번호만 보이는 게 낫기 때문)"""
    ims = [Image.open(p) for p in pngs]
    if len(ims) < 2:
        return None
    xs = _red_xs(ims)
    known = sorted(x for x in xs if x is not None)
    if len(known) < max(2, int(len(ims) * 0.6)):
        return None
    clusters = []
    for x in known:
        if not clusters or x - clusters[-1][-1] > 0.04:
            clusters.append([x])
        else:
            clusters[-1].append(x)
    if len(clusters) > 8:
        return None
    centers = [sum(c) / len(c) for c in clusters]
    verse, last = [], 1
    for x in xs:
        if x is not None:
            last = 1 + min(range(len(centers)), key=lambda k: abs(centers[k] - x))
        verse.append(last)
    if any(b < a for a, b in zip(verse, verse[1:])):
        return None  # 절 번호가 거꾸로 가면 믿지 않음
    if len(ims) >= 4 and len(set(verse)) == 1:
        return None  # 여러 장인데 모두 같은 절 → 잘못 읽었을 가능성이 큼
    starts = {}
    for i, v in enumerate(verse):
        starts.setdefault(v, i)
    sigs = [_sig(im) for im in ims]
    refrain_pos = set()
    for i, v in enumerate(verse):
        k = i - starts[v]
        for v2, s2 in starts.items():
            j = s2 + k
            if v2 != v and j < len(ims) and verse[j] == v2 and np.abs(sigs[i] - sigs[j]).mean() < 0.6:
                refrain_pos.add(k)
    return [f"{v}{'R' if (i - starts[v]) in refrain_pos else ''}" for i, v in enumerate(verse)]


def page_first_lines(pdf, pages):
    """복음송가: 장마다 첫 줄 가사 (PPT에 글자로 들어 있을 때만).
    모든 장에 똑같이 들어 있는 글(곡 순서표·제목 줄 등)은 가사가 아니므로 빼고,
    그 장에만 있는 첫 줄을 씀. 그런 줄이 없으면 비워 둠 (같은 글이 모든 장에 반복되지 않게)"""
    per = []
    for p in range(1, pages + 1):
        try:
            t = subprocess.run(["pdftotext", "-f", str(p), "-l", str(p), "-layout", pdf, "-"],
                               capture_output=True, text=True, timeout=30).stdout
        except Exception:
            t = ""
        lines = []
        for ln in t.splitlines():
            ln = re.sub(r"\s+", " ", ln).strip()
            if len(re.findall(r"[가-힣A-Za-z]", ln)) >= 2:
                lines.append(ln)
        per.append(lines)
    count = {}
    for lines in per:
        for ln in set(lines):
            count[ln] = count.get(ln, 0) + 1
    limit = max(1, pages // 2)          # 절반 넘는 장에 나오는 줄은 '반복 글'로 봄
    out = []
    for lines in per:
        own = [ln for ln in lines if count[ln] <= limit or pages <= 2]
        out.append(own[0][:30] if own else "")
    return out if any(out) else None


GOSPEL_EXT = {
    "application/vnd.ms-powerpoint": ".ppt",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation": ".pptx",
    "application/pdf": ".pdf", "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp",
    "image/gif": ".gif",
}


def fetch_gospel(file_id):
    """Apps Script(목사님 계정으로 실행)를 통해 드라이브 '찬양/악보ppt' 폴더의 파일을 받아 옴."""
    url, secret = os.environ.get("GAS_URL", ""), os.environ.get("STUDIO_SECRET", "")
    if not url or not secret:
        raise RuntimeError("GAS_URL·STUDIO_SECRET 비밀값이 없어 드라이브에서 받을 수 없습니다")
    body = json.dumps({"action": "getGospelFile", "secret": secret, "fileId": file_id}).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "text/plain;charset=utf-8"})
    with urllib.request.urlopen(req, timeout=180) as r:
        data = json.loads(r.read().decode("utf-8"))
    if not data.get("ok"):
        raise RuntimeError(data.get("error", "알 수 없는 오류"))
    return data


def build_gospel(weekly, media, manifest):
    """weekly.json의 gospel(복음송가)·art(설교그림): [{id, title}] → media/g-<id>-<쪽>.webp"""
    items = [("복음송가", g) for g in weekly.get("gospel", [])] + [("설교그림", g) for g in weekly.get("art", [])]
    for kind, g in items:
        fid, title = str(g.get("id", "")), g.get("title", "")
        label = f"{kind} {title or fid}"
        if not re.fullmatch(r"[-_A-Za-z0-9]{10,}", fid):
            manifest["missing"].append(label)
            print(f"::warning::{label}: 드라이브 파일 ID 형식이 아닙니다")
            continue
        try:
            data = fetch_gospel(fid)
            ext = os.path.splitext(data.get("name", ""))[1].lower() or GOSPEL_EXT.get(data.get("mimeType"), "")
            if not ext:
                raise RuntimeError(f"지원하지 않는 파일 형식: {data.get('mimeType')}")
            work = tempfile.mkdtemp(prefix="gospel-")
            src = os.path.join(work, "song" + ext)
            with open(src, "wb") as f:
                f.write(base64.b64decode(data["base64"]))
            info = {}
            pages = ppt_to_webps(src, media, f"g-{fid}", info)
            manifest["gospel"][fid] = pages
            if info.get("pdf"):
                lines = page_first_lines(info["pdf"], pages)
                if lines:
                    manifest["lyrics"][fid] = lines
            print(f"  [완료] {label} → {pages}장")
        except Exception as e:
            manifest["missing"].append(label)
            print(f"::warning::{label} 실패: {e}")


AUDIO_EXT = {"audio/mpeg": ".mp3", "audio/mp3": ".mp3", "audio/mp4": ".m4a", "audio/x-m4a": ".m4a", "audio/aac": ".aac",
             "audio/wav": ".wav", "audio/x-wav": ".wav", "audio/ogg": ".ogg"}


def build_bgm(weekly, media, manifest):
    """weekly.json의 bgm(배경음악): [{id, title}] → media/bgm-<id>.<확장자> (그대로 복사)"""
    manifest.setdefault("bgm", {})
    for g in weekly.get("bgm", []):
        fid, title = str(g.get("id", "")), g.get("title", "")
        label = f"배경음악 {title or fid}"
        if not re.fullmatch(r"[-_A-Za-z0-9]{10,}", fid):
            manifest["missing"].append(label); continue
        try:
            data = fetch_gospel(fid)
            ext = os.path.splitext(data.get("name", ""))[1].lower() or AUDIO_EXT.get(data.get("mimeType"), ".mp3")
            if ext not in (".mp3", ".m4a", ".aac", ".wav", ".ogg"):
                raise RuntimeError(f"음악 파일이 아닙니다: {data.get('name')}")
            name = f"bgm-{fid}{ext}"
            with open(os.path.join(media, name), "wb") as f:
                f.write(base64.b64decode(data["base64"]))
            manifest["bgm"][fid] = name
            print(f"  [완료] {label} → {name}")
        except Exception as e:
            manifest["missing"].append(label)
            print(f"::warning::{label} 실패: {e}")


def main():
    if len(sys.argv) != 4:
        print(__doc__)
        sys.exit(2)
    weekly_path, lib, out = sys.argv[1:]
    with open(weekly_path, encoding="utf-8") as f:
        weekly = json.load(f)
    media = os.path.join(out, "media")
    os.makedirs(media, exist_ok=True)

    manifest = {"builtAt": datetime.now(timezone.utc).isoformat(), "dates": weekly.get("dates", []),
                "hymns": {}, "responsive": {}, "gospel": {}, "hymnMeta": {}, "lyrics": {}, "bgm": {}, "missing": [], "noVerse": []}
    jobs = [("hymns", "h", n) for n in dict.fromkeys(weekly.get("hymns", []))] + \
           [("responsive", "r", n) for n in dict.fromkeys(weekly.get("responsive", []))]
    for kind, letter, num in jobs:
        src = find_file(os.path.join(lib, kind), num)
        label = f"{'찬송' if kind == 'hymns' else '교독문'} {num}"
        if not src:
            print(f"::warning::{label} 파일을 찾지 못했습니다 ({os.path.join(lib, kind)})")
            manifest["missing"].append(label)
            continue
        try:
            info = {}
            pages = ppt_to_webps(src, media, f"{letter}{int(num):03d}", info)
            manifest[kind][str(int(num))] = pages
            note = ""
            if kind == "hymns" and info.get("pngs"):
                try:
                    meta = hymn_pages_meta(info["pngs"])
                    if meta:
                        manifest["hymnMeta"][str(int(num))] = meta
                        note = " · " + " ".join(meta)
                    elif pages >= 3:   # 절을 확실히 못 읽음 → 화면에는 쪽 번호만, 주간 준비에 알림
                        manifest["noVerse"].append(int(num))
                        note = " · 절 표시를 읽지 못함(쪽 번호로 표시)"
                except Exception as e:
                    print(f"::warning::{label} 절·후렴 분석 실패: {e}")
            print(f"  [완료] {label} → {pages}장{note}")
        except Exception as e:  # 한 곡이 실패해도 나머지는 계속
            print(f"::warning::{label} 변환 실패: {e}")
            manifest["missing"].append(label)

    build_gospel(weekly, media, manifest)
    build_bgm(weekly, media, manifest)

    with open(os.path.join(media, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=1)
    print(f"찬송 {len(manifest['hymns'])}곡, 교독문 {len(manifest['responsive'])}편, "
          f"복음송가 {len(manifest['gospel'])}곡, 누락 {len(manifest['missing'])}")


if __name__ == "__main__":
    main()
