"""Database Flow & ERD Analyzer cho FuxRead-M.

Tự động quét toàn bộ cơ sở dữ liệu SQLite thực tế trong `STATE_DIR` (kết hợp phân tích DDL
trong mã nguồn `server/*.py` để đảm bảo đủ bảng ngay cả khi DB chưa khởi tạo trên môi trường mới),
đồng thời hỗ trợ phân tích bất kỳ mã SQL DDL (`CREATE TABLE ...`) nào người dùng dán vào (SQLite / PostgreSQL / MySQL).

Phân tích tự động:
  - Danh sách đầy đủ từng bảng: tên bảng, nhóm DB, số dòng thực tế (nếu có DB sống),
    danh sách cột đầy đủ (tên cột, kiểu dữ liệu, PK, FK, NOT NULL, DEFAULT).
  - Phát hiện quan hệ giữa các bảng:
      * Explicit Foreign Key (`PRAGMA foreign_key_list` / `REFERENCES target(col)`).
      * Logical Foreign Key suy luận từ quy ước khoá ngoại (`task_id -> tasks.id`, `session_id -> sessions.id`,
        `assigned_agent_id -> of_agents.id`, `depends_on_id -> tasks.id`, `job_id -> content_jobs.id`, ...).
      * Xác định kiểu quan hệ (`1:N`, `1:1`, `N:M`).
  - Phân loại rõ:
      * Bảng quan trọng (`core` — bảng trung tâm/hub có nhiều bảng khác nối vào hoặc độ nối cao).
      * Bảng đang nối (`linked` — có ít nhất 1 quan hệ với bảng khác).
      * Bảng nằm riêng (`isolated` — không nối với bảng nào).
"""
from __future__ import annotations

import re
import sqlite3
from pathlib import Path
from typing import Any

import config as cfgmod

SERVER_DIR = Path(__file__).parent

# Ánh xạ tên file DB thân thiện theo từng phân hệ FuxRead-M
_DB_GROUP_LABELS = {
    "kanban.sqlite3": "Kanban & Task Queue",
    "openfactory_board.db": "OpenFactory Multi-Agent",
    "content_factory.db": "Content & Video Factory",
    "creator_studio.db": "Creator Studio & Affiliate",
    "conversations.db": "Sessions & Chat",
    "customer_conversations.sqlite3": "Customer Inbox",
    "runtime.db": "Agent Context Runtime",
    "memory_index.db": "Second Brain Memory",
    "fb_personal.db": "FB Saved & Shared",
    "capability_registry.db": "Capability Registry",
    "chatbot_reply_policy.sqlite3": "Chatbot Reply Policy",
    "usage_index.db": "Token Usage Analytics",
    "workflow_runs.sqlite3": "Workflow Runs",
    "i18n_cache.db": "i18n Cache",
    "session_brain.db": "Session Brain",
    "conversation_state.db": "Conversation State",
}

# Ánh xạ module Python -> nhóm DB mặc định khi phân tích tĩnh DDL từ source
_PY_TO_DB = {
    "task_store.py": "kanban.sqlite3",
    "openfactory_board.py": "openfactory_board.db",
    "content_factory.py": "content_factory.db",
    "creator_studio.py": "creator_studio.db",
    "sessions.py": "conversations.db",
    "conversations.py": "customer_conversations.sqlite3",
    "context_runtime.py": "runtime.db",
    "memory_index.py": "memory_index.db",
    "fb_personal.py": "fb_personal.db",
    "capability_registry.py": "capability_registry.db",
    "chatbot_reply_policy_store.py": "chatbot_reply_policy.sqlite3",
    "usage_index.py": "usage_index.db",
    "workflow_runs.py": "workflow_runs.sqlite3",
    "session_brain.py": "session_brain.db",
    "conversation_state.py": "conversation_state.db",
    "voice_turn_protocol.py": "runtime.db",
}

# Quy tắc suy luận FK chính xác cho các bảng trong FuxRead-M (khi SQLite không khai báo FOREIGN KEY tường minh)
_KNOWN_COL_TARGETS = {
    "task_id": ["tasks", "of_tasks", "runtime_tasks"],
    "depends_on_id": ["tasks"],
    "run_id": ["task_runs", "workflow_runs"],
    "current_run_id": ["task_runs"],
    "brain_root": ["boards"],
    "assigned_agent_id": ["of_agents"],
    "job_id": ["content_jobs"],
    "session_id": ["sessions"],
    "project_id": ["projects"],
    "customer_id": ["customers"],
    "conversation_id": ["conversations"],
    "account_id": ["channel_accounts"],
    "source_id": ["memory_sources", "capability_sources"],
    "record_id": ["memory_records"],
    "step_id": ["runtime_steps"],
    "evidence_id": ["runtime_evidence"],
    "invocation_id": ["runtime_invocations"],
    "bot_id": ["review_state"],
    "case_id": ["cases"],
    "decision_id": ["decisions"],
    "file_id": ["files_seen"],
}


def _clean_ident(raw: str) -> str:
    s = (raw or "").strip()
    if len(s) >= 2 and s[0] in ('"', "`", "[") and s[-1] in ('"', "`", "]"):
        s = s[1:-1]
    if "." in s:
        s = s.split(".")[-1].strip('"`[]')
    return s.strip()


def _split_top_level_commas(body: str) -> list[str]:
    parts: list[str] = []
    cur: list[str] = []
    depth = 0
    in_str = ""
    i = 0
    while i < len(body):
        ch = body[i]
        if in_str:
            cur.append(ch)
            if ch == in_str and (i == 0 or body[i - 1] != "\\"):
                in_str = ""
        else:
            if ch in ("'", '"'):
                in_str = ch
                cur.append(ch)
            elif ch == "(":
                depth += 1
                cur.append(ch)
            elif ch == ")":
                depth = max(0, depth - 1)
                cur.append(ch)
            elif ch == "," and depth == 0:
                seg = "".join(cur).strip()
                if seg:
                    parts.append(seg)
                cur = []
            else:
                cur.append(ch)
        i += 1
    tail = "".join(cur).strip()
    if tail:
        parts.append(tail)
    return parts


def parse_sql_ddl(sql_text: str, db_name: str = "custom_sql") -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Phân tích bất kỳ đoạn SQL DDL (`CREATE TABLE ...`) nào thành danh sách bảng + khoá ngoại tường minh."""
    cleaned = re.sub(r"--[^\n]*", " ", sql_text or "")
    cleaned = re.sub(r"/\*.*?\*/", " ", cleaned, flags=re.S)
    tables: list[dict[str, Any]] = []
    explicit_fks: list[dict[str, Any]] = []

    pattern = re.compile(
        r"CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`\"\[\]\w\.]+)\s*\(",
        flags=re.I,
    )
    pos = 0
    while True:
        m = pattern.search(cleaned, pos)
        if not m:
            break
        tname = _clean_ident(m.group(1))
        start_paren = m.end() - 1
        # Tìm dấu ')' đóng khớp cấp ngoặc
        depth = 0
        in_str = ""
        end_paren = -1
        for i in range(start_paren, len(cleaned)):
            ch = cleaned[i]
            if in_str:
                if ch == in_str and cleaned[i - 1] != "\\":
                    in_str = ""
            else:
                if ch in ("'", '"'):
                    in_str = ch
                elif ch == "(":
                    depth += 1
                elif ch == ")":
                    depth -= 1
                    if depth == 0:
                        end_paren = i
                        break
        if end_paren < 0:
            break
        pos = end_paren + 1
        body = cleaned[start_paren + 1 : end_paren]
        if not tname or tname.lower().startswith("sqlite_"):
            continue

        cols: list[dict[str, Any]] = []
        pk_cols: set[str] = set()
        unique_cols: set[str] = set()

        for item in _split_top_level_commas(body):
            up = item.strip().upper()
            if not item.strip():
                continue
            # Table-level PRIMARY KEY (...)
            mpk = re.match(r"^(?:CONSTRAINT\s+\S+\s+)?PRIMARY\s+KEY\s*\(([^)]+)\)", item.strip(), flags=re.I)
            if mpk:
                for pc in mpk.group(1).split(","):
                    pk_cols.add(_clean_ident(pc.split()[0]))
                continue
            # Table-level FOREIGN KEY (...) REFERENCES target(...)
            mfk = re.match(
                r"^(?:CONSTRAINT\s+\S+\s+)?FOREIGN\s+KEY\s*\(([^)]+)\)\s+REFERENCES\s+([`\"\[\]\w\.]+)\s*(?:\(([^)]+)\))?",
                item.strip(),
                flags=re.I,
            )
            if mfk:
                src_col = _clean_ident(mfk.group(1).split(",")[0])
                tgt_tbl = _clean_ident(mfk.group(2))
                tgt_col = _clean_ident((mfk.group(3) or "id").split(",")[0])
                explicit_fks.append({
                    "from_db": db_name,
                    "from_table": tname,
                    "from_column": src_col,
                    "to_table": tgt_tbl,
                    "to_column": tgt_col,
                    "explicit": True,
                })
                continue
            # Table-level UNIQUE (...)
            muq = re.match(r"^(?:CONSTRAINT\s+\S+\s+)?UNIQUE\s*\(([^)]+)\)", item.strip(), flags=re.I)
            if muq:
                u_list = [_clean_ident(x.split()[0]) for x in muq.group(1).split(",")]
                if len(u_list) == 1:
                    unique_cols.add(u_list[0])
                continue
            # Bỏ qua CHECK / CONSTRAINT / INDEX / KEY
            if re.match(r"^(?:CONSTRAINT|CHECK|INDEX|KEY|FULLTEXT|SPATIAL)\b", up):
                continue

            # Column definition: col_name TYPE ...
            mc = re.match(r"^([`\"\[\]\w]+)\s+([A-Za-z][A-Za-z0-9_\s]*?(?:\(\s*\d+(?:\s*,\s*\d+)?\s*\))?)?(.*)$", item.strip(), flags=re.S)
            if not mc:
                continue
            cname = _clean_ident(mc.group(1))
            rest_all = item.strip()[len(mc.group(1)):].strip()
            # Tách kiểu dữ liệu chuẩn trước các từ khoá ràng buộc
            mtype = re.match(
                r"^([A-Za-z][A-Za-z0-9_]*(?:\s+(?:PRECISION|VARYING|WITHOUT\s+TIME\s+ZONE|WITH\s+TIME\s+ZONE))?(?:\s*\([^)]+\))?)",
                rest_all,
                flags=re.I,
            )
            ctype = "TEXT"
            rest = rest_all
            if mtype:
                cand = mtype.group(1).strip()
                if cand.upper() not in ("PRIMARY", "NOT", "NULL", "DEFAULT", "UNIQUE", "REFERENCES", "CHECK", "GENERATED"):
                    ctype = cand.upper()
                    rest = rest_all[mtype.end():].strip()

            is_pk = bool(re.search(r"\bPRIMARY\s+KEY\b", rest, flags=re.I))
            is_nn = bool(re.search(r"\bNOT\s+NULL\b", rest, flags=re.I)) or is_pk
            is_uq = bool(re.search(r"\bUNIQUE\b", rest, flags=re.I))
            mdef = re.search(r"\bDEFAULT\s+('[^']*'|\"[^\"]*\"|\([^)]+\)|\S+)", rest, flags=re.I)
            default_val = mdef.group(1) if mdef else ""

            mref = re.search(r"\bREFERENCES\s+([`\"\[\]\w\.]+)\s*(?:\(([^)]+)\))?", rest, flags=re.I)
            if mref:
                explicit_fks.append({
                    "from_db": db_name,
                    "from_table": tname,
                    "from_column": cname,
                    "to_table": _clean_ident(mref.group(1)),
                    "to_column": _clean_ident((mref.group(2) or "id").split(",")[0]),
                    "explicit": True,
                })

            if is_pk:
                pk_cols.add(cname)
            if is_uq:
                unique_cols.add(cname)

            cols.append({
                "name": cname,
                "type": ctype,
                "pk": is_pk,
                "fk": False,
                "fk_target": "",
                "not_null": is_nn,
                "unique": is_uq,
                "default": default_val,
            })

        for c in cols:
            if c["name"] in pk_cols:
                c["pk"] = True
                c["not_null"] = True
            if c["name"] in unique_cols:
                c["unique"] = True

        if cols:
            tables.append({
                "id": f"{db_name}::{tname}",
                "name": tname,
                "db": db_name,
                "db_label": _DB_GROUP_LABELS.get(db_name, db_name),
                "source": "ddl",
                "row_count": None,
                "columns": cols,
            })

    return tables, explicit_fks


def _inspect_live_sqlite(db_path: Path) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Đọc schema sống trực tiếp từ 1 file SQLite (bảng, cột, kiểu dữ liệu, PK, FK, số dòng thực tế)."""
    tables: list[dict[str, Any]] = []
    fks: list[dict[str, Any]] = []
    db_name = db_path.name
    try:
        conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=5)
        conn.row_factory = sqlite3.Row
    except Exception:
        return tables, fks

    try:
        rows = conn.execute(
            "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"
        ).fetchall()
        for r in rows:
            tname = str(r["name"])
            # Bỏ qua các bảng shadow nội bộ của FTS5 (_data, _idx, _docsize, _config, _content)
            if re.search(r"_(data|idx|docsize|config|content)$", tname) and any(
                str(x["name"]) == tname.rsplit("_", 1)[0] for x in rows
            ):
                continue
            try:
                cinfo = conn.execute(f'PRAGMA table_info("{tname}")').fetchall()
                fkinfo = conn.execute(f'PRAGMA foreign_key_list("{tname}")').fetchall()
            except Exception:
                continue
            row_cnt = None
            try:
                row_cnt = int(conn.execute(f'SELECT COUNT(*) FROM "{tname}"').fetchone()[0])
            except Exception:
                row_cnt = None

            fk_map: dict[str, tuple[str, str]] = {}
            for fk in fkinfo:
                fc = str(fk["from"])
                tt = str(fk["table"])
                tc = str(fk["to"] or "id")
                fk_map[fc] = (tt, tc)
                fks.append({
                    "from_db": db_name,
                    "from_table": tname,
                    "from_column": fc,
                    "to_table": tt,
                    "to_column": tc,
                    "explicit": True,
                })

            cols = []
            for ci in cinfo:
                cname = str(ci["name"])
                ctype = str(ci["type"] or "TEXT").upper()
                is_pk = bool(ci["pk"])
                is_fk = cname in fk_map
                cols.append({
                    "name": cname,
                    "type": ctype,
                    "pk": is_pk,
                    "fk": is_fk,
                    "fk_target": f"{fk_map[cname][0]}.{fk_map[cname][1]}" if is_fk else "",
                    "not_null": bool(ci["notnull"]) or is_pk,
                    "unique": is_pk,
                    "default": "" if ci["dflt_value"] is None else str(ci["dflt_value"]),
                })

            if cols:
                tables.append({
                    "id": f"{db_name}::{tname}",
                    "name": tname,
                    "db": db_name,
                    "db_label": _DB_GROUP_LABELS.get(db_name, db_name),
                    "source": "sqlite_live",
                    "row_count": row_cnt,
                    "columns": cols,
                })
    finally:
        conn.close()
    return tables, fks


def _build_graph_model(
    raw_tables: list[dict[str, Any]],
    explicit_fks: list[dict[str, Any]],
) -> dict[str, Any]:
    """Chuẩn hoá danh sách bảng, suy luận quan hệ 1:N / 1:1 / N:M, tách bảng đang nối vs bảng nằm riêng và chấm độ quan trọng."""
    # Gộp trùng theo id (ưu tiên sqlite_live hơn ddl tĩnh)
    by_id: dict[str, dict[str, Any]] = {}
    for t in raw_tables:
        tid = t["id"]
        if tid not in by_id or t.get("source") == "sqlite_live":
            by_id[tid] = t

    tables = list(by_id.values())
    # Index tìm nhanh bảng theo (db, name) và theo name toàn cục
    by_db_name: dict[tuple[str, str], dict[str, Any]] = {(t["db"], t["name"].lower()): t for t in tables}
    by_name: dict[str, list[dict[str, Any]]] = {}
    for t in tables:
        by_name.setdefault(t["name"].lower(), []).append(t)

    def _resolve_target(from_db: str, target_table_name: str, prefer_same_db: bool = True) -> dict[str, Any] | None:
        tl = target_table_name.lower()
        if prefer_same_db and (from_db, tl) in by_db_name:
            return by_db_name[(from_db, tl)]
        cands = by_name.get(tl) or []
        if cands:
            # Ưu tiên cùng DB trước
            for c in cands:
                if c["db"] == from_db:
                    return c
            return cands[0]
        return None

    edges: list[dict[str, Any]] = []
    seen_edges: set[tuple[str, str, str]] = set()

    def _add_edge(src_t: dict[str, Any], src_col: str, tgt_t: dict[str, Any], tgt_col: str, explicit: bool) -> None:
        if src_t["id"] == tgt_t["id"]:
            return
        key = (src_t["id"], src_col.lower(), tgt_t["id"])
        if key in seen_edges:
            return
        seen_edges.add(key)

        # Xác định kiểu quan hệ (1:1 nếu cột nguồn là PK đơn hoặc UNIQUE; N:M nếu bảng nguồn là bảng nối 2+ FK; còn lại 1:N)
        sc_obj = next((c for c in src_t["columns"] if c["name"].lower() == src_col.lower()), None)
        pk_count = sum(1 for c in src_t["columns"] if c.get("pk"))
        cardinality = "1:N"
        if sc_obj:
            sc_obj["fk"] = True
            sc_obj["fk_target"] = f"{tgt_t['name']}.{tgt_col}"
            if (sc_obj.get("pk") and pk_count == 1) or sc_obj.get("unique"):
                cardinality = "1:1"

        edges.append({
            "id": f"e_{len(edges) + 1}",
            "from": src_t["id"],
            "from_table": src_t["name"],
            "from_column": src_col,
            "to": tgt_t["id"],
            "to_table": tgt_t["name"],
            "to_column": tgt_col,
            "cardinality": cardinality,
            "explicit": explicit,
            "label": f"{cardinality} ({src_col} → {tgt_col})",
        })

    # 1. Nạp toàn bộ Explicit Foreign Keys trước
    for fk in explicit_fks:
        src = _resolve_target(fk["from_db"], fk["from_table"], prefer_same_db=True)
        tgt = _resolve_target(fk["from_db"], fk["to_table"], prefer_same_db=True)
        if src and tgt:
            _add_edge(src, fk["from_column"], tgt, fk.get("to_column") or "id", explicit=True)

    # 2. Suy luận Logical Foreign Keys từ tên cột (*_id, brain_root, ...)
    for src in tables:
        for col in src["columns"]:
            cname = col["name"]
            cl = cname.lower()
            if col.get("fk"):
                continue
            # Kiểm tra bảng ánh xạ chuẩn trước (ưu tiên trong cùng DB)
            if cl in _KNOWN_COL_TARGETS:
                matched = None
                for cand_name in _KNOWN_COL_TARGETS[cl]:
                    tgt = _resolve_target(src["db"], cand_name, prefer_same_db=True)
                    if tgt and tgt["id"] != src["id"] and tgt["db"] == src["db"]:
                        matched = tgt
                        break
                if matched:
                    tgt_pk = next((c["name"] for c in matched["columns"] if c.get("pk")), "id")
                    _add_edge(src, cname, matched, tgt_pk, explicit=False)
                    continue

            # Quy tắc tổng quát cho SQL DDL bất kỳ: <entity>_id -> <entity>s hoặc <entity>
            if cl.endswith("_id") and len(cl) > 3:
                stem = cl[:-3]
                candidates = [stem, f"{stem}s", f"{stem}es"]
                if stem.endswith("y"):
                    candidates.append(stem[:-1] + "ies")
                for cn in candidates:
                    tgt = _resolve_target(src["db"], cn, prefer_same_db=True)
                    if tgt and tgt["id"] != src["id"] and tgt["db"] == src["db"]:
                        tgt_pk = next((c["name"] for c in tgt["columns"] if c.get("pk")), "id")
                        _add_edge(src, cname, tgt, tgt_pk, explicit=False)
                        break

    # 3. Nhận diện bảng nối nhiều-nhiều (junction table: có >=2 FK và tổng số cột <= 5) -> đánh dấu N:M
    out_counts: dict[str, int] = {}
    in_counts: dict[str, int] = {}
    for e in edges:
        out_counts[e["from"]] = out_counts.get(e["from"], 0) + 1
        in_counts[e["to"]] = in_counts.get(e["to"], 0) + 1

    for t in tables:
        tid = t["id"]
        if out_counts.get(tid, 0) >= 2 and len(t["columns"]) <= 5:
            for e in edges:
                if e["from"] == tid:
                    e["cardinality"] = "N:M"
                    e["label"] = f"N:M ({e['from_column']} → {e['to_column']})"

    # 4. Chấm mức độ quan trọng & phân loại: core (quan trọng) | linked (đang nối) | isolated (nằm riêng)
    for t in tables:
        tid = t["id"]
        inc = in_counts.get(tid, 0)
        outc = out_counts.get(tid, 0)
        deg = inc + outc
        t["in_degree"] = inc
        t["out_degree"] = outc
        t["degree"] = deg
        t["connected"] = deg > 0

        # Điểm quan trọng: bảng có nhiều bảng khác trỏ tới (parent hub) hoặc tổng quan hệ >= 2 hoặc có nhiều cột nghiệp vụ
        imp_score = inc * 35 + outc * 15 + min(25, len(t["columns"]) * 2)
        if (t.get("row_count") or 0) > 0:
            imp_score += 10
        t["importance_score"] = imp_score

        if inc >= 2 or deg >= 3 or (inc >= 1 and len(t["columns"]) >= 10):
            t["importance"] = "core"
            t["importance_reason"] = f"Bảng trung tâm ({inc} bảng phụ thuộc, {outc} liên kết ra, {len(t['columns'])} cột)"
        elif deg > 0:
            t["importance"] = "linked"
            t["importance_reason"] = f"Bảng liên kết ({inc} nối vào, {outc} nối ra)"
        else:
            t["importance"] = "isolated"
            t["importance_reason"] = "Bảng nằm riêng (chưa nối khoá ngoại với bảng nào)"

    # Sắp xếp: bảng quan trọng lên trước -> đang nối -> nằm riêng
    order_rank = {"core": 0, "linked": 1, "isolated": 2}
    tables.sort(key=lambda x: (order_rank.get(x["importance"], 9), -x["importance_score"], x["name"]))

    dbs = sorted({t["db"] for t in tables})
    db_list = [
        {
            "id": db,
            "label": _DB_GROUP_LABELS.get(db, db),
            "table_count": sum(1 for t in tables if t["db"] == db),
        }
        for db in dbs
    ]

    return {
        "ok": True,
        "tables": tables,
        "edges": edges,
        "databases": db_list,
        "stats": {
            "total_tables": len(tables),
            "core_tables": sum(1 for t in tables if t["importance"] == "core"),
            "connected_tables": sum(1 for t in tables if t["connected"]),
            "isolated_tables": sum(1 for t in tables if not t["connected"]),
            "total_edges": len(edges),
            "total_databases": len(db_list),
        },
    }


def analyze_system_databases(db_filter: str = "all") -> dict[str, Any]:
    """Quét toàn bộ DB sống trong STATE_DIR + schema nguồn trong server/*.py để vẽ sơ đồ Database Flow đầy đủ."""
    raw_tables: list[dict[str, Any]] = []
    explicit_fks: list[dict[str, Any]] = []

    # 1. Nạp schema đầy đủ từ mã nguồn server/*.py trước (để thấy đủ mọi bảng hệ thống)
    for py_name, db_name in _PY_TO_DB.items():
        if db_filter != "all" and db_filter != db_name:
            continue
        p = SERVER_DIR / py_name
        if p.is_file():
            try:
                t_list, fk_list = parse_sql_ddl(p.read_text(encoding="utf-8", errors="ignore"), db_name=db_name)
                raw_tables.extend(t_list)
                explicit_fks.extend(fk_list)
            except Exception:
                pass

    # 2. Đọc đè dữ liệu sống (cột thực tế + row_count + PRAGMA foreign_key_list) từ các file SQLite thật trong STATE_DIR
    scan_dirs = [cfgmod.STATE_DIR]
    if SERVER_DIR.resolve() != cfgmod.STATE_DIR.resolve():
        scan_dirs.append(SERVER_DIR)
    seen_paths: set[Path] = set()
    for sdir in scan_dirs:
        if not sdir.exists():
            continue
        for pat in ("*.db", "*.sqlite", "*.sqlite3"):
            for fp in sdir.glob(pat):
                rp = fp.resolve()
                if rp in seen_paths or not fp.is_file():
                    continue
                seen_paths.add(rp)
                if db_filter != "all" and fp.name != db_filter:
                    continue
                t_list, fk_list = _inspect_live_sqlite(fp)
                raw_tables.extend(t_list)
                explicit_fks.extend(fk_list)

    return _build_graph_model(raw_tables, explicit_fks)


def analyze_custom_sql(sql_text: str, name: str = "Custom Schema") -> dict[str, Any]:
    """Phân tích đoạn mã SQL DDL người dùng dán vào (SQLite / PostgreSQL / MySQL)."""
    if not (sql_text or "").strip():
        return {"ok": False, "error": "Cần dán mã SQL chứa ít nhất một câu lệnh CREATE TABLE."}
    t_list, fk_list = parse_sql_ddl(sql_text, db_name=name or "custom_sql")
    if not t_list:
        return {"ok": False, "error": "Không tìm thấy câu lệnh CREATE TABLE hợp lệ trong mã SQL."}
    return _build_graph_model(t_list, fk_list)
