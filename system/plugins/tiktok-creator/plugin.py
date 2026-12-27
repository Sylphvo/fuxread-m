"""Plugin bundled: quản lý & đăng video lên TikTok Creator qua Content Posting API v2.

Dùng chung tài khoản đã đăng nhập OAuth2 tại Creator Studio (`creator_studio.py`).
"""
from __future__ import annotations

import json
from pathlib import Path
from typing import Any


def _check():
    try:
        import creator_studio as cs
        acc = cs.get_account("tiktok_creator")
        if acc.get("access_token") or acc.get("refresh_token"):
            return None
    except Exception:
        pass
    return (
        "Chưa đăng nhập TikTok Creator. Vào menu 'YouTube & TikTok' → tab 'TikTok Video', "
        "nhập Client Key + Client Secret từ developers.tiktok.com rồi bấm Đăng nhập TikTok."
    )


def _resolve_file(path_str: str, ctx: Any = None):
    raw = str(path_str or "").strip()
    if not raw:
        return None, "ERROR: Thiếu đường dẫn file video."
    p = Path(raw)
    cands = [p] if p.is_absolute() else []
    if not p.is_absolute():
        vault = getattr(ctx, "vault_root", None) if ctx else None
        if vault:
            cands.append(Path(vault) / raw)
        cands.append(Path.cwd() / raw)
    for c in cands:
        try:
            rp = c.resolve()
            if rp.is_file():
                return rp, None
        except Exception:
            continue
    return None, f"ERROR: Không tìm thấy file '{raw}'."


async def _profile(args, ctx):
    import creator_studio as cs
    res = await cs.tiktok_get_profile()
    return json.dumps(res, ensure_ascii=False, indent=2)


async def _videos(args, ctx):
    import creator_studio as cs
    limit = int((args or {}).get("limit") or 15)
    res = await cs.tiktok_list_videos(limit=limit)
    return json.dumps(res, ensure_ascii=False, indent=2)


async def _upload(args, ctx):
    import creator_studio as cs
    args = args or {}
    fp, err = _resolve_file(args.get("file_path") or args.get("video"), ctx)
    if err:
        return err
    res = await cs.tiktok_upload_video_bytes(
        video_bytes=fp.read_bytes(),
        filename=fp.name,
        title=str(args.get("title") or fp.stem),
        mode=str(args.get("mode") or "inbox"),
        privacy_level=str(args.get("privacy_level") or "SELF_ONLY"),
        disable_comment=bool(args.get("disable_comment", False)),
        disable_duet=bool(args.get("disable_duet", False)),
        disable_stitch=bool(args.get("disable_stitch", False)),
    )
    return json.dumps(res, ensure_ascii=False, indent=2)


async def _status(args, ctx):
    import creator_studio as cs
    pid = str((args or {}).get("publish_id") or "").strip()
    res = await cs.tiktok_publish_status(pid)
    return json.dumps(res, ensure_ascii=False, indent=2)


def register(ctx):
    ctx.register_tool(
        name="tiktok_creator_profile", min_mode="readonly", check_fn=_check, handler=_profile,
        description="Xem thông tin kênh TikTok Creator đang đăng nhập (tên, follower, likes, số video).",
        schema={"type": "object", "properties": {}},
    )
    ctx.register_tool(
        name="tiktok_creator_videos", min_mode="readonly", check_fn=_check, handler=_videos,
        description="Liệt kê các video gần đây trên kênh TikTok Creator kèm lượt xem, tim, bình luận, chia sẻ.",
        schema={"type": "object", "properties": {
            "limit": {"type": "integer", "description": "Số video tối đa (1-20, mặc định 15)"},
        }},
    )
    ctx.register_tool(
        name="tiktok_upload_video", min_mode="full", check_fn=_check, handler=_upload,
        description=(
            "ĐĂNG video lên TikTok Creator qua Content Posting API v2. "
            "Mặc định mode='inbox' đẩy vào Hộp thư Nháp TikTok (an toàn, tiện gắn nhạc & giỏ hàng Affiliate); "
            "chọn mode='direct' để đăng thẳng lên kênh."
        ),
        schema={"type": "object", "properties": {
            "file_path": {"type": "string", "description": "Đường dẫn file video (.mp4/.mov)"},
            "title": {"type": "string", "description": "Caption / mô tả video (kèm #hashtag)"},
            "mode": {"type": "string", "enum": ["inbox", "direct"], "description": "inbox (Nháp, mặc định) hoặc direct (Đăng thẳng)"},
            "privacy_level": {"type": "string", "enum": ["SELF_ONLY", "FOLLOWER_OF_CREATOR", "MUTUAL_FOLLOW_FRIENDS", "PUBLIC_TO_EVERYONE"]},
            "disable_comment": {"type": "boolean"},
            "disable_duet": {"type": "boolean"},
            "disable_stitch": {"type": "boolean"},
        }, "required": ["file_path"]},
    )
    ctx.register_tool(
        name="tiktok_publish_status", min_mode="readonly", check_fn=_check, handler=_status,
        description="Kiểm tra trạng thái xử lý của video vừa đăng lên TikTok bằng publish_id.",
        schema={"type": "object", "properties": {
            "publish_id": {"type": "string", "description": "Mã publish_id trả về sau khi upload video TikTok"},
        }, "required": ["publish_id"]},
    )
