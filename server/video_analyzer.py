# -*- coding: utf-8 -*-
"""Video Analyzer AI — Phân tích chuyên sâu video từ file Upload hoặc URL (YouTube/TikTok/FB).

Luồng xử lý:
  1. Nhận file video upload (.mp4/.mov/.webm/.mkv) hoặc tải video gọn (<=720p) bằng yt-dlp.
  2. Nếu là link YouTube -> tự động đọc phụ đề/metadata qua youtube_read (chạy được cả khi yt-dlp bị chặn).
  3. Dùng ffprobe đo thời lượng, độ phân giải, FPS, tỷ lệ khung hình (9:16 / 16:9 / 1:1).
  4. Dùng ffmpeg trích 8-12 khung hình đại diện (keyframes) ưu tiên Hook 1s/3s + rải đều toàn video.
  5. Nếu chưa có transcript -> tách audio nhẹ (mono 16kHz MP3) gửi Groq Whisper (stt.nghe) để bóc lời thoại.
  6. Gửi đồng thời Keyframes (ảnh base64) + Transcript + Metadata cho AI Vision (Gemini / OpenRouter / OpenAI / Anthropic / Groq)
     để trả về báo cáo JSON chuẩn: Hook, nhịp dựng, hình ảnh, SFX, phân rã mốc thời gian, điểm viral,
     prompt hình ảnh mẫu và ý tưởng remake 1-click đẩy sang Xưởng Video AI.
  7. Tự động xoá file video nguồn nặng sau khi đã trích keyframes & audio, chỉ giữ lại JPEG nhẹ + DB SQLite.
"""
from __future__ import annotations

import asyncio
import base64
import json
import math
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import sys
import threading
import time
from pathlib import Path
from typing import Any

import httpx

import config as cfgmod
import content_factory as cf
import stt
import winproc
import youtube_read

DB_PATH = cfgmod.STATE_DIR / "video_analyzer.db"
MEDIA_DIR = cfgmod.STATE_DIR / "video_analyzer_media"

_LOCK = threading.RLock()
_RUNNING_JOBS: set[str] = set()
_CAM = winproc.kwargs_no_window()

ALLOWED_VIDEO_EXTS = {".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v"}
MAX_UPLOAD_BYTES = 250 * 1024 * 1024  # 250 MB

GOAL_PROMPTS: dict[str, str] = {
    "clone_style": "Giải mã toàn diện công thức viral (Hook, nhịp dựng, phong cách hình ảnh, kịch bản) để làm video mới cùng phong cách nhưng nội dung gốc 100%.",
    "faceless_survival": "Phân tích theo góc nhìn làm kênh YouTube/TikTok giấu mặt (hoạt hình 2D / kể chuyện sinh tồn / binge-watch Full Story): phân tích giữ chân, thiết kế nhân vật, sound design, mid-roll & thumbnail.",
    "hook_retention": "Tập trung mổ xẻ 0-30 giây đầu (Visual Hook + Verbal Hook), các điểm giữ chân (retention spikes), điểm dễ làm người xem bỏ đi và cách tối ưu kịch bản.",
    "affiliate_sales": "Phân tích cấu trúc video bán hàng / review / Affiliate (pain point, demo sản phẩm, bằng chứng xã hội, kêu gọi hành động CTA vào giỏ hàng/bình luận đầu).",
}


# ─────────────────────── Database ───────────────────────

def _db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute(
        """
        CREATE TABLE IF NOT EXISTS video_analyses (
            id TEXT PRIMARY KEY,
            source_type TEXT NOT NULL,
            source_url TEXT DEFAULT '',
            title TEXT DEFAULT '',
            goal TEXT DEFAULT 'clone_style',
            notes TEXT DEFAULT '',
            status TEXT DEFAULT 'queued',
            progress_msg TEXT DEFAULT '',
            error TEXT DEFAULT '',
            ai_provider TEXT DEFAULT '',
            ai_model TEXT DEFAULT '',
            meta_json TEXT DEFAULT '{}',
            frames_json TEXT DEFAULT '[]',
            transcript TEXT DEFAULT '',
            analysis_json TEXT DEFAULT '{}',
            created_at REAL NOT NULL,
            updated_at REAL NOT NULL
        )
        """
    )
    conn.commit()
    return conn


def _row_to_dict(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    d = dict(row)
    for k, default in (("meta_json", {}), ("frames_json", []), ("analysis_json", {})):
        raw = d.pop(k, "")
        try:
            parsed = json.loads(raw) if raw else default
        except Exception:
            parsed = default
        d[k.replace("_json", "")] = parsed
    return d


def _update_job(job_id: str, **fields: Any) -> None:
    if not fields:
        return
    fields["updated_at"] = time.time()
    cols = []
    vals = []
    for k, v in fields.items():
        if k in ("meta", "frames", "analysis"):
            cols.append(f"{k}_json = ?")
            vals.append(json.dumps(v, ensure_ascii=False))
        else:
            cols.append(f"{k} = ?")
            vals.append(v)
    vals.append(job_id)
    with _LOCK:
        conn = _db()
        try:
            conn.execute(f"UPDATE video_analyses SET {', '.join(cols)} WHERE id = ?", vals)
            conn.commit()
        finally:
            conn.close()


def list_jobs(limit: int = 30) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                "SELECT * FROM video_analyses ORDER BY created_at DESC LIMIT ?",
                (max(1, min(int(limit), 100)),),
            ).fetchall()
            return [_row_to_dict(r) for r in rows]
        finally:
            conn.close()


def get_job(job_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _db()
        try:
            row = conn.execute("SELECT * FROM video_analyses WHERE id = ?", (job_id,)).fetchone()
            return _row_to_dict(row)
        finally:
            conn.close()


def delete_job(job_id: str) -> bool:
    if not re.fullmatch(r"[A-Za-z0-9_-]{6,40}", job_id or ""):
        return False
    with _LOCK:
        conn = _db()
        try:
            cur = conn.execute("DELETE FROM video_analyses WHERE id = ?", (job_id,))
            conn.commit()
            deleted = cur.rowcount > 0
        finally:
            conn.close()
    job_dir = MEDIA_DIR / job_id
    if job_dir.exists():
        shutil.rmtree(job_dir, ignore_errors=True)
    return deleted


# ─────────────────────── System & Provider Capabilities ───────────────────────

def _find_ytdlp_cmd() -> list[str]:
    exe = shutil.which("yt-dlp")
    if exe:
        return [exe]
    try:
        import yt_dlp  # noqa: F401
        return [sys.executable, "-m", "yt_dlp"]
    except Exception:
        return []


def _read_groq_key() -> str:
    try:
        s = cfgmod.read_settings() or {}
        pcfg = s.get("providers") or {}
        return ((pcfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()
    except Exception:
        return os.getenv("GROQ_API_KEY", "").strip()


def _detect_vision_provider() -> tuple[str, str, str, bool]:
    """Trả về (provider, api_key, model, supports_vision)."""
    try:
        s = cfgmod.read_settings() or {}
        pcfg = s.get("providers") or {}
    except Exception:
        s, pcfg = {}, {}

    gemini_key = ((pcfg.get("gemini") or {}).get("api_key") or s.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()
    if gemini_key:
        return "gemini", gemini_key, "gemini-2.0-flash", True

    openrouter_key = ((pcfg.get("openrouter") or {}).get("api_key") or s.get("openrouter_api_key") or os.getenv("OPENROUTER_API_KEY", "")).strip()
    if openrouter_key:
        return "openrouter", openrouter_key, "google/gemini-2.0-flash-001", True

    openai_key = ((pcfg.get("openai") or {}).get("api_key") or s.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()
    if openai_key:
        return "openai", openai_key, "gpt-4o-mini", True

    anthropic_key = ((pcfg.get("anthropic") or {}).get("api_key") or s.get("anthropic_api_key") or os.getenv("ANTHROPIC_API_KEY", "")).strip()
    if anthropic_key:
        return "anthropic", anthropic_key, "claude-3-5-haiku-latest", True

    groq_key = ((pcfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()
    if groq_key:
        return "groq", groq_key, "meta-llama/llama-4-scout-17b-16e-instruct", True

    return "", "", "", False


def get_status() -> dict[str, Any]:
    ff = cf._find_ffmpeg()
    fp = cf._find_ffprobe()
    ytd = _find_ytdlp_cmd()
    prov, _, model, has_vision = _detect_vision_provider()
    groq_key = _read_groq_key()
    with _LOCK:
        conn = _db()
        try:
            total = conn.execute("SELECT COUNT(*) FROM video_analyses").fetchone()[0]
            ready = conn.execute("SELECT COUNT(*) FROM video_analyses WHERE status = 'ready'").fetchone()[0]
        finally:
            conn.close()
    return {
        "ok": True,
        "ffmpeg_ok": bool(ff),
        "ffprobe_ok": bool(fp),
        "yt_dlp_ok": bool(ytd),
        "stt_ok": bool(groq_key),
        "ai_provider": prov or "heuristic_fallback",
        "ai_model": model or "Chưa nối API Key Vision",
        "vision_ok": has_vision,
        "max_upload_mb": MAX_UPLOAD_BYTES // (1024 * 1024),
        "goals": GOAL_PROMPTS,
        "stats": {"total": total, "ready": ready},
    }


# ─────────────────────── Media Extraction (FFprobe / FFmpeg / yt-dlp) ───────────────────────

def _fmt_ts(sec: float) -> str:
    s = max(0, int(round(sec)))
    m, r = divmod(s, 60)
    h, m = divmod(m, 60)
    if h:
        return f"{h:02d}:{m:02d}:{r:02d}"
    return f"{m:02d}:{r:02d}"


def _aspect_label(w: int, h: int) -> str:
    if not w or not h:
        return "unknown"
    ratio = w / h
    if ratio < 0.72:
        return "9:16"
    if ratio < 0.9:
        return "4:5"
    if ratio <= 1.15:
        return "1:1"
    return "16:9"


def _probe_video(media_path: Path) -> dict[str, Any]:
    meta: dict[str, Any] = {
        "file_size_mb": round(media_path.stat().st_size / (1024 * 1024), 2) if media_path.exists() else 0.0,
        "duration_sec": 0.0,
        "width": 0,
        "height": 0,
        "fps": 0.0,
        "aspect_ratio": "unknown",
        "has_audio": False,
        "video_codec": "",
        "audio_codec": "",
    }
    ffprobe = cf._find_ffprobe()
    if ffprobe and media_path.exists():
        try:
            proc = subprocess.run(
                [
                    ffprobe, "-v", "error",
                    "-print_format", "json",
                    "-show_format", "-show_streams",
                    str(media_path),
                ],
                capture_output=True, text=True, timeout=25,
                **_CAM,
            )
            if proc.returncode == 0 and proc.stdout.strip():
                info = json.loads(proc.stdout)
                fmt = info.get("format") or {}
                dur = float(fmt.get("duration") or 0.0)
                meta["duration_sec"] = round(dur, 2)
                for st in info.get("streams") or []:
                    ctype = st.get("codec_type")
                    if ctype == "video" and not meta["width"]:
                        meta["width"] = int(st.get("width") or 0)
                        meta["height"] = int(st.get("height") or 0)
                        meta["video_codec"] = str(st.get("codec_name") or "")
                        rfr = str(st.get("avg_frame_rate") or st.get("r_frame_rate") or "0/1")
                        if "/" in rfr:
                            num, den = rfr.split("/", 1)
                            try:
                                if float(den) > 0:
                                    meta["fps"] = round(float(num) / float(den), 2)
                            except Exception:
                                pass
                    elif ctype == "audio":
                        meta["has_audio"] = True
                        meta["audio_codec"] = str(st.get("codec_name") or "")
                meta["aspect_ratio"] = _aspect_label(meta["width"], meta["height"])
                return meta
        except Exception:
            pass
    ff = cf._find_ffmpeg()
    if ff and media_path.exists():
        meta["duration_sec"] = round(cf._probe_duration(ff, media_path), 2)
    return meta


def _extract_keyframes(media_path: Path, out_dir: Path, duration: float, max_frames: int = 10) -> list[dict[str, Any]]:
    ff = cf._find_ffmpeg()
    if not ff or not media_path.exists():
        return []
    out_dir.mkdir(parents=True, exist_ok=True)
    n = max(4, min(int(max_frames or 10), 14))
    dur = max(1.0, float(duration or 0.0))

    # Ưu tiên lấy Hook đầu video (0.5s, 3s) + rải đều phần còn lại
    if dur <= 6.0:
        timestamps = [round(dur * i / max(1, n - 1), 2) for i in range(min(n, 6))]
    else:
        timestamps = [0.5, min(3.0, dur * 0.12)]
        rem = n - len(timestamps)
        start = min(6.0, dur * 0.18)
        end = max(start + 1.0, dur - 1.0)
        if rem > 0:
            step = (end - start) / max(1, rem)
            for i in range(rem):
                timestamps.append(round(start + i * step, 2))

    # Khử trùng mốc thời gian sát nhau (< 0.4s)
    dedup: list[float] = []
    for t in sorted(timestamps):
        t_clamped = max(0.0, min(t, max(0.0, dur - 0.2)))
        if not dedup or (t_clamped - dedup[-1]) >= 0.4:
            dedup.append(round(t_clamped, 2))

    frames: list[dict[str, Any]] = []
    for idx, ts in enumerate(dedup, start=1):
        fname = f"frame_{idx:02d}.jpg"
        out_file = out_dir / fname
        try:
            proc = subprocess.run(
                [
                    ff, "-y",
                    "-ss", f"{ts:.2f}",
                    "-i", str(media_path),
                    "-frames:v", "1",
                    "-vf", "scale=640:-2:force_original_aspect_ratio=decrease",
                    "-q:v", "4",
                    str(out_file),
                ],
                capture_output=True, timeout=20,
                **_CAM,
            )
            if proc.returncode == 0 and out_file.exists() and out_file.stat().st_size > 800:
                frames.append({
                    "index": idx,
                    "sec": ts,
                    "ts": _fmt_ts(ts),
                    "file": fname,
                })
        except Exception:
            continue
    return frames


def _extract_audio_for_stt(media_path: Path, out_mp3: Path, max_seconds: int = 900) -> bool:
    ff = cf._find_ffmpeg()
    if not ff or not media_path.exists():
        return False
    try:
        proc = subprocess.run(
            [
                ff, "-y",
                "-i", str(media_path),
                "-t", str(max_seconds),
                "-vn", "-ac", "1", "-ar", "16000", "-b:a", "40k",
                str(out_mp3),
            ],
            capture_output=True, timeout=90,
            **_CAM,
        )
        return proc.returncode == 0 and out_mp3.exists() and out_mp3.stat().st_size > 1000
    except Exception:
        return False


def _download_url_video(url: str, job_dir: Path) -> tuple[Path | None, dict[str, Any], str]:
    """Tải video gọn <=720p bằng yt-dlp; trả về (path_or_none, extra_meta, err_msg)."""
    cmd = _find_ytdlp_cmd()
    if not cmd:
        return None, {}, "Máy chưa cài yt-dlp."
    job_dir.mkdir(parents=True, exist_ok=True)
    out_tpl = str(job_dir / "source.%(ext)s")
    extra_meta: dict[str, Any] = {}
    try:
        # Lấy metadata nhẹ trước (nhanh, an toàn)
        p_info = subprocess.run(
            cmd + ["--no-playlist", "--dump-single-json", "--no-warnings", url],
            capture_output=True, text=True, timeout=35,
            **_CAM,
        )
        if p_info.returncode == 0 and p_info.stdout.strip():
            try:
                j = json.loads(p_info.stdout.strip().splitlines()[-1])
                extra_meta["title"] = str(j.get("title") or "")
                extra_meta["uploader"] = str(j.get("uploader") or j.get("channel") or "")
                extra_meta["view_count"] = int(j.get("view_count") or 0)
                extra_meta["like_count"] = int(j.get("like_count") or 0)
                extra_meta["duration_sec"] = float(j.get("duration") or 0.0)
                extra_meta["thumbnail_url"] = str(j.get("thumbnail") or "")
                extra_meta["platform"] = str(j.get("extractor_key") or "")
                extra_meta["description"] = str(j.get("description") or "")[:1200]
            except Exception:
                pass
    except Exception:
        pass

    try:
        p_dl = subprocess.run(
            cmd + [
                "--no-playlist",
                "--no-warnings",
                "--max-filesize", "160M",
                "-f", "best[height<=720][ext=mp4]/best[height<=720]/best[ext=mp4]/best",
                "-o", out_tpl,
                url,
            ],
            capture_output=True, text=True, timeout=150,
            **_CAM,
        )
        for cand in sorted(job_dir.glob("source.*")):
            if cand.suffix.lower() in ALLOWED_VIDEO_EXTS and cand.stat().st_size > 2000:
                return cand, extra_meta, ""
        err = (p_dl.stderr or p_dl.stdout or "").strip()[-300:]
        return None, extra_meta, err or "Không tải được file video từ URL này."
    except subprocess.TimeoutExpired:
        return None, extra_meta, "Tải video từ URL bị quá thời gian (150s)."
    except Exception as e:
        return None, extra_meta, str(e)


async def _download_thumbnail_fallback(thumb_url: str, frames_dir: Path) -> list[dict[str, Any]]:
    if not thumb_url:
        return []
    frames_dir.mkdir(parents=True, exist_ok=True)
    out = frames_dir / "frame_01.jpg"
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
            r = await c.get(thumb_url)
            if r.status_code == 200 and len(r.content) > 1000:
                out.write_bytes(r.content)
                return [{"index": 1, "sec": 0.0, "ts": "00:00", "file": "frame_01.jpg"}]
    except Exception:
        pass
    return []


# ─────────────────────── Multimodal AI Analysis ───────────────────────

def _build_analysis_prompt(
    title: str,
    source_url: str,
    goal: str,
    notes: str,
    meta: dict[str, Any],
    frames: list[dict[str, Any]],
    transcript: str,
) -> str:
    goal_desc = GOAL_PROMPTS.get(goal) or GOAL_PROMPTS["clone_style"]
    frame_list = ", ".join(f"Ảnh #{f['index']} ({f['ts']})" for f in frames) or "(Không có ảnh trích xuất)"
    t_clip = (transcript or "").strip()
    if len(t_clip) > 16000:
        t_clip = t_clip[:12000] + "\n...[đã rút gọn đoạn giữa]...\n" + t_clip[-3500:]

    return f"""Bạn là chuyên gia phân tích nội dung video YouTube / TikTok / Reels hàng đầu (giỏi về Hook, giữ chân người xem, nhịp dựng, kể chuyện, hoạt hình 2D giấu mặt và tối ưu kiếm tiền).

Hãy phân tích video dưới đây dựa trên **khung hình thực tế đính kèm**, **thông số kỹ thuật** và **lời thoại (transcript)**.
MỤC TIÊU PHÂN TÍCH: {goal_desc}
{f"GHI CHÚ THÊM TỪ NGƯỜI DÙNG: {notes}" if notes else ""}

THÔNG TIN VIDEO:
- Tiêu đề / Tên file: {title or "(Chưa có)"}
- Nguồn URL: {source_url or "(Upload file trực tiếp)"}
- Thời lượng: {_fmt_ts(meta.get("duration_sec", 0))} ({meta.get("duration_sec", 0)} giây)
- Độ phân giải & Tỷ lệ: {meta.get("width", 0)}x{meta.get("height", 0)} ({meta.get("aspect_ratio", "unknown")}), {meta.get("fps", 0)} FPS
- Nền tảng / Kênh: {meta.get("platform", "")} / {meta.get("uploader", "")}
- Lượt xem / Thích (nếu có): {meta.get("view_count", 0)} views / {meta.get("like_count", 0)} likes
- Các khung hình đính kèm theo thứ tự thời gian: {frame_list}

LỜI THOẠI / PHỤ ĐỀ (TRANSCRIPT):
{t_clip if t_clip else "(Không trích xuất được lời thoại — hãy phân tích sâu dựa trên các khung hình đính kèm và thông số video.)"}

YÊU CẦU ĐẦU RA: Trả về DUY NHẤT một JSON object hợp lệ (KHÔNG giải thích ngoài JSON), hoàn toàn bằng **Tiếng Việt** (trừ `visual_prompt_template` và `remake_factory_idea` có thể giữ từ khoá Tiếng Anh nếu phù hợp thị trường quốc tế) theo đúng schema sau:
{{
  "summary": "Tóm tắt sắc sảo nội dung & chủ đề cốt lõi của video trong 2-3 câu",
  "niche": "Ngách nội dung chính (VD: Hoạt hình sinh tồn 2D, Review công nghệ, Kể chuyện bí ẩn...)",
  "target_audience": "Chân dung khán giả mục tiêu & động lực xem",
  "viral_score": 85,
  "viral_reason": "Giải thích ngắn gọn vì sao video đạt mức điểm này",
  "hook_analysis": {{
    "visual_hook": "0-5 giây đầu hình ảnh có gì hút mắt / kích tò mò?",
    "verbal_hook": "Câu mở đầu / lời dẫn đầu tiên tạo cảm xúc gì?",
    "retention_rating": "Cao / Trung bình / Yếu — kèm lý do cụ thể"
  }},
  "pacing_and_visuals": {{
    "visual_style": "Phong cách hình ảnh (2D chibi, quay thực tế, stock + chữ, màu sắc, ánh sáng)",
    "cutting_pace": "Nhịp chuyển cảnh (ước lượng số giây/cảnh, độ dồn dập)",
    "on_screen_text": "Cách dùng chữ trên màn hình, phụ đề, móc thời gian (nếu có)",
    "character_or_subject": "Nhân vật / chủ thể trung tâm & điểm nhận diện thương hiệu"
  }},
  "audio_and_sfx": "Phân tích giọng đọc, tiết tấu nói, cảm xúc, gợi ý nhạc nền & hiệu ứng âm thanh (SFX)",
  "structure_breakdown": [
    {{
      "time_range": "00:00 - 00:15",
      "stage": "Hook mở đầu",
      "what_happens": "Diễn biến hình ảnh & lời thoại chính trong đoạn này",
      "why_it_works": "Hiệu ứng tâm lý giữ chân người xem"
    }}
  ],
  "strengths": ["Điểm mạnh 1 cần học hỏi", "Điểm mạnh 2", "Điểm mạnh 3"],
  "improvements": ["Điểm yếu hoặc cơ hội để bạn làm hay hơn bản gốc 1", "Cơ hội 2"],
  "clone_formula": "Công thức từng bước (3-5 ý rõ ràng) để áp dụng phong cách này cho kênh của bạn mà KHÔNG đạo nội dung",
  "visual_prompt_template": "1 prompt Tiếng Anh chi tiết để tạo hình ảnh/nhân vật/cảnh quay đúng phong cách thẩm mỹ này bằng AI",
  "remake_title": "1 tiêu đề mẫu cực cuốn cho video mới theo cùng công thức",
  "remake_factory_idea": "Mô tả ý tưởng kịch bản đầy đủ (4-6 câu) để đẩy trực tiếp sang Xưởng Video AI sản xuất video mới"
}}"""


def _load_frame_b64(frames_dir: Path, frames: list[dict[str, Any]], max_images: int = 8) -> list[tuple[str, str]]:
    """Chọn tối đa max_images khung hình trải đều và mã hoá base64 JPEG."""
    if not frames:
        return []
    if len(frames) <= max_images:
        chosen = frames
    else:
        idxs = [round(i * (len(frames) - 1) / (max_images - 1)) for i in range(max_images)]
        seen = set()
        chosen = []
        for idx in idxs:
            if idx not in seen:
                seen.add(idx)
                chosen.append(frames[idx])
    out: list[tuple[str, str]] = []
    for f in chosen:
        p = frames_dir / f["file"]
        if p.exists() and p.stat().st_size > 500:
            out.append(("image/jpeg", base64.b64encode(p.read_bytes()).decode("ascii")))
    return out


async def _call_vision_llm(prompt: str, images: list[tuple[str, str]]) -> tuple[str, str, str]:
    """Gọi Vision LLM (trả về raw_text, provider, model)."""
    prov, key, model, _ = _detect_vision_provider()
    if not prov or not key:
        return "", "", ""

    try:
        async with httpx.AsyncClient(timeout=95) as c:
            if prov == "gemini":
                parts: list[dict[str, Any]] = [{"text": prompt}]
                for mime, b64 in images:
                    parts.append({"inline_data": {"mime_type": mime, "data": b64}})
                r = await c.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}",
                    json={
                        "contents": [{"parts": parts}],
                        "generationConfig": {"temperature": 0.4},
                    },
                )
                if r.status_code == 200:
                    txt = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "").strip()
                    if txt:
                        return txt, prov, model

            elif prov == "anthropic":
                content: list[dict[str, Any]] = []
                for mime, b64 in images:
                    content.append({
                        "type": "image",
                        "source": {"type": "base64", "media_type": mime, "data": b64},
                    })
                content.append({"type": "text", "text": prompt})
                r = await c.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": model,
                        "max_tokens": 3000,
                        "temperature": 0.4,
                        "messages": [{"role": "user", "content": content}],
                    },
                )
                if r.status_code == 200:
                    parts = r.json().get("content") or []
                    txt = "\n".join(p.get("text", "") for p in parts if p.get("type") == "text").strip()
                    if txt:
                        return txt, prov, model

            else:
                ep = {
                    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
                    "openai": "https://api.openai.com/v1/chat/completions",
                    "groq": "https://api.groq.com/openai/v1/chat/completions",
                }[prov]
                # Groq vision giới hạn tối đa 5 ảnh/request
                use_imgs = images[:5] if prov == "groq" else images
                content_parts: list[dict[str, Any]] = [{"type": "text", "text": prompt}]
                for mime, b64 in use_imgs:
                    content_parts.append({
                        "type": "image_url",
                        "image_url": {"url": f"data:{mime};base64,{b64}"},
                    })
                r = await c.post(
                    ep,
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": content_parts}],
                        "temperature": 0.4,
                    },
                )
                if r.status_code == 200:
                    txt = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
                    if txt:
                        return txt, prov, model

                # Fallback text-only với Groq nếu vision model lỗi
                if prov == "groq":
                    r2 = await c.post(
                        ep,
                        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                        json={
                            "model": "llama-3.3-70b-versatile",
                            "messages": [{"role": "user", "content": prompt}],
                            "temperature": 0.4,
                        },
                    )
                    if r2.status_code == 200:
                        txt2 = (((r2.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
                        if txt2:
                            return txt2, prov, "llama-3.3-70b-versatile"
    except Exception:
        pass
    return "", prov, model


def _fallback_analysis(title: str, meta: dict[str, Any], frames: list[dict[str, Any]], transcript: str, goal: str) -> dict[str, Any]:
    dur = float(meta.get("duration_sec") or 0.0)
    ar = meta.get("aspect_ratio") or "unknown"
    is_short = dur > 0 and dur <= 90
    fmt_hint = "Video dọc 9:16 (Shorts / TikTok / Reels)" if ar == "9:16" else "Video ngang 16:9 (YouTube dài / Mid-roll)"
    words = len(re.findall(r"\S+", transcript or ""))
    wpm = round((words / max(1.0, dur)) * 60) if words and dur > 0 else 0
    first_lines = " ".join((transcript or "").splitlines()[:3])[:260]

    breakdown = []
    if frames:
        for i, f in enumerate(frames[:6]):
            nxt = frames[i + 1]["ts"] if i + 1 < len(frames) else _fmt_ts(dur)
            breakdown.append({
                "time_range": f"{f['ts']} - {nxt}",
                "stage": "Hook mở đầu" if i == 0 else ("Cao trào / Thân bài" if i < len(frames) - 1 else "Kết / CTA"),
                "what_happens": f"Khung hình #{f['index']} tại mốc {f['ts']}. Xem trực tiếp trên thanh Storyboard ở trên.",
                "why_it_works": "Cần kết nối API Key AI (Gemini / OpenAI / OpenRouter / Claude) trong mục AI Models để AI Vision mô tả chi tiết từng khung hình.",
            })

    return {
        "summary": f"Đã trích xuất kỹ thuật cho video \"{title or 'Chưa đặt tên'}\" ({_fmt_ts(dur)}, {meta.get('width', 0)}x{meta.get('height', 0)}, tỷ lệ {ar}, {len(frames)} khung hình, {words} từ lời thoại). Hãy thêm API Key Gemini / OpenAI / OpenRouter trong trang AI Models để bật phân tích AI Vision chuyên sâu.",
        "niche": "Chưa phân loại AI (Chế độ phân tích kỹ thuật cục bộ)",
        "target_audience": fmt_hint,
        "viral_score": 70 if (frames and words > 20) else 60,
        "viral_reason": "Điểm ước lượng cơ bản từ thời lượng, tỷ lệ khung hình và mật độ lời thoại (chưa qua AI Vision).",
        "hook_analysis": {
            "visual_hook": f"Đã cắt sẵn khung hình đầu tại {frames[0]['ts'] if frames else '00:00'} và {frames[1]['ts'] if len(frames) > 1 else '00:03'} để bạn soi bố cục Hook.",
            "verbal_hook": first_lines or "(Chưa có lời thoại — cấu hình Groq API Key để bật Whisper STT bóc tiếng tự động).",
            "retention_rating": f"Nhịp nói ước tính ~{wpm} từ/phút." if wpm else "Cần bật AI Vision + STT để đánh giá độ giữ chân.",
        },
        "pacing_and_visuals": {
            "visual_style": f"Độ phân giải {meta.get('width', 0)}x{meta.get('height', 0)} · {meta.get('fps', 0)} FPS · Tỷ lệ {ar}.",
            "cutting_pace": "Nhịp ngắn nhanh (Short-form <= 90s)" if is_short else f"Video dài ({_fmt_ts(dur)}) — phù hợp phân chương & Mid-roll Ads nếu > 8 phút.",
            "on_screen_text": "Quan sát trực tiếp trên dải ảnh Storyboard bên trên.",
            "character_or_subject": "Nối Gemini API Key (miễn phí tier) trong trang AI Models để AI tự đọc nhận diện nhân vật & chữ trên màn hình.",
        },
        "audio_and_sfx": f"{'Có track âm thanh (' + str(meta.get('audio_codec') or 'audio') + ')' if meta.get('has_audio') else 'Không phát hiện track âm thanh.'} · Tổng số từ bóc được: {words}.",
        "structure_breakdown": breakdown,
        "strengths": [
            f"Đã trích xuất thành công {len(frames)} khung hình đại diện theo mốc thời gian.",
            f"Định dạng phù hợp: {fmt_hint}.",
        ],
        "improvements": [
            "Vào mục AI Models thêm Gemini API Key hoặc OpenAI/OpenRouter Key để kích hoạt phân tích AI Vision sâu từng khung hình.",
            "Thêm Groq API Key (miễn phí) để tự động bóc lời thoại mọi file MP4/TikTok/Reels bằng Whisper.",
        ],
        "clone_formula": "1) Mở đầu 3 giây đầu bằng tình huống gây tò mò trực diện. 2) Chuyển cảnh mỗi 5-10 giây giữ nhịp mắt. 3) Chốt bằng câu hỏi mở hoặc CTA kéo xem tiếp phần sau.",
        "visual_prompt_template": f"High-contrast cinematic {ar} visual composition inspired by '{title or 'viral video'}', expressive focal subject, crisp lighting, clean space for bold hook caption, no watermark.",
        "remake_title": f"Phiên bản nâng cấp: {title or 'Video mới theo cấu trúc phân tích'}",
        "remake_factory_idea": (
            f"Làm video mới theo cấu trúc & nhịp dựng của \"{title or 'video mẫu'}\" "
            f"(tỷ lệ {ar}, mục tiêu: {goal}). "
            + (f"Nội dung tham khảo từ lời thoại: {first_lines}" if first_lines else "Tập trung Hook mạnh 5 giây đầu, dẫn dắt 3 ý cốt lõi và CTA cuối video.")
        ),
    }


# ─────────────────────── Background Worker ───────────────────────

async def _run_job(job_id: str, local_video_path: Path | None, url: str, max_frames: int) -> None:
    if job_id in _RUNNING_JOBS:
        return
    _RUNNING_JOBS.add(job_id)
    job_dir = MEDIA_DIR / job_id
    frames_dir = job_dir / "frames"
    video_path = local_video_path
    try:
        job = get_job(job_id)
        if not job:
            return
        title = job.get("title") or ""
        goal = job.get("goal") or "clone_style"
        notes = job.get("notes") or ""
        meta: dict[str, Any] = {}
        transcript = ""

        # Bước 1: Nếu là URL -> lấy transcript YouTube trước (nếu là YouTube) + tải video bằng yt-dlp
        if url and not video_path:
            _update_job(job_id, status="downloading", progress_msg="Đang đọc metadata & tải video từ đường dẫn...")
            if youtube_read.parse_video_id(url):
                try:
                    yt_res = await youtube_read.read(url, max_chars=24000)
                    if isinstance(yt_res, dict):
                        if yt_res.get("title") and not title:
                            title = str(yt_res.get("title"))
                        if yt_res.get("channel") or yt_res.get("author"):
                            meta["uploader"] = str(yt_res.get("channel") or yt_res.get("author"))
                        if yt_res.get("duration_s") or yt_res.get("length_seconds"):
                            meta["duration_sec"] = float(yt_res.get("duration_s") or yt_res.get("length_seconds") or 0)
                        tr_txt = yt_res.get("transcript") or yt_res.get("text") or ""
                        if tr_txt:
                            transcript = str(tr_txt)
                        meta["platform"] = "YouTube"
                except Exception:
                    pass

            dl_path, extra_meta, dl_err = await asyncio.to_thread(_download_url_video, url, job_dir)
            for k, v in extra_meta.items():
                if v and not meta.get(k):
                    meta[k] = v
            if extra_meta.get("title") and not title:
                title = extra_meta["title"]
            if dl_path:
                video_path = dl_path
            elif not transcript and not extra_meta.get("thumbnail_url"):
                _update_job(
                    job_id,
                    status="error",
                    error=f"Không tải được video từ link này ({dl_err or 'Link yêu cầu đăng nhập hoặc bị chặn'}). Bạn có thể tải file MP4 về rồi Upload trực tiếp.",
                    progress_msg="Lỗi tải video từ URL",
                )
                return

        # Bước 2: Đo thông số kỹ thuật video
        _update_job(job_id, status="probing", title=title, progress_msg="Đang đo độ phân giải, thời lượng & tỷ lệ khung hình...")
        if video_path and video_path.exists():
            p_meta = await asyncio.to_thread(_probe_video, video_path)
            for k, v in p_meta.items():
                if v or k not in meta:
                    meta[k] = v

        # Bước 3: Trích khung hình đại diện (keyframes)
        _update_job(job_id, status="extracting_frames", meta=meta, progress_msg="Đang trích các khung hình chuyển cảnh (keyframes) bằng FFmpeg...")
        frames: list[dict[str, Any]] = []
        if video_path and video_path.exists():
            frames = await asyncio.to_thread(
                _extract_keyframes, video_path, frames_dir, float(meta.get("duration_sec") or 0.0), max_frames
            )
        if not frames and meta.get("thumbnail_url"):
            frames = await _download_thumbnail_fallback(str(meta["thumbnail_url"]), frames_dir)

        # Bước 4: Bóc lời thoại (nếu chưa có từ YouTube)
        _update_job(job_id, status="transcribing", frames=frames, progress_msg="Đang bóc lời thoại âm thanh (Speech-to-Text)...")
        if not transcript and video_path and video_path.exists() and meta.get("has_audio", True):
            groq_key = _read_groq_key()
            if groq_key:
                tmp_mp3 = job_dir / "audio_stt.mp3"
                ok_audio = await asyncio.to_thread(_extract_audio_for_stt, video_path, tmp_mp3)
                if ok_audio and tmp_mp3.exists():
                    try:
                        raw_audio = tmp_mp3.read_bytes()
                        if len(raw_audio) <= 24 * 1024 * 1024:
                            stt_res = await stt.groq_nghe(raw_audio, "audio_stt.mp3", groq_key, ngon_ngu="")
                            if stt_res.get("ok") and stt_res.get("text"):
                                transcript = str(stt_res["text"]).strip()
                    except Exception:
                        pass
                    try:
                        tmp_mp3.unlink(missing_ok=True)
                    except Exception:
                        pass

        # Xoá file video nguồn nặng sau khi đã trích keyframes & audio để tiết kiệm ổ cứng
        if video_path and video_path.exists():
            try:
                video_path.unlink(missing_ok=True)
            except Exception:
                pass

        # Bước 5: Gửi AI Vision + Transcript phân tích chuyên sâu
        _update_job(job_id, status="analyzing", transcript=transcript, progress_msg="AI Vision đang phân tích Hook, hình ảnh, nhịp dựng & rút công thức...")
        prompt = _build_analysis_prompt(title, url, goal, notes, meta, frames, transcript)
        img_payloads = await asyncio.to_thread(_load_frame_b64, frames_dir, frames, 8)
        raw_ai, prov, model = await _call_vision_llm(prompt, img_payloads)
        parsed = cf._extract_json_block(raw_ai) if raw_ai else None

        if not parsed:
            parsed = _fallback_analysis(title, meta, frames, transcript, goal)
            prov = prov or "heuristic_fallback"
            model = model or "local-ffprobe"

        _update_job(
            job_id,
            status="ready",
            progress_msg="Hoàn tất phân tích!",
            title=title or parsed.get("remake_title") or "Video đã phân tích",
            ai_provider=prov,
            ai_model=model,
            meta=meta,
            frames=frames,
            transcript=transcript,
            analysis=parsed,
            error="",
        )
    except Exception as e:
        _update_job(job_id, status="error", error=str(e), progress_msg="Phân tích gặp lỗi")
    finally:
        _RUNNING_JOBS.discard(job_id)


def create_upload_job(
    file_bytes: bytes,
    filename: str,
    goal: str = "clone_style",
    notes: str = "",
    max_frames: int = 10,
) -> dict[str, Any]:
    ext = Path(filename or "video.mp4").suffix.lower()
    if ext not in ALLOWED_VIDEO_EXTS:
        raise ValueError(f"Định dạng {ext or '(không rõ)'} chưa hỗ trợ. Hãy dùng: {', '.join(sorted(ALLOWED_VIDEO_EXTS))}.")
    if not file_bytes or len(file_bytes) < 1024:
        raise ValueError("File video rỗng hoặc bị lỗi.")
    if len(file_bytes) > MAX_UPLOAD_BYTES:
        raise ValueError(f"File vượt quá giới hạn {MAX_UPLOAD_BYTES // (1024 * 1024)} MB.")

    job_id = "va_" + secrets.token_hex(6)
    job_dir = MEDIA_DIR / job_id
    job_dir.mkdir(parents=True, exist_ok=True)
    local_path = job_dir / f"source{ext}"
    local_path.write_bytes(file_bytes)

    now = time.time()
    title = Path(filename or "video").stem[:120]
    g = goal if goal in GOAL_PROMPTS else "clone_style"

    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO video_analyses
                (id, source_type, source_url, title, goal, notes, status, progress_msg, created_at, updated_at)
                VALUES (?, 'upload', '', ?, ?, ?, 'queued', 'Đã nhận file video, bắt đầu phân tích...', ?, ?)
                """,
                (job_id, title, g, (notes or "").strip()[:1000], now, now),
            )
            conn.commit()
        finally:
            conn.close()

    asyncio.create_task(_run_job(job_id, local_path, "", max_frames))
    return get_job(job_id) or {"id": job_id, "status": "queued"}


def create_url_job(
    url: str,
    goal: str = "clone_style",
    notes: str = "",
    max_frames: int = 10,
) -> dict[str, Any]:
    u = (url or "").strip()
    if not re.match(r"^https?://", u, re.I):
        raise ValueError("Đường dẫn video phải bắt đầu bằng http:// hoặc https://")

    job_id = "va_" + secrets.token_hex(6)
    now = time.time()
    g = goal if goal in GOAL_PROMPTS else "clone_style"

    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO video_analyses
                (id, source_type, source_url, title, goal, notes, status, progress_msg, created_at, updated_at)
                VALUES (?, 'url', ?, ?, ?, ?, 'queued', 'Đang kết nối tới link video...', ?, ?)
                """,
                (job_id, u, u[:90], g, (notes or "").strip()[:1000], now, now),
            )
            conn.commit()
        finally:
            conn.close()

    asyncio.create_task(_run_job(job_id, None, u, max_frames))
    return get_job(job_id) or {"id": job_id, "status": "queued"}


def resolve_frame_path(job_id: str, filename: str) -> Path | None:
    if not re.fullmatch(r"[A-Za-z0-9_-]{6,40}", job_id or ""):
        return None
    if not re.fullmatch(r"frame_\d{2}\.jpg", filename or ""):
        return None
    p = (MEDIA_DIR / job_id / "frames" / filename).resolve()
    try:
        p.relative_to(MEDIA_DIR.resolve())
    except ValueError:
        return None
    return p if p.exists() else None
