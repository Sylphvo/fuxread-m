"""Kho dữ liệu & bộ phân tích Facebook cá nhân (Bài đã lưu & Bài đã chia sẻ).

Lưu trong SQLite (STATE_DIR / "fb_personal.db") kèm chỉ mục tìm kiếm toàn văn FTS5.
Hỗ trợ 3 nguồn dữ liệu an toàn cho tài khoản cá nhân:
  1. Import chính chủ từ Facebook "Download Your Information" (file ZIP hoặc JSON).
     Tự động sửa lỗi mã hoá Latin-1/UTF-8 (mojibake) đặc trưng của file JSON do Meta xuất.
  2. Đồng bộ trực tiếp từ Chrome Extension (đọc DOM từ tab facebook.com/saved hoặc trang cá nhân
     đang mở sẵn, xác thực bằng sync token bí mật X-FB-Sync-Token).
  3. Thêm / ghi chú / gắn thẻ thủ công ngay trên giao diện FuxRead-M.
"""
from __future__ import annotations

import asyncio
import csv
import hashlib
import hmac
import io
import json
import os
import re
import secrets
import sqlite3
import threading
import time
import zipfile
from datetime import datetime, timezone
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

import config as cfgmod

DB_PATH = cfgmod.STATE_DIR / "fb_personal.db"
META_PATH = cfgmod.STATE_DIR / "fb_personal_meta.json"
THUMB_DIR = cfgmod.STATE_DIR / "fb_thumbs"
EXTENSION_DIR = Path(__file__).resolve().parent.parent / "tools" / "fb-personal-extension"

_LOCK = threading.RLock()
_SUBSCRIBERS: set[tuple[asyncio.AbstractEventLoop, asyncio.Queue]] = set()


def subscribe_events() -> tuple[asyncio.AbstractEventLoop, asyncio.Queue]:
    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue(maxsize=32)
    with _LOCK:
        _SUBSCRIBERS.add((loop, q))
    return loop, q


def unsubscribe_events(sub: tuple[asyncio.AbstractEventLoop, asyncio.Queue]) -> None:
    with _LOCK:
        _SUBSCRIBERS.discard(sub)


def _broadcast_event(payload: dict[str, Any]) -> None:
    with _LOCK:
        subs = list(_SUBSCRIBERS)
    for loop, q in subs:
        def _put(queue=q, data=payload):
            try:
                if queue.full():
                    queue.get_nowait()
                queue.put_nowait(data)
            except Exception:
                pass
        try:
            loop.call_soon_threadsafe(_put)
        except Exception:
            pass

# Tham số theo dõi cần lược bỏ khi chuẩn hoá URL để tránh trùng lặp bài viết
_TRACKING_PARAMS = {
    "fbclid", "__cft__[0]", "__tn__", "mibextid", "rdid", "share_url",
    "utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content",
    "ref", "refsrc", "hrc", "paipv", "eav", "_rdr",
}

_SHARE_TITLE_PATTERNS = (
    "shared", "chia sẻ", "đã chia sẻ", "reposted", "đã đăng lại",
)

_AUTHOR_FROM_TITLE_RE = [
    re.compile(r"(?:đã lưu|saved)\s+(?:bài viết của|video của|liên kết của|ảnh của|mục của)?\s*(.+?)(?:'s\s+(?:post|video|photo|link|reel|album)|$)", re.I),
    re.compile(r"(?:đã chia sẻ|shared)\s+(?:bài viết của|video của|liên kết của|ảnh của|một liên kết từ)?\s*(.+?)(?:'s\s+(?:post|video|photo|link|reel|album)|$)", re.I),
]


def _connect() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    conn.execute("PRAGMA synchronous=NORMAL")
    return conn


def _init_db() -> None:
    with _LOCK:
        conn = _connect()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS fb_posts (
                    id TEXT PRIMARY KEY,
                    is_saved INTEGER NOT NULL DEFAULT 0,
                    is_shared INTEGER NOT NULL DEFAULT 0,
                    title TEXT NOT NULL DEFAULT '',
                    content TEXT NOT NULL DEFAULT '',
                    author TEXT NOT NULL DEFAULT '',
                    url TEXT NOT NULL DEFAULT '',
                    norm_url TEXT NOT NULL DEFAULT '',
                    domain TEXT NOT NULL DEFAULT '',
                    collection TEXT NOT NULL DEFAULT '',
                    tags TEXT NOT NULL DEFAULT '[]',
                    note TEXT NOT NULL DEFAULT '',
                    pinned INTEGER NOT NULL DEFAULT 0,
                    source TEXT NOT NULL DEFAULT 'export',
                    timestamp INTEGER NOT NULL DEFAULT 0,
                    created_at INTEGER NOT NULL DEFAULT 0,
                    updated_at INTEGER NOT NULL DEFAULT 0,
                    image_url TEXT NOT NULL DEFAULT '',
                    local_image TEXT NOT NULL DEFAULT '',
                    topic TEXT NOT NULL DEFAULT '',
                    summary TEXT NOT NULL DEFAULT '',
                    github_links TEXT NOT NULL DEFAULT '[]',
                    tool_purpose TEXT NOT NULL DEFAULT '',
                    extra_links TEXT NOT NULL DEFAULT '[]',
                    analyzed_at INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_fb_posts_ts ON fb_posts(timestamp DESC);
                CREATE INDEX IF NOT EXISTS idx_fb_posts_saved ON fb_posts(is_saved);
                CREATE INDEX IF NOT EXISTS idx_fb_posts_shared ON fb_posts(is_shared);
                CREATE INDEX IF NOT EXISTS idx_fb_posts_collection ON fb_posts(collection);
                CREATE INDEX IF NOT EXISTS idx_fb_posts_domain ON fb_posts(domain);
                CREATE INDEX IF NOT EXISTS idx_fb_posts_norm_url ON fb_posts(norm_url);
                CREATE VIRTUAL TABLE IF NOT EXISTS fb_posts_fts USING fts5(
                    id UNINDEXED,
                    title,
                    content,
                    author,
                    collection,
                    tags,
                    note,
                    domain,
                    url
                );
                """
            )
            # Tự động nâng cấp schema cho DB cũ (không mất dữ liệu đã lưu)
            existing_cols = {r["name"] for r in conn.execute("PRAGMA table_info(fb_posts)").fetchall()}
            migrations = [
                ("image_url", "TEXT NOT NULL DEFAULT ''"),
                ("local_image", "TEXT NOT NULL DEFAULT ''"),
                ("topic", "TEXT NOT NULL DEFAULT ''"),
                ("summary", "TEXT NOT NULL DEFAULT ''"),
                ("github_links", "TEXT NOT NULL DEFAULT '[]'"),
                ("tool_purpose", "TEXT NOT NULL DEFAULT ''"),
                ("extra_links", "TEXT NOT NULL DEFAULT '[]'"),
                ("analyzed_at", "INTEGER NOT NULL DEFAULT 0"),
            ]
            for col, coldef in migrations:
                if col not in existing_cols:
                    conn.execute(f"ALTER TABLE fb_posts ADD COLUMN {col} {coldef}")
            conn.execute("CREATE INDEX IF NOT EXISTS idx_fb_posts_topic ON fb_posts(topic)")
            conn.commit()
        finally:
            conn.close()


_init_db()


# ─────────────────────── Meta & Sync Token ───────────────────────

def _read_meta() -> dict[str, Any]:
    with _LOCK:
        if META_PATH.exists():
            try:
                data = json.loads(META_PATH.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
            except Exception:
                pass
        meta = {
            "sync_token": secrets.token_hex(24),
            "last_import_at": 0,
            "last_sync_at": 0,
            "history": [],
        }
        _write_meta(meta)
        return meta


def _write_meta(meta: dict[str, Any]) -> None:
    META_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = META_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(meta, ensure_ascii=False, indent=2), encoding="utf-8")
    os.replace(tmp, META_PATH)


def get_sync_token() -> str:
    meta = _read_meta()
    tok = str(meta.get("sync_token") or "").strip()
    if not tok:
        tok = secrets.token_hex(24)
        meta["sync_token"] = tok
        _write_meta(meta)
    return tok


def rotate_sync_token() -> str:
    with _LOCK:
        meta = _read_meta()
        tok = secrets.token_hex(24)
        meta["sync_token"] = tok
        _write_meta(meta)
        return tok


def verify_sync_token(candidate: str) -> bool:
    expected = get_sync_token()
    cand = (candidate or "").strip()
    if not expected or not cand:
        return False
    return hmac.compare_digest(expected, cand)


def _record_history(source: str, added: int, updated: int, skipped: int, detail: str = "") -> None:
    with _LOCK:
        meta = _read_meta()
        now = int(time.time())
        if source == "extension":
            meta["last_sync_at"] = now
        elif source == "export":
            meta["last_import_at"] = now
        hist = list(meta.get("history") or [])
        hist.insert(0, {
            "at": now,
            "source": source,
            "added": added,
            "updated": updated,
            "skipped": skipped,
            "detail": detail[:200],
        })
        meta["history"] = hist[:25]
        _write_meta(meta)


# ─────────────────────── Encoding & URL Normalization ───────────────────────

def fix_fb_encoding(val: Any) -> Any:
    """Sửa lỗi mã hoá UTF-8 bị đọc thành Latin-1 trong file JSON xuất từ Facebook."""
    if isinstance(val, str):
        if any(ord(ch) > 127 for ch in val):
            try:
                fixed = val.encode("latin-1").decode("utf-8")
                return fixed
            except (UnicodeEncodeError, UnicodeDecodeError):
                return val
        return val
    if isinstance(val, list):
        return [fix_fb_encoding(x) for x in val]
    if isinstance(val, dict):
        return {k: fix_fb_encoding(v) for k, v in val.items()}
    return val


def normalize_url(raw_url: str) -> str:
    u = (raw_url or "").strip()
    if not u:
        return ""
    if u.startswith("//"):
        u = "https:" + u
    elif u.startswith("/"):
        u = "https://www.facebook.com" + u
    try:
        p = urlparse(u)
        if not p.scheme:
            return u
        host = (p.netloc or "").lower()
        if host in ("m.facebook.com", "mbasic.facebook.com", "mobile.facebook.com", "web.facebook.com", "facebook.com"):
            host = "www.facebook.com"
        q_items = [
            (k, v) for k, v in parse_qsl(p.query, keep_blank_values=False)
            if k not in _TRACKING_PARAMS and not k.startswith("__cft__")
        ]
        path = p.path.rstrip("/") or "/"
        cleaned = urlunparse((p.scheme.lower(), host, path, "", urlencode(q_items), ""))
        return cleaned
    except Exception:
        return u


def extract_domain(raw_url: str) -> str:
    u = normalize_url(raw_url)
    if not u:
        return ""
    try:
        host = (urlparse(u).netloc or "").lower()
        if host.startswith("www."):
            host = host[4:]
        return host
    except Exception:
        return ""


def _clean_text(s: Any, max_len: int = 4000) -> str:
    if s is None:
        return ""
    txt = str(s).strip()
    txt = re.sub(r"\s+\n", "\n", txt)
    txt = re.sub(r"\n{3,}", "\n\n", txt)
    return txt[:max_len]


def _normalize_tags(tags: Any) -> list[str]:
    if isinstance(tags, str):
        parts = [x.strip() for x in re.split(r"[,;]+", tags) if x.strip()]
    elif isinstance(tags, list):
        parts = [str(x).strip() for x in tags if str(x).strip()]
    else:
        parts = []
    seen = set()
    out = []
    for p in parts:
        k = p.lower()
        if k not in seen:
            seen.add(k)
            out.append(p[:48])
    return out[:20]


def _parse_timestamp(val: Any) -> int:
    if val is None or val == "":
        return 0
    if isinstance(val, (int, float)):
        iv = int(val)
        if iv > 10_000_000_000:  # milliseconds
            iv //= 1000
        return max(0, iv)
    s = str(val).strip()
    if s.isdigit():
        iv = int(s)
        if iv > 10_000_000_000:
            iv //= 1000
        return iv
    for fmt in ("%Y-%m-%dT%H:%M:%S%z", "%Y-%m-%dT%H:%M:%SZ", "%Y-%m-%d %H:%M:%S", "%Y-%m-%d", "%d/%m/%Y"):
        try:
            dt = datetime.strptime(s, fmt)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return int(dt.timestamp())
        except Exception:
            continue
    return 0


def _make_post_id(norm_url: str, title: str, content: str, timestamp: int) -> str:
    if norm_url:
        key = f"url:{norm_url.lower()}"
    else:
        sig = f"{title[:160].lower()}|{content[:240].lower()}|{timestamp // 60}"
        key = f"txt:{sig}"
    return hashlib.sha256(key.encode("utf-8")).hexdigest()[:20]


def _guess_author_from_title(title: str) -> str:
    t = (title or "").strip()
    if not t:
        return ""
    for pat in _AUTHOR_FROM_TITLE_RE:
        m = pat.search(t)
        if m:
            cand = m.group(1).strip(" .:-—\"'")
            if 1 < len(cand) <= 80 and cand.lower() not in ("a link", "a post", "a photo", "a video", "một liên kết", "một bài viết", "một video", "một ảnh"):
                return cand
    return ""


# ─────────────────────── CRUD & Upsert ───────────────────────

def _sync_fts_row(conn: sqlite3.Connection, row: dict[str, Any]) -> None:
    conn.execute("DELETE FROM fb_posts_fts WHERE id = ?", (row["id"],))
    tags_str = " ".join(row["tags"]) if isinstance(row["tags"], list) else str(row.get("tags") or "")
    gh_list = row.get("github_links") or []
    if isinstance(gh_list, str):
        try:
            gh_list = json.loads(gh_list)
        except Exception:
            gh_list = []
    gh_str = " ".join(
        f"{g.get('repo', '')} {g.get('url', '')} {g.get('description', '')}"
        for g in gh_list if isinstance(g, dict)
    )
    extra_content = " ".join(
        p for p in [row.get("content", ""), row.get("summary", ""), row.get("tool_purpose", ""), gh_str] if p
    )
    extra_col = " ".join(p for p in [row.get("collection", ""), row.get("topic", "")] if p)
    conn.execute(
        """
        INSERT INTO fb_posts_fts (id, title, content, author, collection, tags, note, domain, url)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            row["id"],
            row["title"],
            extra_content,
            row["author"],
            extra_col,
            tags_str,
            row["note"],
            row["domain"],
            row["url"],
        ),
    )


def _clean_author(author: str) -> str:
    s = _clean_text(author, 160)
    s = re.sub(r"^(?:bài viết của|video của|thước phim của|reel của|ảnh của|liên kết của|mục của|post by|video by)\s+", "", s, flags=re.I)
    return s.strip(" ·:-")


def _row_to_dict(r: sqlite3.Row) -> dict[str, Any]:
    def _jlist(col_name):
        try:
            v = json.loads(r[col_name] or "[]")
            return v if isinstance(v, list) else []
        except Exception:
            return []
    keys = set(r.keys())
    local_img = r["local_image"] if "local_image" in keys else ""
    img_url = r["image_url"] if "image_url" in keys else ""
    display_img = f"/fb-personal/thumb/{r['id']}" if (local_img and (THUMB_DIR / local_img).is_file()) else img_url
    return {
        "id": r["id"],
        "is_saved": bool(r["is_saved"]),
        "is_shared": bool(r["is_shared"]),
        "title": r["title"],
        "content": r["content"],
        "author": _clean_author(r["author"]),
        "url": r["url"],
        "domain": r["domain"],
        "collection": r["collection"],
        "tags": _jlist("tags"),
        "note": r["note"],
        "pinned": bool(r["pinned"]),
        "source": r["source"],
        "timestamp": r["timestamp"],
        "created_at": r["created_at"],
        "updated_at": r["updated_at"],
        "image_url": img_url,
        "display_image": display_img,
        "topic": r["topic"] if "topic" in keys else "",
        "summary": r["summary"] if "summary" in keys else "",
        "github_links": _jlist("github_links") if "github_links" in keys else [],
        "tool_purpose": r["tool_purpose"] if "tool_purpose" in keys else "",
        "extra_links": _jlist("extra_links") if "extra_links" in keys else [],
        "analyzed_at": int(r["analyzed_at"] or 0) if "analyzed_at" in keys else 0,
    }


def upsert_items(items: list[dict[str, Any]], source: str = "export", detail: str = "") -> dict[str, int]:
    """Chèn hoặc gộp danh sách bài viết vào SQLite (tự khử trùng lặp, bảo toàn note/tags/pinned)."""
    now = int(time.time())
    added = 0
    updated = 0
    skipped = 0

    with _LOCK:
        conn = _connect()
        try:
            for raw in items:
                if not isinstance(raw, dict):
                    skipped += 1
                    continue
                is_saved = 1 if (raw.get("is_saved") or raw.get("kind") == "saved") else 0
                is_shared = 1 if (raw.get("is_shared") or raw.get("kind") == "shared") else 0
                if not is_saved and not is_shared:
                    is_saved = 1

                url = _clean_text(raw.get("url") or "", 2000)
                norm_url = normalize_url(url)
                title = _clean_text(raw.get("title") or "", 500)
                content = _clean_text(raw.get("content") or "", 8000)
                author = _clean_author(raw.get("author") or _guess_author_from_title(title))
                collection = _clean_text(raw.get("collection") or "", 120)
                tags = _normalize_tags(raw.get("tags"))
                note = _clean_text(raw.get("note") or "", 4000)
                image_url = _clean_text(raw.get("image_url") or raw.get("image") or "", 2000)
                extra_links = _normalize_link_list(raw.get("extra_links"))
                ts = _parse_timestamp(raw.get("timestamp"))
                item_source = str(raw.get("source") or source or "export")[:32]

                if not title and not content and not norm_url:
                    skipped += 1
                    continue
                if not title:
                    if content:
                        title = content.splitlines()[0][:140]
                    elif norm_url:
                        title = norm_url[:140]

                domain = extract_domain(norm_url)
                pid = _make_post_id(norm_url, title, content, ts)

                # Trích nhanh GitHub links + phân loại chủ đề & tóm tắt sơ bộ ngay khi nhập
                quick = quick_analyze_fields(title, content, url, extra_links)

                existing = conn.execute("SELECT * FROM fb_posts WHERE id = ?", (pid,)).fetchone()
                if existing is None and norm_url:
                    existing = conn.execute("SELECT * FROM fb_posts WHERE norm_url = ? LIMIT 1", (norm_url,)).fetchone()

                if existing is None:
                    row = {
                        "id": pid,
                        "is_saved": is_saved,
                        "is_shared": is_shared,
                        "title": title,
                        "content": content,
                        "author": author,
                        "url": url or norm_url,
                        "norm_url": norm_url,
                        "domain": domain,
                        "collection": collection,
                        "tags": _normalize_tags(tags + quick["tags"]),
                        "note": note,
                        "pinned": 1 if raw.get("pinned") else 0,
                        "source": item_source,
                        "timestamp": ts or now,
                        "created_at": now,
                        "updated_at": now,
                        "image_url": image_url,
                        "local_image": "",
                        "topic": _clean_text(raw.get("topic") or quick["topic"], 80),
                        "summary": _clean_text(raw.get("summary") or quick["summary"], 1200),
                        "github_links": quick["github_links"],
                        "tool_purpose": _clean_text(raw.get("tool_purpose") or quick["tool_purpose"], 1000),
                        "extra_links": extra_links,
                        "analyzed_at": 0,
                    }
                    conn.execute(
                        """
                        INSERT INTO fb_posts
                        (id, is_saved, is_shared, title, content, author, url, norm_url, domain,
                         collection, tags, note, pinned, source, timestamp, created_at, updated_at,
                         image_url, local_image, topic, summary, github_links, tool_purpose, extra_links, analyzed_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            row["id"], row["is_saved"], row["is_shared"], row["title"],
                            row["content"], row["author"], row["url"], row["norm_url"],
                            row["domain"], row["collection"], json.dumps(row["tags"], ensure_ascii=False),
                            row["note"], row["pinned"], row["source"], row["timestamp"],
                            row["created_at"], row["updated_at"],
                            row["image_url"], row["local_image"], row["topic"], row["summary"],
                            json.dumps(row["github_links"], ensure_ascii=False),
                            row["tool_purpose"], json.dumps(row["extra_links"], ensure_ascii=False),
                            row["analyzed_at"],
                        ),
                    )
                    _sync_fts_row(conn, row)
                    added += 1
                else:
                    ex = _row_to_dict(existing)
                    merged_saved = 1 if (ex["is_saved"] or is_saved) else 0
                    merged_shared = 1 if (ex["is_shared"] or is_shared) else 0
                    merged_title = title if (len(title) > len(ex["title"]) and (not ex["title"] or ex["title"].startswith("http") or ex["title"].lower().startswith("bài viết của"))) else (ex["title"] or title)
                    merged_content = content if len(content) > len(ex["content"]) else ex["content"]
                    merged_author = ex["author"] or author
                    merged_collection = ex["collection"] or collection
                    merged_tags = _normalize_tags(list(ex["tags"]) + tags + quick["tags"])
                    merged_note = ex["note"] or note
                    merged_img = image_url or ex["image_url"]
                    merged_extra = _normalize_link_list(list(ex["extra_links"]) + extra_links)
                    merged_gh = _merge_github_lists(ex["github_links"], quick["github_links"])
                    merged_topic = ex["topic"] or quick["topic"]
                    merged_summary = ex["summary"] or quick["summary"]
                    merged_purpose = ex["tool_purpose"] or quick["tool_purpose"]
                    merged_ts = ts if (ts and (not ex["timestamp"] or ts < ex["timestamp"])) else ex["timestamp"]

                    changed = (
                        merged_saved != int(ex["is_saved"])
                        or merged_shared != int(ex["is_shared"])
                        or merged_title != ex["title"]
                        or merged_content != ex["content"]
                        or merged_author != ex["author"]
                        or merged_collection != ex["collection"]
                        or merged_tags != ex["tags"]
                        or merged_note != ex["note"]
                        or merged_img != ex["image_url"]
                        or merged_extra != ex["extra_links"]
                        or merged_gh != ex["github_links"]
                        or merged_topic != ex["topic"]
                        or merged_summary != ex["summary"]
                        or merged_purpose != ex["tool_purpose"]
                        or merged_ts != ex["timestamp"]
                    )
                    if changed:
                        row = {
                            "id": ex["id"],
                            "is_saved": merged_saved,
                            "is_shared": merged_shared,
                            "title": merged_title,
                            "content": merged_content,
                            "author": merged_author,
                            "url": ex["url"] or url or norm_url,
                            "norm_url": existing["norm_url"] or norm_url,
                            "domain": ex["domain"] or domain,
                            "collection": merged_collection,
                            "tags": merged_tags,
                            "note": merged_note,
                            "pinned": 1 if ex["pinned"] else 0,
                            "source": ex["source"],
                            "timestamp": merged_ts,
                            "created_at": ex["created_at"],
                            "updated_at": now,
                            "image_url": merged_img,
                            "topic": merged_topic,
                            "summary": merged_summary,
                            "github_links": merged_gh,
                            "tool_purpose": merged_purpose,
                            "extra_links": merged_extra,
                        }
                        conn.execute(
                            """
                            UPDATE fb_posts
                            SET is_saved=?, is_shared=?, title=?, content=?, author=?, url=?, norm_url=?,
                                domain=?, collection=?, tags=?, note=?, timestamp=?, updated_at=?,
                                image_url=?, topic=?, summary=?, github_links=?, tool_purpose=?, extra_links=?
                            WHERE id=?
                            """,
                            (
                                row["is_saved"], row["is_shared"], row["title"], row["content"],
                                row["author"], row["url"], row["norm_url"], row["domain"],
                                row["collection"], json.dumps(row["tags"], ensure_ascii=False),
                                row["note"], row["timestamp"], row["updated_at"],
                                row["image_url"], row["topic"], row["summary"],
                                json.dumps(row["github_links"], ensure_ascii=False),
                                row["tool_purpose"], json.dumps(row["extra_links"], ensure_ascii=False),
                                row["id"],
                            ),
                        )
                        _sync_fts_row(conn, row)
                        updated += 1
                    else:
                        skipped += 1
            conn.commit()
        finally:
            conn.close()

    if added or updated or detail:
        _record_history(source, added, updated, skipped, detail=detail)
    if added or updated:
        _broadcast_event({
            "type": "sync",
            "source": source,
            "added": added,
            "updated": updated,
            "detail": detail[:120],
            "at": now,
        })
    return {"added": added, "updated": updated, "skipped": skipped}


def update_post(post_id: str, patch: dict[str, Any]) -> dict[str, Any] | None:
    with _LOCK:
        conn = _connect()
        try:
            existing = conn.execute("SELECT * FROM fb_posts WHERE id = ?", (post_id,)).fetchone()
            if not existing:
                return None
            ex = _row_to_dict(existing)
            if "title" in patch:
                ex["title"] = _clean_text(patch["title"], 500) or ex["title"]
            if "content" in patch:
                ex["content"] = _clean_text(patch["content"], 8000)
            if "author" in patch:
                ex["author"] = _clean_text(patch["author"], 160)
            if "collection" in patch:
                ex["collection"] = _clean_text(patch["collection"], 120)
            if "tags" in patch:
                ex["tags"] = _normalize_tags(patch["tags"])
            if "note" in patch:
                ex["note"] = _clean_text(patch["note"], 4000)
            if "pinned" in patch:
                ex["pinned"] = bool(patch["pinned"])
            if "is_saved" in patch:
                ex["is_saved"] = bool(patch["is_saved"])
            if "is_shared" in patch:
                ex["is_shared"] = bool(patch["is_shared"])
            ex["updated_at"] = int(time.time())

            conn.execute(
                """
                UPDATE fb_posts
                SET is_saved=?, is_shared=?, title=?, content=?, author=?, collection=?,
                    tags=?, note=?, pinned=?, updated_at=?
                WHERE id=?
                """,
                (
                    1 if ex["is_saved"] else 0,
                    1 if ex["is_shared"] else 0,
                    ex["title"],
                    ex["content"],
                    ex["author"],
                    ex["collection"],
                    json.dumps(ex["tags"], ensure_ascii=False),
                    ex["note"],
                    1 if ex["pinned"] else 0,
                    ex["updated_at"],
                    ex["id"],
                ),
            )
            _sync_fts_row(conn, ex)
            conn.commit()
            return ex
        finally:
            conn.close()


def bulk_update_posts(ids: list[str], collection: str | None = None, add_tags: list[str] | None = None,
                      pinned: bool | None = None) -> int:
    clean_ids = [str(i).strip() for i in (ids or []) if str(i).strip()]
    if not clean_ids:
        return 0
    count = 0
    with _LOCK:
        conn = _connect()
        try:
            for pid in clean_ids:
                existing = conn.execute("SELECT * FROM fb_posts WHERE id = ?", (pid,)).fetchone()
                if not existing:
                    continue
                ex = _row_to_dict(existing)
                if collection is not None:
                    ex["collection"] = _clean_text(collection, 120)
                if add_tags:
                    ex["tags"] = _normalize_tags(list(ex["tags"]) + list(add_tags))
                if pinned is not None:
                    ex["pinned"] = bool(pinned)
                ex["updated_at"] = int(time.time())
                conn.execute(
                    "UPDATE fb_posts SET collection=?, tags=?, pinned=?, updated_at=? WHERE id=?",
                    (ex["collection"], json.dumps(ex["tags"], ensure_ascii=False),
                     1 if ex["pinned"] else 0, ex["updated_at"], ex["id"]),
                )
                _sync_fts_row(conn, ex)
                count += 1
            conn.commit()
            return count
        finally:
            conn.close()


def delete_posts(ids: list[str] | None = None, clear_all: bool = False) -> int:
    with _LOCK:
        conn = _connect()
        try:
            if clear_all:
                cur = conn.execute("SELECT COUNT(*) FROM fb_posts").fetchone()
                n = int(cur[0]) if cur else 0
                conn.execute("DELETE FROM fb_posts")
                conn.execute("DELETE FROM fb_posts_fts")
                conn.commit()
                return n
            clean_ids = [str(i).strip() for i in (ids or []) if str(i).strip()]
            if not clean_ids:
                return 0
            ph = ",".join("?" for _ in clean_ids)
            cur = conn.execute(f"DELETE FROM fb_posts WHERE id IN ({ph})", clean_ids)
            conn.execute(f"DELETE FROM fb_posts_fts WHERE id IN ({ph})", clean_ids)
            conn.commit()
            return cur.rowcount
        finally:
            conn.close()


def _build_fts_query(q: str) -> str:
    tokens = [re.sub(r'["\'*():^]', "", tok) for tok in (q or "").strip().split()]
    tokens = [t for t in tokens if t]
    if not tokens:
        return ""
    return " AND ".join(f'"{t}"*' for t in tokens[:10])


def query_posts(
    q: str = "",
    kind: str = "all",
    collection: str = "",
    topic: str = "",
    has_github: str = "",
    author: str = "",
    domain: str = "",
    tag: str = "",
    source: str = "all",
    pinned: str = "",
    date_from: str = "",
    date_to: str = "",
    sort: str = "newest",
    limit: int = 50,
    offset: int = 0,
) -> dict[str, Any]:
    limit = max(1, min(int(limit or 50), 500))
    offset = max(0, int(offset or 0))
    where = []
    params: list[Any] = []
    join_fts = False

    fts_q = _build_fts_query(q)
    if fts_q:
        join_fts = True
        where.append("fb_posts_fts MATCH ?")
        params.append(fts_q)

    kind = (kind or "all").lower()
    if kind == "saved":
        where.append("p.is_saved = 1")
    elif kind == "shared":
        where.append("p.is_shared = 1")
    elif kind == "both":
        where.append("p.is_saved = 1 AND p.is_shared = 1")

    if collection:
        if collection == "__none__":
            where.append("p.collection = ''")
        else:
            where.append("p.collection = ?")
            params.append(collection)

    if topic:
        if topic == "__none__":
            where.append("p.topic = ''")
        else:
            where.append("p.topic = ?")
            params.append(topic)

    if has_github in ("1", "true", "yes"):
        where.append("p.github_links != '[]' AND p.github_links != ''")

    if author:
        where.append("p.author = ?")
        params.append(author)

    if domain:
        where.append("p.domain = ?")
        params.append(domain)

    if tag:
        where.append("LOWER(p.tags) LIKE ?")
        params.append(f'%"{tag.lower()}"%')

    if source and source != "all":
        where.append("p.source = ?")
        params.append(source)

    if pinned in ("1", "true", "yes"):
        where.append("p.pinned = 1")

    if date_from:
        ts_from = _parse_timestamp(date_from)
        if ts_from:
            where.append("p.timestamp >= ?")
            params.append(ts_from)

    if date_to:
        ts_to = _parse_timestamp(date_to)
        if ts_to:
            where.append("p.timestamp <= ?")
            params.append(ts_to + 86399)

    from_clause = "fb_posts p INNER JOIN fb_posts_fts ON fb_posts_fts.id = p.id" if join_fts else "fb_posts p"
    where_sql = (" WHERE " + " AND ".join(where)) if where else ""

    order_map = {
        "newest": "p.pinned DESC, p.timestamp DESC, p.created_at DESC",
        "oldest": "p.pinned DESC, p.timestamp ASC, p.created_at ASC",
        "title": "p.pinned DESC, LOWER(p.title) ASC",
    }
    order_sql = order_map.get(sort, order_map["newest"])

    with _LOCK:
        conn = _connect()
        try:
            try:
                total = conn.execute(f"SELECT COUNT(*) FROM {from_clause}{where_sql}", params).fetchone()[0]
                rows = conn.execute(
                    f"SELECT p.* FROM {from_clause}{where_sql} ORDER BY {order_sql} LIMIT ? OFFSET ?",
                    params + [limit, offset],
                ).fetchall()
            except sqlite3.OperationalError:
                # Fallback LIKE nếu truy vấn FTS có ký tự đặc biệt
                like_q = f"%{(q or '').strip()}%"
                rows = conn.execute(
                    """
                    SELECT * FROM fb_posts
                    WHERE title LIKE ? OR content LIKE ? OR author LIKE ? OR url LIKE ? OR note LIKE ?
                    ORDER BY pinned DESC, timestamp DESC LIMIT ? OFFSET ?
                    """,
                    (like_q, like_q, like_q, like_q, like_q, limit, offset),
                ).fetchall()
                total = len(rows)

            items = [_row_to_dict(r) for r in rows]
            stats = _compute_stats_locked(conn)
            facets = _compute_facets_locked(conn)
            return {
                "ok": True,
                "total": int(total),
                "limit": limit,
                "offset": offset,
                "items": items,
                "stats": stats,
                "facets": facets,
            }
        finally:
            conn.close()


def _compute_stats_locked(conn: sqlite3.Connection) -> dict[str, int]:
    row = conn.execute(
        """
        SELECT
            COUNT(*) AS total,
            SUM(CASE WHEN is_saved = 1 THEN 1 ELSE 0 END) AS saved,
            SUM(CASE WHEN is_shared = 1 THEN 1 ELSE 0 END) AS shared,
            SUM(CASE WHEN is_saved = 1 AND is_shared = 1 THEN 1 ELSE 0 END) AS both_count,
            SUM(CASE WHEN pinned = 1 THEN 1 ELSE 0 END) AS pinned,
            SUM(CASE WHEN github_links != '[]' AND github_links != '' THEN 1 ELSE 0 END) AS with_github
        FROM fb_posts
        """
    ).fetchone()
    return {
        "total": int(row["total"] or 0),
        "saved": int(row["saved"] or 0),
        "shared": int(row["shared"] or 0),
        "both": int(row["both_count"] or 0),
        "pinned": int(row["pinned"] or 0),
        "with_github": int(row["with_github"] or 0),
    }


def _compute_facets_locked(conn: sqlite3.Connection) -> dict[str, list[dict[str, Any]]]:
    cols = [
        {"name": r["collection"], "count": int(r["c"])}
        for r in conn.execute(
            "SELECT collection, COUNT(*) AS c FROM fb_posts WHERE collection != '' GROUP BY collection ORDER BY c DESC, collection ASC LIMIT 60"
        ).fetchall()
    ]
    topics = [
        {"name": r["topic"], "count": int(r["c"])}
        for r in conn.execute(
            "SELECT topic, COUNT(*) AS c FROM fb_posts WHERE topic != '' GROUP BY topic ORDER BY c DESC, topic ASC LIMIT 40"
        ).fetchall()
    ]
    authors = [
        {"name": _clean_author(r["author"]), "raw": r["author"], "count": int(r["c"])}
        for r in conn.execute(
            "SELECT author, COUNT(*) AS c FROM fb_posts WHERE author != '' GROUP BY author ORDER BY c DESC, author ASC LIMIT 60"
        ).fetchall()
    ]
    domains = [
        {"name": r["domain"], "count": int(r["c"])}
        for r in conn.execute(
            "SELECT domain, COUNT(*) AS c FROM fb_posts WHERE domain != '' GROUP BY domain ORDER BY c DESC, domain ASC LIMIT 40"
        ).fetchall()
    ]
    tag_counts: dict[str, int] = {}
    for r in conn.execute("SELECT tags FROM fb_posts WHERE tags != '[]' AND tags != ''").fetchall():
        try:
            arr = json.loads(r["tags"])
            if isinstance(arr, list):
                for t in arr:
                    ts = str(t).strip()
                    if ts:
                        tag_counts[ts] = tag_counts.get(ts, 0) + 1
        except Exception:
            continue
    tags = [
        {"name": k, "count": v}
        for k, v in sorted(tag_counts.items(), key=lambda kv: (-kv[1], kv[0].lower()))[:50]
    ]
    return {"collections": cols, "topics": topics, "authors": authors, "domains": domains, "tags": tags}


def get_stats() -> dict[str, Any]:
    with _LOCK:
        conn = _connect()
        try:
            stats = _compute_stats_locked(conn)
            facets = _compute_facets_locked(conn)
        finally:
            conn.close()
        meta = _read_meta()
        return {
            "ok": True,
            "stats": stats,
            "facets": facets,
            "last_import_at": int(meta.get("last_import_at") or 0),
            "last_sync_at": int(meta.get("last_sync_at") or 0),
            "history": list(meta.get("history") or [])[:15],
        }


# ─────────────────────── Facebook Export Parser (ZIP / JSON) ───────────────────────

def _extract_label_values(obj: dict[str, Any]) -> dict[str, str]:
    out: dict[str, str] = {}
    lvs = obj.get("label_values")
    if not isinstance(lvs, list):
        return out
    for lv in lvs:
        if not isinstance(lv, dict):
            continue
        label = str(lv.get("label") or lv.get("title") or "").strip().lower()
        val = lv.get("value")
        if val is None and isinstance(lv.get("vec"), list):
            parts = []
            for sub in lv["vec"]:
                if isinstance(sub, dict):
                    parts.append(str(sub.get("value") or sub.get("name") or ""))
                else:
                    parts.append(str(sub))
            val = ", ".join(p for p in parts if p)
        if label and val is not None:
            out[label] = str(val).strip()
    return out


def _extract_attachments_info(attachments: Any) -> dict[str, str]:
    url = ""
    name = ""
    source = ""
    desc = ""
    if not isinstance(attachments, list):
        return {"url": "", "name": "", "source": "", "desc": ""}
    for att in attachments:
        if not isinstance(att, dict):
            continue
        data_list = att.get("data")
        if not isinstance(data_list, list):
            continue
        for entry in data_list:
            if not isinstance(entry, dict):
                continue
            ec = entry.get("external_context")
            if isinstance(ec, dict):
                url = url or str(ec.get("url") or "").strip()
                name = name or str(ec.get("name") or "").strip()
                source = source or str(ec.get("source") or "").strip()
            media = entry.get("media")
            if isinstance(media, dict):
                url = url or str(media.get("uri") or "").strip()
                if url and not url.startswith("http"):
                    url = ""
                name = name or str(media.get("title") or "").strip()
                desc = desc or str(media.get("description") or "").strip()
            if entry.get("name") and not name:
                name = str(entry.get("name")).strip()
            if entry.get("url") and not url:
                url = str(entry.get("url")).strip()
    return {"url": url, "name": name, "source": source, "desc": desc}


def _parse_saved_record(rec: dict[str, Any], default_collection: str = "") -> dict[str, Any] | None:
    if not isinstance(rec, dict):
        return None
    ts = _parse_timestamp(rec.get("timestamp"))
    title = _clean_text(rec.get("title") or "", 500)
    att = _extract_attachments_info(rec.get("attachments"))
    lvs = _extract_label_values(rec)

    url = att["url"] or lvs.get("url") or lvs.get("link") or lvs.get("uri") or str(rec.get("url") or "")
    item_title = att["name"] or lvs.get("title") or lvs.get("name") or title
    author = att["source"] or lvs.get("source") or lvs.get("author") or _guess_author_from_title(title)
    content = att["desc"] or lvs.get("description") or (title if title and title != item_title else "")
    collection = default_collection or lvs.get("collection") or lvs.get("saved collection") or str(rec.get("collection") or "")

    if not item_title and not url and not content:
        return None
    return {
        "is_saved": True,
        "is_shared": False,
        "title": item_title,
        "content": content,
        "author": author,
        "url": url,
        "collection": collection,
        "timestamp": ts,
        "source": "export",
    }


def _parse_post_record(rec: dict[str, Any], only_shared: bool = True) -> dict[str, Any] | None:
    if not isinstance(rec, dict):
        return None
    ts = _parse_timestamp(rec.get("timestamp"))
    title = _clean_text(rec.get("title") or "", 500)
    att = _extract_attachments_info(rec.get("attachments"))
    lvs = _extract_label_values(rec)

    caption_parts = []
    if isinstance(rec.get("data"), list):
        for d in rec["data"]:
            if isinstance(d, dict) and d.get("post"):
                caption_parts.append(str(d["post"]).strip())
    if rec.get("content"):
        caption_parts.append(str(rec["content"]).strip())
    caption = "\n".join(p for p in caption_parts if p)

    url = att["url"] or lvs.get("url") or lvs.get("link") or str(rec.get("url") or "")
    t_lower = title.lower()
    looks_shared = (
        any(tok in t_lower for tok in _SHARE_TITLE_PATTERNS)
        or bool(url)
        or bool(att["source"])
    )
    if only_shared and not looks_shared:
        return None

    item_title = att["name"] or lvs.get("title") or title or (caption.splitlines()[0][:140] if caption else "")
    author = att["source"] or lvs.get("source") or _guess_author_from_title(title)
    content = caption or att["desc"] or (title if title != item_title else "")

    if not item_title and not url and not content:
        return None
    return {
        "is_saved": False,
        "is_shared": True,
        "title": item_title,
        "content": content,
        "author": author,
        "url": url,
        "collection": "",
        "timestamp": ts,
        "source": "export",
    }


def parse_facebook_json_data(
    raw_data: Any,
    filename: str = "",
    only_shared: bool = True,
    default_kind: str = "auto",
) -> list[dict[str, Any]]:
    """Phân tích một đối tượng JSON từ Facebook Export hoặc file JSON danh sách bài viết."""
    data = fix_fb_encoding(raw_data)
    fname = (filename or "").lower()
    items: list[dict[str, Any]] = []

    if isinstance(data, dict):
        # 1. Saved items & collections (DYI chuẩn)
        for key in ("saves_v2", "saved_items_v2", "saved_items"):
            if isinstance(data.get(key), list):
                for rec in data[key]:
                    parsed = _parse_saved_record(rec)
                    if parsed:
                        items.append(parsed)
        for key in ("saved_collections_v2", "saved_collections"):
            if isinstance(data.get(key), list):
                for col_obj in data[key]:
                    if not isinstance(col_obj, dict):
                        continue
                    col_name = str(col_obj.get("title") or col_obj.get("name") or "").strip()
                    sub_list = (
                        col_obj.get("items")
                        or col_obj.get("saves")
                        or col_obj.get("attachments")
                        or []
                    )
                    if isinstance(sub_list, list):
                        for rec in sub_list:
                            parsed = _parse_saved_record(rec, default_collection=col_name)
                            if parsed:
                                items.append(parsed)
                    else:
                        parsed = _parse_saved_record(col_obj, default_collection=col_name)
                        if parsed:
                            items.append(parsed)

        # 2. Posts / Shared posts (wrapper dict)
        for key in ("posts_v2", "posts", "your_posts", "shared_posts"):
            if isinstance(data.get(key), list):
                for rec in data[key]:
                    parsed = _parse_post_record(rec, only_shared=only_shared)
                    if parsed:
                        items.append(parsed)

        # 3. Export lại từ chính FuxRead-M ({ "items": [...] })
        if isinstance(data.get("items"), list) and not items:
            for rec in data["items"]:
                if isinstance(rec, dict):
                    items.append(rec)

        return items

    if isinstance(data, list):
        is_saved_file = (
            default_kind == "saved"
            or "saved" in fname
            or "save_" in fname
            or "collection" in fname
        )
        is_shared_file = (
            default_kind == "shared"
            or "post" in fname
            or "share" in fname
        )
        for rec in data:
            if not isinstance(rec, dict):
                continue
            # Nếu là record chuẩn FuxRead-M (đã có is_saved/is_shared hoặc kind)
            if "is_saved" in rec or "is_shared" in rec or rec.get("kind") in ("saved", "shared"):
                items.append(rec)
                continue
            if is_saved_file and not is_shared_file:
                parsed = _parse_saved_record(rec)
            elif is_shared_file and not is_saved_file:
                parsed = _parse_post_record(rec, only_shared=only_shared)
            else:
                # Tự suy đoán theo nội dung record
                t = str(rec.get("title") or "").lower()
                if "saved" in t or "đã lưu" in t:
                    parsed = _parse_saved_record(rec)
                else:
                    parsed = _parse_post_record(rec, only_shared=only_shared)
            if parsed:
                items.append(parsed)

    return items


def import_uploaded_bytes(
    raw_bytes: bytes,
    filename: str,
    only_shared: bool = True,
    default_kind: str = "auto",
) -> dict[str, Any]:
    """Đọc file .zip hoặc .json do người dùng tải lên từ Facebook Export."""
    fname = (filename or "upload.json").strip()
    lower = fname.lower()
    all_items: list[dict[str, Any]] = []
    files_parsed: list[str] = []

    if lower.endswith(".zip"):
        try:
            zf = zipfile.ZipFile(io.BytesIO(raw_bytes))
        except zipfile.BadZipFile:
            return {"ok": False, "error": "File ZIP không hợp lệ hoặc bị hỏng."}
        with zf:
            for info in zf.infolist():
                if info.is_dir():
                    continue
                name_l = info.filename.lower()
                if not name_l.endswith(".json"):
                    continue
                # Chỉ đọc các file liên quan tới saved / posts / shares để tránh đọc thừa file hệ thống
                relevant = any(
                    kw in name_l for kw in ("saved", "save_", "your_posts", "posts_", "/posts/", "share", "collection")
                )
                if not relevant:
                    continue
                if info.file_size > 40 * 1024 * 1024:
                    continue
                try:
                    raw = json.loads(zf.read(info).decode("utf-8", errors="replace"))
                except Exception:
                    continue
                parsed = parse_facebook_json_data(
                    raw, filename=info.filename, only_shared=only_shared, default_kind=default_kind
                )
                if parsed:
                    all_items.extend(parsed)
                    files_parsed.append(info.filename)
    else:
        try:
            raw = json.loads(raw_bytes.decode("utf-8", errors="replace"))
        except Exception as e:
            return {"ok": False, "error": f"Không đọc được file JSON: {e}"}
        parsed = parse_facebook_json_data(
            raw, filename=fname, only_shared=only_shared, default_kind=default_kind
        )
        all_items.extend(parsed)
        files_parsed.append(fname)

    saved_count = sum(1 for x in all_items if x.get("is_saved") or x.get("kind") == "saved")
    shared_count = sum(1 for x in all_items if x.get("is_shared") or x.get("kind") == "shared")

    res = upsert_items(
        all_items,
        source="export",
        detail=f"{fname} ({len(files_parsed)} file JSON)",
    )
    return {
        "ok": True,
        "filename": fname,
        "files_parsed": files_parsed,
        "parsed_total": len(all_items),
        "saved_count": saved_count,
        "shared_count": shared_count,
        **res,
    }


# ─────────────────────── Export (JSON / CSV / Markdown) ───────────────────────

def export_posts_payload(items: list[dict[str, Any]], fmt: str = "json") -> tuple[bytes, str, str]:
    fmt = (fmt or "json").lower()
    if fmt == "csv":
        buf = io.StringIO()
        w = csv.writer(buf)
        w.writerow(["Loai", "Tieu de", "Tac gia / Nguon", "Bo suu tap", "Tags", "Ngay", "Link", "Noi dung", "Ghi chu"])
        for it in items:
            loai = "Saved + Shared" if (it["is_saved"] and it["is_shared"]) else ("Saved" if it["is_saved"] else "Shared")
            dt = datetime.fromtimestamp(it["timestamp"]).strftime("%Y-%m-%d %H:%M") if it.get("timestamp") else ""
            w.writerow([
                loai, it["title"], it["author"], it["collection"],
                ", ".join(it.get("tags") or []), dt, it["url"],
                it["content"].replace("\n", " "), it["note"].replace("\n", " "),
            ])
        return ("\ufeff" + buf.getvalue()).encode("utf-8"), "text/csv; charset=utf-8", "fb-saved-shared.csv"

    if fmt == "md":
        lines = ["# Facebook Bài đã lưu & Đã chia sẻ", ""]
        for it in items:
            badges = []
            if it["is_saved"]:
                badges.append("Đã lưu")
            if it["is_shared"]:
                badges.append("Đã share")
            if it["collection"]:
                badges.append(f"Bộ sưu tập: {it['collection']}")
            dt = datetime.fromtimestamp(it["timestamp"]).strftime("%Y-%m-%d") if it.get("timestamp") else ""
            title = it["title"] or "(Không tiêu đề)"
            link_part = f"[{title}]({it['url']})" if it["url"] else title
            lines.append(f"## {link_part}")
            meta_line = " | ".join(p for p in [", ".join(badges), it["author"], dt] if p)
            if meta_line:
                lines.append(f"- {meta_line}")
            if it["tags"]:
                lines.append(f"- Tags: {', '.join('#' + t for t in it['tags'])}")
            if it["content"]:
                lines.append("")
                lines.append(it["content"])
            if it["note"]:
                lines.append("")
                lines.append(f"> Ghi chú: {it['note']}")
            lines.append("")
        return "\n".join(lines).encode("utf-8"), "text/markdown; charset=utf-8", "fb-saved-shared.md"

    return (
        json.dumps({"items": items, "count": len(items)}, ensure_ascii=False, indent=2).encode("utf-8"),
        "application/json; charset=utf-8",
        "fb-saved-shared.json",
    )


def build_extension_zip() -> bytes | None:
    if not EXTENSION_DIR.exists():
        return None
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for p in sorted(EXTENSION_DIR.rglob("*")):
            if p.is_file() and not p.name.startswith("."):
                zf.write(p, p.relative_to(EXTENSION_DIR).as_posix())
    return buf.getvalue()


# ═══════════════════════ PHÂN TÍCH CHỦ ĐỀ, QUÉT GITHUB & CACHE ẢNH ═══════════════════════

_GH_URL_RE = re.compile(
    r"(?:https?://)?(?:www\.)?github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)",
    re.I,
)
_GH_MENTION_RE = re.compile(
    r"\b([A-Za-z0-9_.-]{2,39}/[A-Za-z0-9_.-]{2,80})\s+(?:on\s+github|trên\s+github)\b",
    re.I,
)
_YT_URL_RE = re.compile(
    r"https?://(?:www\.|m\.)?(?:youtube\.com/(?:watch\?[^\s\"'<>]+|shorts/[A-Za-z0-9_-]+)|youtu\.be/[A-Za-z0-9_-]+)",
    re.I,
)
_GENERIC_URL_RE = re.compile(r"https?://[^\s\"'<>)\]]+", re.I)

_GH_SKIP_OWNERS = {
    "topics", "explore", "features", "pricing", "login", "signup", "settings",
    "orgs", "sponsors", "about", "marketplace", "trending", "collections",
    "search", "notifications", "issues", "pulls", "new", "site", "enterprise",
}

_TOPIC_RULES: list[tuple[str, list[str]]] = [
    ("AI & Agent", [
        "ai agent", "llm", "chatgpt", "claude", "gemini", "ollama", "mcp", "prompt",
        "rag", "openai", "anthropic", "copilot", "deep learning", "trí tuệ nhân tạo",
        "mô hình ai", "dựng 3d bằng ai", "agentic", "cursor", "windsurf", "n8n",
        "comfyui", "stable diffusion", "midjourney", "whisper", "tts", "voice ai",
    ]),
    ("Lập trình & Open Source", [
        "github.com", "mã nguồn mở", "open source", "opensource", "source code", "repo",
        "python", "javascript", "typescript", "react", "nextjs", "next.js", "fastapi",
        "docker", "kubernetes", "api", "sdk", "cli", "framework", "library", "thư viện",
        "engine", "plugin", "extension", "git clone", "npm", "pip install", "code", "dev",
    ]),
    ("Thiết kế & UI/UX", [
        "ui/ux", "ui ", "ux ", "giao diện", "figma", "tailwind", "css", "animation",
        "hiệu ứng", "thiết kế", "design system", "component", "landing page", "web design",
        "3d", "blender", "glb", "stl", "shader", "motion",
    ]),
    ("Video & Sáng tạo nội dung", [
        "youtube", "tiktok", "capcut", "premiere", "edit video", "dựng video", "quay video",
        "reels", "shorts", "thumbnail", "kịch bản", "content", "livestream", "podcast",
    ]),
    ("Marketing & Kiếm tiền", [
        "affiliate", "tiếp thị liên kết", "shopee", "tiktok shop", "bán hàng", "marketing",
        "chạy ads", "facebook ads", "meta ads", "seo", "kinh doanh", "doanh thu", "mmo",
        "dropship", "phễu", "chốt đơn", "kiếm tiền", "hoa hồng",
    ]),
    ("Công cụ & Năng suất", [
        "công cụ", "tool", "app", "ứng dụng", "phần mềm", "miễn phí", "tự động hoá",
        "automation", "workflow", "notion", "obsidian", "second brain", "tối ưu",
    ]),
    ("Giải trí / Truyện / Phim", [
        "phần 1", "tập ", "review phim", "truyện", "tiên hiệp", "huyền huyễn", "thức tỉnh",
        "tu tiên", "cường hóa", "anime", "manga", "manhua", "phim hay", "nhạc", "game",
    ]),
]


def _normalize_link_list(val: Any) -> list[str]:
    if isinstance(val, str):
        raw = [val]
    elif isinstance(val, list):
        raw = [str(x or "").strip() for x in val]
    else:
        raw = []
    seen = set()
    out = []
    for u in raw:
        if not u or not u.startswith(("http://", "https://")):
            continue
        nu = normalize_url(u)
        k = nu.lower()
        if k not in seen:
            seen.add(k)
            out.append(nu[:1000])
    return out[:25]


def extract_github_repos(*texts: str) -> list[dict[str, Any]]:
    """Quét mọi link/nhắc tới GitHub (github.com/owner/repo hoặc 'owner/repo on GitHub')."""
    blob = "\n".join(str(t or "") for t in texts if t)
    seen = set()
    repos: list[dict[str, Any]] = []

    def _add(owner: str, repo: str):
        o = owner.strip(".,;:/\"'()[]{}")
        r = repo.strip(".,;:/\"'()[]{}")
        if r.lower().endswith(".git"):
            r = r[:-4]
        if not o or not r or o.lower() in _GH_SKIP_OWNERS:
            return
        if len(o) < 2 or len(r) < 2:
            return
        slug = f"{o}/{r}"
        key = slug.lower()
        if key in seen:
            return
        seen.add(key)
        repos.append({
            "repo": slug,
            "url": f"https://github.com/{slug}",
            "stars": 0,
            "language": "",
            "description": "",
            "homepage": "",
        })

    for m in _GH_URL_RE.finditer(blob):
        _add(m.group(1), m.group(2))
    for m in _GH_MENTION_RE.finditer(blob):
        parts = m.group(1).split("/", 1)
        if len(parts) == 2:
            _add(parts[0], parts[1])
    return repos[:12]


def _merge_github_lists(old_list: list[dict[str, Any]], new_list: list[dict[str, Any]]) -> list[dict[str, Any]]:
    by_key: dict[str, dict[str, Any]] = {}
    for g in (old_list or []):
        if isinstance(g, dict) and g.get("repo"):
            by_key[g["repo"].lower()] = dict(g)
    for g in (new_list or []):
        if isinstance(g, dict) and g.get("repo"):
            k = g["repo"].lower()
            if k not in by_key:
                by_key[k] = dict(g)
            else:
                cur = by_key[k]
                for fld in ("stars", "language", "description", "homepage", "url"):
                    if g.get(fld) and not cur.get(fld):
                        cur[fld] = g[fld]
    return list(by_key.values())[:12]


def _classify_topic(title: str, content: str, url: str = "", gh_repos: list[dict[str, Any]] | None = None) -> tuple[str, list[str]]:
    text = f"{title}\n{content}\n{url}".lower()
    if gh_repos:
        text += "\n" + " ".join(f"{g.get('repo','')} {g.get('description','')} {g.get('language','')}" for g in gh_repos).lower()

    best_topic = "Khác"
    best_score = 0
    matched_tags: list[str] = []

    for topic_name, keywords in _TOPIC_RULES:
        score = 0
        hits = []
        for kw in keywords:
            if kw in text:
                score += 2 if len(kw) >= 6 else 1
                hits.append(kw.strip())
        if topic_name == "Lập trình & Open Source" and gh_repos:
            score += 3
        if score > best_score:
            best_score = score
            best_topic = topic_name
            matched_tags = hits[:4]

    if best_score == 0:
        best_topic = "Khác"
    tags = []
    if gh_repos:
        tags.append("github")
    for h in matched_tags:
        clean = re.sub(r"[^a-zA-Z0-9\u00C0-\u024F\u1E00-\u1EFF -]", "", h).strip().replace(" ", "-")
        if 2 <= len(clean) <= 24:
            tags.append(clean.lower())
    return best_topic, _normalize_tags(tags)[:5]


def _extract_quick_summary_and_purpose(title: str, content: str, gh_repos: list[dict[str, Any]]) -> tuple[str, str]:
    base_txt = (content or title or "").strip()
    # Làm sạch các dòng ngắn rác ("Video • ...", "Xem thêm", URL trần)
    lines = [
        ln.strip() for ln in base_txt.splitlines()
        if ln.strip() and not re.match(r"^(?:video\s*[•·]|xem thêm|see more|https?://\S+)$", ln.strip(), re.I)
    ]
    joined = " ".join(lines)
    joined = re.sub(r"\s{2,}", " ", joined).strip()
    summary = joined[:280] + ("…" if len(joined) > 280 else "")

    purpose = ""
    # Nếu có mô tả GitHub repo → ưu tiên nêu công dụng công cụ từ repo + câu mô tả trong bài
    gh_descs = [f"{g['repo']}: {g['description']}" for g in gh_repos if g.get("description")]
    if gh_descs:
        purpose = " | ".join(gh_descs[:2])[:400]
    else:
        # Tìm câu có cấu trúc định nghĩa công cụ ("X là công cụ / engine / thư viện / framework / giúp...")
        m_def = re.search(
            r"([^.!?\n]{3,90}\s+(?:là\s+(?:engine|công cụ|tool|thư viện|framework|nền tảng|app|ứng dụng|plugin|extension|mã nguồn mở)|giúp\s+|dùng để\s+|hỗ trợ\s+|is\s+a\s+)[^.!?\n]{8,220})",
            joined,
            re.I,
        )
        if m_def:
            purpose = m_def.group(1).strip()
        elif gh_repos:
            purpose = f"Mã nguồn / công cụ open-source trên GitHub ({', '.join(g['repo'] for g in gh_repos[:3])})."
    return summary, purpose


def quick_analyze_fields(title: str, content: str, url: str = "", extra_links: list[str] | None = None) -> dict[str, Any]:
    extra_blob = "\n".join(extra_links or [])
    gh = extract_github_repos(title, content, url, extra_blob)
    topic, tags = _classify_topic(title, content, url, gh)
    summary, purpose = _extract_quick_summary_and_purpose(title, content, gh)
    return {
        "topic": topic,
        "summary": summary,
        "tool_purpose": purpose,
        "github_links": gh,
        "tags": tags,
    }


async def _fetch_youtube_github_links(urls: list[str]) -> tuple[list[dict[str, Any]], str]:
    """Nếu bài Facebook có gắn link YouTube, tự động đọc mô tả video YouTube để gom link GitHub."""
    yt_urls = []
    for u in urls:
        for m in _YT_URL_RE.finditer(u or ""):
            yt_urls.append(m.group(0))
    if not yt_urls:
        return [], ""

    import httpx
    found: list[dict[str, Any]] = []
    extra_desc = ""
    for yurl in list(dict.fromkeys(yt_urls))[:2]:
        try:
            async with httpx.AsyncClient(timeout=12, follow_redirects=True) as c:
                r = await c.get(yurl, headers={"User-Agent": "Mozilla/5.0", "Accept-Language": "vi,en;q=0.9"})
            if r.status_code != 200:
                continue
            html_txt = r.text
            # YouTube nhúng shortDescription trong ytInitialPlayerResponse JSON
            m_desc = re.search(r'"shortDescription"\s*:\s*"((?:\\.|[^"\\])*)"', html_txt)
            if m_desc:
                try:
                    desc = json.loads('"' + m_desc.group(1) + '"')
                except Exception:
                    desc = m_desc.group(1)
                extra_desc += "\n" + desc[:2000]
                found = _merge_github_lists(found, extract_github_repos(desc))
        except Exception:
            continue
    return found, extra_desc.strip()


async def _enrich_github_repos(repos: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Gọi GitHub REST API công khai lấy số sao, ngôn ngữ & mô tả công dụng thật của repo."""
    if not repos:
        return []
    import httpx
    headers = {"Accept": "application/vnd.github+json", "User-Agent": "FuxRead-M"}
    gh_tok = os.getenv("GITHUB_TOKEN", "").strip()
    if gh_tok:
        headers["Authorization"] = f"Bearer {gh_tok}"

    out: list[dict[str, Any]] = []
    async with httpx.AsyncClient(timeout=12) as c:
        for g in repos[:8]:
            item = dict(g)
            slug = item.get("repo", "")
            if slug and not item.get("description"):
                try:
                    r = await c.get(f"https://api.github.com/repos/{slug}", headers=headers)
                    if r.status_code == 200:
                        d = r.json()
                        item["stars"] = int(d.get("stargazers_count") or 0)
                        item["language"] = str(d.get("language") or "")
                        item["description"] = str(d.get("description") or "")[:360]
                        item["homepage"] = str(d.get("homepage") or "")[:300]
                        item["url"] = str(d.get("html_url") or item["url"])
                except Exception:
                    pass
            out.append(item)
    return out


async def _cache_thumbnail(post_id: str, image_url: str) -> str:
    """Tải & lưu cục bộ ảnh thumbnail để không bị hết hạn link CDN Facebook."""
    if not image_url or not image_url.startswith(("http://", "https://")):
        return ""
    THUMB_DIR.mkdir(parents=True, exist_ok=True)
    # Kiểm tra nếu đã có file sẵn
    for ext in (".jpg", ".png", ".webp"):
        cand = THUMB_DIR / f"{post_id}{ext}"
        if cand.is_file() and cand.stat().st_size > 500:
            return cand.name
    import httpx
    try:
        async with httpx.AsyncClient(timeout=15, follow_redirects=True) as c:
            r = await c.get(image_url, headers={"User-Agent": "Mozilla/5.0"})
        if r.status_code != 200 or len(r.content) < 500 or len(r.content) > 8 * 1024 * 1024:
            return ""
        ct = (r.headers.get("content-type") or "").lower()
        ext = ".png" if "png" in ct else ".webp" if "webp" in ct else ".jpg"
        fname = f"{post_id}{ext}"
        (THUMB_DIR / fname).write_bytes(r.content)
        return fname
    except Exception:
        return ""


def get_thumbnail_file(post_id: str) -> Path | None:
    if not THUMB_DIR.exists():
        return None
    for ext in (".jpg", ".png", ".webp"):
        p = THUMB_DIR / f"{post_id}{ext}"
        if p.is_file():
            return p
    return None


async def _try_llm_analyze(title: str, content: str, author: str, gh_repos: list[dict[str, Any]], yt_desc: str = "") -> dict[str, Any] | None:
    """Nếu người dùng đã cấu hình API key LLM (Gemini/OpenAI/OpenRouter/Groq) trong settings, gọi phân tích sâu bằng tiếng Việt."""
    try:
        s = cfgmod.read_settings() or {}
    except Exception:
        return None

    gh_summary = "\n".join(
        f"- {g['repo']} ({g.get('language','')}, {g.get('stars',0)}⭐): {g.get('description','')}"
        for g in gh_repos
    )
    prompt = (
        "Phân tích bài viết Facebook sau và trả về DUY NHẤT một JSON hợp lệ (không markdown) với các trường:\n"
        '{"topic": "chọn 1 trong: AI & Agent | Lập trình & Open Source | Thiết kế & UI/UX | Video & Sáng tạo nội dung | Marketing & Kiếm tiền | Công cụ & Năng suất | Giải trí / Truyện / Phim | Kiến thức & Học tập | Khác",\n'
        ' "summary": "Tóm tắt nội dung chính bài viết bằng tiếng Việt ngắn gọn 1-2 câu",\n'
        ' "tool_purpose": "Nếu bài giới thiệu công cụ/source/repo thì nêu rõ công dụng chính bằng tiếng Việt (1-2 câu); nếu không phải công cụ thì để chuỗi rỗng",\n'
        ' "tags": ["3-5 tag ngắn không dấu hoặc tiếng Việt"]}\n\n'
        f"Tiêu đề: {title[:300]}\nTác giả: {author[:100]}\nNội dung:\n{content[:1800]}\n"
        + (f"\nMô tả video YouTube kèm theo:\n{yt_desc[:900]}\n" if yt_desc else "")
        + (f"\nGitHub Repos phát hiện được:\n{gh_summary}\n" if gh_summary else "")
    )

    import httpx
    # Ưu tiên nhà cung cấp có API key sẵn trong settings (OpenAI / OpenRouter / Groq / Gemini)
    providers_cfg = s.get("providers") or {}
    openai_key = (
        (providers_cfg.get("openai") or {}).get("api_key")
        or s.get("openai_api_key")
        or os.getenv("OPENAI_API_KEY", "")
    ).strip()
    openrouter_key = (
        (providers_cfg.get("openrouter") or {}).get("api_key")
        or s.get("openrouter_api_key")
        or os.getenv("OPENROUTER_API_KEY", "")
    ).strip()
    groq_key = (
        (providers_cfg.get("groq") or {}).get("api_key")
        or s.get("groq_api_key")
        or os.getenv("GROQ_API_KEY", "")
    ).strip()
    gemini_key = (
        (providers_cfg.get("gemini") or {}).get("api_key")
        or s.get("gemini_api_key")
        or os.getenv("GEMINI_API_KEY", "")
    ).strip()

    raw_text = ""
    try:
        async with httpx.AsyncClient(timeout=22) as c:
            if gemini_key:
                r = await c.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={gemini_key}",
                    json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseMimeType": "application/json"}},
                )
                if r.status_code == 200:
                    raw_text = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "")
            elif openai_key or openrouter_key or groq_key:
                if groq_key:
                    ep, key, model = "https://api.groq.com/openai/v1/chat/completions", groq_key, "llama-3.3-70b-versatile"
                elif openrouter_key:
                    ep, key, model = "https://openrouter.ai/api/v1/chat/completions", openrouter_key, "google/gemini-2.0-flash-001"
                else:
                    ep, key, model = "https://api.openai.com/v1/chat/completions", openai_key, "gpt-4o-mini"
                r = await c.post(
                    ep,
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "messages": [{"role": "user", "content": prompt}],
                        "temperature": 0.2,
                        "response_format": {"type": "json_object"},
                    },
                )
                if r.status_code == 200:
                    raw_text = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content")) or ""
    except Exception:
        return None

    if not raw_text:
        return None
    raw_text = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw_text.strip())
    try:
        parsed = json.loads(raw_text)
        if isinstance(parsed, dict) and parsed.get("topic"):
            return parsed
    except Exception:
        pass
    return None


async def analyze_post(post_id: str) -> dict[str, Any]:
    """Phân tích sâu 1 bài viết: cache ảnh, quét link GitHub (cả trong mô tả YouTube), gọi GitHub API & phân loại chủ đề + công dụng."""
    with _LOCK:
        conn = _connect()
        try:
            row = conn.execute("SELECT * FROM fb_posts WHERE id = ?", (post_id,)).fetchone()
            if not row:
                return {"ok": False, "error": "Không tìm thấy bài viết"}
            ex = _row_to_dict(row)
        finally:
            conn.close()

    # 1. Cache ảnh cục bộ nếu có image_url
    local_img = await _cache_thumbnail(post_id, ex["image_url"])

    # 2. Quét GitHub từ bài viết + extra_links + mô tả video YouTube (nếu có)
    all_texts = [ex["title"], ex["content"], ex["url"], *ex["extra_links"]]
    gh_repos = _merge_github_lists(ex["github_links"], extract_github_repos(*all_texts))
    yt_gh, yt_desc = await _fetch_youtube_github_links(all_texts)
    gh_repos = _merge_github_lists(gh_repos, yt_gh)

    # 3. Gọi GitHub API lấy stars, language, description cho từng repo
    gh_repos = await _enrich_github_repos(gh_repos)

    # 4. Phân tích bằng rule thông minh + nâng cấp bằng AI model nếu đã cấu hình
    topic, auto_tags = _classify_topic(ex["title"], ex["content"] + "\n" + yt_desc, ex["url"], gh_repos)
    summary, purpose = _extract_quick_summary_and_purpose(ex["title"], ex["content"], gh_repos)
    llm = await _try_llm_analyze(ex["title"], ex["content"], ex["author"], gh_repos, yt_desc=yt_desc)
    used_ai = False
    if llm:
        used_ai = True
        topic = _clean_text(llm.get("topic") or topic, 80)
        summary = _clean_text(llm.get("summary") or summary, 1200)
        if llm.get("tool_purpose") is not None:
            purpose = _clean_text(llm.get("tool_purpose"), 1000)
        auto_tags = _normalize_tags(auto_tags + _normalize_tags(llm.get("tags")))

    merged_tags = _normalize_tags(list(ex["tags"]) + auto_tags)
    clean_author = _clean_author(ex["author"])
    now = int(time.time())

    with _LOCK:
        conn = _connect()
        try:
            conn.execute(
                """
                UPDATE fb_posts
                SET author=?, local_image=COALESCE(NULLIF(?, ''), local_image),
                    topic=?, summary=?, github_links=?, tool_purpose=?,
                    tags=?, analyzed_at=?, updated_at=?
                WHERE id=?
                """,
                (
                    clean_author,
                    local_img,
                    topic,
                    summary,
                    json.dumps(gh_repos, ensure_ascii=False),
                    purpose,
                    json.dumps(merged_tags, ensure_ascii=False),
                    now,
                    now,
                    post_id,
                ),
            )
            updated_row = conn.execute("SELECT * FROM fb_posts WHERE id = ?", (post_id,)).fetchone()
            item = _row_to_dict(updated_row)
            _sync_fts_row(conn, item)
            conn.commit()
        finally:
            conn.close()

    return {"ok": True, "used_ai": used_ai, "item": item}


async def analyze_batch(only_unanalyzed: bool = True, limit: int = 30) -> dict[str, Any]:
    with _LOCK:
        conn = _connect()
        try:
            if only_unanalyzed:
                rows = conn.execute(
                    "SELECT id FROM fb_posts WHERE analyzed_at = 0 ORDER BY timestamp DESC LIMIT ?",
                    (max(1, min(int(limit or 30), 100)),),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id FROM fb_posts ORDER BY timestamp DESC LIMIT ?",
                    (max(1, min(int(limit or 30), 100)),),
                ).fetchall()
            ids = [r["id"] for r in rows]
        finally:
            conn.close()

    analyzed = 0
    github_found = 0
    used_ai_count = 0
    for pid in ids:
        r = await analyze_post(pid)
        if r.get("ok"):
            analyzed += 1
            if r.get("used_ai"):
                used_ai_count += 1
            github_found += len((r.get("item") or {}).get("github_links") or [])

    if analyzed:
        _broadcast_event({
            "type": "sync",
            "source": "analyze",
            "added": 0,
            "updated": analyzed,
            "detail": f"Phân tích {analyzed} bài ({github_found} GitHub repo)",
            "at": int(time.time()),
        })
    return {
        "ok": True,
        "analyzed": analyzed,
        "github_found": github_found,
        "used_ai_count": used_ai_count,
    }
