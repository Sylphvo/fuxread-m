# FuxRead-M

**FuxRead-M (v1.1.0)** kết hợp toàn bộ lõi AI Agent & Second Brain với giao diện workspace **Harbor** (Dark & Light mode, song ngữ thuần VI/EN, chuyển tab mượt không tải lại, hỗ trợ desktop + mobile).

## Tính năng chính

- **Xưởng Video & Content AI Đa Nền Tảng + Auto-Pilot 24/7 (Facebook + YouTube + TikTok)**:
  - **Radar Tin Tức Nóng**: Tự động kéo tin mới nhất từ báo Việt Nam (VnExpress, GenK, CafeF, Dân Trí, Tuổi Trẻ, Kênh 14) và Google News theo ngách/từ khoá, chấm điểm tiềm năng viral và lọc trùng SQLite.
  - **Tự dựng Video & News Card**: Chuyển ý tưởng hoặc tin tức thành **Video dọc 9:16 (Facebook Reels / YouTube Shorts / TikTok)**, **Video ngang 16:9 (YouTube / Facebook In-stream Ads)** và **Ảnh News Card 4:5** bằng FFmpeg + giọng đọc AI tiếng Việt (Edge-TTS) + phụ đề ASS tự động + tuỳ chọn nâng cấp cảnh quay qua Pexels HD / AI Video Webhook.
  - **Kênh Đăng Thực Chiến qua Trình Duyệt (Chrome CDP — không cần chờ duyệt Meta/Google/TikTok App Review)** song song với **API chính thức (Facebook Graph API v25.0 Reels/Feed, YouTube Data API v3, TikTok API v2)**: hỗ trợ cả chế độ *Mở sẵn điền sẵn* lẫn *Auto-Pilot 24/7 tự động đăng đa kênh theo khung giờ vàng*.
- **Giao diện Harbor đầy đủ & Song ngữ VI/EN**: Sidebar chuyển đổi Second Brain, chuyển đổi ngôn ngữ giao diện thuần Việt / thuần Anh kèm tùy chọn dịch nội dung có cache SQLite, Topbar tìm kiếm `Ctrl K` (FTS5 + Vault), Home Dashboard, Kanban Board, Timeline Gantt và chế độ Dark/Light.
- **FB Đã lưu & Share + Chrome Extension v1.4.0**: Tự động quét nền 15 phút/lần, bắt bài Share/Save realtime (kể cả bài Only Me & Shared Reel), lọc FTS5, cache ảnh thumbnail cục bộ, tự động quét link GitHub (cả mô tả YouTube) và phân tích chủ đề/công dụng công cụ.
- **Facebook Fanpage Studio**: Đăng nhập OAuth2 Meta Graph API v25.0 (tự đổi Long-Lived Token ~60 ngày), đăng bài chữ/ảnh/video kèm tự động đẩy **Bình luận đầu tiên (First Comment)** chèn link Affiliate/GitHub tránh bóp reach, viết lại bài chuẩn tương tác, quản lý bài viết & trả lời bình luận, chuyển bài 1-click từ kho `FB Đã lưu & Share`.
- **Creator & Thương mại điện tử**: Các tab riêng biệt cho **YouTube Studio**, **TikTok & Affiliate** (kèm plugin `tiktok-creator` & kho link Affiliate) và **Shopee Seller**.
- **Đổi "não" AI linh hoạt (12 nhà cung cấp)**: Claude Code, ChatGPT/Codex, Grok Build, Antigravity CLI, OpenRouter, OpenAI API, Anthropic API, Google Gemini, Groq, Ollama Cloud, Ollama Local và OpenAI-Compatible.
- **Second Brain & Tự học**: Vault Markdown chuẩn Obsidian (`brains/`), Knowledge Graph `[[wikilink]]`, tìm kiếm toàn văn SQLite FTS5, tự học tạo Git commit hoàn tác 1 chạm và đồng bộ 2 chiều GitHub.
- **Giao tiếp đa kênh & Giọng nói (Voice)**: WebSocket streaming `/ws`, Voice rảnh tay + Edge TTS / OpenAI / ElevenLabs, điều khiển qua Telegram, Zalo, Slack, WhatsApp và CLI.
- **Tự động làm việc ngầm**: Kanban Tasks (Background Dispatcher), Loops & Cron Reminders, Agents & Workflows, Chatbot CSKH hộp thư chung.
- **MCP Hub, Plugins & Terminal**: Phân quyền cứng `readonly` / `safe` / `full`, Python Plugins (`system/plugins/`), Web PTY Terminal (`/ws/terminal`).
- **Bảo mật**: Đăng nhập bắt buộc khi public, 2FA (TOTP), chống CSRF/DNS-rebinding, mã hoá Fernet API key.

## Khởi chạy nhanh (Windows)

```powershell
cd D:\Fux\fuxread-m
.\start-fuxread.ps1
```

Hoặc chạy trực tiếp với Python:

```powershell
python -m uvicorn main:app --app-dir server --host 127.0.0.1 --port 7788
```

Sau đó mở trình duyệt tại `http://127.0.0.1:7788`.

## Triển khai Production (Docker / VPS / Hostinger)

Image Docker chính thức được build tự động qua GitHub Actions và phát hành tại:

```text
ghcr.io/sylphvo/fuxread-m:latest
```

### 1) Hostinger Docker Manager (1-click, có sẵn HTTPS)
- Vào **Docker Manager → Compose → URL**, dán trực tiếp:
  ```text
  https://raw.githubusercontent.com/Sylphvo/fuxread-m/main/docker-compose.hostinger.yml
  ```
- Điền biến môi trường `DOMAIN_NAME`, `JAVIS_ADMIN_USER`, `JAVIS_ADMIN_PASSWORD` rồi bấm **Deploy**.

### 2) VPS bất kỳ (Docker Compose)
```bash
curl -O https://raw.githubusercontent.com/Sylphvo/fuxread-m/main/docker-compose.yml
docker compose pull
docker compose up -d
```

