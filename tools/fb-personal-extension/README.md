# FuxRead-M — Facebook Saved & Shared Sync Extension

Tiện ích Chrome/Edge đồng bộ nhanh bài viết **Đã lưu (Saved)** và **Đã chia sẻ (Shared)** từ tab Facebook bạn đang mở về FuxRead-M.

## Nguyên tắc an toàn
- Chỉ đọc phần nội dung đang hiển thị (DOM) khi bạn chủ động bấm nút.
- **Không** đọc cookie Facebook, **không** yêu cầu mật khẩu, **không** chạy ngầm hay gọi API ẩn.
- Giao tiếp với FuxRead-M qua `X-FB-Sync-Token` riêng của từng máy.

## Cách cài đặt (Chrome / Edge / Brave)
1. Mở `chrome://extensions` (hoặc `edge://extensions`).
2. Bật **Chế độ dành cho nhà phát triển (Developer mode)** ở góc trên bên phải.
3. Bấm **Tải tiện ích đã giải nén (Load unpacked)** và chọn thư mục này (`tools/fb-personal-extension`).
4. Mở FuxRead-M → **FB Đã lưu & Share** → tab **Chrome Extension** để copy **Sync Token** dán vào popup tiện ích.
