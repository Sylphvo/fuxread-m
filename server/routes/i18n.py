"""FastAPI route dịch văn bản VI <-> EN có cache SQLite cho giao diện & tùy chọn dịch nội dung.

Hỗ trợ cơ chế 3 tầng ổn định:
  1. LLM đã cấu hình trong FuxRead-M (nếu có Gemini/OpenAI/Groq/OpenRouter API key) — dịch batch JSON nhanh & tự nhiên.
  2. MyMemory Translation API (`api.mymemory.translated.net/get`) — miễn phí, ổn định, tự nhận diện VI <-> EN.
  3. Google Translate fallback (`translate.googleapis.com`).
Chỉ ghi vào cache SQLite khi dịch thành công (tránh lưu bản lỗi).
"""
from __future__ import annotations

import asyncio
import hashlib
import json
import os
import re
import sqlite3
import threading
import time
from typing import Any

import httpx
from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse

import config as cfgmod

router = APIRouter()

_CACHE_DB = cfgmod.STATE_DIR / "i18n_cache.db"
_LOCK = threading.RLock()
_MEM_CACHE: dict[str, str] = {}

_VI_DIACRITICS_RE = re.compile(
    r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ"
    r"ÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]"
)


def _conn() -> sqlite3.Connection:
    _CACHE_DB.parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(str(_CACHE_DB), timeout=10)
    c.execute("PRAGMA journal_mode=WAL")
    return c


def _init_cache() -> None:
    with _LOCK:
        c = _conn()
        try:
            c.execute(
                """
                CREATE TABLE IF NOT EXISTS translations (
                    k TEXT PRIMARY KEY,
                    target TEXT NOT NULL,
                    src TEXT NOT NULL,
                    dst TEXT NOT NULL,
                    created_at INTEGER NOT NULL
                )
                """
            )
            c.commit()
        finally:
            c.close()


_init_cache()


def _cache_key(target: str, text: str) -> str:
    return hashlib.sha256(f"{target}|{text}".encode("utf-8")).hexdigest()[:28]


def _cache_get_many(target: str, texts: list[str]) -> dict[str, str]:
    found: dict[str, str] = {}
    miss_keys: list[tuple[str, str]] = []
    for t in texts:
        k = _cache_key(target, t)
        if k in _MEM_CACHE:
            found[t] = _MEM_CACHE[k]
        else:
            miss_keys.append((k, t))
    if not miss_keys:
        return found
    with _LOCK:
        c = _conn()
        try:
            ph = ",".join("?" for _ in miss_keys)
            rows = c.execute(
                f"SELECT k, dst FROM translations WHERE k IN ({ph})",
                [k for k, _ in miss_keys],
            ).fetchall()
            by_k = {r[0]: r[1] for r in rows}
            for k, t in miss_keys:
                if k in by_k:
                    _MEM_CACHE[k] = by_k[k]
                    found[t] = by_k[k]
        finally:
            c.close()
    return found


def _cache_put_many(target: str, mapping: dict[str, str]) -> None:
    if not mapping:
        return
    now = int(time.time())
    with _LOCK:
        c = _conn()
        try:
            for src, dst in mapping.items():
                k = _cache_key(target, src)
                _MEM_CACHE[k] = dst
                c.execute(
                    "INSERT OR REPLACE INTO translations (k, target, src, dst, created_at) VALUES (?, ?, ?, ?, ?)",
                    (k, target, src[:4000], dst[:4000], now),
                )
            c.commit()
        finally:
            c.close()


def _detect_src_lang(text: str, target: str) -> str:
    if _VI_DIACRITICS_RE.search(text or ""):
        return "vi"
    return "en" if target == "vi" else "vi"


async def _try_llm_batch(client: httpx.AsyncClient, texts: list[str], target: str) -> dict[str, str]:
    try:
        s = cfgmod.read_settings() or {}
    except Exception:
        return {}
    providers_cfg = s.get("providers") or {}
    gemini_key = ((providers_cfg.get("gemini") or {}).get("api_key") or s.get("gemini_api_key") or os.getenv("GEMINI_API_KEY", "")).strip()
    groq_key = ((providers_cfg.get("groq") or {}).get("api_key") or s.get("groq_api_key") or os.getenv("GROQ_API_KEY", "")).strip()
    openrouter_key = ((providers_cfg.get("openrouter") or {}).get("api_key") or s.get("openrouter_api_key") or os.getenv("OPENROUTER_API_KEY", "")).strip()
    openai_key = ((providers_cfg.get("openai") or {}).get("api_key") or s.get("openai_api_key") or os.getenv("OPENAI_API_KEY", "")).strip()
    if not any((gemini_key, groq_key, openrouter_key, openai_key)):
        return {}

    target_name = "English" if target == "en" else "Vietnamese"
    indexed = {str(i): txt for i, txt in enumerate(texts)}
    prompt = (
        f"Translate every string value in this JSON object into natural {target_name}. "
        "Keep brand names, URLs, code symbols, and numbers unchanged. "
        "Return ONLY a valid JSON object with the exact same keys.\n\n"
        + json.dumps(indexed, ensure_ascii=False)
    )
    raw = ""
    try:
        if gemini_key:
            r = await client.post(
                f"https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key={gemini_key}",
                json={"contents": [{"parts": [{"text": prompt}]}], "generationConfig": {"responseMimeType": "application/json"}},
            )
            if r.status_code == 200:
                raw = (((r.json().get("candidates") or [{}])[0].get("content") or {}).get("parts") or [{}])[0].get("text", "")
        else:
            if groq_key:
                ep, key, model = "https://api.groq.com/openai/v1/chat/completions", groq_key, "llama-3.3-70b-versatile"
            elif openrouter_key:
                ep, key, model = "https://openrouter.ai/api/v1/chat/completions", openrouter_key, "google/gemini-2.0-flash-001"
            else:
                ep, key, model = "https://api.openai.com/v1/chat/completions", openai_key, "gpt-4o-mini"
            r = await client.post(
                ep,
                headers={"Authorization": f"Bearer {key}", "Content-Type": "application/json"},
                json={
                    "model": model,
                    "messages": [{"role": "user", "content": prompt}],
                    "temperature": 0.1,
                    "response_format": {"type": "json_object"},
                },
            )
            if r.status_code == 200:
                raw = (((r.json().get("choices") or [{}])[0].get("message") or {}).get("content")) or ""
    except Exception:
        return {}

    if not raw:
        return {}
    raw = re.sub(r"^```(?:json)?\s*|\s*```$", "", raw.strip())
    try:
        parsed = json.loads(raw)
        if isinstance(parsed, dict):
            return {indexed[k]: str(v).strip() for k, v in parsed.items() if k in indexed and str(v or "").strip()}
    except Exception:
        pass
    return {}


async def _translate_mymemory(client: httpx.AsyncClient, text: str, target: str) -> str | None:
    src_lang = _detect_src_lang(text, target)
    if src_lang == target:
        return text
    # MyMemory giới hạn ~500 byte mỗi query; cắt câu gọn nếu dài
    chunks = []
    cur = ""
    for part in re.split(r"(?<=[.!?\n])\s+", text.strip()):
        if len(cur) + len(part) + 1 <= 420:
            cur = f"{cur} {part}".strip() if cur else part
        else:
            if cur:
                chunks.append(cur)
            cur = part[:420]
    if cur:
        chunks.append(cur)

    translated_parts = []
    for ch in chunks[:6]:
        try:
            r = await client.get(
                "https://api.mymemory.translated.net/get",
                params={"q": ch, "langpair": f"{src_lang}|{target}"},
            )
            if r.status_code != 200:
                return None
            d = r.json()
            if int(d.get("responseStatus") or 0) != 200 or d.get("quotaFinished"):
                return None
            out = str((d.get("responseData") or {}).get("translatedText") or "").strip()
            if not out or out.upper().startswith("MYMEMORY WARNING"):
                return None
            translated_parts.append(out)
        except Exception:
            return None
    return " ".join(translated_parts).strip() if translated_parts else None


async def _translate_google(client: httpx.AsyncClient, text: str, target: str) -> str | None:
    try:
        r = await client.get(
            "https://translate.googleapis.com/translate_a/single",
            params={"client": "gtx", "sl": "auto", "tl": target, "dt": "t", "q": text[:2000]},
            headers={"User-Agent": "Mozilla/5.0"},
        )
        if r.status_code != 200:
            return None
        data = r.json()
        if isinstance(data, list) and data and isinstance(data[0], list):
            out = "".join(seg[0] for seg in data[0] if isinstance(seg, list) and seg and seg[0]).strip()
            return out or None
    except Exception:
        return None
    return None


async def translate_batch(texts: list[str], target: str) -> dict[str, str]:
    tl = "en" if str(target or "").lower().startswith("en") else "vi"
    uniq = []
    seen = set()
    for raw in texts[:60]:
        s = str(raw or "")
        if s.strip() and s not in seen:
            seen.add(s)
            uniq.append(s)
    if not uniq:
        return {}

    cached = _cache_get_many(tl, uniq)
    missing = [t for t in uniq if t not in cached]
    if not missing:
        return cached

    new_ok: dict[str, str] = {}
    async with httpx.AsyncClient(timeout=14) as client:
        # 1. Thử LLM batch nếu có key
        llm_res = await _try_llm_batch(client, missing, tl)
        new_ok.update(llm_res)
        still_missing = [t for t in missing if t not in new_ok]

        # 2. MyMemory -> Google fallback cho phần còn thiếu
        if still_missing:
            sem = asyncio.Semaphore(5)

            async def _worker(t: str):
                async with sem:
                    s = t.strip()
                    if not s or (s.startswith(("http://", "https://")) and " " not in s):
                        return
                    tr = await _translate_mymemory(client, s, tl)
                    if not tr:
                        tr = await _translate_google(client, s, tl)
                    if tr:
                        new_ok[t] = tr

            await asyncio.gather(*(_worker(t) for t in still_missing))

    if new_ok:
        _cache_put_many(tl, new_ok)
    result = dict(cached)
    result.update(new_ok)
    # Trả về nguyên văn cho câu chưa dịch được (KHÔNG lưu cache)
    for t in uniq:
        result.setdefault(t, t)
    return result


def register(app):
    @router.post("/i18n/translate")
    async def i18n_translate(request: Request):
        try:
            body: dict[str, Any] = await request.json()
        except Exception:
            return JSONResponse({"ok": False, "error": "JSON không hợp lệ"}, status_code=400)
        target = str(body.get("target") or "vi").strip().lower()
        texts = body.get("texts")
        if not isinstance(texts, list):
            return JSONResponse({"ok": False, "error": "Thiếu danh sách texts"}, status_code=400)
        mapping = await translate_batch([str(x) for x in texts if x is not None], target)
        return {"ok": True, "target": target, "translations": mapping}

    app.include_router(router)
    return router
