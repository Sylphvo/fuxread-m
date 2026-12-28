"""Content & Video Factory + Facebook Fanpage Auto-Pilot Manager.

Biến Ý tưởng người dùng hoặc Tin tức mới nhất (RSS / Google News) thành:
  1. Facebook Reels (9:16, 1080x1920) — kéo reach & kiếm tiền Ads on Reels / Bonus
  2. Bài viết + Ảnh News Card (4:5, 1080x1350) + First Comment Affiliate (né bóp reach)
  3. Video ngang (16:9, 1920x1080) — điểm tin / kể chuyện kiếm tiền In-stream Ads

Hỗ trợ chế độ dựng video kết hợp (Hybrid):
  - Mặc định (0đ): FFmpeg + giọng đọc AI tiếng Việt (Edge-TTS) + phụ đề ASS tự động + hiệu ứng Ken Burns + stock/ảnh báo
  - Nâng cao (tuỳ chọn): AI Video API (Kling / Veo / Custom Webhook) hoặc Pexels HD Stock Video/Photo, tự fallback về FFmpeg nếu lỗi.

Tích hợp bộ lập lịch Auto-Pilot 24/7 quản lý Fanpage hàng ngày:
  - Tự động kéo tin mới theo ngách/từ khoá vào các khung giờ vàng (giờ Việt Nam)
  - Tự động tạo nội dung, dựng video/ảnh, đăng Fanpage + gắn Bình luận đầu tiên (Affiliate)
  - Tự động quét & trả lời bình luận mới của khán giả để giữ tương tác.
"""
from __future__ import annotations

import asyncio
import email.utils
import hashlib
import html
import json
import os
import re
import secrets
import shutil
import sqlite3
import subprocess
import tempfile
import threading
import time
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timezone, timedelta
from pathlib import Path
from typing import Any

import httpx

import config as cfgmod
import creator_studio as cs
import fb_browser_publisher as fbb
import secrets_store

DB_PATH = cfgmod.STATE_DIR / "content_factory.db"
CFG_PATH = cfgmod.STATE_DIR / "content_factory_config.json"
MEDIA_DIR = cfgmod.STATE_DIR / "content_factory_media"

_LOCK = threading.RLock()
_RUNNING_JOBS: set[str] = set()
_AUTOPILOT_BUSY = False

VN_TZ = timezone(timedelta(hours=7))

_SECRET_CFG_KEYS = {
    "pexels_api_key",
    "ai_video_api_key",
    "kling_access_key",
    "kling_secret_key",
}

# ── Nguồn tin tức RSS Việt Nam & Google News dựng sẵn theo ngách ──
NEWS_PRESETS: dict[str, dict[str, Any]] = {
    "tech_ai": {
        "label": "Công nghệ & AI",
        "badge": "AI & TECH",
        "feeds": [
            ("VnExpress Số Hoá", "https://vnexpress.net/rss/so-hoa.rss"),
            ("GenK", "https://genk.vn/rss/home.rss"),
            ("Google News AI VN", "https://news.google.com/rss/search?q=tr%C3%AD+tu%E1%BB%87+nh%C3%A2n+t%E1%BA%A1o+AI+c%C3%B4ng+ngh%E1%BB%87&hl=vi&gl=VN&ceid=VN:vi"),
        ],
    },
    "business_finance": {
        "label": "Kinh doanh & Tài chính",
        "badge": "TÀI CHÍNH",
        "feeds": [
            ("VnExpress Kinh Doanh", "https://vnexpress.net/rss/kinh-doanh.rss"),
            ("CafeF", "https://cafef.vn/trang-chu.rss"),
            ("Google News Kinh Doanh", "https://news.google.com/rss/search?q=kinh+doanh+ch%E1%BB%A9ng+kho%C3%A1n+v%C3%A0ng+t%C3%A0i+ch%C3%ADnh&hl=vi&gl=VN&ceid=VN:vi"),
        ],
    },
    "hot_trends": {
        "label": "Tin nóng & Xu hướng xã hội",
        "badge": "TIN NÓNG",
        "feeds": [
            ("VnExpress Tin Mới", "https://vnexpress.net/rss/tin-moi-nhat.rss"),
            ("Dân Trí", "https://dantri.com.vn/rss/home.rss"),
            ("Tuổi Trẻ", "https://tuoitre.vn/rss/tin-moi-nhat.rss"),
        ],
    },
    "ecommerce_mmo": {
        "label": "Affiliate, TikTok Shop & Kiếm tiền Online",
        "badge": "KIẾM TIỀN",
        "feeds": [
            ("Google News Affiliate & TMĐT", "https://news.google.com/rss/search?q=TikTok+Shop+Shopee+Affiliate+th%C6%B0%C6%A1ng+m%E1%BA%A1i+%C4%91i%E1%BB%87n+t%E1%BB%AD&hl=vi&gl=VN&ceid=VN:vi"),
            ("VnExpress Khởi Nghiệp", "https://vnexpress.net/rss/startup.rss"),
        ],
    },
    "entertainment": {
        "label": "Giải trí & Showbiz",
        "badge": "GIẢI TRÍ",
        "feeds": [
            ("VnExpress Giải Trí", "https://vnexpress.net/rss/giai-tri.rss"),
            ("Kênh 14", "https://kenh14.vn/rss/home.rss"),
        ],
    },
    "health_life": {
        "label": "Sức khoẻ & Đời sống",
        "badge": "SỨC KHOẺ",
        "feeds": [
            ("VnExpress Sức Khoẻ", "https://vnexpress.net/rss/suc-khoe.rss"),
            ("VnExpress Đời Sống", "https://vnexpress.net/rss/gia-dinh.rss"),
        ],
    },
    "sports": {
        "label": "Thể thao & Bóng đá",
        "badge": "THỂ THAO",
        "feeds": [
            ("VnExpress Thể Thao", "https://vnexpress.net/rss/the-thao.rss"),
        ],
    },
}

DEFAULT_AUTOPILOT: dict[str, Any] = {
    "enabled": False,
    "page_id": "",
    "target_platforms": ["facebook"],  # facebook | youtube | tiktok
    "publish_channel": "browser_assisted",  # browser_assisted | browser_auto | graph_api
    "browser_page_asset_id": "",
    "youtube_publish_channel": "browser_assisted",  # browser_assisted | browser_auto | youtube_api
    "youtube_privacy": "public",  # public | unlisted | private
    "tiktok_publish_channel": "browser_assisted",  # browser_assisted | browser_auto | tiktok_api_inbox | tiktok_api_direct
    "brand_name": "FuxRead News",
    "niches": ["tech_ai", "hot_trends"],
    "keywords": "",
    "custom_rss": "",
    "schedule_times": ["08:00", "12:00", "17:30", "20:30"],
    "format_mix": ["news_card", "reel_9x16", "reel_9x16", "video_16x9"],
    "video_mode": "ffmpeg_fast",  # ffmpeg_fast | hybrid_ai_video
    "voice": "vi-VN-HoaiMyNeural",
    "voice_rate": "+8%",
    "auto_publish": True,
    "auto_affiliate_comment": True,
    "auto_reply_comments": False,
    "max_posts_per_day": 4,
    "style_note": "Giọng tự nhiên, gần gũi, dễ hiểu, có câu hỏi kích thích bình luận ở cuối bài.",
    "pexels_api_key": "",
    "ai_video_provider": "none",  # none | veo_gemini | kling | custom_webhook
    "ai_video_endpoint": "",
    "ai_video_api_key": "",
    "last_slots_done": {},  # {"YYYY-MM-DD": ["08:00", ...]}
    "last_reply_scan": 0,
}

VOICES_VN = [
    {"id": "vi-VN-HoaiMyNeural", "label": "Hoài My (Nữ miền Bắc — rõ ràng, chuẩn tin tức)"},
    {"id": "vi-VN-NamMinhNeural", "label": "Nam Minh (Nam trầm ấm — kể chuyện, phân tích)"},
]


# ─────────────────────── SQLite & Config Store ───────────────────────

def _ensure_dirs() -> None:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    MEDIA_DIR.mkdir(parents=True, exist_ok=True)


def _db() -> sqlite3.Connection:
    _ensure_dirs()
    conn = sqlite3.connect(str(DB_PATH), timeout=20)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def _init_db() -> None:
    with _LOCK:
        conn = _db()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS news_items (
                    id TEXT PRIMARY KEY,
                    title TEXT NOT NULL,
                    url TEXT NOT NULL,
                    source TEXT NOT NULL DEFAULT '',
                    niche TEXT NOT NULL DEFAULT 'hot_trends',
                    summary TEXT NOT NULL DEFAULT '',
                    image_url TEXT NOT NULL DEFAULT '',
                    published_at INTEGER NOT NULL DEFAULT 0,
                    fetched_at INTEGER NOT NULL DEFAULT 0,
                    viral_score INTEGER NOT NULL DEFAULT 50,
                    used INTEGER NOT NULL DEFAULT 0,
                    job_id TEXT NOT NULL DEFAULT ''
                );
                CREATE INDEX IF NOT EXISTS idx_news_score ON news_items(used, viral_score DESC, published_at DESC);

                CREATE TABLE IF NOT EXISTS content_jobs (
                    id TEXT PRIMARY KEY,
                    source_type TEXT NOT NULL DEFAULT 'idea',
                    source_ref TEXT NOT NULL DEFAULT '',
                    format TEXT NOT NULL DEFAULT 'reel_9x16',
                    video_mode TEXT NOT NULL DEFAULT 'ffmpeg_fast',
                    voice TEXT NOT NULL DEFAULT 'vi-VN-HoaiMyNeural',
                    page_id TEXT NOT NULL DEFAULT '',
                    brand_name TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'queued',
                    progress INTEGER NOT NULL DEFAULT 0,
                    step_label TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    badge TEXT NOT NULL DEFAULT 'TIN NÓNG',
                    hook TEXT NOT NULL DEFAULT '',
                    caption TEXT NOT NULL DEFAULT '',
                    first_comment TEXT NOT NULL DEFAULT '',
                    script_json TEXT NOT NULL DEFAULT '{}',
                    media_file TEXT NOT NULL DEFAULT '',
                    thumb_file TEXT NOT NULL DEFAULT '',
                    audio_file TEXT NOT NULL DEFAULT '',
                    duration_sec REAL NOT NULL DEFAULT 0,
                    fb_post_id TEXT NOT NULL DEFAULT '',
                    fb_url TEXT NOT NULL DEFAULT '',
                    yt_url TEXT NOT NULL DEFAULT '',
                    tt_url TEXT NOT NULL DEFAULT '',
                    error TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_jobs_created ON content_jobs(created_at DESC);

                CREATE TABLE IF NOT EXISTS autopilot_logs (
                    id TEXT PRIMARY KEY,
                    action TEXT NOT NULL,
                    status TEXT NOT NULL DEFAULT 'info',
                    detail TEXT NOT NULL DEFAULT '',
                    job_id TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_aplog_created ON autopilot_logs(created_at DESC);

                CREATE TABLE IF NOT EXISTS replied_comments (
                    comment_id TEXT PRIMARY KEY,
                    page_id TEXT NOT NULL DEFAULT '',
                    post_id TEXT NOT NULL DEFAULT '',
                    reply_text TEXT NOT NULL DEFAULT '',
                    replied_at INTEGER NOT NULL DEFAULT 0
                );
                """
            )
            # Migration an toàn cho DB cũ chưa có cột yt_url / tt_url
            cols = {r[1] for r in conn.execute("PRAGMA table_info(content_jobs)").fetchall()}
            if "yt_url" not in cols:
                conn.execute("ALTER TABLE content_jobs ADD COLUMN yt_url TEXT NOT NULL DEFAULT ''")
            if "tt_url" not in cols:
                conn.execute("ALTER TABLE content_jobs ADD COLUMN tt_url TEXT NOT NULL DEFAULT ''")
            conn.commit()
        finally:
            conn.close()


_init_db()


def _mask_secret(val: str) -> str:
    s = (val or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "••••••••"
    return s[:4] + "••••" + s[-4:]


def get_autopilot_config(mask_secrets: bool = False) -> dict[str, Any]:
    with _LOCK:
        cfg = json.loads(json.dumps(DEFAULT_AUTOPILOT))
        if CFG_PATH.exists():
            try:
                raw = json.loads(CFG_PATH.read_text(encoding="utf-8"))
                if isinstance(raw, dict):
                    cfg.update(raw)
            except Exception:
                pass
        for k in _SECRET_CFG_KEYS:
            val = cfg.get(k, "")
            if isinstance(val, str) and val:
                dec = secrets_store.decrypt(val)
                cfg[k] = _mask_secret(dec) if mask_secrets else dec
                if mask_secrets:
                    cfg[f"has_{k}"] = bool(dec)
            elif mask_secrets:
                cfg[f"has_{k}"] = False
        return cfg


def save_autopilot_config(patch: dict[str, Any]) -> dict[str, Any]:
    with _LOCK:
        cur = get_autopilot_config(mask_secrets=False)
        for k, v in (patch or {}).items():
            if k not in DEFAULT_AUTOPILOT:
                continue
            if k in _SECRET_CFG_KEYS:
                sv = str(v or "").strip()
                if not sv or "••••" in sv:
                    if v == "":
                        cur[k] = ""
                    continue
                cur[k] = sv
            elif k in ("niches", "schedule_times", "format_mix", "target_platforms"):
                if isinstance(v, str):
                    items = [x.strip() for x in re.split(r"[,\n]+", v) if x.strip()]
                elif isinstance(v, list):
                    items = [str(x).strip() for x in v if str(x).strip()]
                else:
                    continue
                if k == "schedule_times":
                    items = [t for t in items if re.match(r"^\d{1,2}:\d{2}$", t)]
                    items = [f"{int(t.split(':')[0]):02d}:{int(t.split(':')[1]):02d}" for t in items if int(t.split(':')[0]) < 24 and int(t.split(':')[1]) < 60]
                elif k == "target_platforms":
                    items = [p.lower() for p in items if p.lower() in ("facebook", "youtube", "tiktok")]
                if items:
                    cur[k] = items
            elif k in ("enabled", "auto_publish", "auto_affiliate_comment", "auto_reply_comments"):
                cur[k] = bool(v)
            elif k == "max_posts_per_day":
                cur[k] = max(1, min(int(v or 4), 20))
            elif k == "last_slots_done" and isinstance(v, dict):
                cur[k] = v
            elif k == "last_reply_scan":
                cur[k] = int(v or 0)
            else:
                cur[k] = str(v or "").strip()

        stored = dict(cur)
        for k in _SECRET_CFG_KEYS:
            if stored.get(k):
                stored[k] = secrets_store.encrypt(str(stored[k]))
        CFG_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = CFG_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(stored, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, CFG_PATH)
        return get_autopilot_config(mask_secrets=True)


def add_log(action: str, status: str, detail: str, job_id: str = "") -> None:
    lid = secrets.token_hex(6)
    now = int(time.time())
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                "INSERT INTO autopilot_logs (id, action, status, detail, job_id, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                (lid, action[:80], status[:20], detail[:1200], job_id[:40], now),
            )
            conn.execute(
                "DELETE FROM autopilot_logs WHERE id NOT IN (SELECT id FROM autopilot_logs ORDER BY created_at DESC LIMIT 200)"
            )
            conn.commit()
        finally:
            conn.close()


def list_logs(limit: int = 50) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                "SELECT * FROM autopilot_logs ORDER BY created_at DESC LIMIT ?",
                (max(1, min(int(limit or 50), 200)),),
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


# ─────────────────────── System Capabilities Check ───────────────────────

def _find_ffmpeg() -> str:
    found = shutil.which("ffmpeg")
    if found:
        return found
    # Fallback cho Windows WinGet nếu PATH chưa nạp
    if os.name == "nt":
        local_app = os.environ.get("LOCALAPPDATA", "")
        if local_app:
            wg = Path(local_app) / "Microsoft" / "WinGet" / "Packages"
            if wg.exists():
                for p in wg.rglob("ffmpeg.exe"):
                    return str(p)
    return ""


def _find_ffprobe() -> str:
    found = shutil.which("ffprobe")
    if found:
        return found
    ff = _find_ffmpeg()
    if ff:
        cand = Path(ff).with_name("ffprobe.exe" if os.name == "nt" else "ffprobe")
        if cand.exists():
            return str(cand)
    return ""


def _has_edge_tts() -> bool:
    try:
        import edge_tts  # noqa: F401
        return True
    except Exception:
        return False


def _detect_llm_provider() -> tuple[str, str, str]:
    """Trả về (provider_name, api_key, model) từ settings hoặc env."""
    try:
        s = cfgmod.read_settings() or {}
        pcfg = s.get("providers") or {}
    except Exception:
        s, pcfg = {}, {}

    gemini_key = ((pcfg.get("gemini") or {}).get("api_key") or s.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()
    if gemini_key:
        return "gemini", gemini_key, "gemini-2.0-flash"

    groq_key = ((pcfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()
    if groq_key:
        return "groq", groq_key, "llama-3.3-70b-versatile"

    openrouter_key = ((pcfg.get("openrouter") or {}).get("api_key") or s.get("openrouter_api_key") or os.getenv("OPENROUTER_API_KEY", "")).strip()
    if openrouter_key:
        return "openrouter", openrouter_key, "google/gemini-2.0-flash-001"

    openai_key = ((pcfg.get("openai") or {}).get("api_key") or s.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()
    if openai_key:
        return "openai", openai_key, "gpt-4o-mini"

    anthropic_key = ((pcfg.get("anthropic") or {}).get("api_key") or s.get("anthropic_api_key") or os.getenv("ANTHROPIC_API_KEY", "")).strip()
    if anthropic_key:
        return "anthropic", anthropic_key, "claude-3-5-haiku-latest"

    return "", "", ""


def get_factory_status() -> dict[str, Any]:
    ff = _find_ffmpeg()
    prov, _, model = _detect_llm_provider()
    cfg = get_autopilot_config(mask_secrets=True)
    with _LOCK:
        conn = _db()
        try:
            news_total = conn.execute("SELECT COUNT(*) FROM news_items").fetchone()[0]
            news_unused = conn.execute("SELECT COUNT(*) FROM news_items WHERE used = 0").fetchone()[0]
            jobs_total = conn.execute("SELECT COUNT(*) FROM content_jobs").fetchone()[0]
            jobs_ready = conn.execute("SELECT COUNT(*) FROM content_jobs WHERE status = 'ready'").fetchone()[0]
            jobs_pub = conn.execute("SELECT COUNT(*) FROM content_jobs WHERE status = 'published'").fetchone()[0]
        finally:
            conn.close()
    return {
        "ok": True,
        "ffmpeg_ok": bool(ff),
        "ffmpeg_path": ff,
        "edge_tts_ok": _has_edge_tts(),
        "browser": fbb.get_browser_status(),
        "ai_provider": prov or "template_fallback",
        "ai_model": model,
        "autopilot": cfg,
        "presets": {k: {"label": v["label"], "badge": v["badge"], "feed_count": len(v["feeds"])} for k, v in NEWS_PRESETS.items()},
        "voices": VOICES_VN,
        "stats": {
            "news_total": news_total,
            "news_unused": news_unused,
            "jobs_total": jobs_total,
            "jobs_ready": jobs_ready,
            "jobs_published": jobs_pub,
        },
        "now_vn": datetime.now(VN_TZ).strftime("%Y-%m-%d %H:%M"),
    }


# ─────────────────────── 1. NEWS RADAR (RSS & GOOGLE NEWS) ───────────────────────

def _strip_html(raw: str) -> str:
    txt = html.unescape(raw or "")
    txt = re.sub(r"<script[^>]*>.*?</script>", " ", txt, flags=re.S | re.I)
    txt = re.sub(r"<style[^>]*>.*?</style>", " ", txt, flags=re.S | re.I)
    txt = re.sub(r"<[^>]+>", " ", txt)
    txt = re.sub(r"\s+", " ", txt).strip()
    return txt


def _extract_img_from_html(raw: str) -> str:
    if not raw:
        return ""
    m = re.search(r'<img[^>]+src=["\'](https?://[^"\']+)["\']', raw, flags=re.I)
    if m:
        return html.unescape(m.group(1))
    return ""


def _parse_pubdate(raw: str) -> int:
    if not raw:
        return int(time.time())
    try:
        dt = email.utils.parsedate_to_datetime(raw.strip())
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return int(dt.timestamp())
    except Exception:
        pass
    try:
        dt = datetime.fromisoformat(raw.strip().replace("Z", "+00:00"))
        return int(dt.timestamp())
    except Exception:
        return int(time.time())


def _score_viral(title: str, summary: str, image_url: str, pub_ts: int) -> int:
    score = 50
    age_h = max(0.0, (time.time() - pub_ts) / 3600.0)
    if age_h <= 3:
        score += 24
    elif age_h <= 12:
        score += 16
    elif age_h <= 24:
        score += 10
    elif age_h > 72:
        score -= 15

    if image_url:
        score += 8
    t_low = (title or "").lower()
    if re.search(r"\d+", t_low):
        score += 6
    hot_words = (
        "ai", "chatgpt", "miễn phí", "cảnh báo", "bất ngờ", "sốc", "chính thức", "mới nhất",
        "tỷ", "triệu", "bí quyết", "cách", "lừa đảo", "giá vàng", "iphone", "tiktok", "facebook",
        "shopee", "kiếm tiền", "xu hướng", "nóng", "đột phá", "ra mắt", "thay đổi",
    )
    hits = sum(1 for w in hot_words if w in t_low)
    score += min(18, hits * 5)
    if len(summary or "") > 80:
        score += 4
    return max(10, min(100, score))


def _parse_rss_xml(xml_text: str, source_name: str, niche: str) -> list[dict[str, Any]]:
    items: list[dict[str, Any]] = []
    try:
        root = ET.fromstring(xml_text.encode("utf-8", errors="ignore"))
    except Exception:
        return items

    # RSS 2.0 <item> hoặc Atom <entry>
    nodes = root.findall(".//item")
    if not nodes:
        nodes = root.findall(".//{http://www.w3.org/2005/Atom}entry")

    for node in nodes[:25]:
        def _t(tag: str) -> str:
            el = node.find(tag)
            if el is None:
                el = node.find(f"{{http://www.w3.org/2005/Atom}}{tag}")
            return (el.text or "").strip() if el is not None and el.text else ""

        title = _strip_html(_t("title"))
        link = _t("link")
        if not link:
            link_el = node.find("{http://www.w3.org/2005/Atom}link")
            if link_el is not None:
                link = (link_el.attrib.get("href") or "").strip()
        if not title or not link:
            continue

        raw_desc = _t("description") or _t("summary") or _t("content")
        summary = _strip_html(raw_desc)[:600]
        pub_raw = _t("pubDate") or _t("published") or _t("updated")
        pub_ts = _parse_pubdate(pub_raw)

        img = ""
        enc = node.find("enclosure")
        if enc is not None and str(enc.attrib.get("type", "")).startswith("image"):
            img = enc.attrib.get("url", "")
        if not img:
            for ch in node:
                tag_low = ch.tag.lower()
                if tag_low.endswith("content") or tag_low.endswith("thumbnail"):
                    u = ch.attrib.get("url", "")
                    if u.startswith("http"):
                        img = u
                        break
        if not img:
            img = _extract_img_from_html(raw_desc)

        src = source_name
        src_el = node.find("source")
        if src_el is not None and src_el.text:
            src = src_el.text.strip()

        nid = hashlib.sha1(link.encode("utf-8", errors="ignore")).hexdigest()[:16]
        items.append({
            "id": nid,
            "title": title[:260],
            "url": link[:1000],
            "source": src[:80],
            "niche": niche,
            "summary": summary,
            "image_url": img[:1000],
            "published_at": pub_ts,
            "fetched_at": int(time.time()),
            "viral_score": _score_viral(title, summary, img, pub_ts),
        })
    return items


async def pull_news(
    niches: list[str] | None = None,
    keywords: str = "",
    custom_rss: str = "",
    max_per_feed: int = 12,
) -> dict[str, Any]:
    """Kéo tin tức mới nhất từ các báo Việt Nam, Google News theo từ khoá và RSS tuỳ chỉnh."""
    cfg = get_autopilot_config(mask_secrets=False)
    use_niches = niches if niches else (cfg.get("niches") or ["tech_ai", "hot_trends"])
    use_kw = (keywords if keywords != "" else cfg.get("keywords", "")).strip()
    use_rss = (custom_rss if custom_rss != "" else cfg.get("custom_rss", "")).strip()

    feed_targets: list[tuple[str, str, str]] = []  # (source_name, url, niche)
    for n in use_niches:
        preset = NEWS_PRESETS.get(n)
        if preset:
            for sname, furl in preset["feeds"]:
                feed_targets.append((sname, furl, n))

    if use_kw:
        for kw in [x.strip() for x in re.split(r"[,\n;]+", use_kw) if x.strip()][:5]:
            q = urllib.parse.quote_plus(kw)
            feed_targets.append((
                f"Google News: {kw}",
                f"https://news.google.com/rss/search?q={q}&hl=vi&gl=VN&ceid=VN:vi",
                "custom_keyword",
            ))

    if use_rss:
        for line in [x.strip() for x in re.split(r"[\n,]+", use_rss) if x.strip()][:6]:
            if line.startswith("http://") or line.startswith("https://"):
                host = urllib.parse.urlparse(line).netloc or "RSS"
                feed_targets.append((host, line, "custom_rss"))

    if not feed_targets:
        for sname, furl in NEWS_PRESETS["hot_trends"]["feeds"]:
            feed_targets.append((sname, furl, "hot_trends"))

    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
        "Accept": "application/rss+xml, application/xml, text/xml, */*",
    }

    fetched: list[dict[str, Any]] = []
    errors: list[str] = []

    async def _fetch_one(client: httpx.AsyncClient, sname: str, furl: str, niche: str) -> None:
        try:
            r = await client.get(furl, follow_redirects=True)
            if r.status_code == 200 and r.text:
                parsed = _parse_rss_xml(r.text, sname, niche)[:max_per_feed]
                fetched.extend(parsed)
            else:
                errors.append(f"{sname}: HTTP {r.status_code}")
        except Exception as e:
            errors.append(f"{sname}: {type(e).__name__}")

    async with httpx.AsyncClient(timeout=18, headers=headers) as client:
        await asyncio.gather(*[_fetch_one(client, sn, fu, ni) for sn, fu, ni in feed_targets])

    inserted = 0
    with _LOCK:
        conn = _db()
        try:
            for it in fetched:
                cur = conn.execute(
                    """
                    INSERT INTO news_items
                    (id, title, url, source, niche, summary, image_url, published_at, fetched_at, viral_score, used, job_id)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, '')
                    ON CONFLICT(id) DO UPDATE SET
                        viral_score=excluded.viral_score,
                        image_url=CASE WHEN news_items.image_url = '' THEN excluded.image_url ELSE news_items.image_url END,
                        fetched_at=excluded.fetched_at
                    """,
                    (
                        it["id"], it["title"], it["url"], it["source"], it["niche"],
                        it["summary"], it["image_url"], it["published_at"], it["fetched_at"], it["viral_score"],
                    ),
                )
                if cur.rowcount > 0:
                    inserted += 1
            # Giữ tối đa 400 tin gần nhất để DB luôn gọn nhẹ
            conn.execute(
                "DELETE FROM news_items WHERE used = 0 AND id NOT IN (SELECT id FROM news_items ORDER BY fetched_at DESC LIMIT 400)"
            )
            conn.commit()
        finally:
            conn.close()

    add_log("pull_news", "ok", f"Đã kéo {len(fetched)} tin từ {len(feed_targets)} nguồn ({len(errors)} nguồn lỗi).")
    return {
        "ok": True,
        "fetched": len(fetched),
        "saved": inserted,
        "feeds_checked": len(feed_targets),
        "errors": errors[:5],
        "items": list_news(limit=40),
    }


def list_news(niche: str = "all", unused_only: bool = False, q: str = "", limit: int = 50) -> list[dict[str, Any]]:
    where = []
    params: list[Any] = []
    if niche and niche != "all":
        where.append("niche = ?")
        params.append(niche)
    if unused_only:
        where.append("used = 0")
    if (q or "").strip():
        like = f"%{q.strip()}%"
        where.append("(title LIKE ? OR summary LIKE ? OR source LIKE ?)")
        params.extend([like, like, like])
    wsql = (" WHERE " + " AND ".join(where)) if where else ""
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                f"SELECT * FROM news_items{wsql} ORDER BY used ASC, viral_score DESC, published_at DESC LIMIT ?",
                params + [max(1, min(int(limit or 50), 200))],
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def get_news_item(news_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _db()
        try:
            row = conn.execute("SELECT * FROM news_items WHERE id = ?", (news_id,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


async def _fetch_og_image_and_snippet(url: str) -> tuple[str, str]:
    """Cố gắng lấy ảnh og:image và đoạn mô tả thật từ bài báo khi RSS không kèm ảnh."""
    if not url or not url.startswith("http"):
        return "", ""
    try:
        async with httpx.AsyncClient(
            timeout=12,
            follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"},
        ) as c:
            r = await c.get(url)
            if r.status_code != 200 or not r.text:
                return "", ""
            txt = r.text[:120000]
            img = ""
            m_img = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\'](https?://[^"\']+)["\']', txt, re.I)
            if not m_img:
                m_img = re.search(r'<meta[^>]+content=["\'](https?://[^"\']+)["\'][^>]+property=["\']og:image["\']', txt, re.I)
            if m_img:
                img = html.unescape(m_img.group(1))
            desc = ""
            m_desc = re.search(r'<meta[^>]+(?:property=["\']og:description["\']|name=["\']description["\'])[^>]+content=["\']([^"\']+)["\']', txt, re.I)
            if m_desc:
                desc = html.unescape(m_desc.group(1)).strip()
            return img, desc
    except Exception:
        return "", ""


# ─────────────────────── 2. AI CONTENT & SCRIPT DIRECTOR ───────────────────────

async def _call_llm_text(prompt: str, temperature: float = 0.7) -> str:
    prov, key, model = _detect_llm_provider()
    if not prov or not key:
        return ""
    try:
        async with httpx.AsyncClient(timeout=45) as c:
            if prov == "gemini":
                r = await c.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}",
                    json={
                        "contents": [{"parts": [{"text": prompt}]}],
                        "generationConfig": {"temperature": temperature},
                    },
                )
                if r.status_code == 200:
                    return (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "").strip()
            elif prov == "anthropic":
                r = await c.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={
                        "x-api-key": key,
                        "anthropic-version": "2023-06-01",
                        "Content-Type": "application/json",
                    },
                    json={
                        "model": model,
                        "max_tokens": 2200,
                        "temperature": temperature,
                        "messages": [{"role": "user", "content": prompt}],
                    },
                )
                if r.status_code == 200:
                    parts = r.json().get("content") or []
                    return "\n".join(p.get("text", "") for p in parts if p.get("type") == "text").strip()
            else:
                ep = {
                    "groq": "https://api.groq.com/openai/v1/chat/completions",
                    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
                    "openai": "https://api.openai.com/v1/chat/completions",
                }[prov]
                r = await c.post(
                    ep,
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": temperature,
                    },
                )
                if r.status_code == 200:
                    return (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
    except Exception:
        return ""
    return ""


def _extract_json_block(raw: str) -> dict[str, Any] | None:
    if not raw:
        return None
    txt = raw.strip()
    m = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", txt, flags=re.S)
    if m:
        txt = m.group(1)
    else:
        i = txt.find("{")
        j = txt.rfind("}")
        if i >= 0 and j > i:
            txt = txt[i : j + 1]
    try:
        d = json.loads(txt)
        return d if isinstance(d, dict) else None
    except Exception:
        return None


def _pick_affiliate_for_topic(topic_text: str, explicit_link_id: str = "") -> dict[str, Any] | None:
    links = cs.list_affiliate_links(limit=100)
    if not links:
        return None
    if explicit_link_id:
        for lk in links:
            if lk.get("id") == explicit_link_id:
                return lk
    words = set(re.findall(r"[a-zA-Z0-9À-ỹ]{3,}", (topic_text or "").lower()))
    best = None
    best_score = -1
    for lk in links:
        hay = f"{lk.get('title', '')} {lk.get('campaign', '')} {lk.get('note', '')}".lower()
        lwords = set(re.findall(r"[a-zA-Z0-9À-ỹ]{3,}", hay))
        sc = len(words & lwords)
        if sc > best_score:
            best_score = sc
            best = lk
    return best or links[0]


async def generate_script_package(
    idea_or_topic: str,
    fmt: str = "reel_9x16",
    source_url: str = "",
    source_name: str = "",
    badge_hint: str = "TIN NÓNG",
    style_note: str = "",
    affiliate_link: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Biến ý tưởng hoặc tin tức thành gói kịch bản hoàn chỉnh (Caption + First Comment + Phân cảnh + Voiceover)."""
    fmt_clean = fmt if fmt in ("reel_9x16", "news_card", "video_16x9") else "reel_9x16"
    scene_guide = {
        "reel_9x16": "4 đến 5 phân cảnh ngắn (tổng lời thoại 75-120 từ, đọc khoảng 30-48 giây). Cảnh 1 là Hook cực mạnh 3 giây đầu, các cảnh giữa là thông tin chính gây tò mò/giá trị, cảnh cuối là câu hỏi kêu gọi bình luận.",
        "video_16x9": "6 đến 8 phân cảnh chi tiết (tổng lời thoại 180-280 từ, đọc khoảng 75-120 giây) dạng điểm tin phân tích sâu, rõ ràng, phù hợp bật kiếm tiền In-stream Ads trên Facebook.",
        "news_card": "2 đến 3 ý tóm tắt sắc bén để hiển thị trên ảnh News Card, kèm bài viết Facebook lôi cuốn (Hook mạnh, 3 gạch đầu dòng giá trị, câu hỏi tranh luận cuối bài).",
    }[fmt_clean]

    aff_hint = ""
    if affiliate_link and affiliate_link.get("promo_url"):
        aff_hint = (
            f"Có sẵn link Affiliate để đặt ở Bình luận đầu tiên (KHÔNG đặt trong bài chính): "
            f"{affiliate_link.get('title', '')} - {affiliate_link.get('promo_url', '')}"
        )

    prompt = f"""Bạn là chuyên gia sản xuất nội dung viral & kiếm tiền trên Facebook Fanpage tại Việt Nam.
Hãy chuyển chủ đề/tin tức sau thành gói nội dung hoàn chỉnh cho định dạng: {fmt_clean}.

Yêu cầu phân cảnh: {scene_guide}
Phong cách: {style_note or 'Tự nhiên, cuốn hút, dễ hiểu, kích thích khán giả tranh luận và để lại bình luận.'}
{aff_hint}

QUY TẮC BẮT BUỘC:
1. KHÔNG chèn bất kỳ URL/link web nào vào trong trường `caption` (để Facebook không bóp tương tác).
2. Đặt lời kêu gọi xem link nguồn/sản phẩm ở `first_comment`.
3. `visual_query` phải là 2-4 từ khoá tiếng Anh ngắn gọn để tìm ảnh/video stock (VD: "artificial intelligence futuristic", "stock market finance").
4. `ai_video_prompt` là mô tả cảnh quay điện ảnh tiếng Anh (1 câu) dùng khi nâng cấp bằng AI Video API.
5. Chỉ trả về DUY NHẤT một khối JSON hợp lệ theo đúng schema sau:
{{
  "title": "Tiêu đề giật tít ngắn gọn tối đa 65 ký tự",
  "badge": "NHÃN 2-3 TỪ IN HOA (vd: TIN NÓNG, AI & TECH, GÓC NHÌN)",
  "hook": "Câu mở đầu 3 giây giữ chân người xem",
  "caption": "Bài đăng Facebook hoàn chỉnh (có emoji vừa phải, xuống dòng thoáng, 3-4 hashtag cuối bài, KHÔNG có link)",
  "first_comment": "Nội dung bình luận đầu tiên tự động (kêu gọi tương tác / kèm link nguồn hoặc Affiliate)",
  "card_bullets": ["Ý tóm tắt ngắn 1", "Ý tóm tắt ngắn 2"],
  "scenes": [
    {{
      "narration": "Lời đọc tiếng Việt tự nhiên cho cảnh này (15-35 từ)",
      "overlay_text": "Chữ ngắn nổi bật trên màn hình (tối đa 10 từ)",
      "visual_query": "short english stock keyword",
      "ai_video_prompt": "Cinematic shot description in English"
    }}
  ]
}}

Chủ đề / Tin tức đầu vào:
{idea_or_topic[:2400]}
{f"Nguồn bài gốc: {source_name} ({source_url})" if source_url else ""}
"""

    raw = await _call_llm_text(prompt, temperature=0.75)
    parsed = _extract_json_block(raw)

    if parsed and parsed.get("title") and (parsed.get("caption") or parsed.get("scenes")):
        scenes = parsed.get("scenes") or []
        if not isinstance(scenes, list) or not scenes:
            scenes = [{
                "narration": str(parsed.get("hook") or parsed.get("title")),
                "overlay_text": str(parsed.get("title"))[:60],
                "visual_query": "breaking news technology studio",
                "ai_video_prompt": "Cinematic modern newsroom motion background",
            }]
        # Đảm bảo caption sạch link và first_comment có link Affiliate nếu có
        caption = re.sub(r"https?://\S+", "", str(parsed.get("caption") or "")).strip()
        fc = str(parsed.get("first_comment") or "").strip()
        if affiliate_link and affiliate_link.get("promo_url") and affiliate_link["promo_url"] not in fc:
            fc = (fc + "\n\n" if fc else "") + f"👉 Tham khảo sản phẩm / ưu đãi liên quan: {affiliate_link.get('title', '')}\n{affiliate_link['promo_url']}"
        elif source_url and source_url not in fc and not affiliate_link:
            fc = (fc + "\n" if fc else "👉 ") + f"Nguồn tin tham khảo ({source_name or 'Bài gốc'}): {source_url}"
        return {
            "used_ai": True,
            "title": str(parsed.get("title") or "").strip()[:90],
            "badge": str(parsed.get("badge") or badge_hint or "TIN NÓNG").strip().upper()[:24],
            "hook": str(parsed.get("hook") or "").strip()[:180],
            "caption": caption,
            "first_comment": fc,
            "card_bullets": [str(x).strip() for x in (parsed.get("card_bullets") or []) if str(x).strip()][:3],
            "scenes": [
                {
                    "narration": str(sc.get("narration") or "").strip(),
                    "overlay_text": str(sc.get("overlay_text") or "").strip()[:75],
                    "visual_query": str(sc.get("visual_query") or "modern news studio").strip()[:60],
                    "ai_video_prompt": str(sc.get("ai_video_prompt") or "").strip()[:240],
                }
                for sc in scenes if isinstance(sc, dict) and str(sc.get("narration") or "").strip()
            ],
        }

    # Fallback thông minh không cần API key
    cleaned = re.sub(r"https?://\S+", "", (idea_or_topic or "").strip())
    parts = [p.strip() for p in re.split(r"[\n.!?]+", cleaned) if len(p.strip()) > 8]
    title = (parts[0] if parts else cleaned)[:75] or "Tin nổi bật hôm nay"
    body_pts = parts[1:5] if len(parts) > 1 else [cleaned[:220]]
    hook = f"Bạn đã nghe tin mới nhất này chưa? {title}"

    scenes = [
        {
            "narration": hook,
            "overlay_text": title[:55],
            "visual_query": "breaking news studio dark",
            "ai_video_prompt": f"Cinematic news visual about {title}",
        }
    ]
    for pt in body_pts[:4]:
        scenes.append({
            "narration": pt[:190],
            "overlay_text": pt[:52],
            "visual_query": "technology business trend",
            "ai_video_prompt": f"Dynamic editorial footage illustrating {pt[:80]}",
        })
    scenes.append({
        "narration": "Bạn nghĩ sao về thông tin này? Hãy để lại bình luận phía dưới và theo dõi trang để cập nhật tin nóng mỗi ngày nhé!",
        "overlay_text": "Bình luận ý kiến của bạn bên dưới!",
        "visual_query": "social media engagement discussion",
        "ai_video_prompt": "Warm modern workspace social discussion scene",
    })

    bullets_md = "\n".join(f"• {p}" for p in body_pts[:4])
    caption = (
        f"🔥 {title}\n\n"
        f"{bullets_md}\n\n"
        "💬 Quan điểm của bạn thế nào về câu chuyện này? Comment bên dưới để cùng thảo luận nhé!\n"
        "👇 Chi tiết / link tham khảo mình để ngay ở bình luận đầu tiên.\n\n"
        "#TinNong #XuHuong #CapNhatMoiNhat"
    )
    fc = "💬 Bạn quan tâm chủ đề nào tiếp theo? Nhắn bên dưới để kênh cập nhật sớm nhất nhé!"
    if affiliate_link and affiliate_link.get("promo_url"):
        fc = f"👉 Deal & sản phẩm liên quan mình để ngay đây cho mọi người tiện xem:\n{affiliate_link.get('title', '')}\n{affiliate_link['promo_url']}"
    elif source_url:
        fc = f"👉 Đọc chi tiết bài gốc ({source_name or 'Nguồn tin'}): {source_url}"

    return {
        "used_ai": False,
        "title": title,
        "badge": (badge_hint or "TIN NÓNG").upper()[:24],
        "hook": hook,
        "caption": caption,
        "first_comment": fc,
        "card_bullets": [p[:90] for p in body_pts[:2]],
        "scenes": scenes,
    }


# ─────────────────────── 3. VOICEOVER (EDGE-TTS) & ASS SUBTITLES ───────────────────────

def _ass_time(sec: float) -> str:
    sec = max(0.0, float(sec))
    h = int(sec // 3600)
    m = int((sec % 3600) // 60)
    s = int(sec % 60)
    cs = int(round((sec - int(sec)) * 100))
    if cs >= 100:
        cs = 99
    return f"{h}:{m:02d}:{s:02d}.{cs:02d}"


def _ass_escape(text: str) -> str:
    t = (text or "").replace("\\", "\\\\").replace("{", "\\{").replace("}", "\\}")
    t = t.replace("\r\n", "\n").replace("\r", "\n").replace("\n", "\\N")
    return t


def _wrap_text_lines(text: str, max_chars: int = 28, max_lines: int = 3) -> str:
    words = (text or "").split()
    if not words:
        return ""
    lines: list[str] = []
    cur = ""
    idx = 0
    while idx < len(words):
        w = words[idx]
        cand = f"{cur} {w}".strip()
        if len(cand) <= max_chars or not cur:
            cur = cand
            idx += 1
        else:
            lines.append(cur)
            cur = ""
            if len(lines) >= max_lines - 1:
                break
    # Dòng cuối: gom các từ còn lại, cắt gọn theo ranh giới từ (không cắt đứt giữa chữ)
    rem_words = ([cur] if cur else []) + words[idx:]
    if rem_words and len(lines) < max_lines:
        last = ""
        truncated = False
        for rw in rem_words:
            cand = f"{last} {rw}".strip()
            if len(cand) <= max_chars + 2 or not last:
                last = cand
            else:
                truncated = True
                break
        if truncated:
            last = last.rstrip(".,;:!? ") + "..."
        lines.append(last)
    return "\\N".join(_ass_escape(ln) for ln in lines[:max_lines])


def _default_font_name() -> str:
    return "Arial" if os.name == "nt" else "DejaVu Sans"


def _probe_duration(ffmpeg_path: str, media_path: Path) -> float:
    ffprobe = _find_ffprobe()
    if ffprobe and media_path.exists():
        try:
            r = subprocess.run(
                [ffprobe, "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(media_path)],
                capture_output=True, text=True, timeout=15,
            )
            val = float((r.stdout or "").strip())
            if val > 0.2:
                return val
        except Exception:
            pass
    return 0.0


async def _synthesize_voice_and_subtitles(
    scenes: list[dict[str, Any]],
    voice: str,
    rate: str,
    work_dir: Path,
    fmt: str,
    title: str,
    badge: str,
    brand_name: str,
) -> tuple[Path, Path, list[float], float]:
    """Sinh giọng đọc tiếng Việt bằng Edge-TTS cho từng phân cảnh, ghép thành 1 file MP3 và tạo phụ đề ASS khớp từng câu."""
    ff = _find_ffmpeg()
    use_voice = voice if voice else "vi-VN-HoaiMyNeural"
    use_rate = rate if re.match(r"^[+-]\d+%$", rate or "") else "+8%"

    scene_audios: list[Path] = []
    scene_durations: list[float] = []
    cues: list[tuple[float, float, str]] = []
    cursor = 0.0

    has_tts = _has_edge_tts()
    edge_tts_mod = None
    if has_tts:
        import edge_tts as edge_tts_mod  # type: ignore

    for idx, sc in enumerate(scenes):
        narr = (sc.get("narration") or sc.get("overlay_text") or "").strip()
        if not narr:
            continue
        seg_mp3 = work_dir / f"seg_{idx}.mp3"
        word_events: list[tuple[float, float, str]] = []

        tts_ok = False
        if edge_tts_mod is not None:
            try:
                comm = edge_tts_mod.Communicate(narr, voice=use_voice, rate=use_rate)
                with open(seg_mp3, "wb") as f:
                    async for chunk in comm.stream():
                        ctype = chunk.get("type")
                        if ctype == "audio":
                            f.write(chunk["data"])
                        elif ctype in ("WordBoundary", "SentenceBoundary"):
                            st = float(chunk.get("offset", 0)) / 10_000_000.0
                            du = float(chunk.get("duration", 0)) / 10_000_000.0
                            tx = str(chunk.get("text") or "").strip()
                            if tx:
                                word_events.append((st, max(0.15, du), tx))
                if seg_mp3.exists() and seg_mp3.stat().st_size > 200:
                    tts_ok = True
            except Exception:
                tts_ok = False

        if not tts_ok and ff:
            # Fallback âm thanh im lặng theo độ dài chữ để video vẫn dựng thành công
            est = max(2.8, min(14.0, len(narr.split()) * 0.42))
            subprocess.run(
                [ff, "-y", "-f", "lavfi", "-i", "anullsrc=r=24000:cl=mono", "-t", f"{est:.2f}", "-q:a", "4", str(seg_mp3)],
                capture_output=True, timeout=20,
            )

        dur = _probe_duration(ff, seg_mp3) if seg_mp3.exists() else 0.0
        if dur <= 0.3:
            dur = max(2.8, len(narr.split()) * 0.42)

        # Tạo phụ đề nhóm từng cụm từ ngắn chuẩn Reels/Shorts
        max_words_per_cue = 6 if fmt == "reel_9x16" else 10
        if len(word_events) >= 2:
            buf_words: list[str] = []
            buf_start = word_events[0][0]
            buf_end = word_events[0][0] + word_events[0][1]
            for st, du, tx in word_events:
                if not buf_words:
                    buf_start = st
                buf_words.append(tx)
                buf_end = st + du
                if len(buf_words) >= max_words_per_cue or tx.endswith((".", "!", "?", ",")):
                    cues.append((cursor + buf_start, cursor + max(buf_end, buf_start + 0.35), " ".join(buf_words)))
                    buf_words = []
            if buf_words:
                cues.append((cursor + buf_start, cursor + max(buf_end, buf_start + 0.35), " ".join(buf_words)))
        else:
            words = narr.split()
            chunks = [" ".join(words[i : i + max_words_per_cue]) for i in range(0, len(words), max_words_per_cue)]
            step = dur / max(1, len(chunks))
            for ci, ch in enumerate(chunks):
                cues.append((cursor + ci * step, cursor + (ci + 1) * step, ch))

        scene_audios.append(seg_mp3)
        scene_durations.append(dur)
        cursor += dur

    # Ghép các đoạn MP3 thành voice.mp3 duy nhất
    merged_audio = work_dir / "voice.mp3"
    if len(scene_audios) == 1:
        shutil.copy2(scene_audios[0], merged_audio)
    elif len(scene_audios) > 1 and ff:
        lst = work_dir / "audio_list.txt"
        lst.write_text("\n".join(f"file '{p.name}'" for p in scene_audios), encoding="utf-8")
        subprocess.run(
            [ff, "-y", "-f", "concat", "-safe", "0", "-i", lst.name, "-c:a", "libmp3lame", "-q:a", "3", merged_audio.name],
            cwd=str(work_dir), capture_output=True, timeout=60,
        )

    total_dur = _probe_duration(ff, merged_audio) or max(3.0, cursor)
    if not scene_durations:
        scene_durations = [total_dur]

    # Tạo file ASS gồm: (1) Badge & Tiêu đề tin tức phía trên, (2) Brand watermark, (3) Phụ đề nổi bật phía dưới
    is_vert = fmt == "reel_9x16"
    res_x, res_y = (1080, 1920) if is_vert else (1920, 1080)
    font = _default_font_name()
    ass_path = work_dir / "subtitles.ass"

    sub_font_size = 56 if is_vert else 50
    sub_margin_v = 340 if is_vert else 75
    head_font_size = 46 if is_vert else 44
    head_margin_v = 165 if is_vert else 48
    badge_font_size = 34 if is_vert else 30
    badge_margin_v = 95 if is_vert else 12
    brand_margin_v = 95 if is_vert else 22

    header_ass = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {res_x}
PlayResY: {res_y}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Sub,{font},{sub_font_size},&H0000FFFF,&H00FFFFFF,&H00000000,&H99000000,-1,0,0,0,100,100,0,0,1,4.5,2,2,65,65,{sub_margin_v},1
Style: Headline,{font},{head_font_size},&H00FFFFFF,&H00FFFFFF,&H00101010,&HAA0A0E1A,-1,0,0,0,100,100,0,0,3,14,0,8,55,55,{head_margin_v},1
Style: Badge,{font},{badge_font_size},&H00FFFFFF,&H00FFFFFF,&H002222EE,&HFF1D2EE0,-1,0,0,0,100,100,2,0,3,10,0,8,55,55,{badge_margin_v},1
Style: Brand,{font},26,&H55FFFFFF,&H00FFFFFF,&H88000000,&H00000000,-1,0,0,0,100,100,1,0,1,2,0,3,40,40,{brand_margin_v},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
"""
    ev_lines: list[str] = []
    t_end = _ass_time(total_dur + 0.3)
    if badge:
        ev_lines.append(f"Dialogue: 2,0:00:00.00,{t_end},Badge,,0,0,0,,  {_ass_escape(badge.upper())}  ")
    if title:
        wrapped_title = _wrap_text_lines(title, max_chars=30 if is_vert else 48, max_lines=3)
        ev_lines.append(f"Dialogue: 2,0:00:00.00,{t_end},Headline,,0,0,0,,{wrapped_title}")
    if brand_name:
        ev_lines.append(f"Dialogue: 1,0:00:00.00,{t_end},Brand,,0,0,0,,{_ass_escape(brand_name)}")

    for st, en, txt in cues:
        clean_cue = _wrap_text_lines(txt, max_chars=24 if is_vert else 46, max_lines=2)
        ev_lines.append(f"Dialogue: 3,{_ass_time(st)},{_ass_time(en)},Sub,,0,0,0,,{clean_cue}")

    ass_path.write_text(header_ass + "\n".join(ev_lines) + "\n", encoding="utf-8")
    return merged_audio, ass_path, scene_durations, total_dur


# ─────────────────────── 4. VISUAL SOURCING (HYBRID: STOCK / ARTICLE / AI VIDEO) ───────────────────────

async def _download_file(url: str, dest: Path, timeout: int = 25) -> bool:
    if not url or not url.startswith("http"):
        return False
    try:
        async with httpx.AsyncClient(
            timeout=timeout,
            follow_redirects=True,
            headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36"},
        ) as c:
            r = await c.get(url)
            if r.status_code == 200 and r.content and len(r.content) > 1500:
                dest.write_bytes(r.content)
                return True
    except Exception:
        return False
    return False


async def _fetch_pexels_media(query: str, api_key: str, is_vert: bool, dest_dir: Path, idx: int) -> Path | None:
    if not api_key or not query:
        return None
    orient = "portrait" if is_vert else "landscape"
    try:
        async with httpx.AsyncClient(timeout=18, headers={"Authorization": api_key}) as c:
            # Ưu tiên tìm video HD từ Pexels trước cho chuyển động mượt
            r = await c.get(
                "https://api.pexels.com/videos/search",
                params={"query": query, "orientation": orient, "per_page": 3, "size": "medium"},
            )
            if r.status_code == 200:
                vids = r.json().get("videos") or []
                for v in vids:
                    files = v.get("video_files") or []
                    picked = next((f for f in files if f.get("file_type") == "video/mp4" and int(f.get("width") or 0) >= 720), None)
                    if not picked and files:
                        picked = files[0]
                    if picked and picked.get("link"):
                        out = dest_dir / f"pexels_{idx}.mp4"
                        if await _download_file(picked["link"], out, timeout=40):
                            return out
            # Fallback ảnh HD từ Pexels
            rp = await c.get(
                "https://api.pexels.com/v1/search",
                params={"query": query, "orientation": orient, "per_page": 3},
            )
            if rp.status_code == 200:
                photos = rp.json().get("photos") or []
                if photos:
                    src = (photos[0].get("src") or {}).get("large2x") or (photos[0].get("src") or {}).get("large")
                    if src:
                        out = dest_dir / f"pexels_{idx}.jpg"
                        if await _download_file(src, out, timeout=25):
                            return out
    except Exception:
        return None
    return None


async def _try_ai_video_api(prompt: str, is_vert: bool, cfg: dict[str, Any], dest: Path) -> Path | None:
    """Gọi AI Video API mở rộng (Custom Webhook / Kling / Veo) khi bật chế độ Hybrid AI Video."""
    provider = str(cfg.get("ai_video_provider") or "none").strip().lower()
    api_key = str(cfg.get("ai_video_api_key") or "").strip()
    endpoint = str(cfg.get("ai_video_endpoint") or "").strip()
    if provider == "none" or not prompt:
        return None

    try:
        if provider == "custom_webhook" and endpoint.startswith("http"):
            headers = {"Content-Type": "application/json"}
            if api_key:
                headers["Authorization"] = f"Bearer {api_key}"
            async with httpx.AsyncClient(timeout=90) as c:
                r = await c.post(
                    endpoint,
                    headers=headers,
                    json={
                        "prompt": prompt,
                        "aspect_ratio": "9:16" if is_vert else "16:9",
                        "duration": 5,
                    },
                )
                if r.status_code == 200:
                    ct = r.headers.get("content-type", "")
                    if "video" in ct or "octet-stream" in ct:
                        dest.write_bytes(r.content)
                        return dest
                    j = r.json() if r.content else {}
                    vurl = j.get("video_url") or j.get("url") or (j.get("data") or {}).get("url")
                    if vurl and await _download_file(str(vurl), dest, timeout=60):
                        return dest
    except Exception:
        return None
    return None


def _make_gradient_bg(ff: str, out_path: Path, width: int, height: int, palette_idx: int = 0) -> Path:
    """Tạo ảnh nền studio sắc nét hoàn toàn bằng FFmpeg (không cần mạng hay ảnh ngoài)."""
    palettes = [
        ("0x0B1221", "0x1E3A8A"),
        ("0x111827", "0x4C1D95"),
        ("0x0F172A", "0x991B1B"),
        ("0x06202B", "0x0F766E"),
        ("0x18181B", "0x9A3412"),
    ]
    c1, c2 = palettes[palette_idx % len(palettes)]
    # Nền màu tối + khung ánh sáng nhẹ tạo chiều sâu
    vf = (
        f"drawbox=x=0:y=0:w={width}:h={int(height*0.36)}:color={c2}@0.42:t=fill,"
        f"drawbox=x=0:y={int(height*0.68)}:w={width}:h={int(height*0.32)}:color=black@0.48:t=fill"
    )
    subprocess.run(
        [ff, "-y", "-f", "lavfi", "-i", f"color=c={c1}:s={width}x{height}:d=1", "-vf", vf, "-frames:v", "1", out_path.name],
        cwd=str(out_path.parent), capture_output=True, timeout=20,
    )
    return out_path


# ─────────────────────── 5. FFMPEG RENDERER (REEL 9:16, VIDEO 16:9, NEWS CARD) ───────────────────────

def _render_video_ffmpeg(
    ff: str,
    work_dir: Path,
    scene_assets: list[Path],
    scene_durations: list[float],
    audio_path: Path,
    ass_path: Path,
    out_mp4: Path,
    out_thumb: Path,
    fmt: str,
) -> tuple[bool, str]:
    is_vert = fmt == "reel_9x16"
    W, H = (1080, 1920) if is_vert else (1920, 1080)
    fps = 30
    seg_clips: list[Path] = []

    for idx, dur in enumerate(scene_durations):
        d = max(2.0, float(dur))
        asset = scene_assets[idx % len(scene_assets)] if scene_assets else _make_gradient_bg(ff, work_dir / f"bg_{idx}.png", W, H, idx)
        clip_out = work_dir / f"clip_{idx}.mp4"
        is_video = asset.suffix.lower() in (".mp4", ".mov", ".webm", ".mkv")

        if is_video:
            vf = (
                f"scale={W}:{H}:force_original_aspect_ratio=increase,"
                f"crop={W}:{H},fps={fps},format=yuv420p,"
                f"drawbox=x=0:y=0:w={W}:h={int(H*0.24)}:color=black@0.45:t=fill,"
                f"drawbox=x=0:y={int(H*0.72)}:w={W}:h={int(H*0.28)}:color=black@0.52:t=fill"
            )
            cmd = [
                ff, "-y", "-stream_loop", "-1", "-i", asset.name,
                "-t", f"{d:.2f}", "-an", "-vf", vf,
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p",
                clip_out.name,
            ]
        else:
            # Hiệu ứng Ken Burns (zoom nhẹ mượt mà trên ảnh tĩnh) + dải tối đầu/đuôi giúp chữ nổi bật
            frames = max(30, int(round(d * fps)))
            zoom_expr = "min(zoom+0.0009,1.15)" if idx % 2 == 0 else "if(eq(on,1),1.14,max(zoom-0.0009,1.0))"
            vf = (
                f"scale={W*2}:{H*2}:force_original_aspect_ratio=increase,"
                f"crop={W*2}:{H*2},"
                f"zoompan=z='{zoom_expr}':d={frames}:x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':s={W}x{H}:fps={fps},"
                f"drawbox=x=0:y=0:w={W}:h={int(H*0.24)}:color=black@0.52:t=fill,"
                f"drawbox=x=0:y={int(H*0.70)}:w={W}:h={int(H*0.30)}:color=black@0.58:t=fill,"
                f"format=yuv420p"
            )
            cmd = [
                ff, "-y", "-loop", "1", "-i", asset.name,
                "-t", f"{d:.2f}", "-an", "-vf", vf,
                "-c:v", "libx264", "-preset", "veryfast", "-crf", "24", "-pix_fmt", "yuv420p",
                clip_out.name,
            ]

        r = subprocess.run(cmd, cwd=str(work_dir), capture_output=True, text=True, timeout=180)
        if r.returncode != 0 or not clip_out.exists():
            return False, f"FFmpeg clip {idx} lỗi: {(r.stderr or '')[-300:]}"
        seg_clips.append(clip_out)

    # Nối tất cả các cảnh lại thành 1 video thô
    raw_video = work_dir / "concat.mp4"
    if len(seg_clips) == 1:
        shutil.copy2(seg_clips[0], raw_video)
    else:
        clist = work_dir / "clips.txt"
        clist.write_text("\n".join(f"file '{c.name}'" for c in seg_clips), encoding="utf-8")
        rc = subprocess.run(
            [ff, "-y", "-f", "concat", "-safe", "0", "-i", clist.name, "-c", "copy", raw_video.name],
            cwd=str(work_dir), capture_output=True, text=True, timeout=90,
        )
        if rc.returncode != 0:
            return False, f"FFmpeg concat lỗi: {(rc.stderr or '')[-300:]}"

    # Ghi đè phụ đề ASS (tiêu đề + badge + phụ đề chạy theo giọng đọc) + ghép giọng đọc MP3
    final_local = work_dir / "final.mp4"
    cmd_final = [
        ff, "-y",
        "-i", raw_video.name,
        "-i", audio_path.name,
        "-vf", f"ass={ass_path.name}",
        "-map", "0:v:0", "-map", "1:a:0",
        "-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p",
        "-c:a", "aac", "-b:a", "128k",
        "-shortest", "-movflags", "+faststart",
        final_local.name,
    ]
    rf = subprocess.run(cmd_final, cwd=str(work_dir), capture_output=True, text=True, timeout=240)
    if rf.returncode != 0 or not final_local.exists():
        # Fallback không burn ass nếu hệ thống thiếu fontconfig
        cmd_fb = [
            ff, "-y", "-i", raw_video.name, "-i", audio_path.name,
            "-map", "0:v:0", "-map", "1:a:0",
            "-c:v", "copy", "-c:a", "aac", "-b:a", "128k",
            "-shortest", "-movflags", "+faststart", final_local.name,
        ]
        rf2 = subprocess.run(cmd_fb, cwd=str(work_dir), capture_output=True, text=True, timeout=120)
        if rf2.returncode != 0 or not final_local.exists():
            return False, f"FFmpeg render cuối lỗi: {(rf.stderr or '')[-300:]}"

    shutil.copy2(final_local, out_mp4)
    # Xuất ảnh thumbnail xem trước
    subprocess.run(
        [ff, "-y", "-ss", "0.8", "-i", final_local.name, "-frames:v", "1", "-q:v", "3", "thumb.jpg"],
        cwd=str(work_dir), capture_output=True, timeout=20,
    )
    if (work_dir / "thumb.jpg").exists():
        shutil.copy2(work_dir / "thumb.jpg", out_thumb)
    return True, ""


def _render_news_card_ffmpeg(
    ff: str,
    work_dir: Path,
    bg_asset: Path | None,
    title: str,
    badge: str,
    bullets: list[str],
    brand_name: str,
    out_png: Path,
) -> tuple[bool, str]:
    """Tạo ảnh News Card Facebook 4:5 (1080x1350) sắc nét bằng FFmpeg + ASS typography."""
    W, H = 1080, 1350
    bg = bg_asset if (bg_asset and bg_asset.exists()) else _make_gradient_bg(ff, work_dir / "card_bg.png", W, H, 0)
    font = _default_font_name()
    ass_path = work_dir / "card.ass"

    wrapped_title = _wrap_text_lines(title, max_chars=28, max_lines=4)
    sub_line = ""
    if bullets:
        sub_line = _wrap_text_lines(" • ".join(bullets[:2]), max_chars=40, max_lines=2)

    ass_content = f"""[Script Info]
ScriptType: v4.00+
PlayResX: {W}
PlayResY: {H}
WrapStyle: 2
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Badge,{font},34,&H00FFFFFF,&H00FFFFFF,&H001D2EE0,&HFF1D2EE0,-1,0,0,0,100,100,2,0,3,12,0,7,65,65,70,1
Style: Headline,{font},54,&H00FFFFFF,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,0,0,1,3,3,1,65,65,245,1
Style: Sub,{font},34,&H00E5E7EB,&H00FFFFFF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,1,1,65,65,120,1
Style: Brand,{font},28,&H0038BDF8,&H00FFFFFF,&H00000000,&H00000000,-1,0,0,0,100,100,2,0,1,2,0,1,65,65,45,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 2,0:00:00.00,0:00:02.00,Badge,,0,0,0,,  {_ass_escape((badge or 'TIN NÓNG').upper())}  
Dialogue: 3,0:00:00.00,0:00:02.00,Headline,,0,0,0,,{wrapped_title}
"""
    if sub_line:
        ass_content += f"Dialogue: 3,0:00:00.00,0:00:02.00,Sub,,0,0,0,,{sub_line}\n"
    if brand_name:
        ass_content += f"Dialogue: 2,0:00:00.00,0:00:02.00,Brand,,0,0,0,,{_ass_escape(brand_name.upper())}  •  THEO DÕI ĐỂ CẬP NHẬT TIN MỚI\n"

    ass_path.write_text(ass_content, encoding="utf-8")

    # Dựng nền ảnh + lớp phủ tối nửa dưới (vignette) + vạch nhấn màu đỏ/xanh + chữ ASS
    vf = (
        f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H},"
        f"drawbox=x=0:y=0:w={W}:h=200:color=black@0.42:t=fill,"
        f"drawbox=x=0:y={int(H*0.50)}:w={W}:h={int(H*0.50)}:color=0x090D16@0.82:t=fill,"
        f"drawbox=x=65:y={int(H*0.52)}:w=120:h=8:color=0xEF4444:t=fill,"
        f"ass={ass_path.name}"
    )
    local_out = work_dir / "card.png"
    r = subprocess.run(
        [ff, "-y", "-i", bg.name, "-vf", vf, "-frames:v", "1", local_out.name],
        cwd=str(work_dir), capture_output=True, text=True, timeout=45,
    )
    if r.returncode != 0 or not local_out.exists():
        # Fallback không ass
        vf2 = f"scale={W}:{H}:force_original_aspect_ratio=increase,crop={W}:{H}"
        r2 = subprocess.run(
            [ff, "-y", "-i", bg.name, "-vf", vf2, "-frames:v", "1", local_out.name],
            cwd=str(work_dir), capture_output=True, text=True, timeout=30,
        )
        if r2.returncode != 0 or not local_out.exists():
            return False, f"FFmpeg News Card lỗi: {(r.stderr or '')[-300:]}"

    shutil.copy2(local_out, out_png)
    return True, ""


# ─────────────────────── 6. JOB MANAGEMENT & PIPELINE EXECUTION ───────────────────────

def _update_job(job_id: str, **fields: Any) -> None:
    if not fields:
        return
    fields["updated_at"] = int(time.time())
    cols = ", ".join(f"{k} = ?" for k in fields)
    vals = list(fields.values()) + [job_id]
    with _LOCK:
        conn = _db()
        try:
            conn.execute(f"UPDATE content_jobs SET {cols} WHERE id = ?", vals)
            conn.commit()
        finally:
            conn.close()


def get_job(job_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _db()
        try:
            row = conn.execute("SELECT * FROM content_jobs WHERE id = ?", (job_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            try:
                d["script"] = json.loads(d.get("script_json") or "{}")
            except Exception:
                d["script"] = {}
            return d
        finally:
            conn.close()


def list_jobs(limit: int = 40) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                "SELECT * FROM content_jobs ORDER BY created_at DESC LIMIT ?",
                (max(1, min(int(limit or 40), 150)),),
            ).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                try:
                    d["script"] = json.loads(d.get("script_json") or "{}")
                except Exception:
                    d["script"] = {}
                out.append(d)
            return out
        finally:
            conn.close()


def delete_job(job_id: str) -> bool:
    job = get_job(job_id)
    if not job:
        return False
    for k in ("media_file", "thumb_file", "audio_file"):
        fn = job.get(k)
        if fn:
            p = MEDIA_DIR / Path(fn).name
            if p.exists():
                try:
                    p.unlink()
                except Exception:
                    pass
    with _LOCK:
        conn = _db()
        try:
            cur = conn.execute("DELETE FROM content_jobs WHERE id = ?", (job_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def create_job_record(
    *,
    source_type: str = "idea",
    source_ref: str = "",
    fmt: str = "reel_9x16",
    video_mode: str = "ffmpeg_fast",
    voice: str = "vi-VN-HoaiMyNeural",
    page_id: str = "",
    brand_name: str = "",
    title: str = "",
) -> dict[str, Any]:
    jid = secrets.token_hex(6)
    now = int(time.time())
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO content_jobs
                (id, source_type, source_ref, format, video_mode, voice, page_id, brand_name, status, progress, step_label, title, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'queued', 5, 'Đã nhận yêu cầu...', ?, ?, ?)
                """,
                (jid, source_type, source_ref[:500], fmt, video_mode, voice, page_id, brand_name[:80], title[:120], now, now),
            )
            conn.commit()
        finally:
            conn.close()
    return get_job(jid) or {"id": jid}


async def run_content_pipeline(
    job_id: str,
    *,
    idea: str = "",
    news_id: str = "",
    fmt: str = "reel_9x16",
    video_mode: str = "ffmpeg_fast",
    voice: str = "vi-VN-HoaiMyNeural",
    voice_rate: str = "+8%",
    page_id: str = "",
    brand_name: str = "",
    auto_publish: bool = False,
    affiliate_link_id: str = "",
    auto_affiliate: bool = True,
    custom_image_bytes: bytes | None = None,
) -> dict[str, Any]:
    """Chạy toàn bộ pipeline: Lấy tin/ý tưởng → AI viết kịch bản → TTS/Phụ đề → Dựng Video/Card → (tuỳ chọn) Đăng Fanpage."""
    if job_id in _RUNNING_JOBS:
        return {"ok": False, "error": "Job đang chạy."}
    _RUNNING_JOBS.add(job_id)
    cfg = get_autopilot_config(mask_secrets=False)
    use_brand = (brand_name or cfg.get("brand_name") or "FuxRead News").strip()
    use_page = (page_id or cfg.get("page_id") or "").strip()
    use_fmt = fmt if fmt in ("reel_9x16", "news_card", "video_16x9") else "reel_9x16"
    use_mode = video_mode if video_mode in ("ffmpeg_fast", "hybrid_ai_video") else "ffmpeg_fast"

    try:
        _ensure_dirs()
        ff = _find_ffmpeg()
        if not ff:
            _update_job(job_id, status="error", progress=0, step_label="Thiếu FFmpeg", error="Không tìm thấy FFmpeg trên hệ thống.")
            return {"ok": False, "error": "Không tìm thấy FFmpeg trên hệ thống."}

        source_url = ""
        source_name = ""
        article_img = ""
        badge_hint = "TIN NÓNG"
        topic_text = (idea or "").strip()

        if news_id:
            nitem = get_news_item(news_id)
            if not nitem:
                _update_job(job_id, status="error", error="Không tìm thấy bài tin tức đã chọn.")
                return {"ok": False, "error": "Không tìm thấy bài tin tức."}
            source_url = nitem.get("url", "")
            source_name = nitem.get("source", "")
            article_img = nitem.get("image_url", "")
            badge_hint = (NEWS_PRESETS.get(nitem.get("niche", "")) or {}).get("badge", "TIN NÓNG")
            topic_text = f"{nitem['title']}\n\n{nitem.get('summary', '')}"
            if not article_img and source_url:
                og_img, og_desc = await _fetch_og_image_and_snippet(source_url)
                if og_img:
                    article_img = og_img
                if og_desc and len(og_desc) > len(nitem.get("summary", "")):
                    topic_text = f"{nitem['title']}\n\n{og_desc}"

        if not topic_text:
            _update_job(job_id, status="error", error="Cần nhập ý tưởng hoặc chọn 1 tin tức.")
            return {"ok": False, "error": "Thiếu ý tưởng / nội dung đầu vào."}

        # Bước 1: AI viết kịch bản & chọn link Affiliate
        _update_job(job_id, status="scripting", progress=18, step_label="AI đang viết kịch bản & caption chuẩn tương tác...")
        aff_link = None
        if affiliate_link_id or auto_affiliate:
            aff_link = _pick_affiliate_for_topic(topic_text, explicit_link_id=affiliate_link_id)

        pkg = await generate_script_package(
            idea_or_topic=topic_text,
            fmt=use_fmt,
            source_url=source_url,
            source_name=source_name,
            badge_hint=badge_hint,
            style_note=cfg.get("style_note", ""),
            affiliate_link=aff_link,
        )
        _update_job(
            job_id,
            title=pkg["title"],
            badge=pkg["badge"],
            hook=pkg["hook"],
            caption=pkg["caption"],
            first_comment=pkg["first_comment"],
            script_json=json.dumps(pkg, ensure_ascii=False),
            progress=35,
            step_label="Đã xong kịch bản — đang chuẩn bị hình ảnh & âm thanh...",
        )

        with tempfile.TemporaryDirectory(prefix=f"fux_job_{job_id}_") as tmp_s:
            work_dir = Path(tmp_s)
            is_vert = use_fmt == "reel_9x16"

            # Tải ảnh gốc / ảnh người dùng tải lên
            base_imgs: list[Path] = []
            if custom_image_bytes:
                up_p = work_dir / "custom_bg.jpg"
                up_p.write_bytes(custom_image_bytes)
                base_imgs.append(up_p)
            elif article_img:
                art_p = work_dir / "article_bg.jpg"
                if await _download_file(article_img, art_p):
                    base_imgs.append(art_p)

            if use_fmt == "news_card":
                _update_job(job_id, status="rendering", progress=68, step_label="Đang thiết kế ảnh News Card chuẩn Facebook 4:5...")
                if not base_imgs and cfg.get("pexels_api_key"):
                    q = (pkg["scenes"][0].get("visual_query") if pkg.get("scenes") else "breaking news") or "news"
                    px = await _fetch_pexels_media(q, cfg["pexels_api_key"], True, work_dir, 0)
                    if px and px.suffix.lower() in (".jpg", ".png", ".jpeg", ".webp"):
                        base_imgs.append(px)

                out_name = f"card_{job_id}.png"
                out_png = MEDIA_DIR / out_name
                ok, rerr = await asyncio.to_thread(
                    _render_news_card_ffmpeg,
                    ff, work_dir, base_imgs[0] if base_imgs else None,
                    pkg["title"], pkg["badge"], pkg.get("card_bullets") or [],
                    use_brand, out_png,
                )
                if not ok:
                    _update_job(job_id, status="error", error=rerr, step_label="Render News Card lỗi")
                    return {"ok": False, "error": rerr}
                _update_job(
                    job_id,
                    status="ready",
                    progress=92 if auto_publish else 100,
                    step_label="Đã tạo xong News Card!" if not auto_publish else "Đã tạo News Card — đang đăng Fanpage...",
                    media_file=out_name,
                    thumb_file=out_name,
                )
            else:
                # Dựng Video Reels 9:16 hoặc Video ngang 16:9
                _update_job(job_id, status="tts", progress=45, step_label="Đang tạo giọng đọc AI tiếng Việt & phụ đề tự động...")
                scenes = pkg.get("scenes") or []
                audio_path, ass_path, scene_durs, total_dur = await _synthesize_voice_and_subtitles(
                    scenes, voice or cfg.get("voice", "vi-VN-HoaiMyNeural"),
                    voice_rate or cfg.get("voice_rate", "+8%"),
                    work_dir, use_fmt, pkg["title"], pkg["badge"], use_brand,
                )

                _update_job(job_id, status="visuals", progress=62, step_label="Đang thu thập cảnh quay & hình ảnh cho từng phân cảnh...")
                scene_assets: list[Path] = []
                W, H = (1080, 1920) if is_vert else (1920, 1080)
                pexels_key = cfg.get("pexels_api_key", "")

                for si, sc in enumerate(scenes):
                    picked: Path | None = None
                    # Nếu chọn chế độ Hybrid AI Video -> thử gọi AI Video API cho tối đa 2 cảnh đầu (hook)
                    if use_mode == "hybrid_ai_video" and si < 2:
                        ai_clip = await _try_ai_video_api(sc.get("ai_video_prompt", ""), is_vert, cfg, work_dir / f"aivid_{si}.mp4")
                        if ai_clip:
                            picked = ai_clip
                    if not picked and pexels_key:
                        picked = await _fetch_pexels_media(sc.get("visual_query", ""), pexels_key, is_vert, work_dir, si)
                    if not picked and base_imgs and si == 0:
                        picked = base_imgs[0]
                    if not picked and base_imgs and si % 2 == 0:
                        picked = base_imgs[si % len(base_imgs)]
                    if not picked:
                        picked = _make_gradient_bg(ff, work_dir / f"studio_bg_{si}.png", W, H, si)
                    scene_assets.append(picked)

                _update_job(job_id, status="rendering", progress=76, step_label=f"Đang dựng video {'Reels 9:16' if is_vert else '16:9'} bằng FFmpeg...")
                out_mp4_name = f"vid_{job_id}.mp4"
                out_thumb_name = f"thumb_{job_id}.jpg"
                out_audio_name = f"voice_{job_id}.mp3"
                shutil.copy2(audio_path, MEDIA_DIR / out_audio_name)

                ok, rerr = await asyncio.to_thread(
                    _render_video_ffmpeg,
                    ff, work_dir, scene_assets, scene_durs,
                    audio_path, ass_path,
                    MEDIA_DIR / out_mp4_name, MEDIA_DIR / out_thumb_name,
                    use_fmt,
                )
                if not ok:
                    _update_job(job_id, status="error", error=rerr, step_label="FFmpeg render video lỗi")
                    return {"ok": False, "error": rerr}

                _update_job(
                    job_id,
                    status="ready",
                    progress=92 if auto_publish else 100,
                    step_label="Video đã sẵn sàng!" if not auto_publish else "Đã dựng xong video — đang đăng lên Fanpage...",
                    media_file=out_mp4_name,
                    thumb_file=out_thumb_name if (MEDIA_DIR / out_thumb_name).exists() else "",
                    audio_file=out_audio_name,
                    duration_sec=round(total_dur, 1),
                )

        if news_id:
            with _LOCK:
                conn = _db()
                try:
                    conn.execute("UPDATE news_items SET used = 1, job_id = ? WHERE id = ?", (job_id, news_id))
                    conn.commit()
                finally:
                    conn.close()

        add_log("create_content", "ok", f"Tạo xong {use_fmt}: {pkg['title']}", job_id=job_id)

        if auto_publish:
            # Đăng tự động lên các nền tảng đang cấu hình trong Auto-Pilot
            targets = cfg.get("target_platforms") or ["facebook"]
            if len(targets) > 1 or (len(targets) == 1 and targets[0] != "facebook"):
                pub = await publish_job_multi(job_id, platforms=targets, page_id=use_page)
            else:
                pub = await publish_job_to_facebook(job_id, page_id=use_page)
            if not pub.get("ok"):
                return {"ok": False, "job": get_job(job_id), "error": pub.get("error", "Đăng đa nền tảng thất bại"), "publish": pub}
            return {"ok": True, "job": get_job(job_id), "publish": pub}

        return {"ok": True, "job": get_job(job_id)}
    except Exception as e:
        err_msg = f"{type(e).__name__}: {e}"
        _update_job(job_id, status="error", error=err_msg, step_label="Gặp lỗi khi xử lý")
        add_log("create_content", "error", err_msg, job_id=job_id)
        return {"ok": False, "error": err_msg}
    finally:
        _RUNNING_JOBS.discard(job_id)


async def publish_job_to_facebook(
    job_id: str,
    page_id: str = "",
    caption_override: str = "",
    first_comment_override: str = "",
    publish_as_reel: bool | None = None,
    publish_channel: str = "",
    browser_page_asset_id: str = "",
) -> dict[str, Any]:
    """Đăng sản phẩm của Job (Reel 9:16 / Video 16:9 / News Card PNG) lên Fanpage qua Graph API HOẶC Trình duyệt thực chiến."""
    job = get_job(job_id)
    if not job:
        return {"ok": False, "error": "Không tìm thấy job."}
    mfile = job.get("media_file") or ""
    mpath = MEDIA_DIR / Path(mfile).name if mfile else None
    if not mpath or not mpath.exists():
        return {"ok": False, "error": "File media của job chưa sẵn sàng hoặc đã bị xoá."}

    cfg = get_autopilot_config(mask_secrets=False)
    channel = (publish_channel or cfg.get("publish_channel") or "browser_assisted").strip().lower()
    if channel not in ("graph_api", "browser_assisted", "browser_auto"):
        channel = "browser_assisted"
    pid = (page_id or job.get("page_id") or cfg.get("page_id") or "").strip()
    asset_id = (browser_page_asset_id or cfg.get("browser_page_asset_id") or pid or "").strip()
    caption = (caption_override if caption_override else job.get("caption", "")).strip()
    first_cmt = (first_comment_override if first_comment_override != "" else job.get("first_comment", "")).strip()
    fmt = job.get("format", "reel_9x16")

    # Nhánh 1: Chế độ Trình duyệt Thực Chiến (Meta Business Suite — không cần duyệt Meta App Review)
    if channel in ("browser_assisted", "browser_auto"):
        auto_click = channel == "browser_auto"
        _update_job(
            job_id,
            status="publishing",
            progress=95,
            step_label="Đang mở Meta Business Suite & tải media lên..." if not auto_click else "Đang tự động đăng lên Meta Business Suite...",
        )
        res = await fbb.publish_via_browser(
            media_path=mpath,
            fmt=fmt,
            title=job.get("title", ""),
            caption=caption,
            first_comment=first_cmt,
            page_asset_id=asset_id,
            auto_click_publish=auto_click,
            proof_dir=MEDIA_DIR,
            job_id=job_id,
        )
        if not res.get("ok"):
            _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng qua trình duyệt chưa hoàn tất")
            add_log("publish_browser", "error", f"{res.get('error')}", job_id=job_id)
            return res

        if auto_click:
            _update_job(
                job_id,
                status="published",
                progress=100,
                step_label="Đã đăng công khai qua Meta Business Suite!",
                fb_url=res.get("url", ""),
                caption=caption,
                first_comment=first_cmt,
                error="",
            )
            cs.record_upload(
                "facebook",
                f"browser_{job_id}",
                (job.get("title") or caption[:100]),
                f"{fmt}_browser",
                "public",
                "published",
                res.get("url", ""),
                mpath.name,
            )
            add_log("publish_browser", "ok", f"Đã tự đăng {fmt} công khai qua Meta Business Suite.", job_id=job_id)
        else:
            _update_job(
                job_id,
                status="ready",
                progress=100,
                step_label="Đã mở sẵn trên Chrome (Meta Business Suite) — chỉ cần bấm Đăng!",
                caption=caption,
                first_comment=first_cmt,
                error="",
            )
            add_log("publish_browser", "ok", f"Đã nạp sẵn {fmt} lên Meta Business Suite chờ bấm Đăng.", job_id=job_id)
        return res

    # Nhánh 2: Meta Graph API v25.0 (cần Facebook App Live)
    if fmt == "news_card":
        ptype = "photo"
    elif fmt == "reel_9x16":
        ptype = "reel" if (publish_as_reel is not False) else "video"
    else:
        ptype = "reel" if publish_as_reel is True else "video"

    _update_job(job_id, status="publishing", progress=95, step_label=f"Đang đăng ({ptype.upper()}) lên Facebook Fanpage...")
    mbytes = mpath.read_bytes()
    res = await cs.facebook_publish_post(
        page_id=pid,
        message=caption,
        post_type=ptype,
        first_comment=first_cmt,
        media_bytes=mbytes,
        media_filename=mpath.name,
        video_title=job.get("title", ""),
    )
    if not res.get("ok"):
        _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng Fanpage lỗi (đã giữ bản nháp)")
        add_log("publish_fb", "error", f"Đăng thất bại: {res.get('error')}", job_id=job_id)
        return res

    _update_job(
        job_id,
        status="published",
        progress=100,
        step_label="Đã đăng lên Facebook Fanpage!",
        fb_post_id=res.get("post_id", ""),
        fb_url=res.get("url", ""),
        caption=caption,
        first_comment=first_cmt,
        error="",
    )
    add_log("publish_fb", "ok", f"Đã đăng {ptype.upper()} lên {res.get('page_name', 'Fanpage')}: {res.get('url', '')}", job_id=job_id)
    return res


async def publish_job_to_youtube(
    job_id: str,
    channel: str = "",
    title_override: str = "",
    description_override: str = "",
    privacy: str = "",
) -> dict[str, Any]:
    """Đăng Video (Shorts 9:16 hoặc Video 16:9) của Job lên YouTube qua Trình duyệt thực chiến HOẶC YouTube Data API v3."""
    job = get_job(job_id)
    if not job:
        return {"ok": False, "error": "Không tìm thấy job."}
    fmt = job.get("format", "reel_9x16")
    if fmt == "news_card":
        return {"ok": False, "error": "YouTube chỉ hỗ trợ đăng Video (Shorts 9:16 hoặc Video 16:9). Hãy tạo sản phẩm dạng Video để đăng YouTube."}
    mfile = job.get("media_file") or ""
    mpath = MEDIA_DIR / Path(mfile).name if mfile else None
    if not mpath or not mpath.exists():
        return {"ok": False, "error": "File video của job chưa sẵn sàng."}

    cfg = get_autopilot_config(mask_secrets=False)
    use_chan = (channel or cfg.get("youtube_publish_channel") or "browser_assisted").strip().lower()
    if use_chan not in ("browser_assisted", "browser_auto", "youtube_api"):
        use_chan = "browser_assisted"
    use_priv = (privacy or cfg.get("youtube_privacy") or "public").strip().lower()

    title = (title_override or job.get("title") or mpath.stem).strip()[:98]
    if fmt == "reel_9x16" and "#shorts" not in title.lower() and len(title) <= 90:
        title = f"{title} #Shorts"
    desc = (description_override or job.get("caption") or "").strip()
    fc = (job.get("first_comment") or "").strip()
    # Trên YouTube link trong mô tả không bị bóp reach — tự gộp link Affiliate/nguồn vào mô tả!
    if fc and fc not in desc:
        desc = (desc + "\n\n" if desc else "") + fc

    if use_chan in ("browser_assisted", "browser_auto"):
        auto_click = use_chan == "browser_auto"
        _update_job(job_id, status="publishing", progress=95, step_label="Đang mở YouTube Studio & tải video lên...")
        res = await fbb.publish_to_youtube_browser(
            media_path=mpath,
            fmt=fmt,
            title=title,
            description=desc,
            privacy=use_priv,
            auto_click_publish=auto_click,
            proof_dir=MEDIA_DIR,
            job_id=job_id,
        )
        if not res.get("ok"):
            _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng YouTube qua trình duyệt chưa hoàn tất")
            add_log("publish_yt", "error", f"{res.get('error')}", job_id=job_id)
            return res
        if auto_click:
            _update_job(job_id, status="published", progress=100, yt_url=res.get("url", ""), step_label="Đã đăng công khai lên YouTube Studio!", error="")
            cs.record_upload("youtube", f"yt_browser_{job_id}", title, f"{fmt}_browser", use_priv, "published", res.get("url", ""), mpath.name)
            add_log("publish_yt", "ok", f"Đã tự đăng {fmt} lên YouTube Studio.", job_id=job_id)
        else:
            _update_job(job_id, status="ready", progress=100, step_label="Đã mở sẵn YouTube Studio — chỉ cần bấm Xuất bản!", error="")
            add_log("publish_yt", "ok", f"Đã nạp sẵn {fmt} vào YouTube Studio chờ bấm Xuất bản.", job_id=job_id)
        return res

    # YouTube Data API v3
    _update_job(job_id, status="publishing", progress=95, step_label="Đang tải video lên YouTube Data API v3...")
    tbytes = None
    tname = ""
    if job.get("thumb_file"):
        tp = MEDIA_DIR / Path(job["thumb_file"]).name
        if tp.is_file():
            tbytes = tp.read_bytes()
            tname = tp.name
    tags = ["Shorts", "TinNong", "XuHuong"] if fmt == "reel_9x16" else ["TinNong", "PhanTich", "XuHuong"]
    res = await cs.youtube_upload_video_bytes(
        video_bytes=mpath.read_bytes(),
        filename=mpath.name,
        title=title,
        description=desc,
        tags=tags,
        privacy=use_priv,
        thumb_bytes=tbytes,
        thumb_filename=tname,
    )
    if not res.get("ok"):
        _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng YouTube API lỗi")
        add_log("publish_yt", "error", f"{res.get('error')}", job_id=job_id)
        return res
    _update_job(job_id, status="published", progress=100, yt_url=res.get("url", ""), step_label="Đã đăng lên YouTube!", error="")
    add_log("publish_yt", "ok", f"Đã đăng YouTube API: {res.get('url', '')}", job_id=job_id)
    return res


async def publish_job_to_tiktok(
    job_id: str,
    channel: str = "",
    caption_override: str = "",
) -> dict[str, Any]:
    """Đăng Video của Job lên TikTok qua Trình duyệt thực chiến (TikTok Studio) HOẶC TikTok Content Posting API v2."""
    job = get_job(job_id)
    if not job:
        return {"ok": False, "error": "Không tìm thấy job."}
    fmt = job.get("format", "reel_9x16")
    if fmt == "news_card":
        return {"ok": False, "error": "TikTok chỉ hỗ trợ đăng Video (khuyến nghị dọc 9:16). Hãy tạo sản phẩm dạng Video để đăng TikTok."}
    mfile = job.get("media_file") or ""
    mpath = MEDIA_DIR / Path(mfile).name if mfile else None
    if not mpath or not mpath.exists():
        return {"ok": False, "error": "File video của job chưa sẵn sàng."}

    cfg = get_autopilot_config(mask_secrets=False)
    use_chan = (channel or cfg.get("tiktok_publish_channel") or "browser_assisted").strip().lower()
    if use_chan not in ("browser_assisted", "browser_auto", "tiktok_api_inbox", "tiktok_api_direct"):
        use_chan = "browser_assisted"

    caption = (caption_override or job.get("caption") or job.get("title") or "").strip()[:2100]

    if use_chan in ("browser_assisted", "browser_auto"):
        auto_click = use_chan == "browser_auto"
        _update_job(job_id, status="publishing", progress=95, step_label="Đang mở TikTok Studio & tải video lên...")
        res = await fbb.publish_to_tiktok_browser(
            media_path=mpath,
            caption=caption,
            auto_click_publish=auto_click,
            proof_dir=MEDIA_DIR,
            job_id=job_id,
        )
        if not res.get("ok"):
            _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng TikTok qua trình duyệt chưa hoàn tất")
            add_log("publish_tt", "error", f"{res.get('error')}", job_id=job_id)
            return res
        if auto_click:
            _update_job(job_id, status="published", progress=100, tt_url=res.get("url", ""), step_label="Đã đăng công khai lên TikTok Studio!", error="")
            cs.record_upload("tiktok", f"tt_browser_{job_id}", (job.get("title") or caption[:100]), f"{fmt}_browser", "public", "published", res.get("url", ""), mpath.name)
            add_log("publish_tt", "ok", f"Đã tự đăng {fmt} lên TikTok Studio.", job_id=job_id)
        else:
            _update_job(job_id, status="ready", progress=100, step_label="Đã mở sẵn TikTok Studio — gắn giỏ hàng (nếu có) rồi bấm Đăng!", error="")
            add_log("publish_tt", "ok", f"Đã nạp sẵn {fmt} vào TikTok Studio chờ bấm Đăng.", job_id=job_id)
        return res

    # TikTok Content Posting API v2
    mode = "direct" if use_chan == "tiktok_api_direct" else "inbox"
    _update_job(job_id, status="publishing", progress=95, step_label=f"Đang tải video lên TikTok API ({mode})...")
    res = await cs.tiktok_upload_video_bytes(
        video_bytes=mpath.read_bytes(),
        filename=mpath.name,
        title=caption[:150],
        mode=mode,
        privacy_level="PUBLIC_TO_EVERYONE" if mode == "direct" else "SELF_ONLY",
    )
    if not res.get("ok"):
        _update_job(job_id, status="ready", progress=100, error=res.get("error", ""), step_label="Đăng TikTok API lỗi")
        add_log("publish_tt", "error", f"{res.get('error')}", job_id=job_id)
        return res
    tt_url = "https://www.tiktok.com/tiktokstudio/content"
    _update_job(job_id, status="published", progress=100, tt_url=tt_url, step_label=f"Đã đẩy lên TikTok ({mode})!", error="")
    add_log("publish_tt", "ok", f"Đã đẩy TikTok API ({mode}): publish_id={res.get('publish_id', '')}", job_id=job_id)
    return res


async def publish_job_multi(
    job_id: str,
    platforms: list[str] | None = None,
    page_id: str = "",
    caption_override: str = "",
    first_comment_override: str = "",
) -> dict[str, Any]:
    """Đăng 1 sản phẩm đồng thời lên nhiều nền tảng (Facebook + YouTube + TikTok)."""
    job = get_job(job_id)
    if not job:
        return {"ok": False, "error": "Không tìm thấy job."}
    cfg = get_autopilot_config(mask_secrets=False)
    targets = platforms if platforms else (cfg.get("target_platforms") or ["facebook"])
    results: dict[str, Any] = {}
    any_ok = False
    for plat in targets:
        p = str(plat).strip().lower()
        if p == "facebook":
            r = await publish_job_to_facebook(
                job_id, page_id=page_id, caption_override=caption_override, first_comment_override=first_comment_override
            )
            results["facebook"] = r
            if r.get("ok"):
                any_ok = True
        elif p == "youtube" and job.get("format") != "news_card":
            r = await publish_job_to_youtube(job_id, description_override=caption_override)
            results["youtube"] = r
            if r.get("ok"):
                any_ok = True
        elif p == "tiktok" and job.get("format") != "news_card":
            r = await publish_job_to_tiktok(job_id, caption_override=caption_override)
            results["tiktok"] = r
            if r.get("ok"):
                any_ok = True
    return {"ok": any_ok, "results": results, "job": get_job(job_id)}


# ─────────────────────── 7. AUTO-PILOT DAILY FANPAGE MANAGER ───────────────────────

async def run_autopilot_cycle(force: bool = False, format_override: str = "") -> dict[str, Any]:
    """Chạy 1 chu kỳ Auto-Pilot: Kéo tin mới -> Chọn tin hot nhất chưa dùng -> Tạo nội dung/video -> Đăng Fanpage."""
    global _AUTOPILOT_BUSY
    if _AUTOPILOT_BUSY:
        return {"ok": False, "error": "Auto-Pilot đang chạy một chu kỳ khác."}
    _AUTOPILOT_BUSY = True
    try:
        cfg = get_autopilot_config(mask_secrets=False)
        if not force and not cfg.get("enabled"):
            return {"ok": False, "error": "Auto-Pilot đang tắt."}

        # 1. Kéo tin mới nhất
        await pull_news(
            niches=cfg.get("niches"),
            keywords=cfg.get("keywords", ""),
            custom_rss=cfg.get("custom_rss", ""),
        )
        unused = list_news(unused_only=True, limit=15)
        if not unused:
            add_log("autopilot", "warn", "Không còn tin tức mới chưa dùng trong chu kỳ này.")
            return {"ok": False, "error": "Không tìm thấy tin tức mới chưa dùng."}

        picked = unused[0]
        # Chọn định dạng theo vòng xoay format_mix
        today = datetime.now(VN_TZ).strftime("%Y-%m-%d")
        done_today = (cfg.get("last_slots_done") or {}).get(today) or []
        mix = cfg.get("format_mix") or ["news_card", "reel_9x16", "video_16x9"]
        fmt = format_override if format_override in ("reel_9x16", "news_card", "video_16x9") else mix[len(done_today) % len(mix)]

        # Kiểm tra xem có ít nhất 1 nền tảng mục tiêu sẵn sàng auto-publish không
        targets = cfg.get("target_platforms") or ["facebook"]
        bstat = fbb.get_browser_status()
        browser_ok = bool(bstat.get("browser_found") and bstat.get("session_ready"))
        can_pub = False
        if cfg.get("auto_publish"):
            for tp in targets:
                if tp == "facebook":
                    ch = str(cfg.get("publish_channel") or "browser_assisted")
                    if (ch == "graph_api" and cs.get_account("facebook_pages").get("access_token")) or (ch == "browser_auto" and browser_ok):
                        can_pub = True
                elif tp == "youtube" and fmt != "news_card":
                    ch = str(cfg.get("youtube_publish_channel") or "browser_assisted")
                    yt_acc = cs.get_account("youtube")
                    if (ch == "youtube_api" and (yt_acc.get("refresh_token") or yt_acc.get("access_token"))) or (ch == "browser_auto" and browser_ok):
                        can_pub = True
                elif tp == "tiktok" and fmt != "news_card":
                    ch = str(cfg.get("tiktok_publish_channel") or "browser_assisted")
                    tt_acc = cs.get_account("tiktok_creator")
                    if (ch in ("tiktok_api_inbox", "tiktok_api_direct") and (tt_acc.get("access_token") or tt_acc.get("refresh_token"))) or (ch == "browser_auto" and browser_ok):
                        can_pub = True

        rec = create_job_record(
            source_type="autopilot",
            source_ref=picked["id"],
            fmt=fmt,
            video_mode=cfg.get("video_mode", "ffmpeg_fast"),
            voice=cfg.get("voice", "vi-VN-HoaiMyNeural"),
            page_id=cfg.get("page_id", ""),
            brand_name=cfg.get("brand_name", "FuxRead News"),
            title=picked["title"],
        )
        res = await run_content_pipeline(
            rec["id"],
            news_id=picked["id"],
            fmt=fmt,
            video_mode=cfg.get("video_mode", "ffmpeg_fast"),
            voice=cfg.get("voice", "vi-VN-HoaiMyNeural"),
            voice_rate=cfg.get("voice_rate", "+8%"),
            page_id=cfg.get("page_id", ""),
            brand_name=cfg.get("brand_name", "FuxRead News"),
            auto_publish=can_pub,
            auto_affiliate=bool(cfg.get("auto_affiliate_comment", True)),
        )
        add_log(
            "autopilot_cycle",
            "ok" if res.get("ok") else "error",
            f"Chu kỳ Auto-Pilot ({fmt}): {picked['title'][:80]} -> {'Thành công' if res.get('ok') else res.get('error')}",
            job_id=rec["id"],
        )
        return res
    finally:
        _AUTOPILOT_BUSY = False


async def autopilot_reply_comments_cycle(page_id: str = "", max_replies: int = 5) -> dict[str, Any]:
    """Quét bình luận mới trên các bài gần đây của Fanpage và tự động trả lời thân thiện để kéo tương tác."""
    cfg = get_autopilot_config(mask_secrets=False)
    fb_acc = cs.get_account("facebook_pages")
    if not fb_acc.get("access_token"):
        return {"ok": False, "error": "Chưa kết nối Facebook Fanpage."}
    pid = (page_id or cfg.get("page_id") or ((fb_acc.get("pages") or [{}])[0].get("id", ""))).strip()
    if not pid:
        return {"ok": False, "error": "Chưa chọn Fanpage."}

    posts_res = await cs.facebook_list_posts(pid, limit=6)
    if not posts_res.get("ok"):
        return posts_res
    page_name = posts_res.get("page_name", "")
    replied_count = 0

    for post in posts_res.get("posts") or []:
        if replied_count >= max_replies:
            break
        post_id = post.get("id", "")
        if not post_id:
            continue
        cmts_res = await cs.facebook_list_comments(pid, post_id, limit=15)
        if not cmts_res.get("ok"):
            continue
        for cmt in cmts_res.get("comments") or []:
            if replied_count >= max_replies:
                break
            cid = cmt.get("id", "")
            author = (cmt.get("author") or "").strip()
            msg = (cmt.get("message") or "").strip()
            if not cid or not msg or (page_name and author.lower() == page_name.lower()):
                continue
            if cmt.get("replies"):
                continue
            with _LOCK:
                conn = _db()
                try:
                    exists = conn.execute("SELECT 1 FROM replied_comments WHERE comment_id = ?", (cid,)).fetchone()
                finally:
                    conn.close()
            if exists:
                continue

            # Tạo câu trả lời tự nhiên (có chèn link Affiliate nếu người xem hỏi link/mua/giá)
            aff_note = ""
            if re.search(r"link|mua|giá|ở đâu|xin|inbox|ib", msg.lower()):
                lk = _pick_affiliate_for_topic(post.get("message", "") + " " + msg)
                if lk and lk.get("promo_url"):
                    aff_note = f"\n👉 Bạn xem chi tiết ở đây nhé: {lk['promo_url']}"

            prompt = (
                f"Bạn là admin Fanpage '{page_name or cfg.get('brand_name', 'Fanpage')}'. "
                f"Hãy viết 1 câu trả lời ngắn (1-2 câu, tối đa 35 từ), thân thiện, tự nhiên bằng tiếng Việt để kéo tương tác cho bình luận của khán giả.\n"
                f"Nội dung bài viết: {(post.get('message') or '')[:300]}\n"
                f"Bình luận của {author}: {msg[:250]}\n"
                "Chỉ trả về đúng câu trả lời."
            )
            ai_rep = await _call_llm_text(prompt, temperature=0.7)
            reply_txt = (ai_rep or f"Cảm ơn {author} đã tương tác nhé! Bạn thấy chủ đề này còn điểm nào đáng chú ý nữa không?").strip()
            if aff_note and aff_note.strip() not in reply_txt:
                reply_txt += aff_note

            r_send = await cs.facebook_reply_comment(pid, cid, reply_txt)
            if r_send.get("ok"):
                replied_count += 1
                with _LOCK:
                    conn = _db()
                    try:
                        conn.execute(
                            "INSERT OR IGNORE INTO replied_comments (comment_id, page_id, post_id, reply_text, replied_at) VALUES (?, ?, ?, ?, ?)",
                            (cid, pid, post_id, reply_txt[:500], int(time.time())),
                        )
                        conn.commit()
                    finally:
                        conn.close()

    if replied_count > 0:
        add_log("auto_reply", "ok", f"Đã tự động trả lời {replied_count} bình luận mới trên Fanpage {page_name}.")
    return {"ok": True, "replied": replied_count, "page_name": page_name}


async def autopilot_tick() -> None:
    """Kiểm tra mỗi phút: nếu tới khung giờ vàng trong ngày -> tự chạy chu kỳ Auto-Pilot."""
    cfg = get_autopilot_config(mask_secrets=False)
    if not cfg.get("enabled"):
        return

    now_vn = datetime.now(VN_TZ)
    today = now_vn.strftime("%Y-%m-%d")
    hhmm = now_vn.strftime("%H:%M")

    # 1. Kiểm tra lịch đăng bài theo khung giờ vàng
    slots = cfg.get("schedule_times") or []
    done_map = dict(cfg.get("last_slots_done") or {})
    # Dọn các ngày cũ (chỉ giữ 7 ngày gần nhất)
    for dk in list(done_map.keys()):
        if dk < (now_vn - timedelta(days=7)).strftime("%Y-%m-%d"):
            done_map.pop(dk, None)
    done_today = list(done_map.get(today) or [])
    max_per_day = int(cfg.get("max_posts_per_day") or 4)

    if len(done_today) < max_per_day:
        # Chấp nhận khớp chính xác phút hoặc trễ <= 10 phút (phòng trường hợp server vừa bật lại)
        now_min = now_vn.hour * 60 + now_vn.minute
        due_slot = None
        for sl in sorted(slots):
            if sl in done_today:
                continue
            try:
                sh, sm = [int(x) for x in sl.split(":")]
                smin = sh * 60 + sm
                if 0 <= (now_min - smin) <= 10:
                    due_slot = sl
                    break
            except Exception:
                continue

        if due_slot:
            done_today.append(due_slot)
            done_map[today] = done_today
            save_autopilot_config({"last_slots_done": done_map})
            add_log("schedule_trigger", "info", f"Đến khung giờ {due_slot} (VN) — bắt đầu chạy Auto-Pilot...")
            await run_autopilot_cycle(force=True)

    # 2. Quét trả lời bình luận tự động mỗi 30 phút nếu bật
    if cfg.get("auto_reply_comments"):
        last_scan = int(cfg.get("last_reply_scan") or 0)
        if time.time() - last_scan >= 1800:
            save_autopilot_config({"last_reply_scan": int(time.time())})
            try:
                await autopilot_reply_comments_cycle(max_replies=4)
            except Exception:
                pass
