"""FastAPI routes cho OpenFactory Multi-Agent Kanban Board."""
from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import Callable

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse

import openfactory_board as ofb

router = APIRouter()


@dataclass
class OpenFactoryDeps:
    co_phien: Callable[[Request], bool]


def register(app, deps: OpenFactoryDeps):
    def _need_auth(req: Request):
        if not deps.co_phien(req):
            return JSONResponse({"ok": False, "error": "Chưa đăng nhập."}, status_code=401)
        return None

    @router.get("/openfactory/state")
    async def of_state(request: Request):
        err = _need_auth(request)
        if err:
            return err
        return ofb.get_board_state()

    @router.get("/openfactory/events")
    async def of_events(request: Request, task_id: str = Query(""), limit: int = Query(50)):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": True, "events": ofb.list_events(task_id=task_id, limit=limit)}

    @router.post("/openfactory/mission")
    async def of_launch_mission(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        res = await ofb.launch_mission(
            goal=str(body.get("goal") or ""),
            factory_preset=str(body.get("factory_preset") or "content_viral"),
            split_count=int(body.get("split_count") or 3),
            require_human_approval=bool(body.get("require_human_approval", False)),
            auto_start=bool(body.get("auto_start", True)),
        )
        return res if res.get("ok") else JSONResponse(res, status_code=400)

    @router.post("/openfactory/tasks")
    async def of_create_task(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        title = str(body.get("title") or "").strip()
        if not title:
            return JSONResponse({"ok": False, "error": "Cần nhập tiêu đề task."}, status_code=400)
        t = ofb.create_task(
            title=title,
            description=str(body.get("description") or ""),
            factory_preset=str(body.get("factory_preset") or "content_viral"),
            priority=str(body.get("priority") or "med"),
            status=str(body.get("status") or "todo"),
            require_human_approval=bool(body.get("require_human_approval", False)),
            assigned_agent_id=str(body.get("assigned_agent_id") or ""),
        )
        if bool(body.get("auto_start", True)):
            asyncio.create_task(ofb.run_task_pipeline(t["id"], start_from="plan"))
        return {"ok": True, "task": t}

    @router.post("/openfactory/tasks/{task_id}/run")
    async def of_run_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        t = ofb.get_task(task_id)
        if not t:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thẻ."}, status_code=404)
        start_from = str(body.get("start_from") or "")
        asyncio.create_task(ofb.run_task_pipeline(task_id, start_from=start_from))
        return {"ok": True, "task_id": task_id}

    @router.post("/openfactory/tasks/{task_id}/move")
    async def of_move_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        status = str(body.get("status") or "").strip()
        if status not in ("backlog", "todo", "in_progress", "review", "done"):
            return JSONResponse({"ok": False, "error": "Trạng thái cột không hợp lệ."}, status_code=400)
        t = ofb.get_task(task_id)
        if not t:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thẻ."}, status_code=404)
        station_map = {"backlog": "plan", "todo": "plan", "in_progress": "build", "review": "review", "done": "ship"}
        old_st = t.get("status", "")
        ofb._update_task(task_id, status=status, station=station_map[status], waiting_human=0)
        ofb.add_event(
            task_id, "manual_move",
            f"Bạn đã chuyển thẻ [{task_id}] từ {old_st} → {status}.",
            from_agent="Bạn", from_status=old_st, to_status=status,
        )
        return {"ok": True, "task": ofb.get_task(task_id)}

    @router.post("/openfactory/tasks/{task_id}/approve")
    async def of_approve_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        t = ofb.get_task(task_id)
        if not t:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thẻ."}, status_code=404)
        ofb._update_task(task_id, waiting_human=0, require_human_approval=0)
        ofb.add_event(
            task_id, "human_approved",
            f"Bạn đã DUYỆT thẻ [{task_id}] → bàn giao sang Shipper AI đóng gói hoàn tất!",
            from_agent="Bạn (Human Gate)", to_agent="Shipper AI", from_status="review", to_status="done",
        )
        asyncio.create_task(ofb.run_task_pipeline(task_id, start_from="ship"))
        return {"ok": True, "task_id": task_id}

    @router.post("/openfactory/tasks/{task_id}/reject")
    async def of_reject_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = {}
        try:
            body = await request.json()
        except Exception:
            body = {}
        t = ofb.get_task(task_id)
        if not t:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thẻ."}, status_code=404)
        feedback = str(body.get("feedback") or "Cần chỉnh sửa sắc nét và thực tế hơn theo yêu cầu.").strip()
        rev = int(t.get("revision_count") or 0) + 1
        ofb._update_task(
            task_id,
            status="in_progress",
            station="build",
            waiting_human=0,
            revision_count=rev,
            review_notes=f"GÓP Ý TRỰC TIẾP TỪ CHỦ NHÂN:\n{feedback}",
        )
        ofb.add_event(
            task_id, "human_reject",
            f"Bạn yêu cầu sửa lại thẻ [{task_id}] (Vòng {rev + 1}): {feedback[:120]}",
            from_agent="Bạn (Human Gate)", to_agent="Builder AI", from_status="review", to_status="in_progress",
        )
        asyncio.create_task(ofb.run_task_pipeline(task_id, start_from="build"))
        return {"ok": True, "task_id": task_id}

    @router.post("/openfactory/tasks/{task_id}/handover")
    async def of_handover_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        ag_id = str(body.get("agent_id") or "").strip()
        t = ofb.get_task(task_id)
        ag = ofb.get_agent(ag_id)
        if not t or not ag:
            return JSONResponse({"ok": False, "error": "Không tìm thấy thẻ hoặc AI Agent đích."}, status_code=404)
        old_ag = ofb.get_agent(t.get("assigned_agent_id") or "")
        role_stage = {"planner": "plan", "builder": "build", "reviewer": "review", "shipper": "ship"}.get(ag["role"], "build")
        role_status = {"planner": "todo", "builder": "in_progress", "reviewer": "review", "shipper": "done"}.get(ag["role"], "in_progress")
        ofb._update_task(
            task_id,
            assigned_agent_id=ag["id"],
            handoff_from_agent=(old_ag["name"] if old_ag else "Bạn"),
            station=role_stage,
            status=role_status,
            waiting_human=0,
        )
        ofb.add_event(
            task_id, "handover",
            f"Bàn giao 1 chạm (Hand Over): chuyển thẻ [{task_id}] sang {ag['name']} ({ag['role']}).",
            from_agent=(old_ag["name"] if old_ag else "Bạn"), to_agent=ag["name"], to_status=role_status,
        )
        if bool(body.get("auto_run", True)):
            asyncio.create_task(ofb.run_task_pipeline(task_id, start_from=role_stage))
        return {"ok": True, "task": ofb.get_task(task_id)}

    @router.post("/openfactory/tasks/{task_id}/delete")
    async def of_delete_task(task_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        return {"ok": ofb.delete_task(task_id)}

    @router.post("/openfactory/agents")
    async def of_save_agent(request: Request):
        err = _need_auth(request)
        if err:
            return err
        body = await request.json()
        ag = ofb.save_agent(body if isinstance(body, dict) else {})
        return {"ok": True, "agent": ag}

    @router.post("/openfactory/agents/{agent_id}/delete")
    async def of_delete_agent(agent_id: str, request: Request):
        err = _need_auth(request)
        if err:
            return err
        ok = ofb.delete_agent(agent_id)
        if not ok:
            return JSONResponse({"ok": False, "error": "Không thể xoá 4 Agent cốt lõi của dây chuyền OpenFactory."}, status_code=400)
        return {"ok": True}

    app.include_router(router)
    return router
