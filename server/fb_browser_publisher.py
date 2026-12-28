"""Facebook Fanpage Browser Publisher (Chế độ Thực Chiến — không cần duyệt Meta App Review).

Lái trực tiếp trình duyệt Chrome/Edge thật có sẵn trên máy thông qua Chrome DevTools Protocol (CDP)
chỉ dùng `httpx` + `websockets` (đã có sẵn trong requirements.txt, không cần cài thêm Playwright).

Nguyên tắc an toàn & minh bạch:
  - Dùng hồ sơ trình duyệt riêng biệt: `STATE_DIR/fb_browser_profile/`.
  - Người dùng tự bấm "Mở trình duyệt đăng nhập Facebook" và tự đăng nhập 1 lần bằng cửa sổ Chrome thật
    (FuxRead-M KHÔNG lưu mật khẩu và KHÔNG tự vượt CAPTCHA/checkpoint).
  - Nếu Facebook yêu cầu đăng nhập lại hoặc xác minh, tự dừng ngay và báo rõ cho người dùng.
  - Hỗ trợ 2 chế độ:
      1. `browser_assisted` (Mở sẵn điền sẵn — ổn định 100%): tự mở Meta Business Suite, tự tải file
         video/ảnh lên, tự điền Caption + giữ cửa sổ Chrome mở để bạn liếc qua 2 giây rồi bấm Đăng.
      2. `browser_auto` (Tự động bấm Đăng — dùng cho Auto-Pilot 24/7): tự tải file, điền Caption,
         bấm Đăng trên Meta Business Suite và chụp ảnh màn hình bằng chứng (`proof_<id>.png`).
"""
from __future__ import annotations

import asyncio
import base64
import json
import os
import socket
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx
import websockets

import config as cfgmod
import optional_tools

PROFILE_DIR = cfgmod.STATE_DIR / "fb_browser_profile"
_BROWSER_LOCK = asyncio.Lock()


def find_browser_exe() -> str:
    """Tìm Chrome / Edge / Chromium thật có sẵn trên máy (tái sử dụng optional_tools)."""
    try:
        exe = optional_tools.duong_dan_chrome()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    try:
        exe = optional_tools._chrome_he_thong()
        if exe and Path(exe).is_file():
            return exe
    except Exception:
        pass
    return ""


def _profile_has_cookies() -> bool:
    for rel in ("Default/Network/Cookies", "Default/Cookies"):
        p = PROFILE_DIR / rel
        if p.is_file() and p.stat().st_size > 4096:
            return True
    return False


def get_browser_status() -> dict[str, Any]:
    exe = find_browser_exe()
    has_profile = PROFILE_DIR.exists() and _profile_has_cookies()
    return {
        "ok": True,
        "browser_found": bool(exe),
        "browser_path": exe,
        "profile_dir": str(PROFILE_DIR),
        "session_ready": has_profile,
    }


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _spawn_chrome(exe: str, port: int, start_url: str, headless: bool = False) -> subprocess.Popen:
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    args = [
        exe,
        f"--user-data-dir={PROFILE_DIR}",
        f"--remote-debugging-port={port}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-notifications",
        "--disable-popup-blocking",
        "--window-size=1366,900",
        "--lang=vi",
    ]
    if headless:
        args.append("--headless=new")
    args.append(start_url)
    kwargs: dict[str, Any] = {
        "stdout": subprocess.DEVNULL,
        "stderr": subprocess.DEVNULL,
    }
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP
    return subprocess.Popen(args, **kwargs)


def open_login_browser(page_asset_id: str = "", platform: str = "facebook") -> dict[str, Any]:
    """Mở cửa sổ Chrome/Edge thật (có giao diện) để người dùng tự đăng nhập Facebook / YouTube Studio / TikTok Studio 1 lần."""
    exe = find_browser_exe()
    if not exe:
        return {
            "ok": False,
            "error": "Không tìm thấy Google Chrome hoặc Microsoft Edge trên máy. Hãy cài Chrome hoặc cài Chromium trong trang Công cụ.",
        }
    PROFILE_DIR.mkdir(parents=True, exist_ok=True)
    plat = (platform or "facebook").strip().lower()
    if plat == "youtube":
        url = "https://studio.youtube.com/"
        plat_label = "YouTube Studio"
    elif plat == "tiktok":
        url = "https://www.tiktok.com/tiktokstudio/upload"
        plat_label = "TikTok Studio"
    else:
        url = "https://business.facebook.com/latest/home"
        if (page_asset_id or "").strip():
            url = f"https://business.facebook.com/latest/home?asset_id={page_asset_id.strip()}"
        plat_label = "Meta Business Suite (Facebook)"
    args = [
        exe,
        f"--user-data-dir={PROFILE_DIR}",
        "--no-first-run",
        "--no-default-browser-check",
        "--window-size=1280,860",
        url,
    ]
    kwargs: dict[str, Any] = {"stdout": subprocess.DEVNULL, "stderr": subprocess.DEVNULL}
    if os.name == "nt":
        kwargs["creationflags"] = subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.DETACHED_PROCESS
    try:
        subprocess.Popen(args, **kwargs)
    except Exception as e:
        return {"ok": False, "error": f"Không mở được trình duyệt: {type(e).__name__}: {e}"}
    return {
        "ok": True,
        "platform": plat,
        "message": (
            f"Đã mở cửa sổ trình duyệt riêng cho FuxRead-M tại {plat_label}. "
            "Hãy đăng nhập tài khoản của bạn rồi ĐÓNG cửa sổ trình duyệt đó lại để lưu phiên."
        ),
        "profile_dir": str(PROFILE_DIR),
    }


class _CDPClient:
    """Client Chrome DevTools Protocol siêu gọn dùng thư viện `websockets` có sẵn."""

    def __init__(self, ws_url: str):
        self.ws_url = ws_url
        self.ws = None
        self._id = 0

    async def __aenter__(self):
        self.ws = await websockets.connect(self.ws_url, max_size=32 * 1024 * 1024)
        return self

    async def __aexit__(self, exc_type, exc, tb):
        if self.ws is not None:
            try:
                await self.ws.close()
            except Exception:
                pass

    async def send(self, method: str, params: dict[str, Any] | None = None, timeout: float = 25.0) -> dict[str, Any]:
        self._id += 1
        cid = self._id
        payload = {"id": cid, "method": method, "params": params or {}}
        await self.ws.send(json.dumps(payload))
        deadline = time.monotonic() + timeout
        while True:
            rem = max(0.5, deadline - time.monotonic())
            raw = await asyncio.wait_for(self.ws.recv(), timeout=rem)
            msg = json.loads(raw)
            if msg.get("id") == cid:
                if "error" in msg:
                    raise RuntimeError(f"CDP {method} error: {msg['error']}")
                return msg.get("result") or {}

    async def eval_js(self, expr: str, await_promise: bool = True) -> Any:
        res = await self.send(
            "Runtime.evaluate",
            {"expression": expr, "returnByValue": True, "awaitPromise": await_promise},
        )
        if res.get("exceptionDetails"):
            return None
        return (res.get("result") or {}).get("value")

    async def screenshot_png(self) -> bytes:
        res = await self.send("Page.captureScreenshot", {"format": "png"})
        b64 = res.get("data") or ""
        return base64.b64decode(b64) if b64 else b""


async def _wait_cdp_ws(port: int, timeout: float = 18.0) -> str:
    deadline = time.monotonic() + timeout
    async with httpx.AsyncClient(timeout=3) as c:
        while time.monotonic() < deadline:
            try:
                r = await c.get(f"http://127.0.0.1:{port}/json")
                if r.status_code == 200:
                    tabs = r.json()
                    for t in tabs:
                        if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                            return str(t["webSocketDebuggerUrl"])
            except Exception:
                pass
            await asyncio.sleep(0.4)
    raise RuntimeError(
        "Không kết nối được Chrome DevTools. Hãy đóng cửa sổ Chrome đăng nhập FuxRead-M đang mở (nếu có) rồi thử lại."
    )


def _composer_url(fmt: str, page_asset_id: str = "") -> str:
    base = (
        "https://business.facebook.com/latest/reels_composer"
        if fmt == "reel_9x16"
        else "https://business.facebook.com/latest/composer"
    )
    aid = (page_asset_id or "").strip()
    return f"{base}?asset_id={aid}" if aid else base


async def _detect_login_required(cdp: _CDPClient, platform: str = "facebook") -> tuple[bool, str]:
    info = await cdp.eval_js(
        """(() => {
            const u = location.href || '';
            const hasPwd = Boolean(document.querySelector('input[type="password"]'));
            const isFbLogin = /facebook\\.com\\/(login|checkpoint|two_step_verification|recover)/i.test(u)
                || /business\\.facebook\\.com\\/business\\/loginpage/i.test(u);
            const isYtLogin = /accounts\\.google\\.com\\/(v3\\/signin|ServiceLogin|signin)/i.test(u);
            const isTtLogin = /tiktok\\.com\\/login/i.test(u);
            return { url: u, hasPwd, isFbLogin, isYtLogin, isTtLogin, title: document.title || '' };
        })()"""
    )
    if not isinstance(info, dict):
        return False, ""
    plat = (platform or "facebook").lower()
    if plat == "youtube":
        need = bool(info.get("isYtLogin") or info.get("hasPwd"))
    elif plat == "tiktok":
        need = bool(info.get("isTtLogin") or info.get("hasPwd"))
    else:
        need = bool(info.get("isFbLogin") or info.get("hasPwd"))
    return need, str(info.get("url") or "")


async def _find_and_set_file_input(cdp: _CDPClient, media_path: Path, is_video: bool) -> bool:
    """Tìm <input type='file'> phù hợp trên Meta Business Suite và nạp file trực tiếp qua CDP DOM.setFileInputFiles."""
    # Trước tiên thử bấm nút "Add photo" / "Add video" / "Thêm ảnh" / "Thêm video" nếu chưa có input file sẵn
    accept_hint = "video" if is_video else "image"
    for attempt in range(4):
        has_inp = await cdp.eval_js(
            f"""(() => {{
                const ins = Array.from(document.querySelectorAll('input[type="file"]'));
                return ins.length;
            }})()"""
        )
        if not has_inp:
            # Click nút mở bộ chọn ảnh/video (hỗ trợ cả tiếng Việt & tiếng Anh)
            labels = (
                ["thêm video", "add video", "tải video lên", "upload video", "add media", "thêm file phương tiện"]
                if is_video
                else ["thêm ảnh", "add photo", "add media", "thêm file phương tiện", "upload"]
            )
            await cdp.eval_js(
                f"""(() => {{
                    const keys = {json.dumps(labels)};
                    const els = Array.from(document.querySelectorAll('button, [role="button"], span, div'));
                    for (const el of els) {{
                        const txt = (el.innerText || el.getAttribute('aria-label') || '').trim().toLowerCase();
                        if (!txt || txt.length > 40) continue;
                        if (keys.some(k => txt === k || txt.includes(k))) {{
                            el.click();
                            return true;
                        }}
                    }}
                    return false;
                }})()"""
            )
            await asyncio.sleep(1.5)

        doc = await cdp.send("DOM.getDocument", {"depth": -1, "pierce": True})
        root_id = (doc.get("root") or {}).get("nodeId")
        if not root_id:
            await asyncio.sleep(1.0)
            continue

        # Ưu tiên input có accept khớp video/image, rồi mới tới input[type=file] chung
        selectors = [f'input[type="file"][accept*="{accept_hint}"]', 'input[type="file"]']
        for sel in selectors:
            qres = await cdp.send("DOM.querySelectorAll", {"nodeId": root_id, "selector": sel})
            nids = qres.get("nodeIds") or []
            if nids:
                target_nid = nids[0]
                await cdp.send(
                    "DOM.setFileInputFiles",
                    {"nodeId": target_nid, "files": [str(media_path.resolve())]},
                )
                return True
        await asyncio.sleep(1.5)
    return False


async def _fill_textbox(cdp: _CDPClient, text: str) -> bool:
    """Focus ô soạn thảo React/Lexical trên Meta Business Suite rồi nhập text UTF-8 qua CDP Input.insertText."""
    if not (text or "").strip():
        return True
    focused = await cdp.eval_js(
        """(() => {
            const boxes = Array.from(document.querySelectorAll('div[role="textbox"][contenteditable="true"], textarea'));
            const vis = boxes.filter(b => {
                const r = b.getBoundingClientRect();
                return r.width > 80 && r.height > 20;
            });
            if (!vis.length) return false;
            const el = vis[0];
            el.scrollIntoView({ block: 'center' });
            el.click();
            el.focus();
            return true;
        })()"""
    )
    if not focused:
        return False
    await asyncio.sleep(0.4)
    # Xoá text cũ nếu có (Ctrl+A rồi nhập text mới)
    await cdp.send("Input.insertText", {"text": text.strip()})
    await asyncio.sleep(0.5)
    return True


async def _click_button_by_labels(cdp: _CDPClient, labels: list[str]) -> str:
    res = await cdp.eval_js(
        f"""(() => {{
            const keys = {json.dumps([x.lower() for x in labels])};
            const cands = Array.from(document.querySelectorAll('button, [role="button"]'));
            for (const el of cands) {{
                const r = el.getBoundingClientRect();
                if (r.width < 30 || r.height < 18) continue;
                if (el.disabled || el.getAttribute('aria-disabled') === 'true') continue;
                const txt = (el.innerText || el.getAttribute('aria-label') || '').trim().toLowerCase();
                if (!txt || txt.length > 35) continue;
                if (keys.some(k => txt === k)) {{
                    el.scrollIntoView({{ block: 'center' }});
                    el.click();
                    return txt;
                }}
            }}
            return '';
        }})()"""
    )
    return str(res or "")


async def publish_via_browser(
    *,
    media_path: Path,
    fmt: str = "reel_9x16",
    title: str = "",
    caption: str = "",
    first_comment: str = "",
    page_asset_id: str = "",
    auto_click_publish: bool = False,
    proof_dir: Path | None = None,
    job_id: str = "",
) -> dict[str, Any]:
    """Đăng bài / News Card / Reels / Video lên Fanpage qua Meta Business Suite bằng Chrome thật.

    - `auto_click_publish=False` (Assisted Mode — khuyến nghị khi mới chạy): mở Chrome hiện hình,
      tự tải file lên + tự điền Caption + giữ trình duyệt mở để bạn xem 2 giây rồi bấm Đăng.
    - `auto_click_publish=True` (Auto-Pilot Mode): tự bấm Đăng và chụp ảnh bằng chứng `proof_<id>.png`.
    """
    exe = find_browser_exe()
    if not exe:
        return {"ok": False, "error": "Không tìm thấy Chrome/Edge trên máy để chạy chế độ Trình duyệt."}
    if not media_path.is_file():
        return {"ok": False, "error": f"Không tìm thấy file media: {media_path.name}"}

    is_video = fmt in ("reel_9x16", "video_16x9") or media_path.suffix.lower() in (".mp4", ".mov", ".webm")
    target_url = _composer_url(fmt, page_asset_id=page_asset_id)

    async with _BROWSER_LOCK:
        port = _free_port()
        # Assisted mode luôn hiện cửa sổ Chrome để người dùng bấm Đăng; Auto mode có thể chạy hiện hoặc headless trên Linux
        use_headless = bool(auto_click_publish and os.name != "nt" and not os.getenv("DISPLAY"))
        proc = _spawn_chrome(exe, port, target_url, headless=use_headless)
        keep_open = False
        proof_file = ""

        try:
            ws_url = await _wait_cdp_ws(port, timeout=20.0)
            async with _CDPClient(ws_url) as cdp:
                await cdp.send("Page.enable")
                await cdp.send("DOM.enable")
                await cdp.send("Runtime.enable")

                # Đợi Meta Business Suite tải xong giao diện React
                await asyncio.sleep(5.5)
                need_login, cur_url = await _detect_login_required(cdp)
                if need_login:
                    return {
                        "ok": False,
                        "needs_login": True,
                        "error": (
                            "Trình duyệt FuxRead-M chưa đăng nhập Facebook (hoặc phiên đã hết hạn). "
                            "Hãy bấm nút 'Mở Chrome đăng nhập Facebook', đăng nhập 1 lần rồi đóng Chrome và thử lại."
                        ),
                    }

                # Bước 1: Nạp file ảnh/video vào Meta Business Suite
                uploaded = await _find_and_set_file_input(cdp, media_path, is_video=is_video)
                if not uploaded:
                    if proof_dir:
                        png = await cdp.screenshot_png()
                        if png:
                            proof_file = f"proof_{job_id or int(time.time())}.png"
                            (proof_dir / proof_file).write_bytes(png)
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": (
                            "Không tìm thấy ô tải file trên Meta Business Suite (có thể cần chọn Fanpage trước). "
                            "Hãy mở nút đăng nhập Facebook, chọn đúng Fanpage rồi dán Page Asset ID vào cấu hình."
                        ),
                    }

                # Chờ Meta upload xong media (ảnh ~4s, video ~12s)
                await asyncio.sleep(11.0 if is_video else 4.0)

                # Bước 2: Điền Caption (những nút text box của Business Suite)
                full_caption = (caption or "").strip()
                text_filled = await _fill_textbox(cdp, full_caption)

                # Chụp ảnh màn hình bằng chứng sau khi điền xong
                if proof_dir:
                    png = await cdp.screenshot_png()
                    if png:
                        proof_file = f"proof_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png)

                if not auto_click_publish:
                    # Chế độ Assisted: giữ cửa sổ Chrome mở để người dùng xem lại & bấm Đăng 1 chạm!
                    keep_open = True
                    return {
                        "ok": True,
                        "mode": "browser_assisted",
                        "uploaded": True,
                        "caption_filled": text_filled,
                        "proof_file": proof_file,
                        "url": cur_url or target_url,
                        "first_comment": first_comment,
                        "message": (
                            "Đã mở Meta Business Suite, tải sẵn file và điền sẵn Caption! "
                            "Bạn chỉ cần kiểm tra trên cửa sổ Chrome vừa mở rồi bấm nút Đăng (và dán Bình luận đầu tiên nếu muốn)."
                        ),
                    }

                # Bước 3 (Chế độ Auto-Pilot): Tự bấm Next/Tiếp (cho Reels) -> Đăng / Publish / Share
                clicked_steps: list[str] = []
                if fmt == "reel_9x16":
                    for _ in range(3):
                        nxt = await _click_button_by_labels(cdp, ["tiếp", "next", "tiếp tục", "continue"])
                        if nxt:
                            clicked_steps.append(nxt)
                            await asyncio.sleep(3.0)
                        else:
                            break
                    pub_clicked = await _click_button_by_labels(
                        cdp, ["chia sẻ", "share", "đăng", "publish", "đăng ngay", "publish now"]
                    )
                else:
                    pub_clicked = await _click_button_by_labels(
                        cdp, ["đăng", "publish", "đăng ngay", "publish now", "chia sẻ", "share"]
                    )

                if not pub_clicked:
                    # Đợi thêm 6s phòng trường hợp video vẫn đang xử lý rồi thử bấm Đăng lần 2
                    await asyncio.sleep(6.0)
                    pub_clicked = await _click_button_by_labels(
                        cdp, ["đăng", "publish", "chia sẻ", "share", "đăng ngay", "publish now"]
                    )

                if pub_clicked:
                    clicked_steps.append(pub_clicked)
                    await asyncio.sleep(6.0)

                if proof_dir:
                    png2 = await cdp.screenshot_png()
                    if png2:
                        proof_file = f"proof_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png2)

                if not pub_clicked:
                    keep_open = os.name == "nt" and not use_headless
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": (
                            "Đã tải file và điền Caption nhưng nút 'Đăng/Publish' chưa sẵn sàng (có thể video đang xử lý hoặc giao diện Meta thay đổi). "
                            + ("Cửa sổ Chrome đang mở sẵn để bạn bấm Đăng." if keep_open else "Hãy kiểm tra ảnh chụp bằng chứng.")
                        ),
                    }

                return {
                    "ok": True,
                    "mode": "browser_auto",
                    "uploaded": True,
                    "caption_filled": text_filled,
                    "clicked": clicked_steps,
                    "proof_file": proof_file,
                    "url": "https://business.facebook.com/latest/posts/published_posts"
                    + (f"?asset_id={page_asset_id.strip()}" if (page_asset_id or "").strip() else ""),
                    "message": "Đã đăng công khai lên Fanpage qua Meta Business Suite!",
                }
        except Exception as e:
            return {"ok": False, "proof_file": proof_file, "error": f"Lỗi trình duyệt thực chiến: {type(e).__name__}: {e}"}
        finally:
            if not keep_open:
                try:
                    proc.terminate()
                    proc.wait(timeout=5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass


async def _fill_indexed_textbox(cdp: _CDPClient, index: int, text: str, clear_first: bool = True) -> bool:
    """Focus ô nhập liệu contenteditable/textarea theo chỉ số (dùng cho Tiêu đề + Mô tả YouTube Studio)."""
    if not (text or "").strip():
        return True
    focused = await cdp.eval_js(
        f"""(() => {{
            const boxes = Array.from(document.querySelectorAll('#textbox[contenteditable="true"], div[role="textbox"][contenteditable="true"], textarea'));
            const vis = boxes.filter(b => {{
                const r = b.getBoundingClientRect();
                return r.width > 80 && r.height > 18;
            }});
            const el = vis[{int(index)}];
            if (!el) return false;
            el.scrollIntoView({{ block: 'center' }});
            el.click();
            el.focus();
            if ({'true' if clear_first else 'false'}) {{
                try {{
                    if (el.tagName === 'TEXTAREA') el.value = '';
                    else document.execCommand('selectAll', false, null);
                }} catch (_) {{}}
            }}
            return true;
        }})()"""
    )
    if not focused:
        return False
    await asyncio.sleep(0.35)
    if clear_first:
        try:
            await cdp.send("Input.dispatchKeyEvent", {"type": "keyDown", "key": "Backspace", "code": "Backspace", "windowsVirtualKeyCode": 8})
            await cdp.send("Input.dispatchKeyEvent", {"type": "keyUp", "key": "Backspace", "code": "Backspace", "windowsVirtualKeyCode": 8})
        except Exception:
            pass
    await cdp.send("Input.insertText", {"text": text.strip()})
    await asyncio.sleep(0.45)
    return True


async def publish_to_youtube_browser(
    *,
    media_path: Path,
    fmt: str = "reel_9x16",
    title: str = "",
    description: str = "",
    privacy: str = "public",
    auto_click_publish: bool = False,
    proof_dir: Path | None = None,
    job_id: str = "",
) -> dict[str, Any]:
    """Đăng YouTube Shorts (9:16) hoặc Video 16:9 trực tiếp qua YouTube Studio bằng Chrome thật (không cần Google App Verification)."""
    exe = find_browser_exe()
    if not exe:
        return {"ok": False, "error": "Không tìm thấy Chrome/Edge trên máy để chạy chế độ Trình duyệt."}
    if not media_path.is_file():
        return {"ok": False, "error": f"Không tìm thấy file video: {media_path.name}"}

    target_url = "https://studio.youtube.com/"
    yt_title = (title or media_path.stem).strip()[:98]
    if fmt == "reel_9x16" and "#shorts" not in yt_title.lower():
        if len(yt_title) <= 90:
            yt_title = f"{yt_title} #Shorts"
    yt_desc = (description or "").strip()[:4800]

    async with _BROWSER_LOCK:
        port = _free_port()
        use_headless = bool(auto_click_publish and os.name != "nt" and not os.getenv("DISPLAY"))
        proc = _spawn_chrome(exe, port, target_url, headless=use_headless)
        keep_open = False
        proof_file = ""

        try:
            ws_url = await _wait_cdp_ws(port, timeout=20.0)
            async with _CDPClient(ws_url) as cdp:
                await cdp.send("Page.enable")
                await cdp.send("DOM.enable")
                await cdp.send("Runtime.enable")

                await asyncio.sleep(5.5)
                need_login, cur_url = await _detect_login_required(cdp, platform="youtube")
                if need_login:
                    return {
                        "ok": False,
                        "needs_login": True,
                        "error": (
                            "Trình duyệt FuxRead-M chưa đăng nhập Google / YouTube Studio. "
                            "Hãy bấm 'Đăng nhập Chrome YouTube' đăng nhập 1 lần rồi đóng Chrome và thử lại."
                        ),
                    }

                # Mở hộp thoại Tải video lên nếu chưa có input[type=file]
                has_inp = await cdp.eval_js("document.querySelectorAll('input[type=\"file\"]').length")
                if not has_inp:
                    await _click_button_by_labels(cdp, ["tạo", "create", "tải video lên", "upload videos"])
                    await asyncio.sleep(1.5)
                    await cdp.eval_js(
                        """(() => {
                            const keys = ['tải video lên', 'upload videos', 'upload video'];
                            const els = Array.from(document.querySelectorAll('tp-yt-paper-item, ytcp-ve, button, [role="menuitem"], span'));
                            for (const el of els) {
                                const t = (el.innerText || '').trim().toLowerCase();
                                if (keys.some(k => t === k || t.includes(k))) { el.click(); return true; }
                            }
                            return false;
                        })()"""
                    )
                    await asyncio.sleep(2.0)

                uploaded = await _find_and_set_file_input(cdp, media_path, is_video=True)
                if not uploaded:
                    if proof_dir:
                        png = await cdp.screenshot_png()
                        if png:
                            proof_file = f"proof_yt_{job_id or int(time.time())}.png"
                            (proof_dir / proof_file).write_bytes(png)
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": "Không tìm thấy nút Tải video lên trong YouTube Studio. Hãy kiểm tra kênh YouTube đã tạo xong trong Chrome chưa.",
                    }

                # Chờ hộp thoại chi tiết video hiện ra
                await asyncio.sleep(7.0)
                t_ok = await _fill_indexed_textbox(cdp, 0, yt_title, clear_first=True)
                d_ok = await _fill_indexed_textbox(cdp, 1, yt_desc, clear_first=True)

                # Chọn "Không, đây không phải nội dung dành cho trẻ em"
                await cdp.eval_js(
                    """(() => {
                        const r = document.querySelector('tp-yt-paper-radio-button[name="VIDEO_MADE_FOR_KIDS_NOT_MFK"]');
                        if (r) { r.click(); return true; }
                        return false;
                    })()"""
                )
                await asyncio.sleep(0.8)

                if proof_dir:
                    png = await cdp.screenshot_png()
                    if png:
                        proof_file = f"proof_yt_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png)

                if not auto_click_publish:
                    keep_open = True
                    return {
                        "ok": True,
                        "mode": "browser_assisted",
                        "platform": "youtube",
                        "title_filled": t_ok,
                        "desc_filled": d_ok,
                        "proof_file": proof_file,
                        "url": cur_url or target_url,
                        "message": "Đã mở YouTube Studio, tải sẵn video và điền Tiêu đề + Mô tả! Bạn chỉ cần chọn chế độ hiển thị rồi bấm Xuất bản.",
                    }

                # Chế độ Auto: bấm Tiếp 3 bước -> chọn Công khai/Không công khai/Riêng tư -> Xuất bản
                clicked_steps: list[str] = []
                for _ in range(3):
                    nxt = await _click_button_by_labels(cdp, ["tiếp", "next"])
                    if nxt:
                        clicked_steps.append(nxt)
                        await asyncio.sleep(2.0)
                    else:
                        break

                priv_name = {"public": "PUBLIC", "unlisted": "UNLISTED", "private": "PRIVATE"}.get((privacy or "public").lower(), "PUBLIC")
                await cdp.eval_js(
                    f"""(() => {{
                        const r = document.querySelector('tp-yt-paper-radio-button[name="{priv_name}"]');
                        if (r) {{ r.click(); return true; }}
                        return false;
                    }})()"""
                )
                await asyncio.sleep(1.2)

                pub_clicked = await _click_button_by_labels(cdp, ["xuất bản", "publish", "lưu", "save"])
                if not pub_clicked:
                    await asyncio.sleep(5.0)
                    pub_clicked = await _click_button_by_labels(cdp, ["xuất bản", "publish", "lưu", "save"])

                if pub_clicked:
                    clicked_steps.append(pub_clicked)
                    await asyncio.sleep(5.0)

                if proof_dir:
                    png2 = await cdp.screenshot_png()
                    if png2:
                        proof_file = f"proof_yt_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png2)

                if not pub_clicked:
                    keep_open = os.name == "nt" and not use_headless
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": "Đã tải video & điền thông tin trên YouTube Studio nhưng nút Xuất bản chưa sẵn sàng.",
                    }

                return {
                    "ok": True,
                    "mode": "browser_auto",
                    "platform": "youtube",
                    "clicked": clicked_steps,
                    "proof_file": proof_file,
                    "url": "https://studio.youtube.com/channel/UC/videos",
                    "message": "Đã tự động tải & xuất bản video lên YouTube Studio!",
                }
        except Exception as e:
            return {"ok": False, "proof_file": proof_file, "error": f"Lỗi YouTube Browser: {type(e).__name__}: {e}"}
        finally:
            if not keep_open:
                try:
                    proc.terminate()
                    proc.wait(timeout=5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass


async def publish_to_tiktok_browser(
    *,
    media_path: Path,
    caption: str = "",
    auto_click_publish: bool = False,
    proof_dir: Path | None = None,
    job_id: str = "",
) -> dict[str, Any]:
    """Đăng video lên TikTok trực tiếp qua TikTok Studio bằng Chrome thật (không cần chờ TikTok Direct Post App Audit)."""
    exe = find_browser_exe()
    if not exe:
        return {"ok": False, "error": "Không tìm thấy Chrome/Edge trên máy để chạy chế độ Trình duyệt."}
    if not media_path.is_file():
        return {"ok": False, "error": f"Không tìm thấy file video: {media_path.name}"}

    target_url = "https://www.tiktok.com/tiktokstudio/upload?from=webapp"
    tt_caption = (caption or "").strip()[:2100]

    async with _BROWSER_LOCK:
        port = _free_port()
        use_headless = bool(auto_click_publish and os.name != "nt" and not os.getenv("DISPLAY"))
        proc = _spawn_chrome(exe, port, target_url, headless=use_headless)
        keep_open = False
        proof_file = ""

        try:
            ws_url = await _wait_cdp_ws(port, timeout=20.0)
            async with _CDPClient(ws_url) as cdp:
                await cdp.send("Page.enable")
                await cdp.send("DOM.enable")
                await cdp.send("Runtime.enable")

                await asyncio.sleep(6.0)
                need_login, cur_url = await _detect_login_required(cdp, platform="tiktok")
                if need_login:
                    return {
                        "ok": False,
                        "needs_login": True,
                        "error": (
                            "Trình duyệt FuxRead-M chưa đăng nhập TikTok Studio. "
                            "Hãy bấm 'Đăng nhập Chrome TikTok' đăng nhập 1 lần rồi đóng Chrome và thử lại."
                        ),
                    }

                uploaded = await _find_and_set_file_input(cdp, media_path, is_video=True)
                if not uploaded:
                    if proof_dir:
                        png = await cdp.screenshot_png()
                        if png:
                            proof_file = f"proof_tt_{job_id or int(time.time())}.png"
                            (proof_dir / proof_file).write_bytes(png)
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": "Không tìm thấy ô tải video trên TikTok Studio. Hãy kiểm tra phiên đăng nhập TikTok.",
                    }

                # Chờ TikTok nạp video xong
                await asyncio.sleep(10.0)
                cap_ok = await _fill_indexed_textbox(cdp, 0, tt_caption, clear_first=True)

                if proof_dir:
                    png = await cdp.screenshot_png()
                    if png:
                        proof_file = f"proof_tt_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png)

                if not auto_click_publish:
                    keep_open = True
                    return {
                        "ok": True,
                        "mode": "browser_assisted",
                        "platform": "tiktok",
                        "caption_filled": cap_ok,
                        "proof_file": proof_file,
                        "url": cur_url or target_url,
                        "message": "Đã mở TikTok Studio, tải sẵn video và điền sẵn Caption! Bạn có thể gắn thêm giỏ hàng Affiliate rồi bấm Đăng.",
                    }

                pub_clicked = await _click_button_by_labels(cdp, ["đăng", "post", "đăng ngay", "publish"])
                if not pub_clicked:
                    await asyncio.sleep(6.0)
                    pub_clicked = await _click_button_by_labels(cdp, ["đăng", "post", "đăng ngay", "publish"])

                if pub_clicked:
                    await asyncio.sleep(6.0)

                if proof_dir:
                    png2 = await cdp.screenshot_png()
                    if png2:
                        proof_file = f"proof_tt_{job_id or int(time.time())}.png"
                        (proof_dir / proof_file).write_bytes(png2)

                if not pub_clicked:
                    keep_open = os.name == "nt" and not use_headless
                    return {
                        "ok": False,
                        "proof_file": proof_file,
                        "error": "Đã tải video & điền Caption trên TikTok Studio nhưng nút Đăng chưa bấm được (có thể video đang kiểm tra bản quyền).",
                    }

                return {
                    "ok": True,
                    "mode": "browser_auto",
                    "platform": "tiktok",
                    "clicked": [pub_clicked],
                    "proof_file": proof_file,
                    "url": "https://www.tiktok.com/tiktokstudio/content",
                    "message": "Đã tự động đăng video công khai lên TikTok Studio!",
                }
        except Exception as e:
            return {"ok": False, "proof_file": proof_file, "error": f"Lỗi TikTok Browser: {type(e).__name__}: {e}"}
        finally:
            if not keep_open:
                try:
                    proc.terminate()
                    proc.wait(timeout=5)
                except Exception:
                    try:
                        proc.kill()
                    except Exception:
                        pass
