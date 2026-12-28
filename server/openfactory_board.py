"""OpenFactory Multi-Agent Kanban Board Engine cho FuxRead-M.

Áp dụng kiến trúc nhà máy AI 4 trạm từ AgentlyLabs/OpenFactory vào Kanban Board:
  - Trạm 1 (To Do / Find & Plan):  Planner AI phân tích mục tiêu, lập tiêu chí & bàn giao.
  - Trạm 2 (In Progress / Build):  Builder AI thực thi công việc chính & sửa theo góp ý.
  - Trạm 3 (Review / Check):       Reviewer AI độc lập chấm điểm 1-10 & soi lỗi:
      * Điểm < 8 (và chưa quá max_revisions) -> tự đẩy ngược thẻ về In Progress giao lại Builder AI sửa!
      * Điểm >= 8 -> nếu bật Human Gate thì dừng ở Review chờ chủ nhân duyệt; ngược lại bàn giao Shipper AI!
  - Trạm 4 (Done / Ship):          Shipper AI đóng gói đầu ra hoàn chỉnh & chuyển thẻ sang Done.

Hỗ trợ:
  - Gắn AI Provider / Model RIÊNG cho từng Agent (Gemini, Groq, OpenRouter, OpenAI, Anthropic, Ollama)
    hoặc tự động dùng provider đang cấu hình trong FuxRead-M.
  - Chia 1 mục tiêu lớn thành nhiều thẻ song song, nhiều Agent làm cùng lúc, tự bàn giao & tự đổi cột.
  - "Who is doing what": theo dõi trạng thái live của từng Agent + Nhật ký bàn giao (Handoff Timeline).
  - Human Controls: Duyệt (Approve), Trả về sửa (Request Changes), Bàn giao AI khác (Hand Over).
"""
from __future__ import annotations

import asyncio
import json
import os
import re
import secrets
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any

import httpx

import config as cfgmod

DB_PATH = cfgmod.STATE_DIR / "openfactory_board.db"
_LOCK = threading.RLock()
_ACTIVE_TASKS: set[str] = set()
_CONCURRENCY = asyncio.Semaphore(3)  # Tối đa 3 thẻ chạy dây chuyền song song

FACTORY_PRESETS: dict[str, dict[str, Any]] = {
    "content_viral": {
        "label": "Content & Video Viral (FB / YouTube / TikTok)",
        "desc": "Planner tìm góc nhìn viral → Builder viết kịch bản & caption sạch link → Reviewer soi lỗi bóp reach → Shipper chốt bộ đăng đa kênh.",
        "tags": ["Content", "Viral", "Social"],
        "planner_hint": "Xác định góc nhìn gây tò mò, hook 3 giây đầu, đối tượng xem và 3 điểm giá trị cốt lõi.",
        "builder_hint": "Viết kịch bản Video/Reels + Caption Facebook chuẩn tương tác (KHÔNG chèn link trong caption chính) + Bình luận đầu tiên (First Comment Affiliate).",
        "reviewer_hint": "Kiểm tra: Hook có mạnh không? Có vô tình dính URL trong caption chính gây bóp reach không? Có câu hỏi kích thích bình luận không? Chấm điểm 1-10.",
        "shipper_hint": "Đóng gói bản hoàn chỉnh sẵn sàng đăng: Tiêu đề, Kịch bản đọc, Caption cuối, First Comment, Hashtags và khung giờ vàng gợi ý.",
    },
    "software_factory": {
        "label": "Software Factory (Chuẩn AgentlyLabs/OpenFactory)",
        "desc": "Architect lập spec → Builder thiết kế/viết code → Reviewer độc lập soát bug & bảo mật → Shipper lập checklist phát hành.",
        "tags": ["Code", "OpenFactory", "Engineering"],
        "planner_hint": "Phân tích yêu cầu kỹ thuật, liệt kê file/API cần chạm, rủi ro và tiêu chí nghiệm thu rõ ràng.",
        "builder_hint": "Đề xuất kiến trúc chi tiết, mã nguồn sạch, xử lý lỗi biên và hướng dẫn kiểm thử.",
        "reviewer_hint": "Đóng vai kỹ sư review độc lập: tìm bug logic, lỗ hổng bảo mật, edge-case bị sót và tính bảo trì. Chấm điểm 1-10.",
        "shipper_hint": "Tổng hợp bản thiết kế/code cuối đã vượt qua review, lệnh test xác minh và checklist release production.",
    },
    "business_research": {
        "label": "Kinh Doanh, Chiến Lược & Nghiên Cứu",
        "desc": "Researcher thu thập luận điểm → Strategist lập kế hoạch hành động → Critic phản biện rủi ro → Executive chốt bản báo cáo.",
        "tags": ["Business", "Strategy", "Research"],
        "planner_hint": "Xác định vấn đề kinh doanh cốt lõi, dữ liệu cần phân tích và các giả định quan trọng.",
        "builder_hint": "Xây dựng phương án hành động chi tiết theo từng tuần, KPI đo lường và dự toán nguồn lực.",
        "reviewer_hint": "Phản biện sắc bén các lỗ hổng chi phí, rủi ro triển khai và giả định thiếu thực tế. Chấm điểm 1-10.",
        "shipper_hint": "Chốt bản Executive Summary ngắn gọn 1 trang để ra quyết định ngay.",
    },
}

DEFAULT_AGENTS: list[dict[str, Any]] = [
    {
        "id": "agent_planner",
        "name": "Planner AI",
        "role": "planner",
        "station": "todo",
        "provider": "auto",
        "model": "",
        "avatar_color": "blue",
        "avatar_text": "PL",
        "system_prompt": "Bạn là Planner AI ở Trạm 1 (Find & Plan). Nhiệm vụ: phân tích rõ yêu cầu, xác định mục tiêu đo lường được và lập bản kế hoạch ngắn gọn, súc tích để bàn giao cho Builder AI thực thi.",
    },
    {
        "id": "agent_builder",
        "name": "Builder AI",
        "role": "builder",
        "station": "in_progress",
        "provider": "auto",
        "model": "",
        "avatar_color": "amber",
        "avatar_text": "BD",
        "system_prompt": "Bạn là Builder AI ở Trạm 2 (Build). Nhiệm vụ: dựa trên kế hoạch của Planner AI (và góp ý sửa lỗi của Reviewer AI nếu có) để tạo ra sản phẩm hoàn chỉnh, chất lượng cao, dùng được ngay.",
    },
    {
        "id": "agent_reviewer",
        "name": "Reviewer AI",
        "role": "reviewer",
        "station": "review",
        "provider": "auto",
        "model": "",
        "avatar_color": "purple",
        "avatar_text": "RV",
        "system_prompt": "Bạn là Reviewer AI độc lập ở Trạm 3 (Check & Review). Nguyên tắc OpenFactory: không bao giờ dễ dãi với bài của Builder AI. Hãy kiểm tra kỹ chất lượng, lỗi logic/chính sách, chấm điểm 1-10 và chỉ rõ điểm cần sửa nếu dưới 8 điểm.",
    },
    {
        "id": "agent_shipper",
        "name": "Shipper AI",
        "role": "shipper",
        "station": "done",
        "provider": "auto",
        "model": "",
        "avatar_color": "green",
        "avatar_text": "SH",
        "system_prompt": "Bạn là Shipper AI ở Trạm 4 (Ship). Nhiệm vụ: tổng hợp sản phẩm đã vượt qua Review thành bản bàn giao cuối cùng sạch sẽ, có cấu trúc rõ ràng và các bước hành động tiếp theo cho chủ nhân.",
    },
]


# ─────────────────────── SQLite Store ───────────────────────

def _db() -> sqlite3.Connection:
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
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
                CREATE TABLE IF NOT EXISTS of_agents (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    role TEXT NOT NULL DEFAULT 'builder',
                    station TEXT NOT NULL DEFAULT 'in_progress',
                    provider TEXT NOT NULL DEFAULT 'auto',
                    model TEXT NOT NULL DEFAULT '',
                    avatar_color TEXT NOT NULL DEFAULT 'blue',
                    avatar_text TEXT NOT NULL DEFAULT 'AI',
                    system_prompt TEXT NOT NULL DEFAULT '',
                    status TEXT NOT NULL DEFAULT 'idle',
                    current_task_id TEXT NOT NULL DEFAULT '',
                    current_action TEXT NOT NULL DEFAULT '',
                    tasks_completed INTEGER NOT NULL DEFAULT 0,
                    last_active_at REAL NOT NULL DEFAULT 0
                );

                CREATE TABLE IF NOT EXISTS of_tasks (
                    id TEXT PRIMARY KEY,
                    parent_goal TEXT NOT NULL DEFAULT '',
                    factory_preset TEXT NOT NULL DEFAULT 'content_viral',
                    title TEXT NOT NULL,
                    description TEXT NOT NULL DEFAULT '',
                    priority TEXT NOT NULL DEFAULT 'med',
                    status TEXT NOT NULL DEFAULT 'todo',
                    station TEXT NOT NULL DEFAULT 'plan',
                    assigned_agent_id TEXT NOT NULL DEFAULT 'agent_planner',
                    handoff_from_agent TEXT NOT NULL DEFAULT '',
                    revision_count INTEGER NOT NULL DEFAULT 0,
                    max_revisions INTEGER NOT NULL DEFAULT 2,
                    require_human_approval INTEGER NOT NULL DEFAULT 0,
                    waiting_human INTEGER NOT NULL DEFAULT 0,
                    review_score INTEGER NOT NULL DEFAULT 0,
                    review_notes TEXT NOT NULL DEFAULT '',
                    plan_output TEXT NOT NULL DEFAULT '',
                    build_output TEXT NOT NULL DEFAULT '',
                    ship_output TEXT NOT NULL DEFAULT '',
                    running INTEGER NOT NULL DEFAULT 0,
                    tags_json TEXT NOT NULL DEFAULT '[]',
                    created_at REAL NOT NULL DEFAULT 0,
                    updated_at REAL NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_of_tasks_updated ON of_tasks(updated_at DESC);

                CREATE TABLE IF NOT EXISTS of_events (
                    id INTEGER PRIMARY KEY AUTOINCREMENT,
                    task_id TEXT NOT NULL,
                    from_agent TEXT NOT NULL DEFAULT '',
                    to_agent TEXT NOT NULL DEFAULT '',
                    from_status TEXT NOT NULL DEFAULT '',
                    to_status TEXT NOT NULL DEFAULT '',
                    event_type TEXT NOT NULL DEFAULT 'handoff',
                    message TEXT NOT NULL DEFAULT '',
                    created_at REAL NOT NULL DEFAULT 0
                );
                CREATE INDEX IF NOT EXISTS idx_of_events_created ON of_events(created_at DESC);
                """
            )
            # Seed 4 agent chuẩn OpenFactory nếu chưa có
            cnt = conn.execute("SELECT COUNT(*) FROM of_agents").fetchone()[0]
            if cnt == 0:
                now = time.time()
                for ag in DEFAULT_AGENTS:
                    conn.execute(
                        """
                        INSERT INTO of_agents
                        (id, name, role, station, provider, model, avatar_color, avatar_text, system_prompt, status, last_active_at)
                        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)
                        """,
                        (
                            ag["id"], ag["name"], ag["role"], ag["station"], ag["provider"],
                            ag["model"], ag["avatar_color"], ag["avatar_text"], ag["system_prompt"], now,
                        ),
                    )
            # Dọn cờ running mồ côi sau khi server khởi động lại
            conn.execute("UPDATE of_agents SET status = 'idle', current_task_id = '', current_action = '' WHERE status = 'working'")
            conn.execute("UPDATE of_tasks SET running = 0 WHERE running = 1")
            conn.commit()
        finally:
            conn.close()


_init_db()


def _next_task_id() -> str:
    return f"OF-{secrets.token_hex(2).upper()}"


def add_event(
    task_id: str,
    event_type: str,
    message: str,
    *,
    from_agent: str = "",
    to_agent: str = "",
    from_status: str = "",
    to_status: str = "",
) -> None:
    now = time.time()
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO of_events (task_id, from_agent, to_agent, from_status, to_status, event_type, message, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (task_id, from_agent[:60], to_agent[:60], from_status[:30], to_status[:30], event_type[:30], message[:600], now),
            )
            conn.execute("DELETE FROM of_events WHERE id NOT IN (SELECT id FROM of_events ORDER BY id DESC LIMIT 300)")
            conn.commit()
        finally:
            conn.close()


def _set_agent_state(agent_id: str, status: str, task_id: str = "", action: str = "", inc_done: bool = False) -> None:
    now = time.time()
    with _LOCK:
        conn = _db()
        try:
            if inc_done:
                conn.execute(
                    """
                    UPDATE of_agents
                    SET status = ?, current_task_id = ?, current_action = ?, tasks_completed = tasks_completed + 1, last_active_at = ?
                    WHERE id = ?
                    """,
                    (status, task_id, action[:160], now, agent_id),
                )
            else:
                conn.execute(
                    """
                    UPDATE of_agents
                    SET status = ?, current_task_id = ?, current_action = ?, last_active_at = ?
                    WHERE id = ?
                    """,
                    (status, task_id, action[:160], now, agent_id),
                )
            conn.commit()
        finally:
            conn.close()


def _update_task(task_id: str, **fields: Any) -> None:
    if not fields:
        return
    fields["updated_at"] = time.time()
    cols = ", ".join(f"{k} = ?" for k in fields)
    vals = list(fields.values()) + [task_id]
    with _LOCK:
        conn = _db()
        try:
            conn.execute(f"UPDATE of_tasks SET {cols} WHERE id = ?", vals)
            conn.commit()
        finally:
            conn.close()


def list_agents() -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute("SELECT * FROM of_agents ORDER BY rowid ASC").fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def get_agent(agent_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _db()
        try:
            row = conn.execute("SELECT * FROM of_agents WHERE id = ?", (agent_id,)).fetchone()
            return dict(row) if row else None
        finally:
            conn.close()


def _find_agent_for_role(role: str) -> dict[str, Any]:
    agents = list_agents()
    for ag in agents:
        if ag.get("role") == role:
            return ag
    return agents[0] if agents else DEFAULT_AGENTS[0]


def save_agent(payload: dict[str, Any]) -> dict[str, Any]:
    aid = str(payload.get("id") or "").strip() or f"agent_{secrets.token_hex(3)}"
    name = str(payload.get("name") or "AI Worker").strip()[:60]
    role = str(payload.get("role") or "builder").strip().lower()
    if role not in ("planner", "builder", "reviewer", "shipper", "custom"):
        role = "builder"
    station_map = {"planner": "todo", "builder": "in_progress", "reviewer": "review", "shipper": "done"}
    station = str(payload.get("station") or station_map.get(role, "in_progress")).strip()
    provider = str(payload.get("provider") or "auto").strip().lower()
    model = str(payload.get("model") or "").strip()[:80]
    color = str(payload.get("avatar_color") or "blue").strip().lower()
    av_txt = str(payload.get("avatar_text") or name[:2].upper()).strip()[:3].upper()
    sp = str(payload.get("system_prompt") or "").strip()[:2000]
    now = time.time()
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO of_agents
                (id, name, role, station, provider, model, avatar_color, avatar_text, system_prompt, status, last_active_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'idle', ?)
                ON CONFLICT(id) DO UPDATE SET
                    name=excluded.name, role=excluded.role, station=excluded.station,
                    provider=excluded.provider, model=excluded.model,
                    avatar_color=excluded.avatar_color, avatar_text=excluded.avatar_text,
                    system_prompt=excluded.system_prompt
                """,
                (aid, name, role, station, provider, model, color, av_txt, sp, now),
            )
            conn.commit()
        finally:
            conn.close()
    return get_agent(aid) or {"id": aid, "name": name}


def delete_agent(agent_id: str) -> bool:
    if agent_id in ("agent_planner", "agent_builder", "agent_reviewer", "agent_shipper"):
        return False
    with _LOCK:
        conn = _db()
        try:
            cur = conn.execute("DELETE FROM of_agents WHERE id = ?", (agent_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


def get_task(task_id: str) -> dict[str, Any] | None:
    with _LOCK:
        conn = _db()
        try:
            row = conn.execute("SELECT * FROM of_tasks WHERE id = ?", (task_id,)).fetchone()
            if not row:
                return None
            d = dict(row)
            try:
                d["tags"] = json.loads(d.get("tags_json") or "[]")
            except Exception:
                d["tags"] = []
            return d
        finally:
            conn.close()


def list_tasks(limit: int = 100) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            rows = conn.execute("SELECT * FROM of_tasks ORDER BY updated_at DESC LIMIT ?", (limit,)).fetchall()
            out = []
            for r in rows:
                d = dict(r)
                try:
                    d["tags"] = json.loads(d.get("tags_json") or "[]")
                except Exception:
                    d["tags"] = []
                out.append(d)
            return out
        finally:
            conn.close()


def list_events(task_id: str = "", limit: int = 50) -> list[dict[str, Any]]:
    with _LOCK:
        conn = _db()
        try:
            if task_id:
                rows = conn.execute(
                    "SELECT * FROM of_events WHERE task_id = ? ORDER BY id DESC LIMIT ?",
                    (task_id, limit),
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM of_events ORDER BY id DESC LIMIT ?", (limit,)).fetchall()
            return [dict(r) for r in rows]
        finally:
            conn.close()


def delete_task(task_id: str) -> bool:
    with _LOCK:
        conn = _db()
        try:
            conn.execute("DELETE FROM of_events WHERE task_id = ?", (task_id,))
            cur = conn.execute("DELETE FROM of_tasks WHERE id = ?", (task_id,))
            conn.commit()
            return cur.rowcount > 0
        finally:
            conn.close()


# ─────────────────────── Multi-Provider AI Caller ───────────────────────

def list_available_providers() -> list[dict[str, Any]]:
    """Kiểm tra các AI provider đang có API key trong FuxRead-M để gắn cho từng Agent."""
    try:
        s = cfgmod.read_settings() or {}
        pcfg = s.get("providers") or {}
    except Exception:
        s, pcfg = {}, {}

    checks = [
        ("gemini", "Google Gemini", "gemini-2.0-flash", ((pcfg.get("gemini") or {}).get("api_key") or s.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()),
        ("groq", "Groq (Llama 3.3 70B)", "llama-3.3-70b-versatile", ((pcfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()),
        ("openrouter", "OpenRouter", "google/gemini-2.0-flash-001", ((pcfg.get("openrouter") or {}).get("api_key") or s.get("openrouter_api_key") or os.getenv("OPENROUTER_API_KEY", "")).strip()),
        ("openai", "OpenAI API", "gpt-4o-mini", ((pcfg.get("openai") or {}).get("api_key") or s.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()),
        ("anthropic", "Anthropic Claude", "claude-3-5-haiku-latest", ((pcfg.get("anthropic") or {}).get("api_key") or s.get("anthropic_api_key") or os.getenv("ANTHROPIC_API_KEY", "")).strip()),
    ]
    out = [{"id": "auto", "label": "Tự động chọn AI sẵn sàng", "configured": any(bool(x[3]) for x in checks), "default_model": ""}]
    for pid, lbl, mod, key in checks:
        out.append({"id": pid, "label": lbl, "configured": bool(key), "default_model": mod, "_key": key})
    return out


async def _call_agent_llm(agent: dict[str, Any], user_prompt: str, temperature: float = 0.65) -> tuple[str, str]:
    """Gọi đúng AI provider gắn cho Agent (hoặc tự fallback sang provider khác đang có key). Trả (text, used_provider_label)."""
    provs = list_available_providers()
    by_id = {p["id"]: p for p in provs if p["id"] != "auto"}
    pref = str(agent.get("provider") or "auto").strip().lower()
    chosen = None
    if pref in by_id and by_id[pref].get("_key"):
        chosen = by_id[pref]
    else:
        for p in provs:
            if p["id"] != "auto" and p.get("_key"):
                chosen = p
                break

    if not chosen:
        return "", "local_sim"

    pid = chosen["id"]
    key = chosen["_key"]
    model = (agent.get("model") or "").strip() or chosen["default_model"]
    sys_prompt = (agent.get("system_prompt") or "").strip()

    try:
        async with httpx.AsyncClient(timeout=50) as c:
            if pid == "gemini":
                full_p = (f"{sys_prompt}\n\n" if sys_prompt else "") + user_prompt
                r = await c.post(
                    f"https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent?key={key}",
                    json={"contents": [{"parts": [{"text": full_p}]}], "generationConfig": {"temperature": temperature}},
                )
                if r.status_code == 200:
                    txt = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "").strip()
                    if txt:
                        return txt, f"Gemini ({model})"
            elif pid == "anthropic":
                r = await c.post(
                    "https://api.anthropic.com/v1/messages",
                    headers={"x-api-key": key, "anthropic-version": "2023-06-01", "Content-Type": "application/json"},
                    json={
                        "model": model,
                        "max_tokens": 2000,
                        "temperature": temperature,
                        "system": sys_prompt,
                        "messages": [{"role": "user", "content": user_prompt}],
                    },
                )
                if r.status_code == 200:
                    parts = r.json().get("content") or []
                    txt = "\n".join(p.get("text", "") for p in parts if p.get("type") == "text").strip()
                    if txt:
                        return txt, f"Claude ({model})"
            else:
                ep = {
                    "groq": "https://api.groq.com/openai/v1/chat/completions",
                    "openrouter": "https://openrouter.ai/api/v1/chat/completions",
                    "openai": "https://api.openai.com/openai/v1/chat/completions" if False else "https://api.openai.com/v1/chat/completions",
                }[pid]
                msgs = []
                if sys_prompt:
                    msgs.append({"role": "system", "content": sys_prompt})
                msgs.append({"role": "user", "content": user_prompt})
                r = await c.post(
                    ep,
                    headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                    json={"model": model, "messages": msgs, "temperature": temperature},
                )
                if r.status_code == 200:
                    txt = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content") or "").strip()
                    if txt:
                        return txt, f"{chosen['label']}"
    except Exception:
        pass
    return "", "local_sim"


def _parse_review_verdict(raw: str, revision: int) -> tuple[int, bool, str]:
    """Đọc điểm số 1-10 và quyết định APPROVED / CHANGES_REQUESTED từ output của Reviewer AI."""
    m_score = re.search(r"(?:ĐIỂM|SCORE)\s*[:=]\s*(\d{1,2})", raw, flags=re.I)
    score = int(m_score.group(1)) if m_score else (9 if revision >= 1 else 8)
    score = max(1, min(10, score))
    if re.search(r"CHANGES_REQUESTED|CẦN SỬA|TRẢ VỀ|KHÔNG ĐẠT", raw, flags=re.I) and score < 8:
        approved = False
    else:
        approved = score >= 8
    return score, approved, raw.strip()


# ─────────────────────── 4-Station OpenFactory Pipeline Runner ───────────────────────

def create_task(
    *,
    title: str,
    description: str = "",
    parent_goal: str = "",
    factory_preset: str = "content_viral",
    priority: str = "med",
    status: str = "todo",
    require_human_approval: bool = False,
    tags: list[str] | None = None,
    assigned_agent_id: str = "",
) -> dict[str, Any]:
    tid = _next_task_id()
    now = time.time()
    preset = factory_preset if factory_preset in FACTORY_PRESETS else "content_viral"
    use_tags = tags if tags else list(FACTORY_PRESETS[preset]["tags"][:2])
    planner = _find_agent_for_role("planner")
    ag_id = assigned_agent_id or planner["id"]
    st = status if status in ("backlog", "todo", "in_progress", "review", "done") else "todo"
    with _LOCK:
        conn = _db()
        try:
            conn.execute(
                """
                INSERT INTO of_tasks
                (id, parent_goal, factory_preset, title, description, priority, status, station, assigned_agent_id,
                 require_human_approval, tags_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'plan', ?, ?, ?, ?, ?)
                """,
                (
                    tid, parent_goal[:400], preset, title.strip()[:160], description.strip()[:2500],
                    priority if priority in ("urgent", "high", "med", "low") else "med",
                    st, ag_id, 1 if require_human_approval else 0,
                    json.dumps(use_tags, ensure_ascii=False), now, now,
                ),
            )
            conn.commit()
        finally:
            conn.close()
    add_event(tid, "created", f"Tạo thẻ mới [{tid}]: {title.strip()[:90]}", to_agent=planner["name"], to_status=st)
    return get_task(tid) or {"id": tid}


async def run_task_pipeline(task_id: str, start_from: str = "") -> dict[str, Any]:
    """Chạy thẻ qua dây chuyền 4 trạm OpenFactory: Plan (To Do) -> Build (In Progress) -> Review -> Ship (Done)."""
    if task_id in _ACTIVE_TASKS:
        return {"ok": False, "error": "Thẻ đang được AI xử lý."}
    task = get_task(task_id)
    if not task:
        return {"ok": False, "error": "Không tìm thấy thẻ."}

    _ACTIVE_TASKS.add(task_id)
    _update_task(task_id, running=1, waiting_human=0)

    try:
        async with _CONCURRENCY:
            preset_cfg = FACTORY_PRESETS.get(task.get("factory_preset") or "content_viral", FACTORY_PRESETS["content_viral"])
            planner = _find_agent_for_role("planner")
            builder = _find_agent_for_role("builder")
            reviewer = _find_agent_for_role("reviewer")
            shipper = _find_agent_for_role("shipper")

            # Cho phép tôn trọng Agent được người dùng Hand Over nếu cùng trạm
            cur_assigned = get_agent(task.get("assigned_agent_id") or "")
            if cur_assigned:
                if cur_assigned["role"] == "planner":
                    planner = cur_assigned
                elif cur_assigned["role"] == "builder":
                    builder = cur_assigned
                elif cur_assigned["role"] == "reviewer":
                    reviewer = cur_assigned
                elif cur_assigned["role"] == "shipper":
                    shipper = cur_assigned

            stage = start_from or task.get("station") or "plan"
            if stage not in ("plan", "build", "review", "ship"):
                stage = "plan"

            # ── TRẠM 1: PLANNER AI (To Do) ──
            if stage == "plan":
                _update_task(task_id, status="todo", station="plan", assigned_agent_id=planner["id"])
                _set_agent_state(planner["id"], "working", task_id, f"Phân tích & lập kế hoạch {task_id}")
                add_event(task_id, "claim", f"{planner['name']} nhận thẻ và bắt đầu phân tích yêu cầu.", to_agent=planner["name"], to_status="todo")

                plan_prompt = (
                    f"Tiêu đề công việc: {task['title']}\n"
                    f"Mô tả: {task['description'] or task['parent_goal']}\n"
                    f"Hướng dẫn trạm Plan: {preset_cfg['planner_hint']}\n"
                    "Hãy viết bản kế hoạch ngắn gọn (5-7 gạch đầu dòng bằng tiếng Việt) gồm: mục tiêu, cấu trúc đầu ra và tiêu chí nghiệm thu để bàn giao cho Builder AI."
                )
                plan_out, prov_lbl = await _call_agent_llm(planner, plan_prompt)
                if not plan_out:
                    await asyncio.sleep(1.8)
                    plan_out = (
                        f"📋 Kế hoạch thực thi cho: {task['title']}\n"
                        f"• Mục tiêu: Hoàn thiện đầu ra chuẩn chất lượng cho nhánh {preset_cfg['label']}.\n"
                        "• Cấu trúc: Hook mở đầu mạnh → 3 luận điểm giá trị thực chiến → Câu hỏi/CTA cuối.\n"
                        "• Ràng buộc: Nội dung súc tích, không chứa lỗi logic hay yếu tố gây bóp tương tác.\n"
                        "• Tiêu chí đạt Review: Điểm kiểm duyệt độc lập >= 8/10.\n"
                        "_(Chế độ chạy thử cục bộ — thêm API key Gemini/Groq/OpenAI ở mục AI Models để AI thật thực thi)_"
                    )
                _update_task(task_id, plan_output=plan_out, handoff_from_agent=planner["name"])
                _set_agent_state(planner["id"], "idle", "", f"Đã bàn giao {task_id} → {builder['name']}", inc_done=True)
                add_event(
                    task_id, "handoff",
                    f"{planner['name']} ({prov_lbl}) hoàn tất kế hoạch → bàn giao sang {builder['name']} (In Progress).",
                    from_agent=planner["name"], to_agent=builder["name"], from_status="todo", to_status="in_progress",
                )
                stage = "build"

            # ── TRẠM 2 & 3: BUILDER AI <-> REVIEWER AI (Vòng lặp tự sửa lỗi chuẩn OpenFactory) ──
            max_rev = int(task.get("max_revisions") or 2)
            while stage in ("build", "review"):
                task = get_task(task_id) or task
                rev = int(task.get("revision_count") or 0)

                if stage == "build":
                    _update_task(task_id, status="in_progress", station="build", assigned_agent_id=builder["id"])
                    _set_agent_state(builder["id"], "working", task_id, f"Đang thực thi {task_id} (Vòng {rev + 1})")
                    add_event(
                        task_id, "work",
                        f"{builder['name']} đang thực thi sản phẩm (vòng {rev + 1}).",
                        to_agent=builder["name"], to_status="in_progress",
                    )

                    fb_block = f"\n\nGÓP Ý CẦN SỬA TỪ REVIEWER (bắt buộc khắc phục hết):\n{task['review_notes']}" if task.get("review_notes") else ""
                    build_prompt = (
                        f"Tiêu đề: {task['title']}\n"
                        f"Kế hoạch từ Planner AI:\n{task.get('plan_output') or task['description']}\n"
                        f"Hướng dẫn trạm Build: {preset_cfg['builder_hint']}"
                        f"{fb_block}\n\n"
                        "Hãy tạo ra sản phẩm hoàn chỉnh bằng tiếng Việt, rõ ràng, sẵn sàng đưa đi kiểm duyệt."
                    )
                    build_out, prov_lbl = await _call_agent_llm(builder, build_prompt)
                    if not build_out:
                        await asyncio.sleep(2.2)
                        rev_note = " (Đã chỉnh sửa khắc phục triệt để góp ý từ Reviewer AI)" if rev > 0 else ""
                        build_out = (
                            f"🔥 {task['title']}{rev_note}\n\n"
                            "1. Điểm nhấn mở đầu (Hook 3s): Đánh thẳng vào vấn đề người xem đang quan tâm nhất hôm nay.\n"
                            "2. Nội dung cốt lõi:\n"
                            "   • Góc nhìn thực tế, dễ áp dụng ngay trong 5 phút.\n"
                            "   • Số liệu & ví dụ cụ thể tạo độ tin cậy cao.\n"
                            "   • Tránh hoàn toàn việc nhét link ngoài vào bài chính để giữ tương tác tự nhiên.\n"
                            "3. Kêu gọi tương tác: Đặt câu hỏi mở cuối bài + đẩy link tài nguyên/Affiliate xuống Bình luận đầu tiên.\n"
                            "_(Chế độ chạy thử cục bộ — thêm API key ở AI Models để AI thật viết nội dung chi tiết)_"
                        )
                    _update_task(task_id, build_output=build_out, handoff_from_agent=builder["name"])
                    _set_agent_state(builder["id"], "idle", "", f"Đã chuyển {task_id} → {reviewer['name']}", inc_done=True)
                    add_event(
                        task_id, "handoff",
                        f"{builder['name']} ({prov_lbl}) hoàn thành bản dựng → chuyển sang {reviewer['name']} kiểm duyệt độc lập.",
                        from_agent=builder["name"], to_agent=reviewer["name"], from_status="in_progress", to_status="review",
                    )
                    stage = "review"

                if stage == "review":
                    task = get_task(task_id) or task
                    _update_task(task_id, status="review", station="review", assigned_agent_id=reviewer["id"])
                    _set_agent_state(reviewer["id"], "working", task_id, f"Đang kiểm duyệt độc lập {task_id}")
                    add_event(
                        task_id, "review",
                        f"{reviewer['name']} bắt đầu kiểm duyệt độc lập bài của {builder['name']}.",
                        to_agent=reviewer["name"], to_status="review",
                    )

                    rev_prompt = (
                        f"Bạn đang kiểm duyệt bài của {builder['name']} cho công việc: {task['title']}\n"
                        f"Tiêu chí kiểm duyệt: {preset_cfg['reviewer_hint']}\n\n"
                        f"Sản phẩm cần duyệt:\n{task.get('build_output', '')[:3000]}\n\n"
                        "BẮT BUỘC mở đầu bằng 2 dòng đúng định dạng:\n"
                        "ĐIỂM: <số nguyên từ 1 đến 10>\n"
                        "KẾT LUẬN: APPROVED (nếu >=8) hoặc CHANGES_REQUESTED (nếu <8)\n"
                        "Sau đó liệt kê ngắn gọn điểm mạnh và các điểm cần sửa (nếu có) bằng tiếng Việt."
                    )
                    rev_raw, prov_lbl = await _call_agent_llm(reviewer, rev_prompt, temperature=0.35)
                    if not rev_raw:
                        await asyncio.sleep(2.0)
                        # Ở chế độ mô phỏng cục bộ: vòng 1 cho 7/10 trả về sửa để người dùng thấy rõ cơ chế tự phản hồi của OpenFactory!
                        if rev == 0 and max_rev >= 1:
                            rev_raw = (
                                "ĐIỂM: 7\nKẾT LUẬN: CHANGES_REQUESTED\n"
                                "• Điểm tốt: Cấu trúc rõ ràng, bám sát mục tiêu.\n"
                                "• Cần sửa: Bổ sung thêm câu hỏi kích thích tranh luận sắc hơn ở cuối bài và làm gọn câu hook 3 giây đầu."
                            )
                        else:
                            rev_raw = (
                                "ĐIỂM: 9\nKẾT LUẬN: APPROVED\n"
                                "• Đã khắc phục toàn bộ góp ý vòng trước, hook sắc, bố cục gọn và đạt tiêu chuẩn xuất bản."
                            )

                    score, approved, notes = _parse_review_verdict(rev_raw, rev)
                    _update_task(task_id, review_score=score, review_notes=notes, handoff_from_agent=reviewer["name"])
                    _set_agent_state(reviewer["id"], "idle", "", f"Đã chấm {task_id}: {score}/10", inc_done=True)

                    if not approved and rev < max_rev:
                        _update_task(task_id, revision_count=rev + 1, status="in_progress", station="build", assigned_agent_id=builder["id"])
                        add_event(
                            task_id, "bounce_back",
                            f"{reviewer['name']} ({prov_lbl}) chấm {score}/10 (CHƯA ĐẠT) → đẩy ngược thẻ về {builder['name']} sửa lại (Vòng {rev + 2})!",
                            from_agent=reviewer["name"], to_agent=builder["name"], from_status="review", to_status="in_progress",
                        )
                        stage = "build"
                        continue

                    # Nếu bật Human Gate -> dừng ở cột Review chờ chủ nhân bấm Duyệt
                    if task.get("require_human_approval"):
                        _update_task(task_id, status="review", station="review", waiting_human=1, running=0)
                        _set_agent_state(reviewer["id"], "waiting_human", task_id, f"Chờ bạn duyệt {task_id} ({score}/10)")
                        add_event(
                            task_id, "human_gate",
                            f"{reviewer['name']} chấm {score}/10 (ĐẠT) — dừng ở cột Review chờ bạn bấm Duyệt cuối cùng!",
                            from_agent=reviewer["name"], to_agent="Bạn (Human Gate)", from_status="review", to_status="review",
                        )
                        return {"ok": True, "task": get_task(task_id), "waiting_human": True}

                    add_event(
                        task_id, "handoff",
                        f"{reviewer['name']} ({prov_lbl}) chấm {score}/10 (ĐẠT) → bàn giao sang {shipper['name']} chốt xuất bản.",
                        from_agent=reviewer["name"], to_agent=shipper["name"], from_status="review", to_status="done",
                    )
                    stage = "ship"

            # ── TRẠM 4: SHIPPER AI (Done) ──
            if stage == "ship":
                task = get_task(task_id) or task
                _update_task(task_id, station="ship", assigned_agent_id=shipper["id"])
                _set_agent_state(shipper["id"], "working", task_id, f"Đang đóng gói bàn giao {task_id}")

                ship_prompt = (
                    f"Công việc đã vượt qua kiểm duyệt ({task.get('review_score', 9)}/10): {task['title']}\n"
                    f"Hướng dẫn trạm Ship: {preset_cfg['shipper_hint']}\n\n"
                    f"Nội dung đã duyệt:\n{task.get('build_output', '')[:3000]}\n\n"
                    "Hãy đóng gói bản cuối cùng sạch đẹp, sẵn sàng sử dụng ngay bằng tiếng Việt."
                )
                ship_out, prov_lbl = await _call_agent_llm(shipper, ship_prompt, temperature=0.4)
                if not ship_out:
                    await asyncio.sleep(1.5)
                    ship_out = (
                        f"✅ BẢN CHỐT SẴN SÀNG XUẤT BẢN — {task['title']}\n\n"
                        f"{task.get('build_output', '')}\n\n"
                        f"🎯 Điểm kiểm duyệt độc lập: {task.get('review_score', 9)}/10 · Đã sẵn sàng chuyển sang Xưởng Video AI hoặc đăng kênh!"
                    )

                _update_task(task_id, status="done", station="ship", ship_output=ship_out, running=0, waiting_human=0)
                _set_agent_state(shipper["id"], "idle", "", f"Đã hoàn tất {task_id}", inc_done=True)
                add_event(
                    task_id, "done",
                    f"{shipper['name']} ({prov_lbl}) đã hoàn tất đóng gói → chuyển thẻ sang DONE!",
                    from_agent=shipper["name"], to_agent="Hoàn tất", from_status="review", to_status="done",
                )
            return {"ok": True, "task": get_task(task_id)}
    except Exception as e:
        add_event(task_id, "error", f"Lỗi dây chuyền: {type(e).__name__}: {e}")
        return {"ok": False, "error": f"{type(e).__name__}: {e}"}
    finally:
        _update_task(task_id, running=0)
        _ACTIVE_TASKS.discard(task_id)


async def launch_mission(
    *,
    goal: str,
    factory_preset: str = "content_viral",
    split_count: int = 3,
    require_human_approval: bool = False,
    auto_start: bool = True,
) -> dict[str, Any]:
    """Lead Planner AI tự phân rã 1 mục tiêu lớn thành N thẻ Kanban và kích hoạt nhiều AI chạy song song!"""
    g = (goal or "").strip()
    if not g:
        return {"ok": False, "error": "Cần nhập mục tiêu cho đội AI."}
    n = max(1, min(int(split_count or 1), 5))
    preset = factory_preset if factory_preset in FACTORY_PRESETS else "content_viral"
    preset_cfg = FACTORY_PRESETS[preset]

    created: list[dict[str, Any]] = []
    if n == 1:
        t = create_task(
            title=g[:140],
            description=g,
            parent_goal=g,
            factory_preset=preset,
            priority="high",
            require_human_approval=require_human_approval,
        )
        created.append(t)
    else:
        planner = _find_agent_for_role("planner")
        prompt = (
            f"Hãy chia mục tiêu sau thành đúng {n} công việc (task) độc lập, cụ thể để giao cho các AI chạy song song theo dây chuyền {preset_cfg['label']}.\n"
            f"Mục tiêu: {g}\n"
            'Chỉ trả về JSON mảng: [{"title": "Tiêu đề ngắn <= 70 ký tự", "description": "Mô tả chi tiết 2 câu", "priority": "high"}]'
        )
        raw, _ = await _call_agent_llm(planner, prompt, temperature=0.6)
        subtasks: list[dict[str, Any]] = []
        if raw:
            m = re.search(r"\[.*\]", raw, flags=re.S)
            if m:
                try:
                    parsed = json.loads(m.group(0))
                    if isinstance(parsed, list):
                        subtasks = [x for x in parsed if isinstance(x, dict) and x.get("title")][:n]
                except Exception:
                    pass
        if not subtasks:
            # Fallback chia việc thông minh theo từng góc độ của dây chuyền
            angles = {
                "content_viral": [
                    ("Kịch bản Reels/Shorts 9:16 bắt trend", "Viết kịch bản video ngắn 35 giây có hook mạnh và phụ đề nổi bật."),
                    ("Bài viết News Card + First Comment Affiliate", "Thiết kế góc nhìn tranh luận kèm bình luận đầu tiên chèn link."),
                    ("Video phân tích sâu 16:9 cho YouTube/FB", "Triển khai bài điểm tin chuyên sâu 90 giây kéo thời gian xem."),
                    ("Chuỗi câu hỏi & mini-game kéo bình luận", "Tạo bài tương tác nhanh đẩy reach tự nhiên cho Fanpage."),
                    ("Tổng hợp bộ hashtag & lịch đăng tuần", "Lên khung giờ vàng và bộ từ khoá SEO cho 3 nền tảng."),
                ],
                "software_factory": [
                    ("Phân tích kiến trúc & API contract", "Xác định schema dữ liệu, endpoint và ranh giới bảo mật."),
                    ("Triển khai lõi xử lý & luồng nghiệp vụ", "Viết code xử lý chính, tối ưu hiệu năng và xử lý lỗi biên."),
                    ("Bộ kiểm thử tự động & tài liệu vận hành", "Viết test end-to-end, kiểm tra regression và hướng dẫn deploy."),
                    ("Tối ưu giao diện & trải nghiệm người dùng", "Hoàn thiện UI/UX phản hồi tức thì và trạng thái lỗi."),
                    ("Rà soát bảo mật & đóng gói release", "Kiểm tra phân quyền, secret và checklist phát hành."),
                ],
                "business_research": [
                    ("Nghiên cứu đối thủ & cơ hội thị trường", "Tổng hợp điểm mạnh/yếu và khoảng trống thị trường."),
                    ("Kế hoạch triển khai & phễu chuyển đổi", "Thiết kế hành trình khách hàng và kênh kéo traffic chủ lực."),
                    ("Dự toán ngân sách, KPI & kịch bản rủi ro", "Tính điểm hoà vốn, chỉ số đo lường và phương án dự phòng."),
                    ("Thông điệp bán hàng & bộ câu hỏi tư vấn", "Chuẩn hoá kịch bản chốt đơn và xử lý từ chối."),
                    ("Báo cáo điều hành & lộ trình 30 ngày", "Tổng hợp lịch hành động tuần 1 đến tuần 4."),
                ],
            }[preset]
            for idx in range(n):
                ang_t, ang_d = angles[idx % len(angles)]
                subtasks.append({
                    "title": f"{ang_t}: {g[:52]}",
                    "description": f"{ang_d}\nMục tiêu gốc: {g}",
                    "priority": "high" if idx == 0 else "med",
                })

        for st in subtasks:
            t = create_task(
                title=str(st.get("title") or g)[:140],
                description=str(st.get("description") or g)[:2000],
                parent_goal=g,
                factory_preset=preset,
                priority=str(st.get("priority") or "med"),
                require_human_approval=require_human_approval,
            )
            created.append(t)

    if auto_start:
        for t in created:
            asyncio.create_task(run_task_pipeline(t["id"], start_from="plan"))

    return {"ok": True, "tasks": created, "started": auto_start}


def get_board_state() -> dict[str, Any]:
    agents = list_agents()
    tasks = list_tasks(limit=120)
    events = list_events(limit=60)
    provs = [{k: v for k, v in p.items() if k != "_key"} for p in list_available_providers()]
    return {
        "ok": True,
        "agents": agents,
        "tasks": tasks,
        "events": events,
        "presets": {k: {"label": v["label"], "desc": v["desc"], "tags": v["tags"]} for k, v in FACTORY_PRESETS.items()},
        "providers": provs,
        "stats": {
            "total": len(tasks),
            "running": sum(1 for t in tasks if t.get("running")),
            "waiting_human": sum(1 for t in tasks if t.get("waiting_human")),
            "done": sum(1 for t in tasks if t.get("status") == "done"),
        },
    }
