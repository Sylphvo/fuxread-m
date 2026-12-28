"""FastAPI routes cho Database Flow & Interactive ERD Diagram."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Callable

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

import db_flow

router = APIRouter()


@dataclass
class DbFlowDeps:
    co_phien: Callable[[Request], bool]


def register(app, deps: DbFlowDeps):
    def _need_auth(req: Request):
        if not deps.co_phien(req):
            return JSONResponse({"ok": False, "error": "Chưa đăng nhập."}, status_code=401)
        return None

    @router.get("/db-flow/schema")
    async def db_flow_schema(request: Request, db: str = Query("all")):
        err = _need_auth(request)
        if err:
            return err
        return db_flow.analyze_system_databases(db_filter=(db or "all").strip())

    @router.post("/db-flow/parse-sql")
    async def db_flow_parse_sql(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = db_flow.analyze_custom_sql(
            sql_text=str(body.get("sql") or ""),
            name=str(body.get("name") or "Custom Schema"),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    app.include_router(router)
    return router
