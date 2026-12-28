"""FastAPI routes cho Facebook Content & Video Factory + Auto-Pilot Manager."""
from __future__ import annotations

import asyncio
import mimetypes
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Optional

from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse

import content_factory as cf
import fb_browser_publisher as fbb

router = APIRouter()


@dataclass
class ContentFactoryDeps:
    co_phien: Callable[[Request], bool]


_MAX_IMG_BYTES = 15 * 1024 * 1024


def register(app, deps: ContentFactoryDeps):
    def _need_auth(req: Request):
        if not deps.co_phien(req):
            return JSONResponse({"ok": False, "error": "Chưa đăng nhập."}, status_code=401)
        return None

    @router.get("/factory/status")
    async def factory_status(request: Request):
        err = _need_auth(request)
        if err:
            return err
        return cf.get_factory_status()

    # ── News Radar ──

    @router.get("/factory/news")
    async def factory_news_list(
        request: Request,
        niche: str = Query("all"),
        unused_only: bool = Query(False),
        q: str = Query(""),
        limit: int = Query(50),
    ):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "items": cf.list_news(niche=niche, unused_only=unused_only, q=q, limit=limit)}

    @router.post("/factory/news/pull")
    async def factory_news_pull(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        niches = body.get("niches")
        if isinstance(niches, str):
            niches = [x.strip() for x in niches.split(",") if x.strip()]
        res = await cf.pull_news(
            niches=niches if isinstance(niches, list) and niches else None,
            keywords=str(body.get("keywords") or ""),
            custom_rss=str(body.get("custom_rss") or ""),
        )
        return res

    # ── Content & Video Jobs ──

    @router.get("/factory/jobs")
    async def factory_jobs_list(request: Request, limit: int = Query(40)):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "jobs": cf.list_jobs(limit=limit)}

    @router.get("/factory/jobs/{job_id}")
    async def factory_job_detail(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        job = cf.get_job(job_id)
        if not job:
            return JSONResponse({"ok": False, "error": "Không tìm thấy job."}, status_code=404)
        return {"ok": True, "job": job}

    @router.post("/factory/jobs/{job_id}/delete")
    async def factory_job_delete(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": cf.delete_job(job_id)}

    @router.post("/factory/create")
    async def factory_create_job(
        request: Request,
        idea: str = Form(""),
        news_id: str = Form(""),
        format: str = Form("reel_9x16"),
        video_mode: str = Form("ffmpeg_fast"),
        voice: str = Form("vi-VN-HoaiMyNeural"),
        voice_rate: str = Form("+8%"),
        page_id: str = Form(""),
        brand_name: str = Form(""),
        auto_publish: str = Form("false"),
        auto_affiliate: str = Form("true"),
        affiliate_link_id: str = Form(""),
        image: Optional[UploadFile] = File(None),
    ):
        err = _need_auth(request)
        if err:
            return err

        # Hỗ trợ cả JSON body (khi gọi từ API/plugin) lẫn multipart FormData (khi upload kèm ảnh nền)
        ctype = (request.headers.get("content-type") or "").lower()
        img_bytes = None
        if "application/json" in ctype:
            body = await request.json()
            idea = str(body.get("idea") or "")
            news_id = str(body.get("news_id") or "")
            format = str(body.get("format") or "reel_9x16")
            video_mode = str(body.get("video_mode") or "ffmpeg_fast")
            voice = str(body.get("voice") or "vi-VN-HoaiMyNeural")
            voice_rate = str(body.get("voice_rate") or "+8%")
            page_id = str(body.get("page_id") or "")
            brand_name = str(body.get("brand_name") or "")
            auto_publish_b = bool(body.get("auto_publish", False))
            auto_affiliate_b = bool(body.get("auto_affiliate", True))
            affiliate_link_id = str(body.get("affiliate_link_id") or "")
        else:
            auto_publish_b = str(auto_publish or "").strip().lower() in ("1", "true", "yes", "on")
            auto_affiliate_b = str(auto_affiliate or "true").strip().lower() in ("1", "true", "yes", "on")
            if image is not None and image.filename:
                img_bytes = await image.read()
                if len(img_bytes) > _MAX_IMG_BYTES:
                    return JSONResponse({"ok": False, "error": "Ảnh nền vượt quá 15 MB."}, status_code=413)

        if not idea.strip() and not news_id.strip():
            return JSONResponse({"ok": False, "error": "Cần nhập ý tưởng hoặc chọn một tin tức."}, status_code=400)

        init_title = idea.strip().splitlines()[0][:100] if idea.strip() else ""
        if news_id and not init_title:
            ni = cf.get_news_item(news_id)
            if ni:
                init_title = ni.get("title", "")[:100]

        rec = cf.create_job_record(
            source_type="news" if news_id else "idea",
            source_ref=news_id or idea[:300],
            fmt=format,
            video_mode=video_mode,
            voice=voice,
            page_id=page_id,
            brand_name=brand_name,
            title=init_title,
        )
        # Chạy nền asyncio để UI theo dõi progress realtime mượt không bị timeout
        asyncio.create_task(
            cf.run_content_pipeline(
                rec["id"],
                idea=idea,
                news_id=news_id,
                fmt=format,
                video_mode=video_mode,
                voice=voice,
                voice_rate=voice_rate,
                page_id=page_id,
                brand_name=brand_name,
                auto_publish=auto_publish_b,
                affiliate_link_id=affiliate_link_id,
                auto_affiliate=auto_affiliate_b,
                custom_image_bytes=img_bytes,
            )
        )
        return {"ok": True, "job": rec}

    @router.post("/factory/jobs/{job_id}/publish")
    async def factory_job_publish(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        pub_reel = body.get("publish_as_reel")
        if pub_reel is not None:
            pub_reel = bool(pub_reel)
        res = await cf.publish_job_to_facebook(
            job_id,
            page_id=str(body.get("page_id") or ""),
            caption_override=str(body.get("caption") or ""),
            first_comment_override=str(body.get("first_comment") or ""),
            publish_as_reel=pub_reel,
            publish_channel=str(body.get("publish_channel") or ""),
            browser_page_asset_id=str(body.get("browser_page_asset_id") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/factory/jobs/{job_id}/publish-youtube")
    async def factory_job_publish_youtube(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        res = await cf.publish_job_to_youtube(
            job_id,
            channel=str(body.get("channel") or ""),
            title_override=str(body.get("title") or ""),
            description_override=str(body.get("description") or ""),
            privacy=str(body.get("privacy") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/factory/jobs/{job_id}/publish-tiktok")
    async def factory_job_publish_tiktok(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        res = await cf.publish_job_to_tiktok(
            job_id,
            channel=str(body.get("channel") or ""),
            caption_override=str(body.get("caption") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/factory/jobs/{job_id}/publish-multi")
    async def factory_job_publish_multi(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        plats = body.get("platforms")
        if isinstance(plats, str):
            plats = [x.strip() for x in plats.split(",") if x.strip()]
        res = await cf.publish_job_multi(
            job_id,
            platforms=plats if isinstance(plats, list) and plats else None,
            page_id=str(body.get("page_id") or ""),
            caption_override=str(body.get("caption") or ""),
            first_comment_override=str(body.get("first_comment") or ""),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    # ── Chế độ Trình duyệt Thực Chiến (Facebook / YouTube Studio / TikTok Studio — không cần duyệt App) ──

    @router.get("/factory/browser/status")
    async def factory_browser_status(request: Request):
        err = _need_auth(request)
        if err:
            return err
        return fbb.get_browser_status()

    @router.post("/factory/browser/login")
    async def factory_browser_login(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        cfg = cf.get_autopilot_config(mask_secrets=False)
        plat = str(body.get("platform") or "facebook").strip().lower()
        aid = str(body.get("page_asset_id") or cfg.get("browser_page_asset_id") or "").strip()
        res = fbb.open_login_browser(page_asset_id=aid, platform=plat)
        if res.get("ok"):
            cf.add_log("browser_login", "info", f"Đã mở cửa sổ Chrome FuxRead-M đăng nhập {plat.upper()}.")
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/factory/media/{filename}")
    async def factory_media_serve(filename: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        safe_name = Path(filename).name
        if not safe_name or safe_name != filename or ".." in filename:
            return JSONResponse({"ok": False, "error": "Tên file không hợp lệ."}, status_code=400)
        fpath = (cf.MEDIA_DIR / safe_name).resolve()
        try:
            fpath.relative_to(cf.MEDIA_DIR.resolve())
        except ValueError:
            return JSONResponse({"ok": False, "error": "Truy cập bị từ chối."}, status_code=403)
        if not fpath.is_file():
            return JSONResponse({"ok": False, "error": "Không tìm thấy file media."}, status_code=404)
        mime = mimetypes.guess_type(fpath.name)[0] or "application/octet-stream"
        return FileResponse(str(fpath), media_type=mime, filename=fpath.name)

    # ── Auto-Pilot Daily Fanpage Manager ──

    @router.get("/factory/autopilot")
    async def factory_autopilot_get(request: Request):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "config": cf.get_autopilot_config(mask_secrets=True), "logs": cf.list_logs(40)}

    @router.post("/factory/autopilot")
    async def factory_autopilot_save(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        cfg = cf.save_autopilot_config(body if isinstance(body, dict) else {})
        cf.add_log(
            "autopilot_config",
            "ok",
            f"Cập nhật cấu hình Auto-Pilot ({'ĐANG BẬT' if cfg.get('enabled') else 'TẮT'} · giờ đăng: {', '.join(cfg.get('schedule_times') or [])}).",
        )
        return {"ok": True, "config": cfg}

    @router.post("/factory/autopilot/run-now")
    async def factory_autopilot_run_now(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        fmt_ov = str(body.get("format") or "")
        asyncio.create_task(cf.run_autopilot_cycle(force=True, format_override=fmt_ov))
        return {"ok": True, "message": "Đã kích hoạt 1 chu kỳ Auto-Pilot chạy ngầm — theo dõi tiến độ trong danh sách Sản phẩm & Nhật ký."}

    @router.post("/factory/autopilot/reply-comments")
    async def factory_autopilot_reply_comments(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        res = await cf.autopilot_reply_comments_cycle(
            page_id=str(body.get("page_id") or ""),
            max_replies=int(body.get("max_replies") or 5),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.get("/factory/autopilot/logs")
    async def factory_autopilot_logs(request: Request, limit: int = Query(60)):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "logs": cf.list_logs(limit=limit)}

    app.include_router(router)
    return router
