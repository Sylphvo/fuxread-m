"""Creator Studio Backend — YouTube Data API v3, TikTok Content Posting API v2 & TikTok Shop Affiliate v2.

Lưu thông tin xác thực mã hoá bằng Fernet (`secrets_store`) tại `STATE_DIR/creator_accounts.json`
và lưu Kho Link Affiliate + Lịch sử đăng video tại SQLite `STATE_DIR/creator_studio.db`.

Hỗ trợ:
  1. YouTube Studio (Google OAuth 2.0):
     - Đăng nhập 1 chạm (OAuth2 web flow, tự gia hạn access_token qua refresh_token)
     - Xem thông tin kênh, danh sách video đầy đủ thống kê, tải video resumable + thumbnail,
       cập nhật thông tin/quyền riêng tư, xoá video, đọc/trả lời bình luận, quản lý playlist.
  2. TikTok Creator Studio (TikTok API v2 — OAuth 2.0 + PKCE S256):
     - Đăng nhập TikTok Creator, xem hồ sơ & thống kê kênh, liệt kê video gần đây,
       query creator_info, đăng video dạng Nháp Hộp thư (Inbox Draft) hoặc Đăng thẳng (Direct Post)
       theo chuẩn chunked upload của Content Posting API v2, kiểm tra trạng thái xử lý.
  3. TikTok Shop & Affiliate Kiếm Tiền (TikTok Shop Open API v2 — OAuth2 + HMAC-SHA256):
     - Uỷ quyền OAuth2 / nhập token, tìm sản phẩm Affiliate hoa hồng cao, tạo link tiếp thị liên kết,
       xem đơn hàng & tổng hoa hồng 7–30 ngày, quản lý Kho Link Affiliate cá nhân.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import math
import mimetypes
import os
import re
import secrets
import sqlite3
import threading
import time
import urllib.parse
from pathlib import Path
from typing import Any

import httpx

import config as cfgmod
import secrets_store

ACCOUNTS_PATH = cfgmod.STATE_DIR / "creator_accounts.json"
DB_PATH = cfgmod.STATE_DIR / "creator_studio.db"

_LOCK = threading.RLock()
_OAUTH_PENDING: dict[str, dict[str, Any]] = {}
_OAUTH_TTL = 600

# ── API Constants ──
GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
YT_API = "https://www.googleapis.com/youtube/v3"
YT_UPLOAD_API = "https://www.googleapis.com/upload/youtube/v3"
YT_SCOPES = [
    "https://www.googleapis.com/auth/youtube",
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.force-ssl",
]

TIKTOK_AUTH_URL = "https://www.tiktok.com/v2/auth/authorize/"
TIKTOK_TOKEN_URL = "https://open.tiktokapis.com/v2/oauth/token/"
TIKTOK_API = "https://open.tiktokapis.com/v2"
TIKTOK_SCOPES = [
    "user.info.basic",
    "user.info.profile",
    "user.info.stats",
    "video.list",
    "video.upload",
    "video.publish",
]

TTS_AUTH_URL = "https://auth.tiktok-shops.com/oauth/authorize"
TTS_TOKEN_GET_URL = "https://auth.tiktok-shops.com/api/v2/token/get"
TTS_TOKEN_REFRESH_URL = "https://auth.tiktok-shops.com/api/v2/token/refresh"
TTS_DEFAULT_API_BASE = "https://open-api.tiktokglobalshop.com"

SHOPEE_PROD_HOST = "https://partner.shopeemobile.com"
SHOPEE_SANDBOX_HOST = "https://partner.test-stable.shopeemobile.com"
SHOPEE_AFF_GRAPHQL_URL = "https://open-api.affiliate.shopee.vn/graphql"

FB_GRAPH = "https://graph.facebook.com/v25.0"
FB_GRAPH_VIDEO = "https://graph-video.facebook.com/v25.0"
FB_OAUTH_URL = "https://www.facebook.com/v25.0/dialog/oauth"
FB_PAGE_SCOPES = [
    "pages_show_list",
    "pages_read_engagement",
    "pages_manage_posts",
    "pages_read_user_content",
]

_SECRET_KEYS = {
    "client_secret", "access_token", "refresh_token", "app_secret", "partner_key", "secret",
}


# ─────────────────────── SQLite (Affiliate Vault & Upload History) ───────────────────────

def _db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH), timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def _init_db() -> None:
    with _LOCK:
        conn = _db()
        try:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS affiliate_links (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL DEFAULT 'tiktok',
                    product_id TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    promo_url TEXT NOT NULL DEFAULT '',
                    price TEXT NOT NULL DEFAULT '',
                    commission_rate TEXT NOT NULL DEFAULT '',
                    est_commission TEXT NOT NULL DEFAULT '',
                    campaign TEXT NOT NULL DEFAULT '',
                    note TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_aff_created ON affiliate_links(created_at DESC);

                CREATE TABLE IF NOT EXISTS upload_history (
                    id TEXT PRIMARY KEY,
                    platform TEXT NOT NULL,
                    remote_id TEXT NOT NULL DEFAULT '',
                    title TEXT NOT NULL DEFAULT '',
                    mode TEXT NOT NULL DEFAULT '',
                    privacy TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'done',
                    url TEXT NOT NULL DEFAULT '',
                    file_name TEXT NOT NULL DEFAULT '',
                    created_at INTEGER NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_up_created ON upload_history(created_at DESC);
                """
            )
            conn.commit()
        finally:
            conn.close()


_init_db()


def record_upload(platform: str, remote_id: str, title: str, mode: str,
                  privacy: str, status: str, url: str = "", file_name: str = "") -> dict[str, Any]:
    uid = secrets.token_hex(8)
    now = int(time.time())
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO upload_history
                (id, platform, remote_id, title, mode, privacy, status, url, file_name, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (uid, platform, remote_id, title[:200], mode, privacy, status, url, file_name[:200], now),
            )
            conn.commit()
        finally:
            conn.close()
    return {
        "id": uid, "platform": platform, "remote_id": remote_id, "title": title,
        "mode": mode, "privacy": privacy, "status": status, "url": url,
        "file_name": file_name, "created_at": now,
    }


def list_uploads(limit: int = 40) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                "SELECT * FROM upload_history ORDER BY created_at DESC LIMIT ?",
                (max(1, min(int(limit or 40), 200)),),
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def list_affiliate_links(q: str = "", platform: str = "all", limit: int = 100) -> list[dict[str, Any]]:
    where = []
    params: list[Any] = []
    if platform and platform != "all":
        where.append("platform = ?")
        params.append(platform)
    if (q or "").strip():
        like = f"%{q.strip()}%"
        where.append("(title LIKE ? OR campaign LIKE ? OR product_id LIKE ? OR note LIKE ? OR promo_url LIKE ?)")
        params.extend([like, like, like, like, like])
    wsql = (" WHERE " + " AND ".join(where)) if where else ""
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute(
                f"SELECT * FROM affiliate_links{wsql} ORDER BY created_at DESC LIMIT ?",
                params + [max(1, min(int(limit or 100), 300))],
            ).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def save_affiliate_link(payload: dict[str, Any]) -> dict[str, Any]:
    lid = str(payload.get("id") or "").strip() or secrets.token_hex(8)
    now = int(time.time())
    rec = {
        "id": lid,
        "platform": str(payload.get("platform") or "tiktok").strip().lower()[:24],
        "product_id": str(payload.get("product_id") or "").strip()[:80],
        "title": str(payload.get("title") or "").strip()[:240],
        "promo_url": str(payload.get("promo_url") or "").strip()[:1500],
        "price": str(payload.get("price") or "").strip()[:60],
        "commission_rate": str(payload.get("commission_rate") or "").strip()[:40],
        "est_commission": str(payload.get("est_commission") or "").strip()[:60],
        "campaign": str(payload.get("campaign") or "").strip()[:100],
        "note": str(payload.get("note") or "").strip()[:1000],
        "created_at": now,
    }
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO affiliate_links
                (id, platform, product_id, title, promo_url, price, commission_rate, est_commission, campaign, note, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    platform=excluded.platform, product_id=excluded.product_id, title=excluded.title,
                    promo_url=excluded.promo_url, price=excluded.price, commission_rate=excluded.commission_rate,
                    est_commission=excluded.est_commission, campaign=excluded.campaign, note=excluded.note
                """,
                (
                    rec["id"], rec["platform"], rec["product_id"], rec["title"], rec["promo_url"],
                    rec["price"], rec["commission_rate"], rec["est_commission"], rec["campaign"],
                    rec["note"], rec["created_at"],
                ),
            )
            conn.commit()
        finally:
            conn.close()
    return rec


def delete_affiliate_link(link_id: str) -> bool:
    with _LOCK:
        conn = _db()
        try:
            cur = conn.execute("DELETE FROM affiliate_links WHERE id = ?", (link_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


# ─────────────────────── Encrypted Accounts Store ───────────────────────

def _read_raw_accounts() -> dict[str, Any]:
    with _LOCK:
        if ACCOUNTS_PATH.exists():
            try:
                d = json.loads(ACCOUNTS_PATH.read_text(encoding="utf-8"))
                if isinstance(d, dict):
                    return d
            except Exception:
                pass
        return {}


def _write_raw_accounts(data: dict[str, Any]) -> None:
    with _LOCK:
        ACCOUNTS_PATH.parent.mkdir(parents=True, exist_ok=True)
        tmp = ACCOUNTS_PATH.with_suffix(".tmp")
        tmp.write_text(json.dumps(data, ensure_ascii=False, indent=2), encoding="utf-8")
        os.replace(tmp, ACCOUNTS_PATH)


def get_account(slot: str) -> dict[str, Any]:
    raw = _read_raw_accounts().get(slot)
    if not isinstance(raw, dict):
        return {}
    out = dict(raw)
    for k in _SECRET_KEYS:
        if k in out and isinstance(out[k], str):
            out[k] = secrets_store.decrypt(out[k])
    return out


def save_account(slot: str, patch: dict[str, Any], replace: bool = False) -> dict[str, Any]:
    with _LOCK:
        all_acc = _read_raw_accounts()
        cur = {} if replace else get_account(slot)
        for k, v in (patch or {}).items():
            if v is None:
                continue
            cur[k] = v
        cur["updated_at"] = int(time.time())

        stored = dict(cur)
        for k in _SECRET_KEYS:
            if k in stored and isinstance(stored[k], str) and stored[k]:
                stored[k] = secrets_store.encrypt(stored[k])
        all_acc[slot] = stored
        _write_raw_accounts(all_acc)
        return cur


def disconnect_account(slot: str, keep_app_keys: bool = True) -> None:
    with _LOCK:
        cur = get_account(slot)
        if not cur:
            return
        if keep_app_keys:
            kept = {
                k: cur[k]
                for k in ("client_id", "client_secret", "client_key", "app_key", "app_secret", "api_base",
                          "partner_id", "partner_key", "sandbox", "app_id", "secret", "graphql_url")
                if cur.get(k) not in (None, "")
            }
            save_account(slot, kept, replace=True)
        else:
            all_acc = _read_raw_accounts()
            all_acc.pop(slot, None)
            _write_raw_accounts(all_acc)


def _prune_pending() -> None:
    now = time.time()
    for k in [k for k, v in _OAUTH_PENDING.items() if now - v.get("ts", 0) > _OAUTH_TTL]:
        _OAUTH_PENDING.pop(k, None)


def _pkce_pair() -> tuple[str, str]:
    verifier = secrets.token_urlsafe(48)
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    challenge = base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")
    return verifier, challenge


def _mask_secret(s: str) -> str:
    s = (s or "").strip()
    if not s:
        return ""
    if len(s) <= 8:
        return "••••••••"
    return s[:4] + "••••" + s[-4:]


def get_overview_status() -> dict[str, Any]:
    yt = get_account("youtube")
    tt = get_account("tiktok_creator")
    aff = get_account("tiktok_affiliate")
    sp = get_account("shopee")
    sp_aff = get_account("shopee_affiliate")
    fb = get_account("facebook_pages")

    # Fallback đọc cấu hình từ mcp_store nếu user đã nhập ở MCP Hub trước đó
    yt_connected = bool(yt.get("refresh_token") or yt.get("access_token"))
    tt_connected = bool(tt.get("access_token") or tt.get("refresh_token"))
    aff_connected = bool(aff.get("access_token") and aff.get("app_key") and aff.get("app_secret"))
    sp_connected = bool(sp.get("partner_id") and sp.get("partner_key") and sp.get("shop_id") and sp.get("access_token"))
    sp_aff_connected = bool(sp_aff.get("app_id") and sp_aff.get("secret"))
    fb_connected = bool(fb.get("access_token"))

    return {
        "ok": True,
        "youtube": {
            "connected": yt_connected,
            "has_client": bool(yt.get("client_id") and yt.get("client_secret")),
            "client_id": yt.get("client_id", ""),
            "client_secret_masked": _mask_secret(yt.get("client_secret", "")),
            "channel": yt.get("channel") or None,
            "updated_at": yt.get("updated_at", 0),
        },
        "tiktok_creator": {
            "connected": tt_connected,
            "has_client": bool(tt.get("client_key") and tt.get("client_secret")),
            "client_key": tt.get("client_key", ""),
            "client_secret_masked": _mask_secret(tt.get("client_secret", "")),
            "profile": tt.get("profile") or None,
            "updated_at": tt.get("updated_at", 0),
        },
        "tiktok_affiliate": {
            "connected": aff_connected,
            "has_client": bool(aff.get("app_key") and aff.get("app_secret")),
            "app_key": aff.get("app_key", ""),
            "app_secret_masked": _mask_secret(aff.get("app_secret", "")),
            "shop_cipher": aff.get("shop_cipher", ""),
            "api_base": aff.get("api_base") or TTS_DEFAULT_API_BASE,
            "shops": aff.get("shops") or [],
            "updated_at": aff.get("updated_at", 0),
        },
        "shopee": {
            "connected": sp_connected,
            "has_client": bool(sp.get("partner_id") and sp.get("partner_key")),
            "partner_id": sp.get("partner_id", ""),
            "partner_key_masked": _mask_secret(sp.get("partner_key", "")),
            "shop_id": sp.get("shop_id", ""),
            "sandbox": bool(sp.get("sandbox")),
            "shop_info": sp.get("shop_info") or None,
            "updated_at": sp.get("updated_at", 0),
        },
        "shopee_affiliate": {
            "connected": sp_aff_connected,
            "app_id": sp_aff.get("app_id", ""),
            "secret_masked": _mask_secret(sp_aff.get("secret", "")),
            "graphql_url": sp_aff.get("graphql_url") or SHOPEE_AFF_GRAPHQL_URL,
            "updated_at": sp_aff.get("updated_at", 0),
        },
        "facebook_pages": {
            "connected": fb_connected,
            "has_client": bool(fb.get("app_id") and fb.get("app_secret")),
            "app_id": fb.get("app_id", ""),
            "app_secret_masked": _mask_secret(fb.get("app_secret", "")),
            "pages": fb.get("pages") or [],
            "expires_at": int(fb.get("expires_at") or 0),
            "updated_at": fb.get("updated_at", 0),
        },
        "counts": {
            "affiliate_links": len(list_affiliate_links(limit=300)),
            "shopee_links": len(list_affiliate_links(platform="shopee", limit=300)),
            "uploads": len(list_uploads(limit=200)),
        },
    }


# ═══════════════════════ 1. YOUTUBE STUDIO (DATA API v3) ═══════════════════════

def youtube_oauth_start(redirect_uri: str, client_id: str = "", client_secret: str = "") -> dict[str, Any]:
    cur = get_account("youtube")
    cid = (client_id or cur.get("client_id") or "").strip()
    csec = (client_secret or cur.get("client_secret") or "").strip()
    if not cid or not csec:
        return {"ok": False, "error": "Cần nhập Google OAuth Client ID và Client Secret trước khi đăng nhập."}
    save_account("youtube", {"client_id": cid, "client_secret": csec})
    _prune_pending()
    state = secrets.token_urlsafe(24)
    _OAUTH_PENDING[state] = {
        "slot": "youtube",
        "client_id": cid,
        "client_secret": csec,
        "redirect_uri": redirect_uri,
        "ts": time.time(),
    }
    params = {
        "client_id": cid,
        "redirect_uri": redirect_uri,
        "response_type": "code",
        "scope": " ".join(YT_SCOPES),
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return {"ok": True, "auth_url": f"{GOOGLE_AUTH_URL}?{urllib.parse.urlencode(params)}", "redirect_uri": redirect_uri}


async def youtube_oauth_callback(code: str, state: str, error: str = "") -> dict[str, Any]:
    if error:
        return {"ok": False, "error": f"Google từ chối đăng nhập: {error}"}
    _prune_pending()
    p = _OAUTH_PENDING.pop(state or "", None)
    if not p or p.get("slot") != "youtube":
        return {"ok": False, "error": "Phiên OAuth YouTube đã hết hạn hoặc không hợp lệ. Hãy bấm Đăng nhập lại."}
    if not code:
        return {"ok": False, "error": "Thiếu mã xác thực (code) từ Google."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                GOOGLE_TOKEN_URL,
                data={
                    "code": code,
                    "client_id": p["client_id"],
                    "client_secret": p["client_secret"],
                    "redirect_uri": p["redirect_uri"],
                    "grant_type": "authorization_code",
                },
            )
        data = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Lỗi đổi token Google: {type(e).__name__}: {e}"}

    if r.status_code != 200 or not data.get("access_token"):
        msg = data.get("error_description") or data.get("error") or f"HTTP {r.status_code}"
        return {"ok": False, "error": f"Google trả lỗi token: {msg}"}

    cur = get_account("youtube")
    refresh_tok = str(data.get("refresh_token") or cur.get("refresh_token") or "").strip()
    expires_at = int(time.time()) + int(data.get("expires_in") or 3500)
    save_account("youtube", {
        "client_id": p["client_id"],
        "client_secret": p["client_secret"],
        "access_token": str(data["access_token"]),
        "refresh_token": refresh_tok,
        "expires_at": expires_at,
        "scopes": str(data.get("scope") or " ".join(YT_SCOPES)),
    })

    # Lấy thông tin kênh ngay sau khi đăng nhập
    ch = await youtube_get_channel()
    return {"ok": True, "channel": ch.get("channel") if ch.get("ok") else None}


async def youtube_access_token() -> tuple[str | None, str | None]:
    acc = get_account("youtube")
    tok = (acc.get("access_token") or "").strip()
    exp = int(acc.get("expires_at") or 0)
    if tok and (not exp or exp > time.time() + 90):
        return tok, None

    cid = (acc.get("client_id") or "").strip()
    csec = (acc.get("client_secret") or "").strip()
    rtok = (acc.get("refresh_token") or "").strip()
    if cid and csec and rtok:
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.post(
                    GOOGLE_TOKEN_URL,
                    data={
                        "client_id": cid,
                        "client_secret": csec,
                        "refresh_token": rtok,
                        "grant_type": "refresh_token",
                    },
                )
            data = r.json() if r.content else {}
            if r.status_code == 200 and data.get("access_token"):
                new_tok = str(data["access_token"])
                save_account("youtube", {
                    "access_token": new_tok,
                    "expires_at": int(time.time()) + int(data.get("expires_in") or 3500),
                })
                return new_tok, None
            err = data.get("error_description") or data.get("error") or f"HTTP {r.status_code}"
            return None, f"Không gia hạn được token YouTube: {err}"
        except Exception as e:
            return None, f"Lỗi kết nối Google OAuth: {type(e).__name__}: {e}"

    if tok:
        return tok, None
    return None, "Chưa đăng nhập YouTube. Hãy nhập Google Client ID/Secret rồi bấm Đăng nhập Google."


def _yt_err(r: httpx.Response) -> str:
    try:
        j = r.json()
        e = j.get("error")
        if isinstance(e, dict):
            return f"YouTube API ({r.status_code}): {e.get('message') or json.dumps(e, ensure_ascii=False)}"
    except Exception:
        pass
    return f"YouTube API ({r.status_code}): {(r.text or '')[:300]}"


async def youtube_get_channel() -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{YT_API}/channels",
                params={"part": "snippet,statistics,contentDetails", "mine": "true"},
                headers={"Authorization": f"Bearer {tok}"},
            )
        if r.status_code != 200:
            return {"ok": False, "error": _yt_err(r)}
        items = (r.json() or {}).get("items") or []
        if not items:
            return {"ok": False, "error": "Tài khoản Google này chưa tạo kênh YouTube."}
        ch = items[0]
        sn = ch.get("snippet") or {}
        st = ch.get("statistics") or {}
        thumbs = sn.get("thumbnails") or {}
        avatar = (thumbs.get("medium") or thumbs.get("default") or {}).get("url", "")
        info = {
            "channel_id": ch.get("id", ""),
            "title": sn.get("title", ""),
            "description": sn.get("description", ""),
            "custom_url": sn.get("customUrl", ""),
            "avatar": avatar,
            "subscribers": int(st.get("subscriberCount") or 0),
            "video_count": int(st.get("videoCount") or 0),
            "view_count": int(st.get("viewCount") or 0),
            "uploads_playlist": ((ch.get("contentDetails") or {}).get("relatedPlaylists") or {}).get("uploads", ""),
        }
        save_account("youtube", {"channel": info})
        return {"ok": True, "channel": info}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_list_videos(limit: int = 25) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    lim = max(1, min(int(limit or 25), 50))
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            ch_r = await c.get(
                f"{YT_API}/channels",
                params={"part": "contentDetails", "mine": "true"},
                headers={"Authorization": f"Bearer {tok}"},
            )
            if ch_r.status_code != 200:
                return {"ok": False, "error": _yt_err(ch_r)}
            ch_items = (ch_r.json() or {}).get("items") or []
            if not ch_items:
                return {"ok": True, "videos": []}
            uploads_id = ((ch_items[0].get("contentDetails") or {}).get("relatedPlaylists") or {}).get("uploads")
            if not uploads_id:
                return {"ok": True, "videos": []}

            pl_r = await c.get(
                f"{YT_API}/playlistItems",
                params={"part": "snippet,status", "playlistId": uploads_id, "maxResults": lim},
                headers={"Authorization": f"Bearer {tok}"},
            )
            if pl_r.status_code != 200:
                return {"ok": False, "error": _yt_err(pl_r)}
            pl_items = (pl_r.json() or {}).get("items") or []
            vid_ids = [
                (it.get("snippet") or {}).get("resourceId", {}).get("videoId")
                for it in pl_items
            ]
            vid_ids = [v for v in vid_ids if v]
            if not vid_ids:
                return {"ok": True, "videos": []}

            v_r = await c.get(
                f"{YT_API}/videos",
                params={"part": "snippet,status,statistics,contentDetails", "id": ",".join(vid_ids)},
                headers={"Authorization": f"Bearer {tok}"},
            )
            if v_r.status_code != 200:
                return {"ok": False, "error": _yt_err(v_r)}
            videos = []
            for v in (v_r.json() or {}).get("items") or []:
                sn = v.get("snippet") or {}
                st = v.get("status") or {}
                stats = v.get("statistics") or {}
                cd = v.get("contentDetails") or {}
                thumbs = sn.get("thumbnails") or {}
                thumb = (thumbs.get("medium") or thumbs.get("high") or thumbs.get("default") or {}).get("url", "")
                vid = v.get("id", "")
                videos.append({
                    "video_id": vid,
                    "title": sn.get("title", ""),
                    "description": sn.get("description", ""),
                    "tags": sn.get("tags") or [],
                    "category_id": sn.get("categoryId", "22"),
                    "published_at": sn.get("publishedAt", ""),
                    "thumbnail": thumb,
                    "privacy": st.get("privacyStatus", "private"),
                    "publish_at": st.get("publishAt", ""),
                    "duration": cd.get("duration", ""),
                    "views": int(stats.get("viewCount") or 0),
                    "likes": int(stats.get("likeCount") or 0),
                    "comments": int(stats.get("commentCount") or 0),
                    "url": f"https://www.youtube.com/watch?v={vid}",
                })
            return {"ok": True, "videos": videos}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_upload_video_bytes(
    video_bytes: bytes,
    filename: str,
    title: str,
    description: str = "",
    tags: list[str] | None = None,
    category_id: str = "22",
    privacy: str = "private",
    publish_at: str = "",
    made_for_kids: bool = False,
    thumb_bytes: bytes | None = None,
    thumb_filename: str = "",
) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    if not video_bytes:
        return {"ok": False, "error": "File video trống."}

    priv = (privacy or "private").strip().lower()
    if priv not in ("private", "unlisted", "public"):
        priv = "private"

    status_obj: dict[str, Any] = {
        "privacyStatus": "private" if publish_at else priv,
        "selfDeclaredMadeForKids": bool(made_for_kids),
    }
    if publish_at:
        status_obj["publishAt"] = publish_at.strip()

    meta = {
        "snippet": {
            "title": (title or Path(filename).stem or "Untitled Video").strip()[:100],
            "description": (description or "").strip()[:5000],
            "categoryId": str(category_id or "22").strip(),
        },
        "status": status_obj,
    }
    if tags:
        meta["snippet"]["tags"] = [t.strip() for t in tags if t.strip()][:30]

    mime = mimetypes.guess_type(filename)[0] or "video/mp4"
    file_size = len(video_bytes)

    try:
        async with httpx.AsyncClient(timeout=600) as c:
            init_r = await c.post(
                f"{YT_UPLOAD_API}/videos",
                params={"uploadType": "resumable", "part": "snippet,status"},
                headers={
                    "Authorization": f"Bearer {tok}",
                    "Content-Type": "application/json; charset=UTF-8",
                    "X-Upload-Content-Length": str(file_size),
                    "X-Upload-Content-Type": mime,
                },
                json=meta,
            )
            if init_r.status_code not in (200, 201):
                return {"ok": False, "error": _yt_err(init_r)}
            upload_url = init_r.headers.get("location")
            if not upload_url:
                return {"ok": False, "error": "YouTube không trả về upload location header."}

            up_r = await c.put(
                upload_url,
                headers={
                    "Authorization": f"Bearer {tok}",
                    "Content-Type": mime,
                    "Content-Length": str(file_size),
                },
                content=video_bytes,
            )
            if up_r.status_code not in (200, 201):
                return {"ok": False, "error": _yt_err(up_r)}
            j = up_r.json() if up_r.content else {}
            vid = j.get("id", "")

        thumb_ok = None
        thumb_err = None
        if vid and thumb_bytes:
            tr = await youtube_set_thumbnail_bytes(vid, thumb_bytes, thumb_filename or "thumb.jpg")
            thumb_ok = tr.get("ok")
            thumb_err = tr.get("error")

        url = f"https://www.youtube.com/watch?v={vid}" if vid else ""
        record_upload("youtube", vid, meta["snippet"]["title"], "upload", status_obj["privacyStatus"], "published", url, filename)
        return {
            "ok": True,
            "video_id": vid,
            "title": meta["snippet"]["title"],
            "privacy": status_obj["privacyStatus"],
            "url": url,
            "thumbnail_ok": thumb_ok,
            "thumbnail_error": thumb_err,
        }
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_set_thumbnail_bytes(video_id: str, image_bytes: bytes, filename: str = "thumb.jpg") -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    mime = mimetypes.guess_type(filename)[0] or "image/jpeg"
    try:
        async with httpx.AsyncClient(timeout=60) as c:
            r = await c.post(
                f"{YT_UPLOAD_API}/thumbnails/set",
                params={"videoId": video_id, "uploadType": "media"},
                headers={"Authorization": f"Bearer {tok}", "Content-Type": mime},
                content=image_bytes,
            )
        if r.status_code != 200:
            return {"ok": False, "error": _yt_err(r)}
        return {"ok": True, "video_id": video_id}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_update_video(video_id: str, patch: dict[str, Any]) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            cur_r = await c.get(
                f"{YT_API}/videos",
                params={"part": "snippet,status", "id": video_id},
                headers={"Authorization": f"Bearer {tok}"},
            )
            if cur_r.status_code != 200:
                return {"ok": False, "error": _yt_err(cur_r)}
            items = (cur_r.json() or {}).get("items") or []
            if not items:
                return {"ok": False, "error": f"Không tìm thấy video {video_id}"}
            sn = items[0].get("snippet") or {}
            st = items[0].get("status") or {}

            new_sn = {
                "title": str(patch.get("title") if "title" in patch else sn.get("title", ""))[:100],
                "description": str(patch.get("description") if "description" in patch else sn.get("description", ""))[:5000],
                "categoryId": str(patch.get("category_id") or sn.get("categoryId") or "22"),
            }
            if "tags" in patch:
                raw_tags = patch["tags"]
                if isinstance(raw_tags, str):
                    new_sn["tags"] = [t.strip() for t in raw_tags.split(",") if t.strip()]
                elif isinstance(raw_tags, list):
                    new_sn["tags"] = [str(t).strip() for t in raw_tags if str(t).strip()]
            elif sn.get("tags"):
                new_sn["tags"] = sn["tags"]

            new_st = {"privacyStatus": st.get("privacyStatus", "private")}
            if patch.get("privacy") in ("private", "unlisted", "public"):
                new_st["privacyStatus"] = patch["privacy"]

            r = await c.put(
                f"{YT_API}/videos",
                params={"part": "snippet,status"},
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
                json={"id": video_id, "snippet": new_sn, "status": new_st},
            )
            if r.status_code != 200:
                return {"ok": False, "error": _yt_err(r)}
            return {"ok": True, "video_id": video_id, "privacy": new_st["privacyStatus"]}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_delete_video(video_id: str) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.delete(
                f"{YT_API}/videos",
                params={"id": video_id},
                headers={"Authorization": f"Bearer {tok}"},
            )
        if r.status_code not in (200, 204):
            return {"ok": False, "error": _yt_err(r)}
        return {"ok": True, "deleted": video_id}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_list_comments(video_id: str, limit: int = 25) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{YT_API}/commentThreads",
                params={
                    "part": "snippet,replies",
                    "videoId": video_id,
                    "maxResults": max(1, min(int(limit or 25), 50)),
                    "order": "time",
                },
                headers={"Authorization": f"Bearer {tok}"},
            )
        if r.status_code != 200:
            return {"ok": False, "error": _yt_err(r)}
        comments = []
        for it in (r.json() or {}).get("items") or []:
            top = ((it.get("snippet") or {}).get("topLevelComment") or {})
            sn = top.get("snippet") or {}
            replies = [
                {
                    "id": rep.get("id"),
                    "author": (rep.get("snippet") or {}).get("authorDisplayName", ""),
                    "text": (rep.get("snippet") or {}).get("textOriginal", ""),
                    "published_at": (rep.get("snippet") or {}).get("publishedAt", ""),
                }
                for rep in ((it.get("replies") or {}).get("comments") or [])
            ]
            comments.append({
                "id": top.get("id", ""),
                "author": sn.get("authorDisplayName", ""),
                "avatar": sn.get("authorProfileImageUrl", ""),
                "text": sn.get("textOriginal") or sn.get("textDisplay", ""),
                "likes": int(sn.get("likeCount") or 0),
                "published_at": sn.get("publishedAt", ""),
                "replies": replies,
            })
        return {"ok": True, "comments": comments}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_reply_comment(parent_id: str, text: str) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    if not parent_id or not (text or "").strip():
        return {"ok": False, "error": "Thiếu parent_id hoặc nội dung trả lời."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{YT_API}/comments",
                params={"part": "snippet"},
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
                json={"snippet": {"parentId": parent_id, "textOriginal": text.strip()}},
            )
        if r.status_code not in (200, 201):
            return {"ok": False, "error": _yt_err(r)}
        return {"ok": True, "reply": r.json()}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_list_playlists(limit: int = 25) -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{YT_API}/playlists",
                params={"part": "snippet,status,contentDetails", "mine": "true", "maxResults": max(1, min(limit, 50))},
                headers={"Authorization": f"Bearer {tok}"},
            )
        if r.status_code != 200:
            return {"ok": False, "error": _yt_err(r)}
        pls = []
        for it in (r.json() or {}).get("items") or []:
            sn = it.get("snippet") or {}
            pls.append({
                "id": it.get("id", ""),
                "title": sn.get("title", ""),
                "description": sn.get("description", ""),
                "privacy": (it.get("status") or {}).get("privacyStatus", "private"),
                "item_count": int((it.get("contentDetails") or {}).get("itemCount") or 0),
                "url": f"https://www.youtube.com/playlist?list={it.get('id', '')}",
            })
        return {"ok": True, "playlists": pls}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def youtube_create_playlist(title: str, description: str = "", privacy: str = "private") -> dict[str, Any]:
    tok, err = await youtube_access_token()
    if err:
        return {"ok": False, "error": err}
    if not (title or "").strip():
        return {"ok": False, "error": "Thiếu tên playlist."}
    priv = privacy if privacy in ("private", "unlisted", "public") else "private"
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{YT_API}/playlists",
                params={"part": "snippet,status"},
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json"},
                json={
                    "snippet": {"title": title.strip()[:150], "description": (description or "").strip()[:5000]},
                    "status": {"privacyStatus": priv},
                },
            )
        if r.status_code not in (200, 201):
            return {"ok": False, "error": _yt_err(r)}
        j = r.json()
        return {"ok": True, "id": j.get("id"), "title": title.strip()}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


# ═══════════════════════ 2. TIKTOK CREATOR STUDIO (API v2) ═══════════════════════

def tiktok_oauth_start(redirect_uri: str, client_key: str = "", client_secret: str = "") -> dict[str, Any]:
    cur = get_account("tiktok_creator")
    ck = (client_key or cur.get("client_key") or "").strip()
    cs = (client_secret or cur.get("client_secret") or "").strip()
    if not ck or not cs:
        return {"ok": False, "error": "Cần nhập TikTok Client Key và Client Secret (từ developers.tiktok.com) trước khi đăng nhập."}
    save_account("tiktok_creator", {"client_key": ck, "client_secret": cs})
    _prune_pending()
    state = secrets.token_urlsafe(24)
    verifier, challenge = _pkce_pair()
    _OAUTH_PENDING[state] = {
        "slot": "tiktok_creator",
        "client_key": ck,
        "client_secret": cs,
        "verifier": verifier,
        "redirect_uri": redirect_uri,
        "ts": time.time(),
    }
    params = {
        "client_key": ck,
        "scope": ",".join(TIKTOK_SCOPES),
        "response_type": "code",
        "redirect_uri": redirect_uri,
        "state": state,
        "code_challenge": challenge,
        "code_challenge_method": "S256",
    }
    return {"ok": True, "auth_url": f"{TIKTOK_AUTH_URL}?{urllib.parse.urlencode(params)}", "redirect_uri": redirect_uri}


async def tiktok_oauth_callback(code: str, state: str, error: str = "") -> dict[str, Any]:
    if error:
        return {"ok": False, "error": f"TikTok từ chối đăng nhập: {error}"}
    _prune_pending()
    p = _OAUTH_PENDING.pop(state or "", None)
    if not p or p.get("slot") != "tiktok_creator":
        return {"ok": False, "error": "Phiên OAuth TikTok đã hết hạn hoặc không hợp lệ."}
    if not code:
        return {"ok": False, "error": "Thiếu mã xác thực (code) từ TikTok."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                TIKTOK_TOKEN_URL,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
                data={
                    "client_key": p["client_key"],
                    "client_secret": p["client_secret"],
                    "code": code,
                    "grant_type": "authorization_code",
                    "redirect_uri": p["redirect_uri"],
                    "code_verifier": p["verifier"],
                },
            )
        data = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Lỗi đổi token TikTok: {type(e).__name__}: {e}"}

    if r.status_code != 200 or not data.get("access_token"):
        msg = data.get("error_description") or data.get("message") or data.get("error") or f"HTTP {r.status_code}"
        return {"ok": False, "error": f"TikTok trả lỗi token: {msg}"}

    save_account("tiktok_creator", {
        "client_key": p["client_key"],
        "client_secret": p["client_secret"],
        "access_token": str(data["access_token"]),
        "refresh_token": str(data.get("refresh_token") or ""),
        "open_id": str(data.get("open_id") or ""),
        "expires_at": int(time.time()) + int(data.get("expires_in") or 86000),
        "scopes": str(data.get("scope") or ",".join(TIKTOK_SCOPES)),
    })
    prof = await tiktok_get_profile()
    return {"ok": True, "profile": prof.get("profile") if prof.get("ok") else None}


async def tiktok_access_token() -> tuple[str | None, str | None]:
    acc = get_account("tiktok_creator")
    tok = (acc.get("access_token") or "").strip()
    exp = int(acc.get("expires_at") or 0)
    if tok and (not exp or exp > time.time() + 120):
        return tok, None

    ck = (acc.get("client_key") or "").strip()
    cs = (acc.get("client_secret") or "").strip()
    rtok = (acc.get("refresh_token") or "").strip()
    if ck and cs and rtok:
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.post(
                    TIKTOK_TOKEN_URL,
                    headers={"Content-Type": "application/x-www-form-urlencoded"},
                    data={
                        "client_key": ck,
                        "client_secret": cs,
                        "grant_type": "refresh_token",
                        "refresh_token": rtok,
                    },
                )
            data = r.json() if r.content else {}
            if r.status_code == 200 and data.get("access_token"):
                new_tok = str(data["access_token"])
                save_account("tiktok_creator", {
                    "access_token": new_tok,
                    "refresh_token": str(data.get("refresh_token") or rtok),
                    "expires_at": int(time.time()) + int(data.get("expires_in") or 86000),
                })
                return new_tok, None
            msg = data.get("error_description") or data.get("error") or f"HTTP {r.status_code}"
            return None, f"Không gia hạn được token TikTok: {msg}"
        except Exception as e:
            return None, f"Lỗi gia hạn token TikTok: {type(e).__name__}: {e}"

    if tok:
        return tok, None
    return None, "Chưa đăng nhập TikTok Creator. Hãy nhập Client Key/Secret rồi bấm Đăng nhập TikTok."


def _tt_err(r: httpx.Response, j: dict | None = None) -> str:
    data = j if isinstance(j, dict) else {}
    err = data.get("error")
    if isinstance(err, dict) and err.get("code") not in (None, "", "ok"):
        return f"TikTok API [{err.get('code')}]: {err.get('message') or json.dumps(err, ensure_ascii=False)}"
    return f"TikTok API ({r.status_code}): {(r.text or '')[:300]}"


async def tiktok_get_profile() -> dict[str, Any]:
    tok, err = await tiktok_access_token()
    if err:
        return {"ok": False, "error": err}
    fields = "open_id,avatar_url,display_name,username,bio_description,follower_count,following_count,likes_count,video_count"
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{TIKTOK_API}/user/info/",
                params={"fields": fields},
                headers={"Authorization": f"Bearer {tok}"},
            )
        j = r.json() if r.content else {}
        if r.status_code != 200 or (j.get("error") or {}).get("code") not in (None, "", "ok"):
            return {"ok": False, "error": _tt_err(r, j)}
        u = ((j.get("data") or {}).get("user")) or {}
        save_account("tiktok_creator", {"profile": u})
        return {"ok": True, "profile": u}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def tiktok_list_videos(limit: int = 20) -> dict[str, Any]:
    tok, err = await tiktok_access_token()
    if err:
        return {"ok": False, "error": err}
    fields = "id,title,video_description,duration,cover_image_url,share_url,create_time,like_count,comment_count,share_count,view_count"
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{TIKTOK_API}/video/list/",
                params={"fields": fields},
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json; charset=UTF-8"},
                json={"max_count": max(1, min(int(limit or 20), 20))},
            )
        j = r.json() if r.content else {}
        if r.status_code != 200 or (j.get("error") or {}).get("code") not in (None, "", "ok"):
            return {"ok": False, "error": _tt_err(r, j)}
        vids = ((j.get("data") or {}).get("videos")) or []
        return {"ok": True, "videos": vids}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def tiktok_query_creator_info() -> dict[str, Any]:
    tok, err = await tiktok_access_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{TIKTOK_API}/post/publish/creator_info/query/",
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json; charset=UTF-8"},
            )
        j = r.json() if r.content else {}
        if r.status_code != 200 or (j.get("error") or {}).get("code") not in (None, "", "ok"):
            return {"ok": False, "error": _tt_err(r, j)}
        return {"ok": True, "creator_info": j.get("data") or {}}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def tiktok_upload_video_bytes(
    video_bytes: bytes,
    filename: str,
    title: str = "",
    mode: str = "inbox",  # "inbox" (Draft/Hộp thư) hoặc "direct" (Đăng thẳng)
    privacy_level: str = "SELF_ONLY",
    disable_comment: bool = False,
    disable_duet: bool = False,
    disable_stitch: bool = False,
) -> dict[str, Any]:
    """Đăng video lên TikTok qua Content Posting API v2 (chunked FILE_UPLOAD).

    - mode='inbox'  -> /v2/post/publish/inbox/video/init/ (đẩy vào Nháp trên app TikTok để gắn nhạc/giỏ hàng Affiliate)
    - mode='direct' -> /v2/post/publish/video/init/       (đăng trực tiếp lên kênh)
    """
    tok, err = await tiktok_access_token()
    if err:
        return {"ok": False, "error": err}
    if not video_bytes:
        return {"ok": False, "error": "File video trống."}

    video_size = len(video_bytes)
    # Quy tắc chunk của TikTok:
    # - Video <= 10 MB: 1 chunk bằng đúng video_size
    # - Video > 10 MB: chunk_size = 10 MB, total_chunk_count = floor(video_size / chunk_size), chunk cuối chứa phần dư
    if video_size <= 10 * 1024 * 1024:
        chunk_size = video_size
        total_chunks = 1
    else:
        chunk_size = 10 * 1024 * 1024
        total_chunks = max(1, video_size // chunk_size)

    source_info = {
        "source": "FILE_UPLOAD",
        "video_size": video_size,
        "chunk_size": chunk_size,
        "total_chunk_count": total_chunks,
    }

    is_direct = (mode or "inbox").strip().lower() == "direct"
    if is_direct:
        endpoint = f"{TIKTOK_API}/post/publish/video/init/"
        priv = (privacy_level or "SELF_ONLY").strip().upper()
        if priv not in ("PUBLIC_TO_EVERYONE", "MUTUAL_FOLLOW_FRIENDS", "FOLLOWER_OF_CREATOR", "SELF_ONLY"):
            priv = "SELF_ONLY"
        payload = {
            "post_info": {
                "title": (title or Path(filename).stem)[:2200],
                "privacy_level": priv,
                "disable_duet": bool(disable_duet),
                "disable_comment": bool(disable_comment),
                "disable_stitch": bool(disable_stitch),
            },
            "source_info": source_info,
        }
    else:
        endpoint = f"{TIKTOK_API}/post/publish/inbox/video/init/"
        priv = "INBOX_DRAFT"
        payload = {"source_info": source_info}

    mime = mimetypes.guess_type(filename)[0] or "video/mp4"
    try:
        async with httpx.AsyncClient(timeout=600) as c:
            init_r = await c.post(
                endpoint,
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json; charset=UTF-8"},
                json=payload,
            )
            init_j = init_r.json() if init_r.content else {}
            if init_r.status_code != 200 or (init_j.get("error") or {}).get("code") not in (None, "", "ok"):
                return {"ok": False, "error": _tt_err(init_r, init_j)}

            d = init_j.get("data") or {}
            publish_id = d.get("publish_id", "")
            upload_url = d.get("upload_url", "")
            if not upload_url:
                return {"ok": False, "error": "TikTok không trả về upload_url."}

            for idx in range(total_chunks):
                start = idx * chunk_size
                end = video_size if idx == total_chunks - 1 else (idx + 1) * chunk_size
                chunk = video_bytes[start:end]
                up_r = await c.put(
                    upload_url,
                    headers={
                        "Content-Type": mime,
                        "Content-Length": str(len(chunk)),
                        "Content-Range": f"bytes {start}-{end - 1}/{video_size}",
                    },
                    content=chunk,
                )
                if up_r.status_code not in (200, 201, 206):
                    return {"ok": False, "error": f"TikTok chunk upload lỗi ({up_r.status_code}): {(up_r.text or '')[:250]}"}

        record_upload(
            "tiktok", publish_id, title or Path(filename).stem,
            "direct" if is_direct else "inbox_draft", priv, "processing", "", filename,
        )
        return {
            "ok": True,
            "publish_id": publish_id,
            "mode": "direct" if is_direct else "inbox",
            "privacy_level": priv,
            "message": (
                "Đã đẩy video vào Hộp thư Nháp TikTok! Mở app TikTok → Thông báo → Nháp để gắn nhạc/giỏ hàng Affiliate và bấm đăng."
                if not is_direct
                else "Đã gửi video lên TikTok! Đang xử lý — kiểm tra trạng thái bằng publish_id."
            ),
        }
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def tiktok_publish_status(publish_id: str) -> dict[str, Any]:
    tok, err = await tiktok_access_token()
    if err:
        return {"ok": False, "error": err}
    if not (publish_id or "").strip():
        return {"ok": False, "error": "Thiếu publish_id."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{TIKTOK_API}/post/publish/status/fetch/",
                headers={"Authorization": f"Bearer {tok}", "Content-Type": "application/json; charset=UTF-8"},
                json={"publish_id": publish_id.strip()},
            )
        j = r.json() if r.content else {}
        if r.status_code != 200 or (j.get("error") or {}).get("code") not in (None, "", "ok"):
            return {"ok": False, "error": _tt_err(r, j)}
        return {"ok": True, "status": j.get("data") or {}}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


# ═══════════════════════ 3. TIKTOK SHOP & AFFILIATE (OPEN API v2) ═══════════════════════

def affiliate_oauth_start(app_key: str = "", app_secret: str = "", service_id: str = "") -> dict[str, Any]:
    cur = get_account("tiktok_affiliate")
    ak = (app_key or cur.get("app_key") or "").strip()
    asec = (app_secret or cur.get("app_secret") or "").strip()
    if not ak or not asec:
        return {"ok": False, "error": "Cần nhập App Key và App Secret từ TikTok Shop Partner Center."}
    save_account("tiktok_affiliate", {"app_key": ak, "app_secret": asec})
    _prune_pending()
    state = secrets.token_urlsafe(24)
    _OAUTH_PENDING[state] = {
        "slot": "tiktok_affiliate",
        "app_key": ak,
        "app_secret": asec,
        "ts": time.time(),
    }
    params = {"app_key": ak, "state": state}
    if service_id:
        params["service_id"] = service_id.strip()
    return {"ok": True, "auth_url": f"{TTS_AUTH_URL}?{urllib.parse.urlencode(params)}"}


async def affiliate_oauth_callback(code: str, state: str = "") -> dict[str, Any]:
    _prune_pending()
    p = _OAUTH_PENDING.pop(state or "", None) if state else None
    cur = get_account("tiktok_affiliate")
    ak = (p["app_key"] if p else cur.get("app_key") or "").strip()
    asec = (p["app_secret"] if p else cur.get("app_secret") or "").strip()
    if not ak or not asec:
        return {"ok": False, "error": "Thiếu App Key/App Secret TikTok Shop để đổi token."}
    if not code:
        return {"ok": False, "error": "Thiếu auth code từ TikTok Shop."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                TTS_TOKEN_GET_URL,
                params={
                    "app_key": ak,
                    "app_secret": asec,
                    "auth_code": code,
                    "grant_type": "authorized_code",
                },
            )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Lỗi đổi token TikTok Shop: {type(e).__name__}: {e}"}

    if j.get("code") not in (0, "0", None) or not (j.get("data") or {}).get("access_token"):
        return {"ok": False, "error": f"TikTok Shop token lỗi: {j.get('message') or json.dumps(j, ensure_ascii=False)}"}

    d = j["data"]
    save_account("tiktok_affiliate", {
        "app_key": ak,
        "app_secret": asec,
        "access_token": str(d["access_token"]),
        "refresh_token": str(d.get("refresh_token") or ""),
        "expires_at": int(d.get("access_token_expire_in") or (time.time() + 86400 * 6)),
        "seller_name": str(d.get("seller_name") or ""),
    })
    shops = await affiliate_list_shops()
    return {"ok": True, "shops": shops.get("shops") if shops.get("ok") else []}


def sign_tts(app_secret: str, path: str, params: dict[str, Any], raw_body: str = "") -> str:
    filtered = {
        k: str(v)
        for k, v in (params or {}).items()
        if k not in ("sign", "access_token") and v is not None
    }
    concat = "".join(f"{k}{filtered[k]}" for k in sorted(filtered.keys()))
    base = f"{app_secret}{path}{concat}{raw_body}{app_secret}"
    return hmac.new(app_secret.encode("utf-8"), base.encode("utf-8"), hashlib.sha256).hexdigest()


async def _tts_refresh_if_needed(acc: dict[str, Any]) -> dict[str, Any]:
    exp = int(acc.get("expires_at") or 0)
    rtok = (acc.get("refresh_token") or "").strip()
    if exp and exp < time.time() + 300 and rtok and acc.get("app_key") and acc.get("app_secret"):
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.get(
                    TTS_TOKEN_REFRESH_URL,
                    params={
                        "app_key": acc["app_key"],
                        "app_secret": acc["app_secret"],
                        "refresh_token": rtok,
                        "grant_type": "refresh_token",
                    },
                )
            j = r.json() if r.content else {}
            d = j.get("data") or {}
            if j.get("code") in (0, "0") and d.get("access_token"):
                return save_account("tiktok_affiliate", {
                    "access_token": str(d["access_token"]),
                    "refresh_token": str(d.get("refresh_token") or rtok),
                    "expires_at": int(d.get("access_token_expire_in") or (time.time() + 86400 * 6)),
                })
        except Exception:
            pass
    return acc


async def tts_call(method: str, path: str, *, params: dict[str, Any] | None = None,
                   body: dict[str, Any] | None = None, need_shop_cipher: bool = False) -> dict[str, Any]:
    acc = await _tts_refresh_if_needed(get_account("tiktok_affiliate"))
    ak = (acc.get("app_key") or "").strip()
    asec = (acc.get("app_secret") or "").strip()
    tok = (acc.get("access_token") or "").strip()
    if not (ak and asec and tok):
        return {"ok": False, "error": "Chưa kết nối TikTok Shop & Affiliate. Hãy nhập App Key, App Secret & Access Token (hoặc bấm Uỷ quyền OAuth)."}

    cipher = (acc.get("shop_cipher") or "").strip()
    if need_shop_cipher and not cipher:
        return {"ok": False, "error": "Thiếu Shop Cipher. Hãy bấm 'Lấy danh sách Shop' trước."}

    q: dict[str, Any] = {"app_key": ak, "timestamp": str(int(time.time()))}
    if need_shop_cipher and cipher:
        q["shop_cipher"] = cipher
    for k, v in (params or {}).items():
        if v is not None and v != "":
            q[k] = str(v)

    raw_body = ""
    if body is not None and method.upper() != "GET":
        raw_body = json.dumps(body, separators=(",", ":"), ensure_ascii=False)
    q["sign"] = sign_tts(asec, path, q, raw_body)

    api_base = (acc.get("api_base") or TTS_DEFAULT_API_BASE).strip().rstrip("/")
    try:
        async with httpx.AsyncClient(timeout=40) as c:
            if method.upper() == "GET":
                r = await c.get(api_base + path, params=q, headers={"x-tts-access-token": tok})
            else:
                r = await c.post(
                    api_base + path,
                    params=q,
                    headers={"x-tts-access-token": tok, "Content-Type": "application/json"},
                    content=raw_body.encode("utf-8"),
                )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"TikTok Shop API lỗi kết nối: {type(e).__name__}: {e}"}

    if isinstance(j, dict) and j.get("code") not in (0, "0", None):
        return {"ok": False, "error": f"TikTok Shop API [{j.get('code')}]: {j.get('message') or json.dumps(j, ensure_ascii=False)}"}
    return {"ok": True, "data": (j.get("data") if isinstance(j, dict) else j) or {}}


async def affiliate_list_shops() -> dict[str, Any]:
    r = await tts_call("GET", "/authorization/202309/shops", need_shop_cipher=False)
    if not r.get("ok"):
        return r
    shops = (r["data"].get("shops") if isinstance(r["data"], dict) else []) or []
    patch: dict[str, Any] = {"shops": shops}
    if shops and not get_account("tiktok_affiliate").get("shop_cipher"):
        first_cipher = shops[0].get("cipher") or shops[0].get("shop_cipher") or ""
        if first_cipher:
            patch["shop_cipher"] = first_cipher
    save_account("tiktok_affiliate", patch)
    return {"ok": True, "shops": shops}


async def affiliate_search_products(keyword: str = "", category_id: str = "", limit: int = 20) -> dict[str, Any]:
    body: dict[str, Any] = {}
    if (keyword or "").strip():
        body["title_keywords"] = [keyword.strip()]
    if (category_id or "").strip():
        body["category_id"] = category_id.strip()
    r = await tts_call(
        "POST", "/affiliate_creator/202405/products/search",
        params={"page_size": max(1, min(int(limit or 20), 50))},
        body=body,
        need_shop_cipher=False,
    )
    if not r.get("ok"):
        return r
    d = r["data"] if isinstance(r["data"], dict) else {}
    products = d.get("products") or d.get("items") or []
    return {"ok": True, "products": products, "raw": d}


async def affiliate_generate_link(product_id: str, title: str = "", price: str = "",
                                  commission_rate: str = "", est_commission: str = "",
                                  campaign: str = "", tags: list[str] | None = None) -> dict[str, Any]:
    if not (product_id or "").strip():
        return {"ok": False, "error": "Thiếu product_id."}
    body: dict[str, Any] = {}
    if tags:
        body["tags"] = tags
    r = await tts_call(
        "POST", f"/affiliate_creator/202407/products/{product_id.strip()}/promotion_link/generate",
        body=body,
        need_shop_cipher=False,
    )
    if not r.get("ok"):
        return r
    d = r["data"] if isinstance(r["data"], dict) else {}
    promo_url = (
        d.get("promotion_link")
        or d.get("product_promotion_link")
        or d.get("short_link")
        or d.get("url")
        or ""
    )
    saved = None
    if promo_url:
        saved = save_affiliate_link({
            "platform": "tiktok",
            "product_id": product_id.strip(),
            "title": title or f"TikTok Product #{product_id.strip()}",
            "promo_url": promo_url,
            "price": price,
            "commission_rate": commission_rate,
            "est_commission": est_commission,
            "campaign": campaign,
        })
    return {"ok": True, "promotion_link": promo_url, "saved": saved, "data": d}


async def affiliate_orders(days: int = 14, limit: int = 30) -> dict[str, Any]:
    now = int(time.time())
    d_cnt = max(1, min(int(days or 14), 30))
    r = await tts_call(
        "POST", "/affiliate_creator/202410/orders/search",
        params={"page_size": max(1, min(int(limit or 30), 50))},
        body={"create_time_ge": now - d_cnt * 86400, "create_time_lt": now},
        need_shop_cipher=False,
    )
    if not r.get("ok"):
        return r
    data = r["data"] if isinstance(r["data"], dict) else {}
    orders = data.get("orders") or []
    return {"ok": True, "orders": orders, "total": len(orders), "raw": data}


# ═══════════════════════ 4. SHOPEE SELLER (OPEN PLATFORM API v2) ═══════════════════════

def sign_shopee(partner_id: str, partner_key: str, path: str, timestamp: int,
                access_token: str = "", shop_id: str = "") -> str:
    """Chữ ký HMAC-SHA256 chuẩn Shopee Open Platform v2."""
    base = f"{partner_id}{path}{timestamp}{access_token}{shop_id}"
    return hmac.new(partner_key.encode("utf-8"), base.encode("utf-8"), hashlib.sha256).hexdigest()


def _shopee_host(acc: dict[str, Any]) -> str:
    return SHOPEE_SANDBOX_HOST if acc.get("sandbox") else SHOPEE_PROD_HOST


def shopee_oauth_start(redirect_uri: str, partner_id: str = "", partner_key: str = "",
                       sandbox: bool | None = None) -> dict[str, Any]:
    cur = get_account("shopee")
    pid = (partner_id or cur.get("partner_id") or "").strip()
    pkey = (partner_key or cur.get("partner_key") or "").strip()
    sb = bool(cur.get("sandbox")) if sandbox is None else bool(sandbox)
    if not pid or not pkey:
        return {"ok": False, "error": "Cần nhập Partner ID và Partner Key (từ open.shopee.com) trước khi uỷ quyền."}
    save_account("shopee", {"partner_id": pid, "partner_key": pkey, "sandbox": sb})

    path = "/api/v2/shop/auth_partner"
    ts = int(time.time())
    sign = sign_shopee(pid, pkey, path, ts)
    host = SHOPEE_SANDBOX_HOST if sb else SHOPEE_PROD_HOST
    params = {
        "partner_id": pid,
        "timestamp": str(ts),
        "sign": sign,
        "redirect": redirect_uri,
    }
    return {"ok": True, "auth_url": f"{host}{path}?{urllib.parse.urlencode(params)}", "redirect_uri": redirect_uri}


async def shopee_oauth_callback(code: str, shop_id: str) -> dict[str, Any]:
    cur = get_account("shopee")
    pid = (cur.get("partner_id") or "").strip()
    pkey = (cur.get("partner_key") or "").strip()
    if not pid or not pkey:
        return {"ok": False, "error": "Thiếu Partner ID / Partner Key Shopee để đổi token."}
    if not code or not shop_id:
        return {"ok": False, "error": "Thiếu mã code hoặc shop_id từ Shopee."}

    path = "/api/v2/auth/token/get"
    ts = int(time.time())
    sign = sign_shopee(pid, pkey, path, ts)
    host = _shopee_host(cur)
    pid_val = int(pid) if pid.isdigit() else pid
    sid_val = int(shop_id) if str(shop_id).isdigit() else shop_id
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{host}{path}",
                params={"partner_id": pid_val, "timestamp": ts, "sign": sign},
                json={"code": code, "partner_id": pid_val, "shop_id": sid_val},
            )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Lỗi đổi token Shopee: {type(e).__name__}: {e}"}

    if j.get("error") or not j.get("access_token"):
        return {"ok": False, "error": f"Shopee trả lỗi token: {j.get('message') or j.get('error') or json.dumps(j, ensure_ascii=False)}"}

    save_account("shopee", {
        "shop_id": str(shop_id),
        "access_token": str(j["access_token"]),
        "refresh_token": str(j.get("refresh_token") or ""),
        "expires_at": int(time.time()) + int(j.get("expire_in") or 14000),
    })
    info = await shopee_get_shop_info()
    return {"ok": True, "shop_info": info.get("shop_info") if info.get("ok") else None}


async def _shopee_refresh_if_needed(acc: dict[str, Any]) -> dict[str, Any]:
    exp = int(acc.get("expires_at") or 0)
    rtok = (acc.get("refresh_token") or "").strip()
    pid = (acc.get("partner_id") or "").strip()
    pkey = (acc.get("partner_key") or "").strip()
    sid = (acc.get("shop_id") or "").strip()
    if exp and exp < time.time() + 300 and rtok and pid and pkey and sid:
        path = "/api/v2/auth/access_token/get"
        ts = int(time.time())
        sign = sign_shopee(pid, pkey, path, ts)
        pid_val = int(pid) if pid.isdigit() else pid
        sid_val = int(sid) if sid.isdigit() else sid
        try:
            async with httpx.AsyncClient(timeout=20) as c:
                r = await c.post(
                    f"{_shopee_host(acc)}{path}",
                    params={"partner_id": pid_val, "timestamp": ts, "sign": sign},
                    json={"refresh_token": rtok, "partner_id": pid_val, "shop_id": sid_val},
                )
            j = r.json() if r.content else {}
            if not j.get("error") and j.get("access_token"):
                return save_account("shopee", {
                    "access_token": str(j["access_token"]),
                    "refresh_token": str(j.get("refresh_token") or rtok),
                    "expires_at": int(time.time()) + int(j.get("expire_in") or 14000),
                })
        except Exception:
            pass
    return acc


async def shopee_call(method: str, path: str, *, params: dict[str, Any] | None = None,
                      body: dict[str, Any] | None = None, files: Any = None,
                      shop_level: bool = True) -> dict[str, Any]:
    acc = await _shopee_refresh_if_needed(get_account("shopee"))
    pid = (acc.get("partner_id") or "").strip()
    pkey = (acc.get("partner_key") or "").strip()
    sid = (acc.get("shop_id") or "").strip()
    tok = (acc.get("access_token") or "").strip()
    if not (pid and pkey):
        return {"ok": False, "error": "Chưa cấu hình Partner ID & Partner Key Shopee."}
    if shop_level and not (sid and tok):
        return {"ok": False, "error": "Chưa kết nối Shop ID & Access Token Shopee."}

    ts = int(time.time())
    sign = sign_shopee(pid, pkey, path, ts, access_token=tok if shop_level else "", shop_id=sid if shop_level else "")
    q: dict[str, Any] = {
        "partner_id": int(pid) if pid.isdigit() else pid,
        "timestamp": ts,
        "sign": sign,
    }
    if shop_level:
        q["access_token"] = tok
        q["shop_id"] = int(sid) if sid.isdigit() else sid
    for k, v in (params or {}).items():
        if v is not None and v != "":
            q[k] = v

    url = _shopee_host(acc) + path
    try:
        async with httpx.AsyncClient(timeout=45) as c:
            if method.upper() == "GET":
                r = await c.get(url, params=q)
            elif files is not None:
                r = await c.post(url, params=q, files=files)
            else:
                r = await c.post(url, params=q, json=body or {})
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Shopee API lỗi kết nối: {type(e).__name__}: {e}"}

    if isinstance(j, dict) and j.get("error"):
        return {"ok": False, "error": f"Shopee API [{j.get('error')}]: {j.get('message') or json.dumps(j, ensure_ascii=False)}"}
    return {"ok": True, "data": j}


async def shopee_get_shop_info() -> dict[str, Any]:
    r = await shopee_call("GET", "/api/v2/shop/get_shop_info")
    if not r.get("ok"):
        return r
    d = r["data"] if isinstance(r["data"], dict) else {}
    info = {
        "shop_name": d.get("shop_name", ""),
        "region": d.get("region", ""),
        "status": d.get("status", ""),
        "is_cb": d.get("is_cb", False),
        "auth_time": d.get("auth_time", 0),
        "expire_time": d.get("expire_time", 0),
    }
    save_account("shopee", {"shop_info": info})
    return {"ok": True, "shop_info": info}


async def shopee_list_products(status: str = "NORMAL", limit: int = 20, offset: int = 0) -> dict[str, Any]:
    st = (status or "NORMAL").strip().upper()
    if st not in ("NORMAL", "BANNED", "DELETED", "UNLIST"):
        st = "NORMAL"
    r = await shopee_call(
        "GET", "/api/v2/product/get_item_list",
        params={"offset": max(0, int(offset or 0)), "page_size": max(1, min(int(limit or 20), 50)), "item_status": st},
    )
    if not r.get("ok"):
        return r
    resp = (r["data"] or {}).get("response") or {}
    items = resp.get("item") or []
    ids = [str(it.get("item_id")) for it in items if it.get("item_id")]
    if not ids:
        return {"ok": True, "total": int(resp.get("total_count") or 0), "items": []}

    det = await shopee_call("GET", "/api/v2/product/get_item_base_info", params={"item_id_list": ",".join(ids)})
    if not det.get("ok"):
        return {"ok": True, "total": int(resp.get("total_count") or len(ids)), "items": items}

    out = []
    for it in ((det["data"] or {}).get("response") or {}).get("item_list") or []:
        prices = it.get("price_info") or []
        stocks = (it.get("stock_info_v2") or {}).get("summary_info") or {}
        imgs = (it.get("image") or {}).get("image_url_list") or []
        out.append({
            "item_id": it.get("item_id"),
            "item_name": it.get("item_name", ""),
            "item_sku": it.get("item_sku", ""),
            "item_status": it.get("item_status", st),
            "category_id": it.get("category_id"),
            "price": prices[0].get("current_price") if prices else None,
            "original_price": prices[0].get("original_price") if prices else None,
            "currency": prices[0].get("currency") if prices else "VND",
            "stock": stocks.get("total_available_stock"),
            "image": imgs[0] if imgs else "",
        })
    return {"ok": True, "total": int(resp.get("total_count") or len(out)), "items": out}


async def shopee_upload_image_bytes(image_bytes: bytes, filename: str = "product.jpg") -> dict[str, Any]:
    mime = mimetypes.guess_type(filename)[0] or "image/jpeg"
    r = await shopee_call(
        "POST", "/api/v2/media_space/upload_image",
        files={"image": (filename, image_bytes, mime)},
        shop_level=False,
    )
    if not r.get("ok"):
        return r
    info = ((r["data"] or {}).get("response") or {}).get("image_info") or {}
    return {"ok": True, "image_id": info.get("image_id", ""), "image_url_list": info.get("image_url_list") or []}


async def shopee_create_product(payload: dict[str, Any]) -> dict[str, Any]:
    name = str(payload.get("item_name") or "").strip()
    desc = str(payload.get("description") or "").strip()
    if not name or not desc:
        return {"ok": False, "error": "Cần nhập tên và mô tả sản phẩm."}
    try:
        cat_id = int(payload["category_id"])
        price = float(payload["original_price"])
        stock = int(payload.get("normal_stock", 1))
        weight = float(payload.get("weight", 0.5))
    except Exception:
        return {"ok": False, "error": "Category ID, giá bán, tồn kho hoặc khối lượng không hợp lệ."}
    image_ids = payload.get("image_id_list") or []
    if isinstance(image_ids, str):
        image_ids = [x.strip() for x in image_ids.split(",") if x.strip()]
    if not image_ids:
        return {"ok": False, "error": "Cần ít nhất 1 ảnh (tải ảnh lên Media Space trước)."}

    status = str(payload.get("item_status") or "UNLIST").strip().upper()
    if status not in ("NORMAL", "UNLIST"):
        status = "UNLIST"

    body: dict[str, Any] = {
        "item_name": name,
        "description": desc,
        "category_id": cat_id,
        "original_price": price,
        "normal_stock": stock,
        "weight": weight,
        "item_status": status,
        "image": {"image_id_list": [str(i) for i in image_ids]},
        "logistic_info": payload.get("logistic_info") or [{"logistic_id": 5001, "enabled": True}],
        "brand": payload.get("brand") or {"brand_id": 0, "original_brand_name": "NoBrand"},
    }
    if payload.get("item_sku"):
        body["item_sku"] = str(payload["item_sku"]).strip()

    r = await shopee_call("POST", "/api/v2/product/add_item", body=body)
    if not r.get("ok"):
        return r
    return {"ok": True, "response": (r["data"] or {}).get("response")}


async def shopee_update_product(item_id: int, patch: dict[str, Any]) -> dict[str, Any]:
    out: dict[str, Any] = {"ok": True, "item_id": item_id}
    if patch.get("original_price") is not None and str(patch["original_price"]) != "":
        r = await shopee_call("POST", "/api/v2/product/update_price", body={
            "item_id": item_id,
            "price_list": [{"model_id": int(patch.get("model_id") or 0), "original_price": float(patch["original_price"])}],
        })
        if not r.get("ok"):
            return r
        out["price_update"] = (r["data"] or {}).get("response")
    if patch.get("normal_stock") is not None and str(patch["normal_stock"]) != "":
        r = await shopee_call("POST", "/api/v2/product/update_stock", body={
            "item_id": item_id,
            "stock_list": [{"model_id": int(patch.get("model_id") or 0), "seller_stock": [{"stock": int(patch["normal_stock"])}]}],
        })
        if not r.get("ok"):
            return r
        out["stock_update"] = (r["data"] or {}).get("response")
    info_body: dict[str, Any] = {"item_id": item_id}
    for k in ("item_name", "description", "item_status"):
        if patch.get(k) not in (None, ""):
            info_body[k] = patch[k]
    if len(info_body) > 1:
        r = await shopee_call("POST", "/api/v2/product/update_item", body=info_body)
        if not r.get("ok"):
            return r
        out["item_update"] = (r["data"] or {}).get("response")
    return out


async def shopee_list_orders(order_status: str = "", days: int = 7, limit: int = 20) -> dict[str, Any]:
    now = int(time.time())
    d_cnt = max(1, min(int(days or 7), 15))
    params: dict[str, Any] = {
        "time_range_field": "create_time",
        "time_from": now - d_cnt * 86400,
        "time_to": now,
        "page_size": max(1, min(int(limit or 20), 50)),
    }
    if (order_status or "").strip() and order_status.upper() != "ALL":
        params["order_status"] = order_status.strip().upper()

    r = await shopee_call("GET", "/api/v2/order/get_order_list", params=params)
    if not r.get("ok"):
        return r
    olist = ((r["data"] or {}).get("response") or {}).get("order_list") or []
    sns = [o.get("order_sn") for o in olist if o.get("order_sn")]
    if not sns:
        return {"ok": True, "count": 0, "orders": []}

    det = await shopee_call("GET", "/api/v2/order/get_order_detail", params={
        "order_sn_list": ",".join(sns),
        "response_optional_fields": "buyer_username,item_list,total_amount,shipping_carrier,order_status,create_time",
    })
    if not det.get("ok"):
        return {"ok": True, "count": len(sns), "orders": olist}
    orders = ((det["data"] or {}).get("response") or {}).get("order_list") or []
    return {"ok": True, "count": len(orders), "orders": orders}


async def shopee_ship_order(order_sn: str) -> dict[str, Any]:
    if not (order_sn or "").strip():
        return {"ok": False, "error": "Thiếu mã đơn order_sn."}
    r = await shopee_call("POST", "/api/v2/logistics/ship_order", body={"order_sn": order_sn.strip(), "dropoff": {}})
    if not r.get("ok"):
        return r
    return {"ok": True, "order_sn": order_sn.strip(), "response": (r["data"] or {}).get("response")}


# ═══════════════════════ 5. SHOPEE AFFILIATE OPEN API (GRAPHQL) ═══════════════════════

def sign_shopee_affiliate(app_id: str, secret: str, timestamp: int, payload_str: str) -> str:
    """Chữ ký SHA256 chuẩn Shopee Affiliate Open API: SHA256(AppId + Timestamp + Payload + Secret)."""
    raw = f"{app_id}{timestamp}{payload_str}{secret}"
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


async def shopee_affiliate_graphql(query: str, variables: dict[str, Any] | None = None) -> dict[str, Any]:
    acc = get_account("shopee_affiliate")
    app_id = (acc.get("app_id") or "").strip()
    secret = (acc.get("secret") or "").strip()
    if not app_id or not secret:
        return {"ok": False, "error": "Chưa cấu hình App ID & Secret của Shopee Affiliate Open API (affiliate.shopee.vn)."}

    url = (acc.get("graphql_url") or SHOPEE_AFF_GRAPHQL_URL).strip()
    body_obj: dict[str, Any] = {"query": query}
    if variables:
        body_obj["variables"] = variables
    payload_str = json.dumps(body_obj, separators=(",", ":"), ensure_ascii=False)
    ts = int(time.time())
    sig = sign_shopee_affiliate(app_id, secret, ts, payload_str)
    headers = {
        "Content-Type": "application/json",
        "Authorization": f"SHA256 Credential={app_id}, Timestamp={ts}, Signature={sig}",
    }
    try:
        async with httpx.AsyncClient(timeout=30) as c:
            r = await c.post(url, headers=headers, content=payload_str.encode("utf-8"))
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Shopee Affiliate API lỗi kết nối: {type(e).__name__}: {e}"}

    if j.get("errors"):
        msg = "; ".join(str(e.get("message") or e) for e in j["errors"])
        return {"ok": False, "error": f"Shopee Affiliate API lỗi: {msg}"}
    return {"ok": True, "data": j.get("data") or {}}


async def shopee_affiliate_search(keyword: str = "", limit: int = 20, sort_type: int = 2) -> dict[str, Any]:
    """Tìm sản phẩm Shopee hoa hồng cao (sortType: 1=Liên quan, 2=Bán chạy, 5=Hoa hồng cao)."""
    q = """
    query SearchOffer($keyword: String, $limit: Int, $sortType: Int) {
      productOfferV2(keyword: $keyword, limit: $limit, sortType: $sortType, page: 0) {
        nodes {
          itemId
          productName
          priceMin
          priceMax
          sales
          commissionRate
          commission
          offerLink
          productLink
          imageUrl
          shopName
        }
      }
    }
    """
    r = await shopee_affiliate_graphql(q, {
        "keyword": (keyword or "").strip(),
        "limit": max(1, min(int(limit or 20), 50)),
        "sortType": int(sort_type or 5),
    })
    if not r.get("ok"):
        return r
    nodes = ((r["data"].get("productOfferV2") or {}).get("nodes")) or []
    return {"ok": True, "products": nodes}


async def shopee_affiliate_short_link(origin_url: str, sub_ids: list[str] | None = None,
                                      title: str = "", price: str = "",
                                      commission_rate: str = "", campaign: str = "") -> dict[str, Any]:
    if not (origin_url or "").strip():
        return {"ok": False, "error": "Cần nhập đường dẫn sản phẩm Shopee gốc."}
    q = """
    mutation GenShort($originUrl: String!, $subIds: [String!]) {
      generateShortLink(input: { originUrl: $originUrl, subIds: $subIds }) {
        shortLink
      }
    }
    """
    subs = [s.strip() for s in (sub_ids or []) if s.strip()][:5]
    r = await shopee_affiliate_graphql(q, {"originUrl": origin_url.strip(), "subIds": subs})
    if not r.get("ok"):
        return r
    short_link = ((r["data"].get("generateShortLink") or {}).get("shortLink")) or ""
    saved = None
    if short_link:
        saved = save_affiliate_link({
            "platform": "shopee",
            "title": title or origin_url.strip()[:120],
            "promo_url": short_link,
            "price": price,
            "commission_rate": commission_rate,
            "campaign": campaign or (subs[0] if subs else ""),
        })
    return {"ok": True, "short_link": short_link, "saved": saved}


async def shopee_affiliate_conversions(days: int = 14, limit: int = 30) -> dict[str, Any]:
    now = int(time.time())
    d_cnt = max(1, min(int(days or 14), 30))
    q = """
    query ConvReport($start: Int64, $end: Int64, $limit: Int) {
      conversionReport(purchaseTimeStart: $start, purchaseTimeEnd: $end, limit: $limit) {
        nodes {
          conversionId
          purchaseTime
          conversionStatus
          grossCommission
          netCommission
          totalCommission
          utmContent
          orders {
            orderId
            orderStatus
          }
        }
      }
    }
    """
    r = await shopee_affiliate_graphql(q, {
        "start": now - d_cnt * 86400,
        "end": now,
        "limit": max(1, min(int(limit or 30), 50)),
    })
    if not r.get("ok"):
        return r
    nodes = ((r["data"].get("conversionReport") or {}).get("nodes")) or []
    return {"ok": True, "conversions": nodes}


# ═══════════════════════ 6. FACEBOOK FANPAGE STUDIO (GRAPH API v25.0) ═══════════════════════

def _fb_localhost_uri(uri: str) -> str:
    return (uri or "").replace("://127.0.0.1", "://localhost")


def facebook_oauth_start(redirect_uri: str, app_id: str = "", app_secret: str = "") -> dict[str, Any]:
    cur = get_account("facebook_pages")
    aid = (app_id or cur.get("app_id") or "").strip()
    asec = (app_secret or cur.get("app_secret") or "").strip()
    if not aid or not asec:
        return {"ok": False, "error": "Cần nhập App ID và App Secret (từ developers.facebook.com) trước khi đăng nhập."}
    save_account("facebook_pages", {"app_id": aid, "app_secret": asec})
    _prune_pending()
    state = secrets.token_urlsafe(24)
    redir = _fb_localhost_uri(redirect_uri)
    _OAUTH_PENDING[state] = {
        "slot": "facebook_pages",
        "app_id": aid,
        "app_secret": asec,
        "redirect_uri": redir,
        "ts": time.time(),
    }
    params = {
        "client_id": aid,
        "redirect_uri": redir,
        "scope": ",".join(FB_PAGE_SCOPES),
        "response_type": "code",
        "auth_type": "rerequest",
        "state": state,
    }
    return {"ok": True, "auth_url": f"{FB_OAUTH_URL}?{urllib.parse.urlencode(params)}", "redirect_uri": redir}


async def _fb_exchange_long_lived(app_id: str, app_secret: str, short_token: str) -> tuple[str, int]:
    try:
        async with httpx.AsyncClient(timeout=20) as c:
            r = await c.get(
                f"{FB_GRAPH}/oauth/access_token",
                params={
                    "grant_type": "fb_exchange_token",
                    "client_id": app_id,
                    "client_secret": app_secret,
                    "fb_exchange_token": short_token,
                },
            )
        j = r.json() if r.content else {}
        if r.status_code == 200 and j.get("access_token"):
            exp = int(time.time()) + int(j.get("expires_in") or 5184000)
            return str(j["access_token"]), exp
    except Exception:
        pass
    return short_token, int(time.time()) + 3600


async def facebook_oauth_callback(code: str, state: str, error: str = "", error_description: str = "") -> dict[str, Any]:
    if error:
        return {"ok": False, "error": f"Facebook từ chối: {error_description or error}"}
    _prune_pending()
    p = _OAUTH_PENDING.pop(state or "", None)
    if not p or p.get("slot") != "facebook_pages":
        return {"ok": False, "error": "Phiên OAuth Facebook đã hết hạn. Hãy bấm Đăng nhập lại."}
    if not code:
        return {"ok": False, "error": "Thiếu mã code từ Facebook."}

    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{FB_GRAPH}/oauth/access_token",
                params={
                    "client_id": p["app_id"],
                    "client_secret": p["app_secret"],
                    "redirect_uri": p["redirect_uri"],
                    "code": code,
                },
            )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"Lỗi đổi token Facebook: {type(e).__name__}: {e}"}

    if r.status_code != 200 or not j.get("access_token"):
        err_msg = (j.get("error") or {}).get("message") if isinstance(j.get("error"), dict) else str(j.get("error") or r.text[:200])
        return {"ok": False, "error": f"Facebook từ chối đổi token: {err_msg}"}

    long_tok, exp = await _fb_exchange_long_lived(p["app_id"], p["app_secret"], str(j["access_token"]))
    save_account("facebook_pages", {
        "app_id": p["app_id"],
        "app_secret": p["app_secret"],
        "access_token": long_tok,
        "expires_at": exp,
    })
    pages_res = await facebook_list_pages()
    return {"ok": True, "pages": pages_res.get("pages") if pages_res.get("ok") else []}


async def _fb_user_token() -> tuple[str | None, str | None]:
    acc = get_account("facebook_pages")
    tok = (acc.get("access_token") or "").strip()
    if not tok:
        return None, "Chưa đăng nhập Facebook Fanpage. Hãy nhập App ID + App Secret rồi bấm Đăng nhập Facebook."
    # Tự gia hạn nếu sắp hết hạn (còn < 5 ngày)
    exp = int(acc.get("expires_at") or 0)
    if exp and exp < time.time() + 5 * 86400 and acc.get("app_id") and acc.get("app_secret"):
        new_tok, new_exp = await _fb_exchange_long_lived(acc["app_id"], acc["app_secret"], tok)
        if new_tok != tok:
            save_account("facebook_pages", {"access_token": new_tok, "expires_at": new_exp})
            tok = new_tok
    return tok, None


def _fb_err(j: Any, status_code: int = 400) -> str:
    if isinstance(j, dict) and j.get("error"):
        e = j["error"]
        msg = e.get("message") if isinstance(e, dict) else str(e)
        return f"Facebook API ({status_code}): {msg}"
    return f"Facebook API lỗi ({status_code})"


async def facebook_list_pages() -> dict[str, Any]:
    tok, err = await _fb_user_token()
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{FB_GRAPH}/me/accounts",
                params={
                    "fields": "id,name,category,fan_count,followers_count,picture{url},access_token",
                    "limit": 100,
                    "access_token": tok,
                },
            )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    if r.status_code != 200 or j.get("error"):
        return {"ok": False, "error": _fb_err(j, r.status_code)}

    raw_pages = j.get("data") or []
    safe_pages = []
    token_map = {}
    for pg in raw_pages:
        pid = str(pg.get("id") or "")
        if not pid:
            continue
        safe_pages.append({
            "id": pid,
            "name": pg.get("name", ""),
            "category": pg.get("category", ""),
            "fan_count": int(pg.get("fan_count") or 0),
            "followers_count": int(pg.get("followers_count") or pg.get("fan_count") or 0),
            "picture": ((pg.get("picture") or {}).get("data") or {}).get("url", ""),
        })
        if pg.get("access_token"):
            token_map[pid] = secrets_store.encrypt(str(pg["access_token"]))
    save_account("facebook_pages", {"pages": safe_pages, "page_tokens": token_map})
    return {"ok": True, "pages": safe_pages}


async def _fb_page_token(page_id: str) -> tuple[str | None, str, str | None]:
    acc = get_account("facebook_pages")
    ptmap = acc.get("page_tokens") or {}
    pages = acc.get("pages") or []
    pid = str(page_id or "").strip()
    if not pid and pages:
        pid = str(pages[0].get("id") or "")
    if pid and pid in ptmap:
        ptok = secrets_store.decrypt(ptmap[pid])
        if ptok:
            pname = next((p.get("name", "") for p in pages if p.get("id") == pid), pid)
            return ptok, pname, None
    # Làm mới danh sách Trang từ Graph API nếu chưa có trong cache
    ref = await facebook_list_pages()
    if not ref.get("ok"):
        return None, "", ref.get("error")
    acc2 = get_account("facebook_pages")
    ptmap2 = acc2.get("page_tokens") or {}
    pages2 = acc2.get("pages") or []
    if not pid and pages2:
        pid = str(pages2[0].get("id") or "")
    if pid in ptmap2:
        pname = next((p.get("name", "") for p in pages2 if p.get("id") == pid), pid)
        return secrets_store.decrypt(ptmap2[pid]), pname, None
    return None, "", "Không tìm thấy quyền quản lý Fanpage này. Hãy bấm Kết nối lại và tick chọn Fanpage."


async def facebook_list_posts(page_id: str, limit: int = 20) -> dict[str, Any]:
    ptok, pname, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    pid = str(page_id or "").strip() or ((get_account("facebook_pages").get("pages") or [{}])[0].get("id", ""))
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{FB_GRAPH}/{pid}/published_posts",
                params={
                    "fields": "id,message,story,created_time,permalink_url,full_picture,shares,likes.summary(true).limit(0),comments.summary(true).limit(0)",
                    "limit": max(1, min(int(limit or 20), 50)),
                    "access_token": ptok,
                },
            )
        j = r.json() if r.content else {}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    if r.status_code != 200 or j.get("error"):
        return {"ok": False, "error": _fb_err(j, r.status_code)}

    posts = []
    for p in j.get("data") or []:
        posts.append({
            "id": p.get("id", ""),
            "message": p.get("message") or p.get("story") or "",
            "created_time": p.get("created_time", ""),
            "url": p.get("permalink_url", ""),
            "picture": p.get("full_picture", ""),
            "likes": int(((p.get("likes") or {}).get("summary") or {}).get("total_count") or 0),
            "comments": int(((p.get("comments") or {}).get("summary") or {}).get("total_count") or 0),
            "shares": int((p.get("shares") or {}).get("count") or 0),
        })
    return {"ok": True, "page_id": pid, "page_name": pname, "posts": posts}


async def facebook_publish_reel(
    page_id: str,
    media_bytes: bytes,
    description: str = "",
    title: str = "",
    first_comment: str = "",
    media_filename: str = "reel.mp4",
) -> dict[str, Any]:
    """Đăng Facebook Reels (dọc 9:16) qua Meta Graph API v25.0 3-step Reels Publishing API + First Comment."""
    ptok, pname, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    pid = str(page_id or "").strip() or ((get_account("facebook_pages").get("pages") or [{}])[0].get("id", ""))
    if not media_bytes:
        return {"ok": False, "error": "Cần có file video (.mp4) để đăng Facebook Reels."}

    msg = (description or "").strip()
    vtitle = (title or (msg.splitlines()[0][:80] if msg else "Reel")).strip()
    video_id = ""
    try:
        async with httpx.AsyncClient(timeout=300) as c:
            # Bước 1: Khởi tạo phiên upload Reels
            r1 = await c.post(
                f"{FB_GRAPH}/{pid}/video_reels",
                data={"upload_phase": "start", "access_token": ptok},
            )
            j1 = r1.json() if r1.content else {}
            if r1.status_code not in (200, 201) or j1.get("error") or not j1.get("video_id"):
                return {"ok": False, "error": _fb_err(j1, r1.status_code)}
            video_id = str(j1["video_id"])
            upload_url = str(j1.get("upload_url") or f"https://rupload.facebook.com/video-upload/v25.0/{video_id}")

            # Bước 2: Upload nhị phân video lên rupload.facebook.com
            r2 = await c.post(
                upload_url,
                headers={
                    "Authorization": f"OAuth {ptok}",
                    "offset": "0",
                    "file_size": str(len(media_bytes)),
                    "Content-Type": "application/octet-stream",
                },
                content=media_bytes,
            )
            j2 = r2.json() if r2.content else {}
            if r2.status_code not in (200, 201) or j2.get("error"):
                return {"ok": False, "error": _fb_err(j2, r2.status_code)}

            # Bước 3: Kết thúc & phát hành Reel công khai
            finish_data = {
                "upload_phase": "finish",
                "video_id": video_id,
                "video_state": "PUBLISHED",
                "description": msg,
                "access_token": ptok,
            }
            if vtitle:
                finish_data["title"] = vtitle
            r3 = await c.post(f"{FB_GRAPH}/{pid}/video_reels", data=finish_data)
            j3 = r3.json() if r3.content else {}
            if r3.status_code not in (200, 201) or j3.get("error"):
                return {"ok": False, "error": _fb_err(j3, r3.status_code)}

            # Bước 4: Tự động đăng Bình luận đầu tiên (First Comment Affiliate — có retry 1 lần nếu Meta đang xử lý video)
            fc_ok = None
            fc_err = None
            if video_id and (first_comment or "").strip():
                import asyncio as _aio
                for _attempt in range(2):
                    fc_r = await c.post(
                        f"{FB_GRAPH}/{video_id}/comments",
                        data={"message": first_comment.strip(), "access_token": ptok},
                    )
                    fc_j = fc_r.json() if fc_r.content else {}
                    if fc_r.status_code in (200, 201) and not fc_j.get("error"):
                        fc_ok = True
                        fc_err = None
                        break
                    fc_ok = False
                    fc_err = _fb_err(fc_j, fc_r.status_code)
                    if _attempt == 0:
                        await _aio.sleep(6)
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}

    reel_url = f"https://www.facebook.com/reel/{video_id}" if video_id else ""
    record_upload(
        "facebook", video_id,
        (vtitle or msg[:120] or f"REEL trên {pname}"),
        "reel", "first_comment" if fc_ok else "published", "published", reel_url, media_filename,
    )
    return {
        "ok": True,
        "post_id": video_id,
        "video_id": video_id,
        "page_name": pname,
        "url": reel_url,
        "first_comment_ok": fc_ok,
        "first_comment_error": fc_err,
    }


async def facebook_publish_post(
    page_id: str,
    message: str,
    post_type: str = "text",  # "text" | "photo" | "video" | "reel"
    link: str = "",
    first_comment: str = "",
    media_bytes: bytes | None = None,
    media_filename: str = "",
    video_title: str = "",
) -> dict[str, Any]:
    """Đăng bài chữ / ảnh / video / Facebook Reels lên Fanpage + tùy chọn TỰ ĐỘNG bình luận đầu tiên (First Comment Affiliate)."""
    ptype = (post_type or "text").strip().lower()
    if ptype == "reel":
        return await facebook_publish_reel(
            page_id=page_id,
            media_bytes=media_bytes or b"",
            description=message,
            title=video_title,
            first_comment=first_comment,
            media_filename=media_filename or "reel.mp4",
        )
    ptok, pname, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    pid = str(page_id or "").strip() or ((get_account("facebook_pages").get("pages") or [{}])[0].get("id", ""))
    msg = (message or "").strip()

    if ptype == "text" and not msg and not link:
        return {"ok": False, "error": "Cần nhập nội dung bài viết."}
    if ptype in ("photo", "video") and not media_bytes:
        return {"ok": False, "error": f"Cần chọn file {'ảnh' if ptype == 'photo' else 'video'} trước khi đăng."}

    created_post_id = ""
    try:
        async with httpx.AsyncClient(timeout=300) as c:
            if ptype == "photo":
                mime = mimetypes.guess_type(media_filename or "photo.jpg")[0] or "image/jpeg"
                r = await c.post(
                    f"{FB_GRAPH}/{pid}/photos",
                    data={"caption": msg, "published": "true", "access_token": ptok},
                    files={"source": (media_filename or "photo.jpg", media_bytes, mime)},
                )
                j = r.json() if r.content else {}
                if r.status_code not in (200, 201) or j.get("error"):
                    return {"ok": False, "error": _fb_err(j, r.status_code)}
                created_post_id = str(j.get("post_id") or j.get("id") or "")
            elif ptype == "video":
                mime = mimetypes.guess_type(media_filename or "video.mp4")[0] or "video/mp4"
                r = await c.post(
                    f"{FB_GRAPH_VIDEO}/{pid}/videos",
                    data={
                        "title": (video_title or msg.splitlines()[0][:80] if msg else "Video"),
                        "description": msg,
                        "access_token": ptok,
                    },
                    files={"source": (media_filename or "video.mp4", media_bytes, mime)},
                )
                j = r.json() if r.content else {}
                if r.status_code not in (200, 201) or j.get("error"):
                    return {"ok": False, "error": _fb_err(j, r.status_code)}
                created_post_id = str(j.get("id") or "")
            else:
                data = {"message": msg, "access_token": ptok}
                if (link or "").strip():
                    data["link"] = link.strip()
                r = await c.post(f"{FB_GRAPH}/{pid}/feed", data=data)
                j = r.json() if r.content else {}
                if r.status_code not in (200, 201) or j.get("error"):
                    return {"ok": False, "error": _fb_err(j, r.status_code)}
                created_post_id = str(j.get("id") or "")

            # Tự động đăng Bình luận đầu tiên (First Comment Affiliate — né bóp reach!)
            fc_ok = None
            fc_err = None
            if created_post_id and (first_comment or "").strip():
                fc_r = await c.post(
                    f"{FB_GRAPH}/{created_post_id}/comments",
                    data={"message": first_comment.strip(), "access_token": ptok},
                )
                fc_j = fc_r.json() if fc_r.content else {}
                if fc_r.status_code in (200, 201) and not fc_j.get("error"):
                    fc_ok = True
                else:
                    fc_ok = False
                    fc_err = _fb_err(fc_j, fc_r.status_code)
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}

    post_url = f"https://www.facebook.com/{created_post_id}" if created_post_id else ""
    record_upload(
        "facebook", created_post_id,
        (msg.splitlines()[0][:120] if msg else f"{ptype.upper()} trên {pname}"),
        ptype, "first_comment" if fc_ok else "published", "published", post_url, media_filename,
    )
    return {
        "ok": True,
        "post_id": created_post_id,
        "page_name": pname,
        "url": post_url,
        "first_comment_ok": fc_ok,
        "first_comment_error": fc_err,
    }


async def facebook_edit_post(page_id: str, post_id: str, message: str) -> dict[str, Any]:
    ptok, _, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(f"{FB_GRAPH}/{post_id}", data={"message": message, "access_token": ptok})
        j = r.json() if r.content else {}
        if r.status_code != 200 or j.get("error"):
            return {"ok": False, "error": _fb_err(j, r.status_code)}
        return {"ok": True, "post_id": post_id}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def facebook_delete_post(page_id: str, post_id: str) -> dict[str, Any]:
    ptok, _, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.delete(f"{FB_GRAPH}/{post_id}", params={"access_token": ptok})
        j = r.json() if r.content else {}
        if r.status_code != 200 or j.get("error"):
            return {"ok": False, "error": _fb_err(j, r.status_code)}
        return {"ok": True, "deleted": post_id}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def facebook_list_comments(page_id: str, post_id: str, limit: int = 30) -> dict[str, Any]:
    ptok, _, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.get(
                f"{FB_GRAPH}/{post_id}/comments",
                params={
                    "fields": "id,message,from,created_time,like_count,comments{id,message,from,created_time}",
                    "limit": max(1, min(int(limit or 30), 60)),
                    "order": "reverse_chronological",
                    "access_token": ptok,
                },
            )
        j = r.json() if r.content else {}
        if r.status_code != 200 or j.get("error"):
            return {"ok": False, "error": _fb_err(j, r.status_code)}
        out = []
        for cm in j.get("data") or []:
            out.append({
                "id": cm.get("id", ""),
                "author": ((cm.get("from") or {}).get("name")) or "Người dùng Facebook",
                "message": cm.get("message", ""),
                "created_time": cm.get("created_time", ""),
                "likes": int(cm.get("like_count") or 0),
                "replies": [
                    {
                        "id": rep.get("id", ""),
                        "author": ((rep.get("from") or {}).get("name")) or "Fanpage",
                        "message": rep.get("message", ""),
                        "created_time": rep.get("created_time", ""),
                    }
                    for rep in ((cm.get("comments") or {}).get("data") or [])
                ],
            })
        return {"ok": True, "comments": out}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def facebook_reply_comment(page_id: str, target_id: str, message: str) -> dict[str, Any]:
    ptok, _, err = await _fb_page_token(page_id)
    if err:
        return {"ok": False, "error": err}
    if not target_id or not (message or "").strip():
        return {"ok": False, "error": "Thiếu ID hoặc nội dung bình luận."}
    try:
        async with httpx.AsyncClient(timeout=25) as c:
            r = await c.post(
                f"{FB_GRAPH}/{target_id}/comments",
                data={"message": message.strip(), "access_token": ptok},
            )
        j = r.json() if r.content else {}
        if r.status_code not in (200, 201) or j.get("error"):
            return {"ok": False, "error": _fb_err(j, r.status_code)}
        return {"ok": True, "id": j.get("id", "")}
    except Exception as e:
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}


async def facebook_rewrite_draft(raw_text: str, style: str = "viral_sharing", link_hint: str = "") -> dict[str, Any]:
    """Viết lại bài viết theo giọng tự nhiên (chống trùng lặp/reup) + tách link sang Bình luận đầu tiên."""
    src = (raw_text or "").strip()
    if not src:
        return {"ok": False, "error": "Chưa có nội dung nguồn để viết lại."}

    # Tách URL ra khỏi nội dung chính để gợi ý đặt vào bình luận đầu tiên
    urls = re.findall(r"https?://[^\s\"'<>)\]]+", src)
    first_cmt = ""
    if link_hint:
        first_cmt = f"👉 Link tài nguyên / công cụ chi tiết mình để ở đây nhé:\n{link_hint}"
    elif urls:
        first_cmt = "👉 Link chi tiết mình để ở bình luận này cho mọi người tiện xem nhé:\n" + "\n".join(dict.fromkeys(urls[:3]))

    # Thử dùng LLM đã cấu hình trong settings nếu có
    try:
        s = cfgmod.read_settings() or {}
        pcfg = s.get("providers") or {}
        gemini_key = ((pcfg.get("gemini") or {}).get("api_key") or s.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()
        groq_key = ((pcfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()
        openrouter_key = ((pcfg.get("openrouter") or {}).get("api_key") or s.get("openrouter_api_key") or os.getenv("OPENROUTER_API_KEY", "")).strip()
        openai_key = ((pcfg.get("openai") or {}).get("api_key") or s.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()
    except Exception:
        gemini_key = groq_key = openrouter_key = openai_key = ""

    style_desc = {
        "viral_sharing": "giọng chia sẻ thực chiến, thu hút tương tác cao (mở đầu hook mạnh, 3 gạch đầu dòng giá trị, kết bài kêu gọi bình luận)",
        "review_affiliate": "giọng review chân thật có trải nghiệm, nhấn mạnh lợi ích thực tế và nhắc xem link ưu đãi ở bình luận đầu tiên",
        "concise": "ngắn gọn, súc tích, dễ đọc trên điện thoại trong 15 giây",
    }.get(style, "tự nhiên, giá trị cao, không sao chép nguyên văn")

    prompt = (
        f"Viết lại nội dung sau thành một bài đăng Fanpage Facebook hoàn toàn mới bằng tiếng Việt theo phong cách {style_desc}. "
        "QUAN TRỌNG: KHÔNG chèn URL/link web vào trong bài viết chính (để tránh Facebook bóp tương tác); cuối bài nhắc nhẹ mọi người xem link dưới bình luận. "
        "Chỉ trả về nội dung bài đăng hoàn chỉnh.\n\nNội dung tham khảo:\n" + src[:2200]
    )

    ai_text = ""
    if any((gemini_key, groq_key, openrouter_key, openai_key)):
        try:
            async with httpx.AsyncClient(timeout=25) as c:
                if gemini_key:
                    r = await c.post(
                        f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={gemini_key}",
                        json={"contents": [{"parts": [{"text": prompt}]}]},
                    )
                    if r.status_code == 200:
                        ai_text = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "").strip()
                else:
                    if groq_key:
                        ep, key, model = "https://api.groq.com/openai/v1/chat/completions", groq_key, "llama-3.3-70b-versatile"
                    elif openrouter_key:
                        ep, key, model = "https://openrouter.ai/api/v1/chat/completions", openrouter_key, "google/gemini-2.0-flash-001"
                    else:
                        ep, key, model = "https://api.openai.com/v1/chat/completions", openai_key, "gpt-4o-mini"
                    r = await c.post(
                        ep,
                        headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                        json={"model": model, "messages": [{"role": "user", "content": prompt}], "temperature": 0.7},
                    )
                    if r.status_code == 200:
                        ai_text = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
        except Exception:
            ai_text = ""

    if ai_text:
        return {"ok": True, "used_ai": True, "message": ai_text, "first_comment": first_cmt}

    # Template thông minh không cần API key: làm sạch URL khỏi thân bài + định dạng hook -> điểm chính -> CTA
    cleaned = re.sub(r"https?://\S+", "", src).strip()
    lines = [ln.strip() for ln in cleaned.splitlines() if ln.strip()]
    hook = lines[0] if lines else cleaned[:120]
    body_lines = lines[1:6] if len(lines) > 1 else [cleaned]
    bullets = "\n".join(f"• {ln.lstrip('•-*👉 ')}" for ln in body_lines if ln and ln != hook)
    draft = (
        f"🔥 {hook}\n\n"
        + (f"{bullets}\n\n" if bullets else "")
        + "💬 Bạn thấy công cụ / chia sẻ này thế nào? Comment bên dưới để mình gửi thêm tài liệu liên quan nhé!\n"
        + "👇 Link chi tiết mình để ngay dưới bình luận đầu tiên để bài không bị bóp tương tác."
    )
    return {"ok": True, "used_ai": False, "message": draft, "first_comment": first_cmt}
