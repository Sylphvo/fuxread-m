# -*- coding: utf-8 -*-
"""FastAPI routes cho module Phân tích Video AI (Upload MP4 / Dán URL YouTube, TikTok, Reels)."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse

import video_analyzer as va

router = APIRouter()


@dataclass
class VideoAnalyzerDeps:
    co_phien: Callable[[Request], bool]


def register(app, deps: VideoAnalyzerDeps):
    def _need_auth(req: Request):
        if not deps.co_phien(req):
            return JSONResponse({"ok": False, "error": "Chưa đăng nhập."}, status_code=401)
        return None

    @router.get("/video-analyzer/status")
    async def va_status(request: Request):
        err = _need_auth(request)
        if err:
            return err
        return va.get_status()

    @router.get("/video-analyzer/jobs")
    async def va_jobs_list(request: Request, limit: int = Query(30)):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "jobs": va.list_jobs(limit=limit)}

    @router.get("/video-analyzer/jobs/{job_id}")
    async def va_job_detail(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        job = va.get_job(job_id)
        if not job:
            return JSONResponse({"ok": False, "error": "Không tìm thấy kết quả phân tích."}, status_code=404)
        return {"ok": True, "job": job}

    @router.post("/video-analyzer/analyze-upload")
    async def va_analyze_upload(
        request: Request,
        file: UploadFile = File(...),
        goal: str = Form("clone_style"),
        notes: str = Form(""),
        max_frames: int = Form(10),
    ):
        err = _need_auth(request)
        if err:
            return err
        try:
            data = await file.read()
            job = va.create_upload_job(
                file_bytes=data,
                filename=file.filename or "video.mp4",
                goal=goal,
                notes=notes,
                max_frames=max_frames,
            )
            return {"ok": True, "job": job}
        except ValueError as ve:
            return JSONResponse({"ok": False, "error": str(ve)}, status_code=400)
        except Exception as e:
            return JSONResponse({"ok": False, "error": f"Lỗi xử lý file video: {e}"}, status_code=500)

    @router.post("/video-analyzer/analyze-url")
    async def va_analyze_url(request: Request):
        err = _need_auth(request)
        if err:
            return err
        try:
            body = await request.json()
        except Exception:
            body = {}
        try:
            job = va.create_url_job(
                url=str(body.get("url") or ""),
                goal=str(body.get("goal") or "clone_style"),
                notes=str(body.get("notes") or ""),
                max_frames=int(body.get("max_frames") or 10),
            )
            return {"ok": True, "job": job}
        except ValueError as ve:
            return JSONResponse({"ok": False, "error": str(ve)}, status_code=400)
        except Exception as e:
            return JSONResponse({"ok": False, "error": f"Lỗi tạo phân tích URL: {e}"}, status_code=500)

    @router.post("/video-analyzer/jobs/{job_id}/delete")
    async def va_job_delete(job_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": va.delete_job(job_id)}

    @router.get("/video-analyzer/media/{job_id}/{filename}")
    async def va_frame_media(job_id: str, filename: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        p = va.resolve_frame_path(job_id, filename)
        if not p:
            return JSONResponse({"ok": False, "error": "Không tìm thấy khung hình."}, status_code=404)
        return FileResponse(str(p), media_type="image/jpeg")

    app.include_router(router)
