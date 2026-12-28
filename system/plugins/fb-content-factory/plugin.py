"""Plugin bundled: Xưởng Content & Video AI + Auto-Pilot quản lý Fanpage Facebook hàng ngày.

Cho phép AI Javis nhận ý tưởng từ chat/Telegram/Zalo/Voice rồi trực tiếp:
  - Kéo tin tức mới nhất theo ngách/từ khoá (fb_factory_pull_news)
  - Tạo kịch bản + giọng đọc AI tiếng Việt + phụ đề tự động + dựng Video Reels 9:16 / Video 16:9 / Ảnh News Card (fb_factory_create_content)
  - Đăng lên Facebook Fanpage kèm Bình luận đầu tiên Affiliate (fb_factory_publish_job)
  - Bật/tắt & cấu hình Auto-Pilot quản lý Fanpage hàng ngày, hoặc chạy ngay 1 chu kỳ / quét trả lời bình luận (fb_factory_autopilot).
"""
from __future__ import annotations

import json


async def _pull_news(args: dict, ctx) -> str:
    import content_factory as cf
    niches = args.get("niches")
    if isinstance(niches, str):
        niches = [x.strip() for x in niches.split(",") if x.strip()]
    res = await cf.pull_news(
        niches=niches if isinstance(niches, list) and niches else None,
        keywords=str(args.get("keywords") or ""),
        custom_rss=str(args.get("custom_rss") or ""),
    )
    items = (res.get("items") or [])[:12]
    brief = [
        {
            "id": it["id"],
            "title": it["title"],
            "source": it["source"],
            "niche": it["niche"],
            "viral_score": it["viral_score"],
            "used": bool(it["used"]),
            "url": it["url"],
        }
        for it in items
    ]
    return json.dumps(
        {"ok": True, "fetched": res.get("fetched", 0), "saved": res.get("saved", 0), "top_news": brief},
        ensure_ascii=False,
    )


async def _create_content(args: dict, ctx) -> str:
    import content_factory as cf
    idea = str(args.get("idea") or "").strip()
    news_id = str(args.get("news_id") or "").strip()
    if not idea and not news_id:
        return "ERROR: Cần truyền idea (ý tưởng) hoặc news_id (ID bài tin từ fb_factory_pull_news)."
    fmt = str(args.get("format") or "reel_9x16").strip()
    if fmt not in ("reel_9x16", "news_card", "video_16x9"):
        fmt = "reel_9x16"
    video_mode = str(args.get("video_mode") or "ffmpeg_fast").strip()
    voice = str(args.get("voice") or "vi-VN-HoaiMyNeural").strip()
    page_id = str(args.get("page_id") or "").strip()
    brand_name = str(args.get("brand_name") or "").strip()
    auto_publish = bool(args.get("auto_publish", False))
    auto_affiliate = bool(args.get("auto_affiliate", True))

    rec = cf.create_job_record(
        source_type="news" if news_id else "idea",
        source_ref=news_id or idea[:300],
        fmt=fmt,
        video_mode=video_mode,
        voice=voice,
        page_id=page_id,
        brand_name=brand_name,
        title=idea.splitlines()[0][:100] if idea else "",
    )
    res = await cf.run_content_pipeline(
        rec["id"],
        idea=idea,
        news_id=news_id,
        fmt=fmt,
        video_mode=video_mode,
        voice=voice,
        page_id=page_id,
        brand_name=brand_name,
        auto_publish=auto_publish,
        auto_affiliate=auto_affiliate,
    )
    job = res.get("job") or cf.get_job(rec["id"]) or {}
    return json.dumps(
        {
            "ok": bool(res.get("ok")),
            "job_id": job.get("id", rec["id"]),
            "status": job.get("status", ""),
            "format": job.get("format", fmt),
            "title": job.get("title", ""),
            "caption": job.get("caption", ""),
            "first_comment": job.get("first_comment", ""),
            "media_url": f"/factory/media/{job['media_file']}" if job.get("media_file") else "",
            "duration_sec": job.get("duration_sec", 0),
            "fb_url": job.get("fb_url", ""),
            "error": res.get("error") or job.get("error") or "",
        },
        ensure_ascii=False,
    )


async def _publish_job(args: dict, ctx) -> str:
    import content_factory as cf
    job_id = str(args.get("job_id") or "").strip()
    if not job_id:
        return "ERROR: Cần truyền job_id."
    plat = str(args.get("platform") or "facebook").strip().lower()
    if plat == "youtube":
        res = await cf.publish_job_to_youtube(
            job_id,
            channel=str(args.get("publish_channel") or ""),
            title_override=str(args.get("title") or ""),
            description_override=str(args.get("caption") or ""),
            privacy=str(args.get("privacy") or ""),
        )
    elif plat == "tiktok":
        res = await cf.publish_job_to_tiktok(
            job_id,
            channel=str(args.get("publish_channel") or ""),
            caption_override=str(args.get("caption") or ""),
        )
    elif plat == "all":
        res = await cf.publish_job_multi(
            job_id,
            platforms=["facebook", "youtube", "tiktok"],
            page_id=str(args.get("page_id") or ""),
            caption_override=str(args.get("caption") or ""),
            first_comment_override=str(args.get("first_comment") or ""),
        )
    else:
        res = await cf.publish_job_to_facebook(
            job_id,
            page_id=str(args.get("page_id") or ""),
            caption_override=str(args.get("caption") or ""),
            first_comment_override=str(args.get("first_comment") or ""),
            publish_channel=str(args.get("publish_channel") or ""),
            browser_page_asset_id=str(args.get("browser_page_asset_id") or ""),
        )
    return json.dumps(res, ensure_ascii=False, default=str)


async def _list_jobs(args: dict, ctx) -> str:
    import content_factory as cf
    limit = int(args.get("limit") or 10)
    jobs = cf.list_jobs(limit=limit)
    out = [
        {
            "id": j["id"],
            "format": j["format"],
            "status": j["status"],
            "title": j["title"],
            "media_url": f"/factory/media/{j['media_file']}" if j.get("media_file") else "",
            "fb_url": j.get("fb_url", ""),
            "error": j.get("error", ""),
        }
        for j in jobs
    ]
    return json.dumps({"ok": True, "jobs": out}, ensure_ascii=False)


async def _autopilot(args: dict, ctx) -> str:
    import content_factory as cf
    op = str(args.get("op") or "status").strip().lower()
    if op == "status":
        return json.dumps(cf.get_factory_status(), ensure_ascii=False)
    if op == "run_now":
        res = await cf.run_autopilot_cycle(force=True, format_override=str(args.get("format") or ""))
        return json.dumps(res, ensure_ascii=False, default=str)
    if op == "reply_comments":
        res = await cf.autopilot_reply_comments_cycle(
            page_id=str(args.get("page_id") or ""),
            max_replies=int(args.get("max_replies") or 5),
        )
        return json.dumps(res, ensure_ascii=False)
    if op == "configure":
        patch = {}
        for k in (
            "enabled", "page_id", "target_platforms", "publish_channel", "browser_page_asset_id",
            "youtube_publish_channel", "youtube_privacy", "tiktok_publish_channel",
            "brand_name", "niches", "keywords", "custom_rss",
            "schedule_times", "format_mix", "video_mode", "voice", "auto_publish",
            "auto_affiliate_comment", "auto_reply_comments", "max_posts_per_day", "style_note",
        ):
            if k in args and args[k] is not None:
                patch[k] = args[k]
        cfg = cf.save_autopilot_config(patch)
        return json.dumps({"ok": True, "config": cfg}, ensure_ascii=False)
    return "ERROR: op phải là status | configure | run_now | reply_comments."


def register(ctx):
    ctx.register_tool(
        name="fb_factory_pull_news",
        min_mode="readonly",
        handler=_pull_news,
        description=(
            "Kéo tin tức nóng mới nhất từ báo Việt Nam (VnExpress, GenK, CafeF, Dân Trí, Tuổi Trẻ, Kênh 14) "
            "và Google News theo ngách/từ khoá để chuẩn bị làm bài/video Facebook."
        ),
        schema={
            "type": "object",
            "properties": {
                "niches": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Ngách tin: tech_ai, business_finance, hot_trends, ecommerce_mmo, entertainment, health_life, sports",
                },
                "keywords": {"type": "string", "description": "Từ khoá Google News VN cách nhau bằng dấu phẩy"},
                "custom_rss": {"type": "string", "description": "URL RSS tuỳ chỉnh (tuỳ chọn)"},
            },
        },
    )
    ctx.register_tool(
        name="fb_factory_create_content",
        min_mode="full",
        handler=_create_content,
        description=(
            "Biến một ý tưởng (idea) HOẶC một bài tin tức (news_id) thành sản phẩm hoàn chỉnh cho Facebook: "
            "Reels dọc 9:16 (reel_9x16), Ảnh News Card 4:5 (news_card) hoặc Video ngang 16:9 (video_16x9) "
            "có giọng đọc AI tiếng Việt, phụ đề tự động, caption tương tác và First Comment Affiliate. "
            "Đặt auto_publish=true để đăng thẳng lên Fanpage ngay sau khi dựng xong."
        ),
        schema={
            "type": "object",
            "properties": {
                "idea": {"type": "string", "description": "Ý tưởng hoặc nội dung thô từ người dùng"},
                "news_id": {"type": "string", "description": "ID bài tin từ fb_factory_pull_news (nếu làm từ tin tức)"},
                "format": {"type": "string", "enum": ["reel_9x16", "news_card", "video_16x9"], "description": "Định dạng sản phẩm"},
                "video_mode": {"type": "string", "enum": ["ffmpeg_fast", "hybrid_ai_video"], "description": "Chế độ dựng video"},
                "voice": {"type": "string", "description": "Giọng đọc: vi-VN-HoaiMyNeural hoặc vi-VN-NamMinhNeural"},
                "page_id": {"type": "string", "description": "ID Fanpage (để trống sẽ dùng Fanpage mặc định)"},
                "brand_name": {"type": "string", "description": "Tên thương hiệu/Page gắn trên video & ảnh"},
                "auto_publish": {"type": "boolean", "description": "true = dựng xong đăng thẳng lên Fanpage Facebook"},
                "auto_affiliate": {"type": "boolean", "description": "true = tự động chọn link từ Kho Affiliate gắn vào Bình luận đầu tiên"},
            },
        },
    )
    ctx.register_tool(
        name="fb_factory_publish_job",
        min_mode="full",
        handler=_publish_job,
        description="Đăng sản phẩm (Reels / Shorts / Video 16:9 / Ảnh News Card) của một job lên Facebook, YouTube, TikTok hoặc đồng thời cả 3 kênh (platform='all').",
        schema={
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "description": "ID của job cần đăng"},
                "platform": {"type": "string", "enum": ["facebook", "youtube", "tiktok", "all"], "description": "Nền tảng đích (mặc định facebook; all = đăng cả FB + YT + TikTok)"},
                "page_id": {"type": "string", "description": "ID Fanpage đích (tuỳ chọn)"},
                "publish_channel": {"type": "string", "description": "Kênh đăng: browser_assisted | browser_auto | graph_api | youtube_api | tiktok_api_inbox | tiktok_api_direct"},
                "browser_page_asset_id": {"type": "string", "description": "Meta Business Suite asset_id của Fanpage (tuỳ chọn)"},
                "title": {"type": "string", "description": "Tiêu đề YouTube (tuỳ chọn)"},
                "privacy": {"type": "string", "enum": ["public", "unlisted", "private"], "description": "Quyền riêng tư YouTube"},
                "caption": {"type": "string", "description": "Sửa caption/mô tả trước khi đăng (tuỳ chọn)"},
                "first_comment": {"type": "string", "description": "Sửa bình luận đầu tiên (tuỳ chọn)"},
            },
            "required": ["job_id"],
        },
    )
    ctx.register_tool(
        name="fb_factory_list_jobs",
        min_mode="readonly",
        handler=_list_jobs,
        description="Xem danh sách các video Reels, Video 16:9 và News Card gần đây trong Xưởng Content.",
        schema={
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "description": "Số lượng job muốn lấy (mặc định 10)"},
            },
        },
    )
    ctx.register_tool(
        name="fb_factory_autopilot",
        min_mode="full",
        handler=_autopilot,
        description=(
            "Quản lý chế độ Auto-Pilot tự vận hành Fanpage Facebook hàng ngày: "
            "op='status' xem trạng thái; op='configure' bật/tắt & đặt khung giờ đăng, ngách tin, tỷ lệ định dạng, tự trả lời bình luận; "
            "op='run_now' chạy ngay 1 chu kỳ kéo tin -> dựng bài/video -> đăng Page; "
            "op='reply_comments' quét và tự động trả lời bình luận mới trên Fanpage."
        ),
        schema={
            "type": "object",
            "properties": {
                "op": {"type": "string", "enum": ["status", "configure", "run_now", "reply_comments"]},
                "enabled": {"type": "boolean"},
                "page_id": {"type": "string"},
                "brand_name": {"type": "string"},
                "niches": {"type": "array", "items": {"type": "string"}},
                "keywords": {"type": "string"},
                "schedule_times": {"type": "array", "items": {"type": "string"}, "description": "Danh sách giờ VN, vd ['08:00','12:00','18:00','20:30']"},
                "format_mix": {"type": "array", "items": {"type": "string"}, "description": "Vòng xoay định dạng, vd ['news_card','reel_9x16','reel_9x16','video_16x9']"},
                "video_mode": {"type": "string", "enum": ["ffmpeg_fast", "hybrid_ai_video"]},
                "voice": {"type": "string"},
                "auto_publish": {"type": "boolean"},
                "auto_affiliate_comment": {"type": "boolean"},
                "auto_reply_comments": {"type": "boolean"},
                "max_posts_per_day": {"type": "integer"},
                "format": {"type": "string", "enum": ["reel_9x16", "news_card", "video_16x9"], "description": "Ép định dạng cho op='run_now'"},
            },
            "required": ["op"],
        },
    )
