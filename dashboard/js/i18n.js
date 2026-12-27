// Precision Bilingual i18n Engine (100% Pure VI <-> 100% Pure EN for UI + Optional Content Translation)
import { api } from './api.js?v=8';
import { store, emit } from './store.js';

// Từ điển song ngữ tức thì cho toàn bộ nhãn giao diện (menu, nút, tiêu đề, bộ lọc, trạng thái)
// Mỗi cặp: [Tiếng Việt thuần, English pure]
const UI_PAIRS = [
  // Sidebar & Navigation
  ['Cá nhân', 'Personal'],
  ['Không gian làm việc', 'Workspace'],
  ['Bộ não thứ hai', 'Second Brains'],
  ['Bộ não thứ hai', 'Second Brain'],
  ['Bộ não', 'Brains'],
  ['Công việc', 'Tasks'],
  ['Trang chủ', 'Home'],
  ['Trò chuyện & Giọng nói', 'Chat & Voice'],
  ['Công việc của tôi', 'My Tasks'],
  ['Công việc của tôi', 'My tasks'],
  ['FB Đã lưu & Chia sẻ', 'FB Saved & Shared'],
  ['FB Đã lưu & Share', 'FB Saved & Shared'],
  ['Facebook Fanpage', 'Facebook Fanpage'],
  ['Đăng bài & Kiếm tiền', 'Publish & Monetize'],
  ['Bài viết & Bình luận', 'Posts & Comments'],
  ['Lịch sử & Hướng dẫn Fanpage', 'Fanpage History & Guide'],
  ['Tạo bài Fanpage', 'Create Fanpage Post'],
  ['Đăng lên Fanpage', 'Publish to Fanpage'],
  ['Kênh YouTube', 'YouTube Studio'],
  ['TikTok & Tiếp thị', 'TikTok & Affiliate'],
  ['Shopee', 'Shopee'],
  ['Hộp thư đa kênh', 'Omnichannel Inbox'],
  ['Mô hình AI (12)', 'AI Models (12)'],
  ['Mô hình AI', 'AI Models'],
  ['12 Nhà cung cấp AI', '12 AI Providers'],
  ['Bảng Kanban', 'Kanban Board'],
  ['Bảng công việc', 'Board'],
  ['Vòng lặp & Lịch hẹn', 'Loops & Cron'],
  ['Vòng lặp & Lịch trình', 'Loops & Schedules'],
  ['Lịch trình', 'Schedules'],
  ['Dòng thời gian', 'Timeline'],
  ['Trợ lý & Quy trình', 'Agents & Workflows'],
  ['Trung tâm MCP & Tiện ích', 'MCP Hub & Plugins'],
  ['Trung tâm MCP', 'MCP Hub'],
  ['HD Facebook & VPS', 'Facebook & VPS Guide'],
  ['Hướng dẫn Facebook & VPS', 'Facebook & VPS Guide'],
  ['Kết nối Facebook & VPS', 'Facebook & VPS Connect'],
  ['Mã nguồn & Terminal', 'Code & Terminal'],
  ['Kho tri thức & Đồ thị', 'Vault & Graph'],
  ['Hộp thư Chatbot', 'Chatbots Inbox'],
  ['Cài đặt', 'Settings'],
  ['Hệ thống', 'System'],
  ['Đổi bộ não', 'Switch brain'],
  ['Chủ sở hữu', 'Owner'],

  // Topbar & Common Actions
  ['Tìm kiếm', 'Search'],
  ['Tạo mới', 'New'],
  ['Làm mới', 'Refresh'],
  ['Thêm thủ công', 'Add Manually'],
  ['Thêm mới', 'Add New'],
  ['Xuất CSV', 'Export CSV'],
  ['Xuất Markdown', 'Export Markdown'],
  ['Xuất JSON', 'Export JSON'],
  ['Lưu', 'Save'],
  ['Lưu cài đặt', 'Save Settings'],
  ['Lưu thay đổi', 'Save Changes'],
  ['Cập nhật', 'Update'],
  ['Huỷ', 'Cancel'],
  ['Đóng', 'Close'],
  ['Xoá', 'Delete'],
  ['Xoá bộ lọc', 'Clear Filters'],
  ['Sao chép', 'Copy'],
  ['Sao chép Repo', 'Copy Repo'],
  ['Copy Repo', 'Copy Repo'],
  ['Hiện', 'Show'],
  ['Ẩn', 'Hide'],
  ['Kiểm tra', 'Test'],
  ['Kết nối', 'Connect'],
  ['Kết nối lại', 'Reconnect'],
  ['Ngắt kết nối', 'Disconnect'],
  ['Đã kết nối', 'Connected'],
  ['Chưa kết nối', 'Not Connected'],
  ['Chưa đăng nhập', 'Not Signed In'],
  ['Đã đồng bộ', 'Synced'],
  ['Đồng bộ', 'Sync'],
  ['Đồng bộ ngay', 'Sync Now'],
  ['Cài đặt lại', 'Reinstall'],
  ['Cài đặt', 'Install'],
  ['Hoàn tác', 'Undo'],
  ['Áp dụng', 'Apply'],
  ['Tạo token mới', 'Rotate Token'],
  ['Tải file .ZIP', 'Download .ZIP'],
  ['Trang trước', 'Previous'],
  ['Trang sau', 'Next'],
  ['← Trang trước', '← Previous'],
  ['Trang sau →', 'Next →'],
  ['Đang tải...', 'Loading...'],
  ['Đang tải dữ liệu...', 'Loading data...'],

  // Home Dashboard
  ['Bộ não đang hoạt động', 'Active Brains'],
  ['Công việc đang mở', 'Open tasks'],
  ['Đã hoàn thành & Tự học', 'Completed & Learned'],
  ['Khẩn cấp / Cảnh báo', 'Urgent / Alerts'],
  ['Tiến độ hệ thống & Bộ não', 'System & Brain progress'],
  ['Lịch trình & Vòng lặp sắp tới', 'Upcoming schedules & loops'],
  ['Hoạt động gần đây', 'Recent activity'],
  ['Tổng quan', 'Overview'],
  ['Hôm nay', 'Today'],
  ['Sắp tới', 'Upcoming'],
  ['Quá hạn', 'Overdue'],
  ['Tất cả', 'All'],

  // Second Brain & Graph
  ['KHO TRI THỨC', 'VAULT'],
  ['VAULT', 'VAULT'],
  ['Tên', 'Name'],
  ['Nội dung', 'Content'],
  ['Đồ thị', 'Graph'],
  ['Ghi chú Markdown', 'Markdown Note'],
  ['Tự học & Lịch sử Git', 'Self-Learning & Git Commits'],
  ['Tự học & Git Commits', 'Self-Learning & Git Commits'],
  ['Tự học ngay', 'Learn Now'],
  ['Tương thích Obsidian', 'Obsidian Compatible'],
  ['SẴN SÀNG', 'READY'],
  ['TRỢ LÝ', 'AGENTS'],
  ['KỸ NĂNG', 'SKILLS'],
  ['QUY TRÌNH', 'WORKFLOWS'],
  ['Lưu (Ctrl+S)', 'Save (Ctrl+S)'],
  ['Lưu (Ctrl+S)*', 'Save (Ctrl+S)*'],

  // FB Personal Saved & Shared
  ['Facebook Cá Nhân — Bài đã lưu & Đã share', 'Personal Facebook — Saved & Shared Posts'],
  ['Facebook Cá Nhân — Bài đã lưu & Đã chia sẻ', 'Personal Facebook — Saved & Shared Posts'],
  ['Phân tích AI & Quét GitHub', 'AI Analyze & Scan GitHub'],
  ['Đang phân tích...', 'Analyzing...'],
  ['● Đồng bộ trực tiếp', '● Live Auto-Sync'],
  ['● Live Auto-Sync', '● Live Auto-Sync'],
  ['Tổng bài trong kho', 'Total Posts'],
  ['Tìm kiếm tức thì FTS5', 'Instant FTS5 Search'],
  ['Bài đã lưu', 'Saved Posts'],
  ['Bài đã lưu (Saved)', 'Saved Posts'],
  ['Bài đã chia sẻ', 'Shared Posts'],
  ['Bài đã chia sẻ (Shared)', 'Shared Posts'],
  ['Bài có GitHub / Mã nguồn', 'Posts with GitHub / Source'],
  ['Bài có GitHub / Source', 'Posts with GitHub / Source'],
  ['Danh sách & Bộ lọc', 'List & Filters'],
  ['Nhập dữ liệu Facebook (ZIP/JSON)', 'Import Facebook Export (ZIP/JSON)'],
  ['Import Facebook Export (ZIP/JSON)', 'Import Facebook Export (ZIP/JSON)'],
  ['Tiện ích Chrome (Đồng bộ nhanh)', 'Chrome Extension (Quick Sync)'],
  ['Chrome Extension (Đồng bộ nhanh)', 'Chrome Extension (Quick Sync)'],
  ['Đã lưu', 'Saved'],
  ['Đã share', 'Shared'],
  ['Đã chia sẻ', 'Shared'],
  ['Cả hai', 'Both'],
  ['Có GitHub', 'Has GitHub'],
  ['Đã ghim', 'Pinned'],
  ['Chủ đề (AI phân loại)', 'Topic (AI Classified)'],
  ['Tất cả chủ đề', 'All Topics'],
  ['Bộ sưu tập', 'Collection'],
  ['Tất cả bộ sưu tập', 'All Collections'],
  ['(Chưa phân loại)', '(Uncategorized)'],
  ['Tác giả / Nguồn', 'Author / Source'],
  ['Tất cả nguồn', 'All Sources'],
  ['Tên miền', 'Domain'],
  ['Tên miền (Domain)', 'Domain'],
  ['Tất cả domain', 'All Domains'],
  ['Nguồn nhập', 'Import Source'],
  ['Từ ngày', 'From Date'],
  ['Đến ngày', 'To Date'],
  ['Sắp xếp', 'Sort By'],
  ['Mới nhất trước', 'Newest First'],
  ['Cũ nhất trước', 'Oldest First'],
  ['Theo tiêu đề A–Z', 'Title A–Z'],
  ['Công dụng chính:', 'Main Purpose:'],
  ['Ghi chú:', 'Note:'],
  ['Nguồn:', 'Source:'],
  ['An toàn 100%', '100% Safe'],
  ['Thẻ:', 'Tags:'],
  ['Tags:', 'Tags:'],

  // YouTube, TikTok, Shopee Studio
  ['Kênh, Đăng & Quản lý Video', 'Channel, Upload & Videos'],
  ['Lịch sử & Hướng dẫn YouTube', 'YouTube History & Guide'],
  ['TikTok Video', 'TikTok Video'],
  ['TikTok Affiliate', 'TikTok Affiliate'],
  ['Lịch sử & Hướng dẫn TikTok', 'TikTok History & Guide'],
  ['Lưu Link Affiliate', 'Save Affiliate Link'],
  ['Lưu Link Shopee Aff', 'Save Shopee Aff Link'],
  ['Shopee — Bán Hàng & Affiliate', 'Shopee — Seller & Affiliate'],
  ['Gian hàng & Sản phẩm', 'Shop & Products'],
  ['Đơn hàng', 'Orders'],
  ['Shopee Affiliate', 'Shopee Affiliate'],
  ['Hướng dẫn cài đặt', 'Setup Guide'],
  ['Người đăng ký', 'Subscribers'],
  ['Tổng lượt xem', 'Total Views'],
  ['Tổng video', 'Total Videos'],
  ['Danh sách phát', 'Playlists'],
  ['Tạo Playlist mới', 'New Playlist'],
  ['Đăng video lên YouTube', 'Upload to YouTube'],
  ['Tải video lên TikTok', 'Upload to TikTok'],
  ['Tìm sản phẩm', 'Search Products'],
  ['Tạo Link', 'Create Link'],
  ['Tạo Short Link', 'Create Short Link'],
  ['Tải đơn', 'Load Orders'],
  ['Tải đơn hàng', 'Load Orders'],
  ['Tải báo cáo', 'Load Report'],
  ['Xác nhận giao', 'Confirm Shipment'],
  ['Sửa giá / kho', 'Edit Price / Stock'],
  ['Thêm link Affiliate', 'Add Affiliate Link'],
  ['Thêm link Shopee', 'Add Shopee Link'],

  // Settings
  ['Cài đặt hệ thống & Bảo mật', 'System Settings & Security'],
  ['Không gian làm việc & Giao diện', 'Workspace & Appearance'],
  ['Workspace & Giao diện', 'Workspace & Appearance'],
  ['Ngôn ngữ & Dịch thuật', 'Language & Translation'],
  ['Ngôn ngữ giao diện', 'Interface Language'],
  ['Dịch luôn cả nội dung', 'Translate content too'],
  ['Tên không gian làm việc', 'Workspace Name'],
  ['Tên Workspace', 'Workspace Name'],
  ['Giọng đọc TTS mặc định', 'Default TTS Voice'],
  ['Bảo mật, 2FA (TOTP) & Mã hoá', 'Security, 2FA (TOTP) & Encryption'],
  ['Đã mã hoá', 'Encrypted'],
  ['Đang bật', 'Active'],
  ['Thiết lập 2FA', 'Setup 2FA'],
  ['Đồng bộ Bộ não 2 chiều (GitHub)', '2-Way Second Brain Sync (GitHub)'],
  ['Đồng bộ Second Brain 2 chiều (GitHub)', '2-Way Second Brain Sync (GitHub)'],
  ['Sao lưu Git', 'Git Backup'],
  ['Triển khai & Phiên bản', 'Deployment & Version'],

  // Tasks / Models / Studio / Hub
  ['Nhà cung cấp đang bật', 'Active Providers'],
  ['Token hôm nay', 'Tokens Today'],
  ['Tokens hôm nay', 'Tokens Today'],
  ['Chi phí ước tính', 'Estimated Cost'],
  ['Nhiệm vụ', 'Tasks'],
  ['Đang chạy', 'Running'],
  ['Tạm dừng', 'Paused'],
  ['Hoàn thành', 'Done'],
  ['Thao tác', 'Actions'],
  ['Trạng thái', 'Status'],
  ['Tiêu đề', 'Title'],
  ['Mô tả', 'Description'],
  ['Thời gian', 'Time'],
  ['Lượt xem', 'Views'],
  ['Giá bán', 'Price'],
  ['Tồn kho', 'Stock'],
  ['Hoa hồng', 'Commission'],
  ['Nền tảng', 'Platform'],
  ['Khách hàng', 'Customer'],
  ['Tổng tiền', 'Total Amount'],
  ['Vận chuyển', 'Shipping'],
  ['Ngày đặt', 'Order Date'],
  ['Mã đơn', 'Order ID'],
  ['Sản phẩm', 'Product'],
  ['Tất cả trạng thái', 'All Statuses'],
  ['Quét lại', 'Rescan'],

  // Placeholders
  ['Tìm note...', 'Search notes...'],
  ['Tìm theo tiêu đề, nội dung, tác giả, ghi chú, link (FTS5)...', 'Search by title, content, author, note, link (FTS5)...'],
  ['Tìm hội thoại (FTS5), ghi chú Markdown, trang hoặc lệnh...', 'Search conversations (FTS5), Markdown notes, pages, or commands...'],
  ['Tìm link / sản phẩm...', 'Search links / products...'],
  ['Tìm link Shopee...', 'Search Shopee links...'],
];

const TO_EN = new Map();
const TO_VI = new Map();
for (const [vi, en] of UI_PAIRS) {
  if (!TO_EN.has(vi)) TO_EN.set(vi, en);
  if (!TO_VI.has(en)) TO_VI.set(en, vi);
  // Hỗ trợ khớp không phân biệt hoa thường cho nhãn ngắn
  const viLow = vi.toLowerCase();
  const enLow = en.toLowerCase();
  if (!TO_EN.has(viLow)) TO_EN.set(viLow, en);
  if (!TO_VI.has(enLow)) TO_VI.set(enLow, vi);
}

// Bộ nhớ cache dịch động ở client (lưu thêm vào localStorage để chuyển đổi tức thì)
const MEM_CACHE = { vi: new Map(), en: new Map() };
try {
  const saved = JSON.parse(localStorage.getItem('fuxread.i18nCache') || '{}');
  for (const lg of ['vi', 'en']) {
    if (saved[lg] && typeof saved[lg] === 'object') {
      Object.entries(saved[lg]).forEach(([k, v]) => MEM_CACHE[lg].set(k, v));
    }
  }
} catch {}

function persistClientCache() {
  try {
    const out = { vi: {}, en: {} };
    for (const lg of ['vi', 'en']) {
      let n = 0;
      for (const [k, v] of MEM_CACHE[lg].entries()) {
        if (n++ >= 350) break;
        out[lg][k] = v;
      }
    }
    localStorage.setItem('fuxread.i18nCache', JSON.stringify(out));
  } catch {}
}

const VI_DIACRITICS_RE = /[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđÀÁẠẢÃÂẦẤẬẨẪĂẰẮẶẲẴÈÉẸẺẼÊỀẾỆỂỄÌÍỊỈĨÒÓỌỎÕÔỒỐỘỔỖƠỜỚỢỞỠÙÚỤỦŨƯỪỨỰỬỮỲÝỴỶỸĐ]/;
const EN_WORDS_RE = /\b(the|and|for|with|from|your|all|open|active|completed|recent|upcoming|tasks|board|timeline|settings|search|new|home|personal|workspace|switch|brain|chat|voice|models|providers|agents|workflows|schedules|plugins|terminal|inbox|guide|status|actions|refresh|export|import|upload|download|connect|disconnect|save|cancel|delete|edit|copy|show|hide|ready|loading|page|showing|filter|filters|total|views|orders|products|price|stock|commission|sync|live|encrypted|backup|version|history)\b/i;

export function getLang() {
  return store.lang === 'en' ? 'en' : 'vi';
}

export function isTranslateContentOn() {
  return Boolean(store.translateContent);
}

export function t(viText, enText) {
  return getLang() === 'en' ? (enText || lookupStatic(viText, 'en') || viText) : (viText || lookupStatic(enText, 'vi') || enText);
}

function lookupStatic(raw, targetLang) {
  const s = String(raw || '').trim();
  if (!s) return null;
  const map = targetLang === 'en' ? TO_EN : TO_VI;
  if (map.has(s)) return map.get(s);
  if (map.has(s.toLowerCase())) return map.get(s.toLowerCase());

  // Khớp dạng "Nhãn (123)" hoặc "Nhãn (123) ●"
  const mCount = s.match(/^(.+?)\s*\((\d+)\)(\s*[●★])?$/);
  if (mCount) {
    const base = mCount[1].trim();
    const mapped = map.get(base) || map.get(base.toLowerCase());
    if (mapped) return `${mapped} (${mCount[2]})${mCount[3] || ''}`;
  }

  // Khớp dạng "Nhãn ●" hoặc "Nhãn ↗"
  const mTail = s.match(/^(.+?)(\s*[●★↗→←])$/);
  if (mTail) {
    const base = mTail[1].trim();
    const mapped = map.get(base) || map.get(base.toLowerCase());
    if (mapped) return `${mapped}${mTail[2]}`;
  }

  // Khớp dạng "Tiền tố: Giá trị" (vd "Nguồn: ...", "Ghi chú: ...")
  const mColon = s.match(/^([^:]{2,30}:)\s*(.*)$/);
  if (mColon) {
    const mapped = map.get(mColon[1]) || map.get(mColon[1].toLowerCase());
    if (mapped) return mColon[2] ? `${mapped} ${mColon[2]}` : mapped;
  }

  // Khớp mẫu phân trang & đếm
  if (targetLang === 'en') {
    const mp = s.match(/^Hiển thị\s+(\d+–\d+)\s*\/\s*(\d+)\s*bài\s*·\s*Trang\s+(\d+\/\d+)$/);
    if (mp) return `Showing ${mp[1]} of ${mp[2]} posts · Page ${mp[3]}`;
    const mc = s.match(/^(\d+)\s+bộ sưu tập$/);
    if (mc) return `${mc[1]} collections`;
    const mb = s.match(/^(\d+)\s+bài vừa lưu vừa share$/);
    if (mb) return `${mb[1]} saved & shared`;
    const mt = s.match(/^(\d+)\s+chủ đề\s*·\s*(\d+)\s+đã ghim ★$/);
    if (mt) return `${mt[1]} topics · ${mt[2]} pinned ★`;
    const mn = s.match(/^(\d+)\s+note\s*·\s*(\d+)\s+kết nối$/);
    if (mn) return `${mn[1]} notes · ${mn[2]} links`;
  } else {
    const mp = s.match(/^Showing\s+(\d+–\d+)\s+of\s+(\d+)\s+posts\s*·\s*Page\s+(\d+\/\d+)$/);
    if (mp) return `Hiển thị ${mp[1]} / ${mp[2]} bài · Trang ${mp[3]}`;
  }

  return null;
}

function shouldSkipUiNode(el) {
  if (!el) return true;
  if (el.closest('[data-i18n-content], [data-i18n-skip], textarea, code, pre, kbd, script, style, svg, #vaultTree, .hb-terminal, .hb-msg-bubble')) {
    return true;
  }
  return false;
}

function needsRemoteUiTranslate(text, targetLang) {
  const s = text.trim();
  if (s.length < 3 || s.length > 500) return false;
  if (/^[\d\s.,:%/+\-–—•·★●○↗→←()[\]#@$]+$/.test(s)) return false;
  if (/^https?:\/\//i.test(s)) return false;
  if (targetLang === 'en') {
    return VI_DIACRITICS_RE.test(s);
  }
  // targetLang === 'vi': chỉ dịch cụm UI thuần tiếng Anh (không có dấu tiếng Việt)
  if (VI_DIACRITICS_RE.test(s)) return false;
  // Bỏ qua tên riêng ngắn/thương hiệu công nghệ
  if (/^(FuxRead-M|Fux Manager|Fux Owner|Harbor UI|GitHub|YouTube|TikTok|Shopee|Facebook|Telegram|Zalo|Slack|WhatsApp|Botcake|OpenAI|Anthropic|Gemini|Groq|Ollama|Claude|Codex|Grok|Cron|OAuth|FTS5|CSV|JSON|Markdown|HTML|API|VPS|URL|ID|SKU|2FA|TOTP|MCP|TTS|QR|Ctrl K)$/i.test(s)) {
    return false;
  }
  return EN_WORDS_RE.test(s);
}

const origTextMap = new WeakMap();
let observerPaused = false;
let pendingTimer = null;

function withPausedObserver(fn) {
  observerPaused = true;
  try {
    fn();
  } finally {
    observerPaused = false;
  }
}

export async function applyI18n(container = document.body) {
  if (!container) return;
  const lang = getLang();
  const translateContent = isTranslateContentOn();
  const cache = MEM_CACHE[lang];

  const remoteUiJobs = []; // { node, orig, isAttr, attrName }
  const remoteContentJobs = []; // { el, orig }

  withPausedObserver(() => {
    // 1. Dịch UI text nodes (bỏ qua hoàn toàn vùng nội dung [data-i18n-content])
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT, null);
    let node;
    while ((node = walker.nextNode())) {
      const parent = node.parentElement;
      if (!parent || shouldSkipUiNode(parent)) continue;

      if (!origTextMap.has(node)) {
        const raw = node.nodeValue || '';
        if (!raw.trim()) continue;
        origTextMap.set(node, raw);
      }
      const orig = origTextMap.get(node);
      if (!orig || !orig.trim()) continue;

      const lead = orig.match(/^\s*/)[0];
      const trail = orig.match(/\s*$/)[0];
      const core = orig.trim();

      const staticHit = lookupStatic(core, lang);
      if (staticHit) {
        if (node.nodeValue !== `${lead}${staticHit}${trail}`) {
          node.nodeValue = `${lead}${staticHit}${trail}`;
        }
      } else if (cache.has(core)) {
        const hit = cache.get(core);
        if (node.nodeValue !== `${lead}${hit}${trail}`) {
          node.nodeValue = `${lead}${hit}${trail}`;
        }
      } else if (needsRemoteUiTranslate(core, lang)) {
        remoteUiJobs.push({ node, orig, lead, trail, core });
      } else {
        if (node.nodeValue !== orig) node.nodeValue = orig;
      }
    }

    // 2. Dịch placeholder & title trên các phần tử giao diện
    container.querySelectorAll('input[placeholder], textarea[placeholder], [title]').forEach((el) => {
      if (el.closest('[data-i18n-content], [data-i18n-skip]')) return;
      for (const attr of ['placeholder', 'title']) {
        if (!el.hasAttribute(attr)) continue;
        const origKey = `i18nOrig_${attr}`;
        if (!el.dataset[origKey]) el.dataset[origKey] = el.getAttribute(attr) || '';
        const core = el.dataset[origKey].trim();
        if (!core) continue;
        const staticHit = lookupStatic(core, lang);
        if (staticHit) {
          el.setAttribute(attr, staticHit);
        } else if (cache.has(core)) {
          el.setAttribute(attr, cache.get(core));
        } else if (needsRemoteUiTranslate(core, lang)) {
          remoteUiJobs.push({ el, attr, core });
        } else {
          el.setAttribute(attr, el.dataset[origKey]);
        }
      }
    });

    // 3. Vùng nội dung người dùng [data-i18n-content]: CHỈ dịch khi bật tùy chọn "Dịch luôn cả nội dung"
    container.querySelectorAll('[data-i18n-content]').forEach((el) => {
      if (el.dataset.i18nOrig === undefined) {
        el.dataset.i18nOrig = el.textContent || '';
      }
      const orig = el.dataset.i18nOrig;
      if (!orig.trim()) return;

      if (!translateContent) {
        if (el.textContent !== orig) el.textContent = orig;
        return;
      }

      const core = orig.trim();
      if (cache.has(core)) {
        const hit = cache.get(core);
        if (el.textContent !== hit) el.textContent = hit;
      } else {
        remoteContentJobs.push({ el, core });
      }
    });
  });

  // 4. Gọi batch API /i18n/translate cho các chuỗi UI chưa có trong cache + nội dung (nếu bật)
  const batchTexts = [];
  const seen = new Set();
  for (const j of remoteUiJobs) {
    if (!seen.has(j.core)) { seen.add(j.core); batchTexts.push(j.core); }
  }
  if (translateContent) {
    for (const j of remoteContentJobs) {
      if (!seen.has(j.core)) { seen.add(j.core); batchTexts.push(j.core); }
    }
  }

  if (!batchTexts.length) return;

  try {
    // Chia chunk tối đa 50 chuỗi / request
    for (let i = 0; i < batchTexts.length; i += 50) {
      const slice = batchTexts.slice(i, i + 50);
      const res = await api.i18nTranslate(slice, lang);
      const trMap = (res && res.translations) || {};
      Object.entries(trMap).forEach(([src, dst]) => {
        if (dst) cache.set(src, dst);
      });
    }
    persistClientCache();

    // Chỉ áp dụng nếu ngôn ngữ vẫn khớp lúc gọi
    if (getLang() !== lang) return;
    withPausedObserver(() => {
      for (const j of remoteUiJobs) {
        const hit = cache.get(j.core);
        if (!hit) continue;
        if (j.node && j.node.parentElement) {
          j.node.nodeValue = `${j.lead}${hit}${j.trail}`;
        } else if (j.el && j.attr) {
          j.el.setAttribute(j.attr, hit);
        }
      }
      if (isTranslateContentOn()) {
        for (const j of remoteContentJobs) {
          const hit = cache.get(j.core);
          if (hit && j.el.isConnected) j.el.textContent = hit;
        }
      }
    });
  } catch {}
}

export function setLanguage(lang) {
  const next = lang === 'en' ? 'en' : 'vi';
  store.lang = next;
  localStorage.setItem('fuxread.lang', next);
  document.documentElement.lang = next;
  emit('lang');
  scheduleI18n();
}

export function setTranslateContent(enabled) {
  const next = Boolean(enabled);
  store.translateContent = next;
  localStorage.setItem('fuxread.translateContent', next ? '1' : '0');
  emit('lang');
  scheduleI18n();
}

let microScheduled = false;
export function scheduleI18n() {
  if (microScheduled) return;
  microScheduled = true;
  queueMicrotask(() => {
    microScheduled = false;
    applyI18n(document.body);
  });
}

export function initI18nObserver() {
  document.documentElement.lang = getLang();
  const obs = new MutationObserver(() => {
    if (observerPaused) return;
    scheduleI18n();
  });
  obs.observe(document.body, { childList: true, subtree: true });
  scheduleI18n();
}
