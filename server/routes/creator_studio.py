"""FastAPI routes cho Creator Studio (YouTube Data API v3, TikTok Video v2 & TikTok Affiliate v2)."""
from __future__ import annotations

import html
import json
from dataclasses import dataclass
from typing import Callable, Optional

from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import HTMLResponse, JSONResponse

import creator_studio as cs
import web_security

router = APIRouter()


@dataclass
class CreatorStudioDeps:
    co_phien: Callable[[Request], bool]


_DEPS: CreatorStudioDeps | None = None

_MAX_VIDEO_BYTES = 512 * 1024 * 1024  # 512 MB upload qua web UI
_MAX_THUMB_BYTES = 10 * 1024 * 1024   # 10 MB thumbnail


def _base_url(request: Request) -> str:
    return web_security.external_base(
        request.url.scheme,
        request.headers.get("host", ""),
        request.headers.get("x-forwarded-proto", ""),
        request.headers.get("x-forwarded-host", ""),
    ).rstrip("/")


def _oauth_html(slot: str, ok: bool, title: str, detail: str = "") -> HTMLResponse:
    payload = json.dumps({"type": "fux_creator_oauth", "slot": slot, "ok": ok, "error": "" if ok else detail}, ensure_ascii=False)
    color = "#22c55e" if ok else "#ef4444"
    body = f"""<!doctype html>
<html lang="vi"><head><meta charset="utf-8"><title>{html.escape(title)}</title>
<style>
  body {{ margin:0; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;
         background:#0f1117; color:#e6eaf2; display:flex; align-items:center; justify-content:center;
         min-height:100vh; padding:20px; }}
  .box {{ max-width:460px; background:#171a23; border:1px solid #282e3d; border-radius:12px; padding:22px 24px; text-align:center; }}
  h2 {{ margin:0 0 8px; color:{color}; font-size:18px; }}
  p {{ margin:0 0 16px; color:#9ba5b8; font-size:13.5px; line-height:1.55; word-break:break-word; }}
  button {{ background:#4f6ef7; color:#fff; border:none; border-radius:8px; padding:8px 16px; cursor:pointer; font-size:13px; }}
</style></head><body>
<div class="box">
  <h2>{html.escape(title)}</h2>
  <p>{html.escape(detail or ('Bạn có thể đóng cửa sổ này và quay lại FuxRead-M.' if ok else 'Vui lòng kiểm tra cấu hình app rồi thử lại.'))}</p>
  <button onclick="window.close()">Đóng cửa sổ</button>
</div>
<script>
  try {{
    if (window.opener) {{
      window.opener.postMessage({payload}, window.location.origin);
      setTimeout(() => window.close(), {900 if ok else 3500});
    }}
  }} catch (e) {{}}
</script>
</body></html>"""
    return HTMLResponse(body, status_code=200 if ok else 400)


def _need_auth(request: Request) -> JSONResponse | None:
    if _DEPS and not _DEPS.co_phien(request):
        return JSONResponse({"ok": False, "error": "Cần đăng nhập"}, status_code=401)
    return None


def register(app, deps: CreatorStudioDeps):
    global _DEPS
    _DEPS = deps

    @router.get("/creator/status")
    async def creator_status(request: Request):
        err = _need_auth(request)
        if err:
            return err
        base = _base_url(request)
        st = cs.get_overview_status()
        st["redirects"] = {
            "youtube": f"{base}/creator/youtube/oauth/callback",
            "tiktok_creator": f"{base}/creator/tiktok/oauth/callback",
            "tiktok_affiliate": f"{base}/creator/tiktok-affiliate/oauth/callback",
            "shopee": f"{base}/creator/shopee/oauth/callback",
            "facebook": f"{base.replace('://127.0.0.1', '://localhost')}/creator/facebook/oauth/callback",
        }
        return st

    @router.get("/creator/uploads")
    async def creator_uploads(request: Request, limit: int = Query(40)):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "uploads": cs.list_uploads(limit=limit)}

    # ═══════════════════ YOUTUBE ═══════════════════

    @router.post("/creator/youtube/config")
    async def yt_save_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("client_id", "client_secret", "refresh_token", "access_token"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if not patch:
            return JSONResponse({"ok": False, "error": "Không có trường cấu hình nào để lưu."}, status_code=400)
        cs.save_account("youtube", patch)
        ch = None
        if patch.get("refresh_token") or patch.get("access_token"):
            r = await cs.youtube_get_channel()
            if r.get("ok"):
                ch = r.get("channel")
        return {"ok": True, "channel": ch, "status": cs.get_overview_status()["youtube"]}

    @router.post("/creator/youtube/oauth/start")
    async def yt_oauth_start(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        redirect_uri = f"{_base_url(request)}/creator/youtube/oauth/callback"
        res = cs.youtube_oauth_start(
            redirect_uri=redirect_uri,
            client_id=str(body.get("client_id") or ""),
            client_secret=str(body.get("client_secret") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/youtube/oauth/callback")
    async def yt_oauth_callback(code: str = Query(""), state: str = Query(""), error: str = Query("")):
        res = await cs.youtube_oauth_callback(code=code, state=state, error=error)
        if res.get("ok"):
            ch_name = ((res.get("channel") or {}).get("title")) or "YouTube"
            return _oauth_html("youtube", True, f"Đã đăng nhập kênh {ch_name}!", "Kết nối YouTube Data API v3 thành công.")
        return _oauth_html("youtube", False, "Đăng nhập YouTube thất bại", res.get("error", ""))

    @router.post("/creator/youtube/disconnect")
    async def yt_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("youtube", keep_app_keys=True)
        return {"ok": True}

    @router.get("/creator/youtube/channel")
    async def yt_channel(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.youtube_get_channel()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/youtube/videos")
    async def yt_videos(request: Request, limit: int = Query(25)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.youtube_list_videos(limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/upload")
    async def yt_upload(
        request: Request,
        video: UploadFile = File(...),
        thumbnail: Optional[UploadFile] = File(None),
        title: str = Form(""),
        description: str = Form(""),
        tags: str = Form(""),
        category_id: str = Form("22"),
        privacy: str = Form("private"),
        publish_at: str = Form(""),
        made_for_kids: str = Form("0"),
    ):
        err = _need_auth(request)
        if err:
            return err
        vbytes = await video.read()
        if len(vbytes) > _MAX_VIDEO_BYTES:
            return JSONResponse({"ok": False, "error": "File video vượt quá giới hạn 512 MB."}, status_code=413)
        tbytes = None
        tfname = ""
        if thumbnail is not None and thumbnail.filename:
            tbytes = await thumbnail.read()
            if len(tbytes) > _MAX_THUMB_BYTES:
                return JSONResponse({"ok": False, "error": "Ảnh thumbnail vượt quá 10 MB."}, status_code=413)
            tfname = thumbnail.filename
        tag_list = [t.strip() for t in (tags or "").split(",") if t.strip()]
        res = await cs.youtube_upload_video_bytes(
            video_bytes=vbytes,
            filename=video.filename or "video.mp4",
            title=title,
            description=description,
            tags=tag_list,
            category_id=category_id,
            privacy=privacy,
            publish_at=publish_at,
            made_for_kids=str(made_for_kids).lower() in ("1", "true", "yes"),
            thumb_bytes=tbytes,
            thumb_filename=tfname,
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/videos/{video_id}/update")
    async def yt_update_video(video_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.youtube_update_video(video_id, body if isinstance(body, dict) else {})
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/videos/{video_id}/thumbnail")
    async def yt_set_thumb(video_id: str, request: Request, thumbnail: UploadFile = File(...)):
        err = _need_auth(request)
        if err:
            return err
        tbytes = await thumbnail.read()
        if not tbytes or len(tbytes) > _MAX_THUMB_BYTES:
            return JSONResponse({"ok": False, "error": "Ảnh thumbnail không hợp lệ hoặc vượt quá 10 MB."}, status_code=400)
        res = await cs.youtube_set_thumbnail_bytes(video_id, tbytes, thumbnail.filename or "thumb.jpg")
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/videos/{video_id}/delete")
    async def yt_delete_video(video_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.youtube_delete_video(video_id)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/youtube/comments")
    async def yt_comments(request: Request, video_id: str = Query(...), limit: int = Query(25)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.youtube_list_comments(video_id, limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/comments/reply")
    async def yt_reply(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.youtube_reply_comment(str(body.get("parent_id") or ""), str(body.get("text") or ""))
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/youtube/playlists")
    async def yt_playlists(request: Request, limit: int = Query(25)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.youtube_list_playlists(limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/youtube/playlists")
    async def yt_create_playlist(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.youtube_create_playlist(
            str(body.get("title") or ""),
            str(body.get("description") or ""),
            str(body.get("privacy") or "private"),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ═══════════════════ TIKTOK CREATOR (VIDEO POSTING API v2) ═══════════════════

    @router.post("/creator/tiktok/config")
    async def tt_save_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("client_key", "client_secret", "access_token", "refresh_token"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if not patch:
            return JSONResponse({"ok": False, "error": "Không có trường cấu hình nào để lưu."}, status_code=400)
        cs.save_account("tiktok_creator", patch)
        prof = None
        if patch.get("access_token") or patch.get("refresh_token"):
            r = await cs.tiktok_get_profile()
            if r.get("ok"):
                prof = r.get("profile")
        return {"ok": True, "profile": prof, "status": cs.get_overview_status()["tiktok_creator"]}

    @router.post("/creator/tiktok/oauth/start")
    async def tt_oauth_start(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        redirect_uri = f"{_base_url(request)}/creator/tiktok/oauth/callback"
        res = cs.tiktok_oauth_start(
            redirect_uri=redirect_uri,
            client_key=str(body.get("client_key") or ""),
            client_secret=str(body.get("client_secret") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/tiktok/oauth/callback")
    async def tt_oauth_callback(code: str = Query(""), state: str = Query(""), error: str = Query("")):
        res = await cs.tiktok_oauth_callback(code=code, state=state, error=error)
        if res.get("ok"):
            name = ((res.get("profile") or {}).get("display_name")) or "TikTok"
            return _oauth_html("tiktok_creator", True, f"Đã đăng nhập TikTok ({name})!", "Kết nối TikTok Content Posting API v2 thành công.")
        return _oauth_html("tiktok_creator", False, "Đăng nhập TikTok thất bại", res.get("error", ""))

    @router.post("/creator/tiktok/disconnect")
    async def tt_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("tiktok_creator", keep_app_keys=True)
        return {"ok": True}

    @router.get("/creator/tiktok/profile")
    async def tt_profile(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.tiktok_get_profile()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/tiktok/videos")
    async def tt_videos(request: Request, limit: int = Query(20)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.tiktok_list_videos(limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/tiktok/creator-info")
    async def tt_creator_info(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.tiktok_query_creator_info()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/tiktok/upload")
    async def tt_upload(
        request: Request,
        video: UploadFile = File(...),
        title: str = Form(""),
        mode: str = Form("inbox"),
        privacy_level: str = Form("SELF_ONLY"),
        disable_comment: str = Form("0"),
        disable_duet: str = Form("0"),
        disable_stitch: str = Form("0"),
    ):
        err = _need_auth(request)
        if err:
            return err
        vbytes = await video.read()
        if len(vbytes) > _MAX_VIDEO_BYTES:
            return JSONResponse({"ok": False, "error": "File video vượt quá giới hạn 512 MB."}, status_code=413)
        res = await cs.tiktok_upload_video_bytes(
            video_bytes=vbytes,
            filename=video.filename or "tiktok.mp4",
            title=title,
            mode=mode,
            privacy_level=privacy_level,
            disable_comment=str(disable_comment).lower() in ("1", "true", "yes"),
            disable_duet=str(disable_duet).lower() in ("1", "true", "yes"),
            disable_stitch=str(disable_stitch).lower() in ("1", "true", "yes"),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/tiktok/publish-status")
    async def tt_publish_status(request: Request, publish_id: str = Query(...)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.tiktok_publish_status(publish_id)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ═══════════════════ TIKTOK AFFILIATE & SHOP ═══════════════════

    @router.post("/creator/affiliate/config")
    async def aff_save_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("app_key", "app_secret", "access_token", "refresh_token", "shop_cipher", "api_base"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if not patch:
            return JSONResponse({"ok": False, "error": "Không có trường cấu hình nào để lưu."}, status_code=400)
        cs.save_account("tiktok_affiliate", patch)
        return {"ok": True, "status": cs.get_overview_status()["tiktok_affiliate"]}

    @router.post("/creator/affiliate/oauth/start")
    async def aff_oauth_start(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = cs.affiliate_oauth_start(
            app_key=str(body.get("app_key") or ""),
            app_secret=str(body.get("app_secret") or ""),
            service_id=str(body.get("service_id") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/tiktok-affiliate/oauth/callback")
    async def aff_oauth_callback(code: str = Query(""), state: str = Query("")):
        res = await cs.affiliate_oauth_callback(code=code, state=state)
        if res.get("ok"):
            return _oauth_html("tiktok_affiliate", True, "Đã kết nối TikTok Shop & Affiliate!", "Bạn có thể tìm sản phẩm, tạo link hoa hồng và theo dõi đơn ngay.")
        return _oauth_html("tiktok_affiliate", False, "Uỷ quyền TikTok Shop & Affiliate thất bại", res.get("error", ""))

    @router.post("/creator/affiliate/disconnect")
    async def aff_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("tiktok_affiliate", keep_app_keys=True)
        return {"ok": True}

    @router.get("/creator/affiliate/shops")
    async def aff_shops(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.affiliate_list_shops()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/affiliate/search")
    async def aff_search(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.affiliate_search_products(
            keyword=str(body.get("keyword") or ""),
            category_id=str(body.get("category_id") or ""),
            limit=int(body.get("limit") or 20),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/affiliate/generate-link")
    async def aff_gen_link(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        tags = body.get("tags")
        if isinstance(tags, str):
            tags = [t.strip() for t in tags.split(",") if t.strip()]
        res = await cs.affiliate_generate_link(
            product_id=str(body.get("product_id") or ""),
            title=str(body.get("title") or ""),
            price=str(body.get("price") or ""),
            commission_rate=str(body.get("commission_rate") or ""),
            est_commission=str(body.get("est_commission") or ""),
            campaign=str(body.get("campaign") or ""),
            tags=tags if isinstance(tags, list) else None,
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/affiliate/orders")
    async def aff_orders(request: Request, days: int = Query(14), limit: int = Query(30)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.affiliate_orders(days=days, limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ── Kho Link Affiliate cá nhân (luôn hoạt động ngay cả khi chưa kết nối API) ──

    @router.get("/creator/affiliate/links")
    async def aff_links_list(request: Request, q: str = Query(""), platform: str = Query("all")):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "links": cs.list_affiliate_links(q=q, platform=platform)}

    @router.post("/creator/affiliate/links")
    async def aff_links_save(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        if not isinstance(body, dict) or not str(body.get("promo_url") or "").strip():
            return JSONResponse({"ok": False, "error": "Cần nhập đường dẫn Affiliate (promo_url)."}, status_code=400)
        rec = cs.save_affiliate_link(body)
        return {"ok": True, "link": rec}

    @router.post("/creator/affiliate/links/{link_id}/delete")
    async def aff_links_delete(link_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        ok = cs.delete_affiliate_link(link_id)
        return {"ok": ok}

    # ═══════════════════ SHOPEE SELLER (OPEN PLATFORM API v2) ═══════════════════

    @router.post("/creator/shopee/config")
    async def shopee_save_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("partner_id", "partner_key", "shop_id", "access_token", "refresh_token"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if "sandbox" in body:
            patch["sandbox"] = bool(body["sandbox"])
        if not patch:
            return JSONResponse({"ok": False, "error": "Không có trường cấu hình Shopee nào để lưu."}, status_code=400)
        cs.save_account("shopee", patch)
        info = None
        if patch.get("access_token") and (patch.get("shop_id") or cs.get_account("shopee").get("shop_id")):
            r = await cs.shopee_get_shop_info()
            if r.get("ok"):
                info = r.get("shop_info")
        return {"ok": True, "shop_info": info, "status": cs.get_overview_status()["shopee"]}

    @router.post("/creator/shopee/oauth/start")
    async def shopee_oauth_start(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        redirect_uri = f"{_base_url(request)}/creator/shopee/oauth/callback"
        sb = body.get("sandbox") if "sandbox" in body else None
        res = cs.shopee_oauth_start(
            redirect_uri=redirect_uri,
            partner_id=str(body.get("partner_id") or ""),
            partner_key=str(body.get("partner_key") or ""),
            sandbox=bool(sb) if sb is not None else None,
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/shopee/oauth/callback")
    async def shopee_oauth_callback(code: str = Query(""), shop_id: str = Query("")):
        res = await cs.shopee_oauth_callback(code=code, shop_id=shop_id)
        if res.get("ok"):
            sname = ((res.get("shop_info") or {}).get("shop_name")) or f"Shop #{shop_id}"
            return _oauth_html("shopee", True, f"Đã kết nối Shopee ({sname})!", "Kết nối Shopee Open Platform v2 thành công.")
        return _oauth_html("shopee", False, "Kết nối Shopee thất bại", res.get("error", ""))

    @router.post("/creator/shopee/disconnect")
    async def shopee_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("shopee", keep_app_keys=True)
        return {"ok": True}

    @router.get("/creator/shopee/info")
    async def shopee_info(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.shopee_get_shop_info()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/shopee/products")
    async def shopee_products(request: Request, status: str = Query("NORMAL"), limit: int = Query(20), offset: int = Query(0)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.shopee_list_products(status=status, limit=limit, offset=offset)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/shopee/upload-image")
    async def shopee_upload_img(request: Request, image: UploadFile = File(...)):
        err = _need_auth(request)
        if err:
            return err
        raw = await image.read()
        if not raw or len(raw) > _MAX_THUMB_BYTES:
            return JSONResponse({"ok": False, "error": "File ảnh trống hoặc vượt quá 10 MB."}, status_code=400)
        res = await cs.shopee_upload_image_bytes(raw, image.filename or "product.jpg")
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/shopee/products")
    async def shopee_create_prod(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.shopee_create_product(body if isinstance(body, dict) else {})
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/shopee/products/{item_id}/update")
    async def shopee_update_prod(item_id: int, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.shopee_update_product(item_id, body if isinstance(body, dict) else {})
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/shopee/orders")
    async def shopee_orders(request: Request, order_status: str = Query(""), days: int = Query(7), limit: int = Query(20)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.shopee_list_orders(order_status=order_status, days=days, limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/shopee/orders/{order_sn}/ship")
    async def shopee_ship(order_sn: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.shopee_ship_order(order_sn)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ═══════════════════ SHOPEE AFFILIATE (GRAPHQL OPEN API) ═══════════════════

    @router.post("/creator/shopee-affiliate/config")
    async def sp_aff_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("app_id", "secret", "graphql_url"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if not patch:
            return JSONResponse({"ok": False, "error": "Cần nhập App ID và Secret Shopee Affiliate."}, status_code=400)
        cs.save_account("shopee_affiliate", patch)
        return {"ok": True, "status": cs.get_overview_status()["shopee_affiliate"]}

    @router.post("/creator/shopee-affiliate/disconnect")
    async def sp_aff_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("shopee_affiliate", keep_app_keys=False)
        return {"ok": True}

    @router.post("/creator/shopee-affiliate/search")
    async def sp_aff_search(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.shopee_affiliate_search(
            keyword=str(body.get("keyword") or ""),
            limit=int(body.get("limit") or 20),
            sort_type=int(body.get("sort_type") or 5),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/shopee-affiliate/short-link")
    async def sp_aff_short_link(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        subs = body.get("sub_ids")
        if isinstance(subs, str):
            subs = [s.strip() for s in subs.split(",") if s.strip()]
        res = await cs.shopee_affiliate_short_link(
            origin_url=str(body.get("origin_url") or ""),
            sub_ids=subs if isinstance(subs, list) else None,
            title=str(body.get("title") or ""),
            price=str(body.get("price") or ""),
            commission_rate=str(body.get("commission_rate") or ""),
            campaign=str(body.get("campaign") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/shopee-affiliate/conversions")
    async def sp_aff_conversions(request: Request, days: int = Query(14), limit: int = Query(30)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.shopee_affiliate_conversions(days=days, limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ═══════════════════ FACEBOOK FANPAGE STUDIO (GRAPH API v25.0) ═══════════════════

    @router.post("/creator/facebook/config")
    async def fb_save_config(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        patch = {}
        for k in ("app_id", "app_secret", "access_token"):
            if k in body and str(body[k] or "").strip():
                patch[k] = str(body[k]).strip()
        if not patch:
            return JSONResponse({"ok": False, "error": "Không có trường cấu hình Facebook nào để lưu."}, status_code=400)
        cs.save_account("facebook_pages", patch)
        pages = None
        if patch.get("access_token"):
            r = await cs.facebook_list_pages()
            if r.get("ok"):
                pages = r.get("pages")
        return {"ok": True, "pages": pages, "status": cs.get_overview_status()["facebook_pages"]}

    @router.post("/creator/facebook/oauth/start")
    async def fb_oauth_start(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        redirect_uri = f"{_base_url(request)}/creator/facebook/oauth/callback"
        res = cs.facebook_oauth_start(
            redirect_uri=redirect_uri,
            app_id=str(body.get("app_id") or ""),
            app_secret=str(body.get("app_secret") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/facebook/oauth/callback")
    async def fb_oauth_callback(
        code: str = Query(""),
        state: str = Query(""),
        error: str = Query(""),
        error_description: str = Query(""),
    ):
        res = await cs.facebook_oauth_callback(code=code, state=state, error=error, error_description=error_description)
        if res.get("ok"):
            n = len(res.get("pages") or [])
            return _oauth_html("facebook_pages", True, f"Đã kết nối Facebook ({n} Fanpage)!", "Bạn có thể đăng bài, ảnh, video và tự động bình luận đầu tiên ngay bây giờ.")
        return _oauth_html("facebook_pages", False, "Đăng nhập Facebook Fanpage thất bại", res.get("error", ""))

    @router.post("/creator/facebook/disconnect")
    async def fb_disconnect(request: Request):
        err = _need_auth(request)
        if err:
            return err
        cs.disconnect_account("facebook_pages", keep_app_keys=True)
        return {"ok": True}

    @router.get("/creator/facebook/pages")
    async def fb_pages(request: Request):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.facebook_list_pages()
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/facebook/posts")
    async def fb_posts(request: Request, page_id: str = Query(""), limit: int = Query(20)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.facebook_list_posts(page_id=page_id, limit=limit)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/facebook/publish")
    async def fb_publish(
        request: Request,
        page_id: str = Form(""),
        post_type: str = Form("text"),
        message: str = Form(""),
        link: str = Form(""),
        first_comment: str = Form(""),
        video_title: str = Form(""),
        media: Optional[UploadFile] = File(None),
    ):
        err = _need_auth(request)
        if err:
            return err
        mbytes = None
        mfname = ""
        if media is not None and media.filename:
            mbytes = await media.read()
            if len(mbytes) > _MAX_VIDEO_BYTES:
                return JSONResponse({"ok": False, "error": "File vượt quá giới hạn 512 MB."}, status_code=413)
            mfname = media.filename
        res = await cs.facebook_publish_post(
            page_id=page_id,
            message=message,
            post_type=post_type,
            link=link,
            first_comment=first_comment,
            media_bytes=mbytes,
            media_filename=mfname,
            video_title=video_title,
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/facebook/posts/{post_id}/edit")
    async def fb_edit(post_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.facebook_edit_post(str(body.get("page_id") or ""), post_id, str(body.get("message") or ""))
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/facebook/posts/{post_id}/delete")
    async def fb_delete(post_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.facebook_delete_post(str(body.get("page_id") or ""), post_id)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/creator/facebook/comments")
    async def fb_comments(request: Request, page_id: str = Query(""), post_id: str = Query(...)):
        err = _need_auth(request)
        if err:
            return err
        res = await cs.facebook_list_comments(page_id=page_id, post_id=post_id)
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/facebook/comments/reply")
    async def fb_reply(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.facebook_reply_comment(
            str(body.get("page_id") or ""),
            str(body.get("target_id") or ""),
            str(body.get("message") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/creator/facebook/rewrite")
    async def fb_rewrite(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await cs.facebook_rewrite_draft(
            raw_text=str(body.get("text") or ""),
            style=str(body.get("style") or "viral_sharing"),
            link_hint=str(body.get("link_hint") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    app.include_router(router)
    return router
