"""Route API cho module Facebook cá nhân (lọc bài đã lưu & đã chia sẻ).

Bảo mật:
  - Các route giao diện (`/fb-personal/posts`, `/fb-personal/import`, `/fb-personal/sync-config`...)
    đi qua lớp bảo vệ phiên đăng nhập & CSRF mặc định của FuxRead-M.
  - Hai route dành riêng cho Chrome Extension (`/fb-personal/ext-ping`, `/fb-personal/ext-sync`)
    KHÔNG dùng cookie phiên — bắt buộc mang header `X-FB-Sync-Token` khớp hằng số thời gian với
    token ngẫu nhiên lưu trong `STATE_DIR/fb_personal_meta.json`, và chỉ trả CORS header cho
    origin `chrome-extension://...`.
"""
from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from typing import Callable

from fastapi import APIRouter, File, Form, Query, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse

import fb_personal

router = APIRouter()


@dataclass
class FbPersonalDeps:
    co_phien: Callable[[Request], bool]


_DEPS: FbPersonalDeps | None = None

_MAX_IMPORT_BYTES = 200 * 1024 * 1024  # 200 MB cho file ZIP Facebook Export


def _ext_cors_headers(request: Request) -> dict[str, str]:
    origin = (request.headers.get("origin") or "").strip()
    if origin.startswith("chrome-extension://") or origin.startswith("moz-extension://"):
        return {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type, X-FB-Sync-Token",
            "Vary": "Origin",
        }
    return {}


def _ext_json(request: Request, payload: dict, status_code: int = 200) -> JSONResponse:
    return JSONResponse(payload, status_code=status_code, headers=_ext_cors_headers(request))


def register(app, deps: FbPersonalDeps):
    global _DEPS
    _DEPS = deps

    @router.get("/fb-personal/posts")
    async def fb_personal_list(
        q: str = Query(""),
        kind: str = Query("all"),
        collection: str = Query(""),
        topic: str = Query(""),
        has_github: str = Query(""),
        author: str = Query(""),
        domain: str = Query(""),
        tag: str = Query(""),
        source: str = Query("all"),
        pinned: str = Query(""),
        date_from: str = Query(""),
        date_to: str = Query(""),
        sort: str = Query("newest"),
        limit: int = Query(50),
        offset: int = Query(0),
    ):
        return fb_personal.query_posts(
            q=q, kind=kind, collection=collection, topic=topic, has_github=has_github,
            author=author, domain=domain, tag=tag, source=source, pinned=pinned,
            date_from=date_from, date_to=date_to, sort=sort,
            limit=limit, offset=offset,
        )

    @router.get("/fb-personal/thumb/{post_id}")
    async def fb_personal_thumb(post_id: str):
        p = fb_personal.get_thumbnail_file(post_id)
        if not p:
            return Response(status_code=404)
        return FileResponse(str(p))

    @router.post("/fb-personal/analyze")
    async def fb_personal_analyze_batch(request: Request):
        body = {}
        try:
            body = await request.json()
        except Exception:
            pass
        only_un = bool(body.get("only_unanalyzed", False)) if isinstance(body, dict) else False
        limit = int(body.get("limit") or 50) if isinstance(body, dict) else 50
        return await fb_personal.analyze_batch(only_unanalyzed=only_un, limit=limit)

    @router.post("/fb-personal/posts/{post_id}/analyze")
    async def fb_personal_analyze_one(post_id: str):
        res = await fb_personal.analyze_post(post_id)
        return res if res.get("ok") else JSONResponse(res, status_code=404)

    @router.get("/fb-personal/stats")
    async def fb_personal_stats():
        return fb_personal.get_stats()

    @router.get("/fb-personal/stream")
    async def fb_personal_stream(request: Request):
        """Luồng SSE đẩy thông báo ngay khi Chrome Extension vừa đồng bộ bài Share/Saved mới."""
        sub = fb_personal.subscribe_events()
        _, queue = sub

        async def _gen():
            try:
                yield f"event: ready\ndata: {json.dumps({'ok': True})}\n\n"
                while True:
                    if await request.is_disconnected():
                        break
                    try:
                        evt = await asyncio.wait_for(queue.get(), timeout=25.0)
                        yield f"event: sync\ndata: {json.dumps(evt, ensure_ascii=False)}\n\n"
                    except asyncio.TimeoutError:
                        yield ": keepalive\n\n"
            finally:
                fb_personal.unsubscribe_events(sub)

        return StreamingResponse(
            _gen(),
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    @router.get("/fb-personal/sync-config")
    async def fb_personal_sync_config(request: Request):
        if _DEPS and not _DEPS.co_phien(request):
            return JSONResponse({"ok": False, "error": "Cần đăng nhập"}, status_code=401)
        return {
            "ok": True,
            "sync_token": fb_personal.get_sync_token(),
            "extension_dir": str(fb_personal.EXTENSION_DIR),
            "extension_ready": fb_personal.EXTENSION_DIR.exists(),
        }

    @router.post("/fb-personal/sync-token/rotate")
    async def fb_personal_rotate_token(request: Request):
        if _DEPS and not _DEPS.co_phien(request):
            return JSONResponse({"ok": False, "error": "Cần đăng nhập"}, status_code=401)
        return {"ok": True, "sync_token": fb_personal.rotate_sync_token()}

    @router.post("/fb-personal/import")
    async def fb_personal_import(
        file: UploadFile = File(...),
        only_shared: str = Form("1"),
        default_kind: str = Form("auto"),
    ):
        raw = await file.read()
        if not raw:
            return JSONResponse({"ok": False, "error": "File tải lên trống."}, status_code=400)
        if len(raw) > _MAX_IMPORT_BYTES:
            return JSONResponse({"ok": False, "error": "File vượt quá giới hạn 200 MB."}, status_code=413)
        only_sh = str(only_shared).strip().lower() not in ("0", "false", "no")
        res = fb_personal.import_uploaded_bytes(
            raw,
            filename=file.filename or "facebook-export.json",
            only_shared=only_sh,
            default_kind=(default_kind or "auto").strip().lower(),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/fb-personal/posts/manual")
    async def fb_personal_manual_add(request: Request):
        body = await request.json()
        if not isinstance(body, dict):
            return JSONResponse({"ok": False, "error": "Payload không hợp lệ"}, status_code=400)
        res = fb_personal.upsert_items([body], source="manual", detail="Thêm thủ công")
        return {"ok": True, **res}

    @router.post("/fb-personal/posts/bulk-update")
    async def fb_personal_bulk_update(request: Request):
        body = await request.json()
        ids = body.get("ids") if isinstance(body, dict) else []
        updated = fb_personal.bulk_update_posts(
            ids=ids or [],
            collection=body.get("collection") if "collection" in body else None,
            add_tags=body.get("add_tags") if "add_tags" in body else None,
            pinned=body.get("pinned") if "pinned" in body else None,
        )
        return {"ok": True, "updated": updated}

    @router.post("/fb-personal/posts/delete")
    async def fb_personal_delete(request: Request):
        body = await request.json()
        ids = body.get("ids") if isinstance(body, dict) else []
        clear_all = bool(body.get("clear_all")) if isinstance(body, dict) else False
        deleted = fb_personal.delete_posts(ids=ids, clear_all=clear_all)
        return {"ok": True, "deleted": deleted}

    @router.post("/fb-personal/posts/{post_id}/update")
    async def fb_personal_update_one(post_id: str, request: Request):
        body = await request.json()
        if not isinstance(body, dict):
            return JSONResponse({"ok": False, "error": "Payload không hợp lệ"}, status_code=400)
        updated = fb_personal.update_post(post_id, body)
        if not updated:
            return JSONResponse({"ok": False, "error": "Không tìm thấy bài viết"}, status_code=404)
        return {"ok": True, "item": updated}

    @router.get("/fb-personal/export")
    async def fb_personal_export(
        format: str = Query("json"),
        q: str = Query(""),
        kind: str = Query("all"),
        collection: str = Query(""),
        author: str = Query(""),
        domain: str = Query(""),
        tag: str = Query(""),
        source: str = Query("all"),
        pinned: str = Query(""),
        date_from: str = Query(""),
        date_to: str = Query(""),
        sort: str = Query("newest"),
    ):
        res = fb_personal.query_posts(
            q=q, kind=kind, collection=collection, author=author,
            domain=domain, tag=tag, source=source, pinned=pinned,
            date_from=date_from, date_to=date_to, sort=sort,
            limit=500, offset=0,
        )
        payload, mime, fname = fb_personal.export_posts_payload(res["items"], fmt=format)
        return Response(
            content=payload,
            media_type=mime,
            headers={"Content-Disposition": f'attachment; filename="{fname}"'},
        )

    @router.get("/fb-personal/extension.zip")
    async def fb_personal_extension_zip():
        data = fb_personal.build_extension_zip()
        if not data:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thư mục extension"}, status_code=404)
        return Response(
            content=data,
            media_type="application/zip",
            headers={"Content-Disposition": 'attachment; filename="fuxread-fb-sync-extension.zip"'},
        )

    # ── Chrome Extension token-authenticated endpoints ──

    @router.options("/fb-personal/ext-ping")
    @router.options("/fb-personal/ext-sync")
    async def fb_personal_ext_preflight(request: Request):
        return Response(status_code=204, headers=_ext_cors_headers(request))

    @router.get("/fb-personal/ext-ping")
    async def fb_personal_ext_ping(request: Request):
        tok = request.headers.get("x-fb-sync-token", "")
        if not fb_personal.verify_sync_token(tok):
            return _ext_json(request, {"ok": False, "error": "Sync token không hợp lệ"}, status_code=401)
        st = fb_personal.get_stats()
        return _ext_json(request, {
            "ok": True,
            "app": "FuxRead-M",
            "total_posts": st["stats"]["total"],
            "saved": st["stats"]["saved"],
            "shared": st["stats"]["shared"],
        })

    @router.post("/fb-personal/ext-sync")
    async def fb_personal_ext_sync(request: Request):
        tok = request.headers.get("x-fb-sync-token", "")
        if not fb_personal.verify_sync_token(tok):
            return _ext_json(request, {"ok": False, "error": "Sync token không hợp lệ"}, status_code=401)
        try:
            body = await request.json()
        except Exception:
            return _ext_json(request, {"ok": False, "error": "JSON không hợp lệ"}, status_code=400)
        items = body.get("items") if isinstance(body, dict) else None
        if not isinstance(items, list):
            return _ext_json(request, {"ok": False, "error": "Thiếu danh sách items"}, status_code=400)
        page_label = str(body.get("page") or "Chrome Extension")[:120]
        res = fb_personal.upsert_items(items[:500], source="extension", detail=page_label)
        # Tự động chạy phân tích nền (cache ảnh + quét GitHub/YouTube + phân loại) cho các bài mới
        if res.get("added") or res.get("updated"):
            asyncio.create_task(fb_personal.analyze_batch(only_unanalyzed=True, limit=25))
        st = fb_personal.get_stats()
        return _ext_json(request, {
            "ok": True,
            **res,
            "total_posts": st["stats"]["total"],
        })

    app.include_router(router)
    return router
