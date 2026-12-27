// Harbor View — Facebook Cá Nhân: Lọc bài đã lưu (Saved) & đã chia sẻ (Shared)
import { api } from '../api.js?v=7';
import { icon } from '../icons.js?v=7';
import { esc, toast, openModal } from '../store.js';

function fmtDate(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

function fmtDateTime(ts) {
  if (!ts) return 'Chưa có';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return 'Chưa có';
  return d.toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

// Cache giữ dữ liệu giữa các lần chuyển tab để mở lại không bị nháy "Đang tải..."
let _FB_CACHE_DATA = null;
let _FB_CACHE_META = null;

export function renderFbPersonal(root, ctx = {}) {
  const navigate = ctx?.navigate || (() => {});
  let tab = 'list'; // list | import | extension
  let loading = false;
  let analyzingAll = false;
  let data = _FB_CACHE_DATA || {
    total: 0,
    items: [],
    stats: { total: 0, saved: 0, shared: 0, both: 0, pinned: 0, with_github: 0 },
    facets: { collections: [], topics: [], authors: [], domains: [], tags: [] },
  };
  let metaStats = _FB_CACHE_META || { last_import_at: 0, last_sync_at: 0, history: [] };
  let syncConfig = null;
  let showToken = false;
  let selectedIds = new Set();

  const filters = {
    q: '',
    kind: 'all', // all | saved | shared | both
    collection: '',
    topic: '',
    has_github: '',
    author: '',
    domain: '',
    tag: '',
    source: 'all',
    pinned: '',
    date_from: '',
    date_to: '',
    sort: 'newest',
    limit: 30,
    offset: 0,
  };

  let searchTimer = null;
  let liveConnected = false;

  // Kết nối SSE Live: bài vừa bấm Share / Lưu bên tab Facebook sẽ tự nhảy lên đây ngay lập tức
  if (window.__fuxFbPersonalES) {
    try { window.__fuxFbPersonalES.close(); } catch {}
    window.__fuxFbPersonalES = null;
  }
  const connectLiveStream = () => {
    try {
      const es = new EventSource('/fb-personal/stream');
      window.__fuxFbPersonalES = es;
      es.addEventListener('ready', () => {
        liveConnected = true;
        const badge = root.querySelector('#fbLiveBadge');
        if (badge) {
          badge.textContent = '● Live Auto-Sync';
          badge.className = 'hb-pill green';
        }
      });
      es.addEventListener('sync', async (ev) => {
        if (!document.body.contains(root)) {
          es.close();
          return;
        }
        let info = {};
        try { info = JSON.parse(ev.data || '{}'); } catch {}
        const n = Number(info.added || 0) + Number(info.updated || 0);
        if (n > 0) {
          toast(`⚡ Vừa đồng bộ tự động ${info.added ? `+${info.added} bài mới` : `${info.updated} bài cập nhật`} từ Facebook!`, 'success');
          await Promise.all([loadPosts(true), loadMeta()]);
        }
      });
      es.onerror = () => {
        liveConnected = false;
        const badge = root.querySelector('#fbLiveBadge');
        if (badge) {
          badge.textContent = '○ Đang kết nối lại...';
          badge.className = 'hb-pill';
        }
      };
    } catch {}
  };

  const copyText = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  const hasActiveFilters = () =>
    Boolean(
      filters.q ||
      filters.kind !== 'all' ||
      filters.collection ||
      filters.topic ||
      filters.has_github ||
      filters.author ||
      filters.domain ||
      filters.tag ||
      filters.source !== 'all' ||
      filters.pinned ||
      filters.date_from ||
      filters.date_to
    );

  const buildExportUrl = (fmt) => {
    const sp = new URLSearchParams({ format: fmt });
    Object.entries(filters).forEach(([k, v]) => {
      if (k !== 'limit' && k !== 'offset' && v !== '' && v !== null && v !== undefined) {
        sp.set(k, String(v));
      }
    });
    return `/fb-personal/export?${sp.toString()}`;
  };

  async function loadPosts(keepScroll = false) {
    loading = true;
    if (!keepScroll && !data.items.length) draw();
    try {
      const res = await api.fbPersonalPosts(filters);
      data = res;
      if (!hasActiveFilters() && filters.offset === 0) _FB_CACHE_DATA = res;
      selectedIds = new Set([...selectedIds].filter((id) => res.items.some((x) => x.id === id)));
    } catch (e) {
      toast(`Lỗi tải danh sách: ${e.message}`, 'error');
    } finally {
      loading = false;
      draw();
    }
  }

  async function loadMeta() {
    try {
      metaStats = await api.fbPersonalStats();
      _FB_CACHE_META = metaStats;
    } catch {}
  }

  async function loadSyncConfig() {
    try {
      syncConfig = await api.fbPersonalSyncConfig();
    } catch (e) {
      toast(`Không lấy được cấu hình đồng bộ: ${e.message}`, 'error');
    }
  }

  function openManualModal() {
    openModal({
      title: 'Thêm bài viết Facebook thủ công',
      bodyHtml: `
        <div class="hb-field">
          <label>Đường dẫn bài viết (URL)</label>
          <input class="hb-input" id="fbmUrl" placeholder="https://www.facebook.com/..." autofocus>
        </div>
        <div class="hb-field">
          <label>Tiêu đề / Tóm tắt</label>
          <input class="hb-input" id="fbmTitle" placeholder="Ví dụ: Hướng dẫn tối ưu prompt AI...">
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Loại bài</label>
            <select class="hb-select" id="fbmKind">
              <option value="saved">Đã lưu (Saved)</option>
              <option value="shared">Đã chia sẻ (Shared)</option>
              <option value="both">Cả hai (Saved + Shared)</option>
            </select>
          </div>
          <div class="hb-field">
            <label>Bộ sưu tập (Collection)</label>
            <input class="hb-input" id="fbmCol" placeholder="AI, Marketing, Dev...">
          </div>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Tác giả / Trang / Nhóm</label>
            <input class="hb-input" id="fbmAuthor" placeholder="Tên người đăng hoặc Fanpage...">
          </div>
          <div class="hb-field">
            <label>Tags (cách nhau bằng dấu phẩy)</label>
            <input class="hb-input" id="fbmTags" placeholder="ai, cong-cu, hay">
          </div>
        </div>
        <div class="hb-field">
          <label>Nội dung / Caption</label>
          <textarea class="hb-textarea" id="fbmContent" rows="3" placeholder="Nội dung bài viết hoặc đoạn trích dẫn..."></textarea>
        </div>
        <div class="hb-field">
          <label>Ghi chú cá nhân</label>
          <textarea class="hb-textarea" id="fbmNote" rows="2" placeholder="Lý do lưu bài này..."></textarea>
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="fbmSaveBtn">Lưu bài viết</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#fbmSaveBtn').onclick = async () => {
          const kind = body.querySelector('#fbmKind').value;
          const payload = {
            url: body.querySelector('#fbmUrl').value.trim(),
            title: body.querySelector('#fbmTitle').value.trim(),
            is_saved: kind === 'saved' || kind === 'both',
            is_shared: kind === 'shared' || kind === 'both',
            collection: body.querySelector('#fbmCol').value.trim(),
            author: body.querySelector('#fbmAuthor').value.trim(),
            tags: body.querySelector('#fbmTags').value.trim(),
            content: body.querySelector('#fbmContent').value.trim(),
            note: body.querySelector('#fbmNote').value.trim(),
          };
          if (!payload.url && !payload.title && !payload.content) {
            toast('Hãy nhập ít nhất URL, tiêu đề hoặc nội dung.', 'error');
            return;
          }
          try {
            await api.fbPersonalAddManual(payload);
            toast('Đã lưu bài viết vào kho!', 'success');
            close();
            await loadPosts();
          } catch (e) {
            toast(`Lỗi lưu bài: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openEditModal(item) {
    openModal({
      title: 'Chỉnh sửa phân loại & ghi chú',
      bodyHtml: `
        <div class="hb-field">
          <label>Tiêu đề</label>
          <input class="hb-input" id="fbeTitle" value="${esc(item.title)}">
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Bộ sưu tập (Collection)</label>
            <input class="hb-input" id="fbeCol" value="${esc(item.collection)}" placeholder="Ví dụ: AI, Kinh doanh...">
          </div>
          <div class="hb-field">
            <label>Tác giả / Nguồn</label>
            <input class="hb-input" id="fbeAuthor" value="${esc(item.author)}">
          </div>
        </div>
        <div class="hb-field">
          <label>Tags (cách nhau bằng dấu phẩy)</label>
          <input class="hb-input" id="fbeTags" value="${esc((item.tags || []).join(', '))}" placeholder="ai, reading, prompt">
        </div>
        <div style="display:flex;gap:16px;margin:4px 0 10px;font-size:13px">
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="fbeSaved" ${item.is_saved ? 'checked' : ''}> Đã lưu (Saved)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="fbeShared" ${item.is_shared ? 'checked' : ''}> Đã chia sẻ (Shared)
          </label>
          <label style="display:flex;align-items:center;gap:6px;cursor:pointer">
            <input type="checkbox" id="fbePinned" ${item.pinned ? 'checked' : ''}> Ghim nổi bật ★
          </label>
        </div>
        <div class="hb-field">
          <label>Ghi chú cá nhân</label>
          <textarea class="hb-textarea" id="fbeNote" rows="3" placeholder="Thêm ghi chú để dễ tìm lại sau này...">${esc(item.note)}</textarea>
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="fbeSaveBtn">Cập nhật</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#fbeSaveBtn').onclick = async () => {
          const patch = {
            title: body.querySelector('#fbeTitle').value.trim(),
            collection: body.querySelector('#fbeCol').value.trim(),
            author: body.querySelector('#fbeAuthor').value.trim(),
            tags: body.querySelector('#fbeTags').value.trim(),
            is_saved: body.querySelector('#fbeSaved').checked,
            is_shared: body.querySelector('#fbeShared').checked,
            pinned: body.querySelector('#fbePinned').checked,
            note: body.querySelector('#fbeNote').value.trim(),
          };
          try {
            await api.fbPersonalUpdate(item.id, patch);
            toast('Đã cập nhật bài viết', 'success');
            close();
            await loadPosts(true);
          } catch (e) {
            toast(`Lỗi cập nhật: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openBulkClassifyModal() {
    const ids = [...selectedIds];
    if (!ids.length) return;
    openModal({
      title: `Phân loại hàng loạt (${ids.length} bài viết)`,
      bodyHtml: `
        <div class="hb-field">
          <label>Đặt Bộ sưu tập mới (bỏ trống nếu giữ nguyên)</label>
          <input class="hb-input" id="fbBulkCol" placeholder="Ví dụ: Học AI, Tài liệu Marketing...">
        </div>
        <div class="hb-field">
          <label>Thêm Tags (cách nhau bằng dấu phẩy)</label>
          <input class="hb-input" id="fbBulkTags" placeholder="quan-trong, doc-sau">
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="fbBulkSave">Áp dụng</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#fbBulkSave').onclick = async () => {
          const col = body.querySelector('#fbBulkCol').value.trim();
          const tagsRaw = body.querySelector('#fbBulkTags').value.trim();
          const payload = { ids };
          if (col) payload.collection = col;
          if (tagsRaw) payload.add_tags = tagsRaw.split(/[,;]+/).map((s) => s.trim()).filter(Boolean);
          try {
            const r = await api.fbPersonalBulkUpdate(payload);
            toast(`Đã cập nhật ${r.updated} bài viết`, 'success');
            close();
            selectedIds.clear();
            await loadPosts(true);
          } catch (e) {
            toast(`Lỗi cập nhật hàng loạt: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function renderListTab(stage) {
    const { facets, items, total } = data;
    const pageNum = Math.floor(filters.offset / filters.limit) + 1;
    const totalPages = Math.max(1, Math.ceil(total / filters.limit));

    stage.innerHTML = `
      <!-- Filter Bar -->
      <div class="hb-card" style="margin-bottom:16px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px">
          <div style="flex:1;min-width:220px;position:relative">
            <input class="hb-input" id="fbSearch" value="${esc(filters.q)}" placeholder="Tìm theo tiêu đề, nội dung, tác giả, ghi chú, link (FTS5)...">
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap" id="fbKindPills">
            ${[
              ['all', `Tất cả (${data.stats.total})`],
              ['saved', `Đã lưu (${data.stats.saved})`],
              ['shared', `Đã share (${data.stats.shared})`],
              ['both', `Cả hai (${data.stats.both})`],
            ]
              .map(
                ([k, lbl]) => `
                <button type="button" class="hb-btn sm ${filters.kind === k ? 'primary' : ''}" data-kind="${k}">${esc(lbl)}</button>
              `
              )
              .join('')}
            <button type="button" class="hb-btn sm ${filters.has_github === '1' ? 'primary' : ''}" id="fbGhToggle">
              ${icon('gitCommit', 13)}<span>Có GitHub (${data.stats.with_github || 0})</span>
            </button>
            <button type="button" class="hb-btn sm ${filters.pinned === '1' ? 'primary' : ''}" id="fbPinnedToggle">
              ${icon('star', 13)}<span>Đã ghim (${data.stats.pinned})</span>
            </button>
          </div>
        </div>

        <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(145px, 1fr));gap:8px;align-items:end">
          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Chủ đề (AI phân loại)</label>
            <select class="hb-select" id="fbTopicFilter">
              <option value="">Tất cả chủ đề</option>
              ${(facets.topics || [])
                .map((t) => `<option value="${esc(t.name)}" ${filters.topic === t.name ? 'selected' : ''}>${esc(t.name)} (${t.count})</option>`)
                .join('')}
            </select>
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Bộ sưu tập</label>
            <select class="hb-select" id="fbColFilter">
              <option value="">Tất cả bộ sưu tập</option>
              <option value="__none__" ${filters.collection === '__none__' ? 'selected' : ''}>(Chưa phân loại)</option>
              ${(facets.collections || [])
                .map((c) => `<option value="${esc(c.name)}" ${filters.collection === c.name ? 'selected' : ''}>${esc(c.name)} (${c.count})</option>`)
                .join('')}
            </select>
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Tác giả / Nguồn</label>
            <select class="hb-select" id="fbAuthorFilter">
              <option value="">Tất cả nguồn</option>
              ${(facets.authors || [])
                .map((a) => `<option value="${esc(a.name)}" ${filters.author === a.name ? 'selected' : ''}>${esc(a.name)} (${a.count})</option>`)
                .join('')}
            </select>
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Tên miền (Domain)</label>
            <select class="hb-select" id="fbDomainFilter">
              <option value="">Tất cả domain</option>
              ${(facets.domains || [])
                .map((d) => `<option value="${esc(d.name)}" ${filters.domain === d.name ? 'selected' : ''}>${esc(d.name)} (${d.count})</option>`)
                .join('')}
            </select>
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Nguồn nhập</label>
            <select class="hb-select" id="fbSourceFilter">
              <option value="all" ${filters.source === 'all' ? 'selected' : ''}>Tất cả</option>
              <option value="export" ${filters.source === 'export' ? 'selected' : ''}>Facebook Export</option>
              <option value="extension" ${filters.source === 'extension' ? 'selected' : ''}>Chrome Extension</option>
              <option value="manual" ${filters.source === 'manual' ? 'selected' : ''}>Thêm thủ công</option>
            </select>
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Từ ngày</label>
            <input type="date" class="hb-input" id="fbDateFrom" value="${esc(filters.date_from)}">
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Đến ngày</label>
            <input type="date" class="hb-input" id="fbDateTo" value="${esc(filters.date_to)}">
          </div>

          <div class="hb-field" style="margin:0">
            <label style="font-size:11.5px">Sắp xếp</label>
            <select class="hb-select" id="fbSort">
              <option value="newest" ${filters.sort === 'newest' ? 'selected' : ''}>Mới nhất trước</option>
              <option value="oldest" ${filters.sort === 'oldest' ? 'selected' : ''}>Cũ nhất trước</option>
              <option value="title" ${filters.sort === 'title' ? 'selected' : ''}>Theo tiêu đề A–Z</option>
            </select>
          </div>
        </div>

        ${
          (facets.tags || []).length
            ? `<div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
                <span style="font-size:11.5px;color:var(--text-muted)">Tags:</span>
                ${facets.tags
                  .slice(0, 18)
                  .map(
                    (t) => `
                    <button type="button" class="hb-pill ${filters.tag === t.name ? 'accent' : ''}" data-tag="${esc(t.name)}" style="cursor:pointer">
                      #${esc(t.name)} (${t.count})
                    </button>
                  `
                  )
                  .join('')}
              </div>`
            : ''
        }

        ${
          hasActiveFilters() || selectedIds.size
            ? `<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-top:10px;padding-top:10px;border-top:1px solid var(--border)">
                <div style="font-size:12.5px;color:var(--text-secondary)">
                  Đang khớp <b>${total}</b> bài viết${selectedIds.size ? ` · Đã chọn <b>${selectedIds.size}</b> bài` : ''}
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  ${
                    selectedIds.size
                      ? `<button type="button" class="hb-btn sm" id="fbBulkBtn">${icon('edit', 13)}<span>Phân loại (${selectedIds.size})</span></button>
                         <button type="button" class="hb-btn sm danger" id="fbBulkDelBtn">${icon('trash', 13)}<span>Xoá (${selectedIds.size})</span></button>`
                      : ''
                  }
                  ${hasActiveFilters() ? `<button type="button" class="hb-btn sm ghost" id="fbResetFilters">Xoá bộ lọc</button>` : ''}
                </div>
              </div>`
            : ''
        }
      </div>

      <!-- Results -->
      ${
        loading && !items.length
          ? `<div class="hb-card" style="text-align:center;padding:40px;color:var(--text-muted)">Đang tải dữ liệu...</div>`
          : !items.length
          ? `<div class="hb-card" style="text-align:center;padding:42px 20px">
              <div style="font-size:15px;font-weight:600;margin-bottom:6px">${
                data.stats.total === 0 ? 'Chưa có bài viết Facebook nào trong kho' : 'Không có bài viết nào khớp bộ lọc hiện tại'
              }</div>
              <p style="font-size:13px;color:var(--text-muted);max-width:520px;margin:0 auto 16px">
                ${
                  data.stats.total === 0
                    ? 'Hãy import file ZIP/JSON từ Facebook "Tải thông tin của bạn" để lấy toàn bộ lịch sử bài đã lưu & đã share, hoặc cài Chrome Extension để đồng bộ nhanh ngay từ tab Facebook.'
                    : 'Thử bỏ bớt điều kiện lọc hoặc đổi từ khoá tìm kiếm.'
                }
              </p>
              <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
                ${
                  data.stats.total === 0
                    ? `<button type="button" class="hb-btn primary" id="emptyGoImport">${icon('upload', 14)}<span>Import Facebook Export (ZIP/JSON)</span></button>
                       <button type="button" class="hb-btn" id="emptyGoExt">${icon('plug', 14)}<span>Cài Chrome Extension</span></button>`
                    : `<button type="button" class="hb-btn" id="emptyReset">Xoá bộ lọc</button>`
                }
              </div>
            </div>`
          : `<div style="display:flex;flex-direction:column;gap:10px" id="fbPostList">
              ${items
                .map((it) => {
                  const checked = selectedIds.has(it.id) ? 'checked' : '';
                  const imgSrc = it.display_image || it.image_url || '';
                  const ghList = Array.isArray(it.github_links) ? it.github_links : [];
                  const summaryTxt = it.summary || ((it.content || '').length > 260 ? it.content.slice(0, 260) + '…' : it.content);
                  return `
                    <div class="hb-card" style="padding:14px 16px;${it.pinned ? 'border-color:rgba(245,158,11,0.45)' : ''}">
                      <div style="display:flex;align-items:flex-start;gap:14px">
                        <input type="checkbox" data-sel="${esc(it.id)}" ${checked} style="margin-top:4px;cursor:pointer">

                        ${
                          imgSrc
                            ? `<a href="${esc(it.url || imgSrc)}" target="_blank" rel="noopener noreferrer" style="flex-shrink:0;display:block;width:132px;height:96px;border-radius:9px;overflow:hidden;border:1px solid var(--border);background:var(--bg-input)">
                                 <img src="${esc(imgSrc)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.parentElement.style.display='none'" style="width:100%;height:100%;object-fit:cover;display:block">
                               </a>`
                            : ''
                        }

                        <div style="flex:1;min-width:0">
                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;margin-bottom:6px">
                            ${it.is_saved ? `<span class="hb-pill blue">Đã lưu</span>` : ''}
                            ${it.is_shared ? `<span class="hb-pill purple">Đã share</span>` : ''}
                            ${it.topic ? `<span class="hb-pill accent">${esc(it.topic)}</span>` : ''}
                            ${it.collection ? `<span class="hb-pill teal">${esc(it.collection)}</span>` : ''}
                            ${ghList.length ? `<span class="hb-pill green">GitHub (${ghList.length})</span>` : ''}
                            ${it.domain ? `<span class="hb-pill">${esc(it.domain)}</span>` : ''}
                            <span style="font-size:11.5px;color:var(--text-dim);margin-left:auto">${fmtDate(it.timestamp)}</span>
                          </div>

                          <div style="font-size:14.5px;font-weight:600;line-height:1.4;margin-bottom:4px;word-break:break-word">
                            ${
                              it.url
                                ? `<a href="${esc(it.url)}" target="_blank" rel="noopener noreferrer" style="color:var(--text);text-decoration:none"><span data-i18n-content>${esc(it.title || it.url)}</span> <span style="color:var(--accent);font-size:12px">↗</span></a>`
                                : `<span data-i18n-content>${esc(it.title || '(Không tiêu đề)')}</span>`
                            }
                          </div>

                          ${
                            it.author
                              ? `<div style="font-size:12px;color:var(--text-muted);margin-bottom:6px"><span>Nguồn:</span> <b data-i18n-skip>${esc(it.author)}</b></div>`
                              : ''
                          }

                          ${
                            summaryTxt
                              ? `<div data-i18n-content style="font-size:13px;color:var(--text-secondary);line-height:1.55;white-space:pre-line;word-break:break-word">${esc(summaryTxt)}</div>`
                              : ''
                          }

                          ${
                            it.tool_purpose
                              ? `<div style="margin-top:8px;padding:8px 11px;border-radius:8px;background:var(--blue-soft);border-left:3px solid var(--blue);font-size:12.5px;color:var(--text);line-height:1.5">
                                  <b style="color:var(--blue)">Công dụng chính:</b> <span data-i18n-content>${esc(it.tool_purpose)}</span>
                                </div>`
                              : ''
                          }

                          ${
                            ghList.length
                              ? `<div style="margin-top:8px;display:flex;flex-direction:column;gap:6px">
                                  ${ghList
                                    .map(
                                      (g) => `
                                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;padding:7px 10px;border-radius:8px;background:var(--bg-input);border:1px solid rgba(52,211,153,0.35);flex-wrap:wrap">
                                        <div style="min-width:0;flex:1">
                                          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
                                            <a href="${esc(g.url)}" target="_blank" rel="noopener noreferrer" data-i18n-skip style="font-family:var(--font-mono);font-size:12.5px;font-weight:600;color:var(--green);text-decoration:none">${esc(g.repo)} ↗</a>
                                            ${g.stars ? `<span class="hb-pill amber" data-i18n-skip style="font-size:11px">⭐ ${Number(g.stars).toLocaleString('vi-VN')}</span>` : ''}
                                            ${g.language ? `<span class="hb-pill" data-i18n-skip style="font-size:11px">${esc(g.language)}</span>` : ''}
                                          </div>
                                          ${g.description ? `<div data-i18n-content style="font-size:12px;color:var(--text-secondary);margin-top:2px">${esc(g.description)}</div>` : ''}
                                        </div>
                                        <button type="button" class="hb-btn sm" data-copy-url="${esc(g.url)}" title="Sao chép link GitHub">${icon('copy', 12)}<span>Sao chép Repo</span></button>
                                      </div>
                                    `
                                    )
                                    .join('')}
                                </div>`
                              : ''
                          }

                          ${
                            it.note
                              ? `<div style="margin-top:8px;padding:7px 10px;border-radius:7px;background:var(--bg-input);border-left:3px solid var(--accent);font-size:12.5px;color:var(--text-secondary)">
                                  <b>Ghi chú:</b> <span data-i18n-content>${esc(it.note)}</span>
                                </div>`
                              : ''
                          }

                          <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap;margin-top:10px">
                            <div style="display:flex;gap:5px;flex-wrap:wrap;align-items:center">
                              ${(it.tags || [])
                                .map((t) => `<span class="hb-tag blue" data-tag="${esc(t)}" style="cursor:pointer">#${esc(t)}</span>`)
                                .join('')}
                              <span style="font-size:11px;color:var(--text-dim)">${
                                it.source === 'extension' ? '· Chrome Extension' : it.source === 'manual' ? '· Thủ công' : '· FB Export'
                              }</span>
                            </div>

                            <div style="display:flex;gap:4px">
                              <button type="button" class="hb-btn sm" data-to-fanpage="${esc(it.id)}" title="Chuyển thành bài nháp Fanpage (viết lại + gắn bình luận Affiliate)">
                                ${icon('share', 12)}<span>Tạo bài Fanpage</span>
                              </button>
                              <button type="button" class="hb-btn sm ghost" data-analyze-one="${esc(it.id)}" title="Phân tích AI + quét GitHub / mô tả YouTube">
                                ${icon('sparkles', 13)}
                              </button>
                              <button type="button" class="hb-btn sm ghost" data-pin="${esc(it.id)}" title="${it.pinned ? 'Bỏ ghim' : 'Ghim bài viết'}" style="${it.pinned ? 'color:var(--amber)' : ''}">
                                ${icon('star', 13)}
                              </button>
                              <button type="button" class="hb-btn sm ghost" data-edit="${esc(it.id)}" title="Sửa bộ sưu tập / tags / ghi chú">
                                ${icon('edit', 13)}
                              </button>
                              ${
                                it.url
                                  ? `<button type="button" class="hb-btn sm ghost" data-copy-url="${esc(it.url)}" title="Sao chép link">${icon('copy', 13)}</button>`
                                  : ''
                              }
                              <button type="button" class="hb-btn sm ghost" data-del="${esc(it.id)}" title="Xoá bài này" style="color:var(--red)">
                                ${icon('trash', 13)}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>

            <!-- Pagination -->
            <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;flex-wrap:wrap;gap:8px">
              <div style="font-size:12.5px;color:var(--text-muted)">
                Hiển thị ${filters.offset + 1}–${Math.min(filters.offset + items.length, total)} / ${total} bài · Trang ${pageNum}/${totalPages}
              </div>
              <div style="display:flex;gap:6px">
                <button type="button" class="hb-btn sm" id="fbPrevPage" ${filters.offset <= 0 ? 'disabled' : ''}>← Trang trước</button>
                <button type="button" class="hb-btn sm" id="fbNextPage" ${filters.offset + filters.limit >= total ? 'disabled' : ''}>Trang sau →</button>
              </div>
            </div>`
      }
    `;

    // Bind filter controls
    const searchEl = stage.querySelector('#fbSearch');
    if (searchEl) {
      searchEl.oninput = (e) => {
        filters.q = e.target.value;
        filters.offset = 0;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => loadPosts(true), 240);
      };
    }

    stage.querySelectorAll('[data-kind]').forEach((b) => {
      b.onclick = () => {
        filters.kind = b.dataset.kind;
        filters.offset = 0;
        loadPosts(true);
      };
    });

    const ghToggle = stage.querySelector('#fbGhToggle');
    if (ghToggle) {
      ghToggle.onclick = () => {
        filters.has_github = filters.has_github === '1' ? '' : '1';
        filters.offset = 0;
        loadPosts(true);
      };
    }

    const pinToggle = stage.querySelector('#fbPinnedToggle');
    if (pinToggle) {
      pinToggle.onclick = () => {
        filters.pinned = filters.pinned === '1' ? '' : '1';
        filters.offset = 0;
        loadPosts(true);
      };
    }

    const bindSelect = (selId, key) => {
      const el = stage.querySelector(selId);
      if (el) {
        el.onchange = (e) => {
          filters[key] = e.target.value;
          filters.offset = 0;
          loadPosts(true);
        };
      }
    };
    bindSelect('#fbTopicFilter', 'topic');
    bindSelect('#fbColFilter', 'collection');
    bindSelect('#fbAuthorFilter', 'author');
    bindSelect('#fbDomainFilter', 'domain');
    bindSelect('#fbSourceFilter', 'source');
    bindSelect('#fbDateFrom', 'date_from');
    bindSelect('#fbDateTo', 'date_to');
    bindSelect('#fbSort', 'sort');

    stage.querySelectorAll('[data-tag]').forEach((b) => {
      b.onclick = () => {
        filters.tag = filters.tag === b.dataset.tag ? '' : b.dataset.tag;
        filters.offset = 0;
        loadPosts(true);
      };
    });

    const resetAll = () => {
      Object.assign(filters, {
        q: '', kind: 'all', collection: '', topic: '', has_github: '', author: '', domain: '',
        tag: '', source: 'all', pinned: '', date_from: '', date_to: '', offset: 0,
      });
      loadPosts();
    };
    const rBtn = stage.querySelector('#fbResetFilters') || stage.querySelector('#emptyReset');
    if (rBtn) rBtn.onclick = resetAll;

    const eImp = stage.querySelector('#emptyGoImport');
    if (eImp) eImp.onclick = () => { tab = 'import'; loadMeta().then(draw); };
    const eExt = stage.querySelector('#emptyGoExt');
    if (eExt) eExt.onclick = () => { tab = 'extension'; loadSyncConfig().then(draw); };

    // Row actions
    stage.querySelectorAll('[data-sel]').forEach((cb) => {
      cb.onchange = () => {
        if (cb.checked) selectedIds.add(cb.dataset.sel);
        else selectedIds.delete(cb.dataset.sel);
        draw();
      };
    });

    const bulkBtn = stage.querySelector('#fbBulkBtn');
    if (bulkBtn) bulkBtn.onclick = openBulkClassifyModal;

    const bulkDelBtn = stage.querySelector('#fbBulkDelBtn');
    if (bulkDelBtn) {
      bulkDelBtn.onclick = async () => {
        if (!confirm(`Xoá ${selectedIds.size} bài viết đã chọn?`)) return;
        try {
          const r = await api.fbPersonalDelete({ ids: [...selectedIds] });
          toast(`Đã xoá ${r.deleted} bài viết`, 'success');
          selectedIds.clear();
          await loadPosts(true);
        } catch (e) {
          toast(`Lỗi xoá: ${e.message}`, 'error');
        }
      };
    }

    stage.querySelectorAll('[data-to-fanpage]').forEach((b) => {
      b.onclick = () => {
        const it = items.find((x) => x.id === b.dataset.toFanpage);
        if (!it) return;
        const ghUrls = (it.github_links || []).map((g) => g.url).filter(Boolean);
        const linkHint = ghUrls.join('\n') || it.url || '';
        const draftBody = [
          it.title,
          it.summary || it.content,
          it.tool_purpose ? `Công dụng chính: ${it.tool_purpose}` : '',
        ]
          .filter(Boolean)
          .join('\n\n');
        store.fanpageDraft = {
          text: draftBody,
          linkHint,
          title: it.title || '',
        };
        navigate('fanpage');
      };
    });

    stage.querySelectorAll('[data-analyze-one]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        toast('Đang phân tích chủ đề, quét GitHub & mô tả YouTube...', 'info');
        try {
          const r = await api.fbPersonalAnalyzeOne(b.dataset.analyzeOne);
          const ghN = (r.item?.github_links || []).length;
          toast(`Phân tích xong: ${r.item?.topic || 'OK'}${ghN ? ` · Tìm thấy ${ghN} repo GitHub!` : ''}`, 'success');
          await loadPosts(true);
        } catch (e) {
          toast(`Lỗi phân tích: ${e.message}`, 'error');
          b.disabled = false;
        }
      };
    });

    stage.querySelectorAll('[data-pin]').forEach((b) => {
      b.onclick = async () => {
        const it = items.find((x) => x.id === b.dataset.pin);
        if (!it) return;
        try {
          await api.fbPersonalUpdate(it.id, { pinned: !it.pinned });
          await loadPosts(true);
        } catch (e) {
          toast(`Lỗi ghim bài: ${e.message}`, 'error');
        }
      };
    });

    stage.querySelectorAll('[data-edit]').forEach((b) => {
      b.onclick = () => {
        const it = items.find((x) => x.id === b.dataset.edit);
        if (it) openEditModal(it);
      };
    });

    stage.querySelectorAll('[data-copy-url]').forEach((b) => {
      b.onclick = () => copyText(b.dataset.copyUrl, 'link bài viết');
    });

    stage.querySelectorAll('[data-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Xoá bài viết này khỏi kho lọc?')) return;
        try {
          await api.fbPersonalDelete({ ids: [b.dataset.del] });
          toast('Đã xoá bài viết', 'success');
          await loadPosts(true);
        } catch (e) {
          toast(`Lỗi xoá: ${e.message}`, 'error');
        }
      };
    });

    const prevBtn = stage.querySelector('#fbPrevPage');
    if (prevBtn) {
      prevBtn.onclick = () => {
        filters.offset = Math.max(0, filters.offset - filters.limit);
        loadPosts();
      };
    }
    const nextBtn = stage.querySelector('#fbNextPage');
    if (nextBtn) {
      nextBtn.onclick = () => {
        filters.offset += filters.limit;
        loadPosts();
      };
    }
  }

  function renderImportTab(stage) {
    const hist = metaStats.history || [];
    stage.innerHTML = `
      <div class="hb-grid-2" style="margin-bottom:18px">
        <div class="hb-card">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Tải lên file Facebook Export (ZIP hoặc JSON)</h3>
              <p class="hb-card-desc">Tự động sửa lỗi font tiếng Việt của Facebook, tách riêng bài <b>Đã lưu</b> (kèm Bộ sưu tập) và bài <b>Đã share</b>, khử trùng lặp thông minh.</p>
            </div>
            <span class="hb-pill green">An toàn 100%</span>
          </div>

          <div id="fbDropZone" style="margin-top:12px;border:1.5px dashed var(--border-strong, var(--border));border-radius:10px;padding:24px 16px;text-align:center;cursor:pointer;background:var(--bg-input)">
            <div style="margin-bottom:6px;color:var(--accent)">${icon('upload', 24)}</div>
            <div style="font-weight:600;font-size:13.5px">Chọn hoặc kéo thả file .ZIP / .JSON vào đây</div>
            <div style="font-size:12px;color:var(--text-muted);margin-top:4px">Hỗ trợ trực tiếp file ZIP tải từ Facebook (tự bỏ qua ảnh/video nặng, chỉ đọc file JSON) hoặc từng file <code>saved_items_and_collections.json</code>, <code>your_posts_*.json</code>.</div>
            <input type="file" id="fbFileInput" accept=".zip,.json" style="display:none">
          </div>

          <div style="margin-top:12px;display:flex;flex-direction:column;gap:8px">
            <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
              <input type="checkbox" id="fbOnlyShared" checked>
              <span>Khi đọc file bài viết (<code>your_posts_*.json</code>), <b>chỉ lọc bài đã chia sẻ</b> (bỏ qua status thường không share link/bài khác)</span>
            </label>
            <div class="hb-field" style="margin:0">
              <label style="font-size:12px">Kiểu dữ liệu mặc định (khi file JSON đặt tên tuỳ ý)</label>
              <select class="hb-select" id="fbDefaultKind">
                <option value="auto" selected>Tự động nhận diện (Khuyên dùng)</option>
                <option value="saved">Coi toàn bộ là Bài đã lưu (Saved)</option>
                <option value="shared">Coi toàn bộ là Bài đã chia sẻ (Shared)</option>
              </select>
            </div>
          </div>

          <div id="fbImportStatus" style="margin-top:12px;font-size:12.5px;color:var(--text-secondary)"></div>
        </div>

        <div class="hb-card">
          <div class="hb-card-head">
            <h3 class="hb-card-title">Cách tải dữ liệu chính chủ từ Facebook (2 phút)</h3>
            <a class="hb-btn sm" href="https://accountscenter.facebook.com/info_and_permissions/dyi" target="_blank" rel="noopener">Mở Meta DYI ↗</a>
          </div>
          <ol style="margin:8px 0 0;padding-left:18px;color:var(--text-secondary);font-size:13px;line-height:1.75">
            <li>Mở <a href="https://accountscenter.facebook.com/" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">Trung tâm tài khoản Meta ↗</a> → <a href="https://accountscenter.facebook.com/info_and_permissions" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">Thông tin và quyền của bạn ↗</a> → <a href="https://accountscenter.facebook.com/info_and_permissions/dyi" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">Tải thông tin của bạn xuống ↗</a>.</li>
            <li>Chọn tài khoản Facebook cá nhân → chọn <b>Các loại thông tin cụ thể</b>.</li>
            <li>Tick chọn 2 mục:
              <ul style="margin:4px 0;padding-left:18px">
                <li><a href="https://www.facebook.com/saved/" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">Mục đã lưu và bộ sưu tập ↗</a> (<i>Saved items and collections</i>)</li>
                <li><a href="https://www.facebook.com/me/allactivity" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">Bài viết ↗</a> (<i>Posts</i> — để lọc các bài bạn đã chia sẻ)</li>
              </ul>
            </li>
            <li>Ở mục <b>Định dạng (Format)</b>, nhớ đổi từ HTML sang <b>JSON</b> (chất lượng phương tiện chọn <i>Thấp</i> cho nhẹ file).</li>
            <li>Tải file <code>.zip</code> về máy rồi thả thẳng vào khung bên trái — FuxRead-M sẽ tự động giải nén riêng phần JSON và lập chỉ mục FTS5.</li>
          </ol>
        </div>
      </div>

      ${
        hist.length
          ? `<div class="hb-sec-head"><h2 class="hb-sec-title">Lịch sử Import &amp; Đồng bộ gần đây</h2></div>
             <div class="hb-table-wrap">
               <table class="hb-table">
                 <thead><tr><th>Thời gian</th><th>Nguồn</th><th>Chi tiết</th><th>Thêm mới</th><th>Cập nhật</th><th>Bỏ qua/Trùng</th></tr></thead>
                 <tbody>
                   ${hist
                     .map(
                       (h) => `
                       <tr>
                         <td style="font-size:12px;color:var(--text-muted)">${fmtDateTime(h.at)}</td>
                         <td><span class="hb-pill ${h.source === 'extension' ? 'purple' : h.source === 'export' ? 'blue' : ''}">${esc(h.source)}</span></td>
                         <td style="font-size:12.5px">${esc(h.detail || '—')}</td>
                         <td style="color:var(--green);font-weight:600">+${h.added}</td>
                         <td>${h.updated}</td>
                         <td style="color:var(--text-dim)">${h.skipped}</td>
                       </tr>
                     `
                     )
                     .join('')}
                 </tbody>
               </table>
             </div>`
          : ''
      }
    `;

    const dz = stage.querySelector('#fbDropZone');
    const fi = stage.querySelector('#fbFileInput');
    const stEl = stage.querySelector('#fbImportStatus');

    const handleFile = async (file) => {
      if (!file) return;
      stEl.innerHTML = `Đang đọc &amp; phân tích <b>${esc(file.name)}</b> (${(file.size / 1024 / 1024).toFixed(2)} MB)...`;
      const fd = new FormData();
      fd.append('file', file);
      fd.append('only_shared', stage.querySelector('#fbOnlyShared').checked ? '1' : '0');
      fd.append('default_kind', stage.querySelector('#fbDefaultKind').value);
      try {
        const res = await api.fbPersonalImport(fd);
        stEl.innerHTML = `
          <div style="padding:10px 12px;border-radius:8px;background:var(--green-soft);color:var(--green)">
            <b>Import thành công!</b> Đọc ${res.files_parsed.length} file JSON · Tìm thấy <b>${res.parsed_total}</b> bài (${res.saved_count} đã lưu, ${res.shared_count} đã share).<br>
            Thêm mới: <b>+${res.added}</b> · Cập nhật: <b>${res.updated}</b> · Trùng bỏ qua: <b>${res.skipped}</b>.
          </div>
        `;
        toast(`Đã import +${res.added} bài viết mới!`, 'success');
        await Promise.all([loadPosts(true), loadMeta()]);
      } catch (e) {
        stEl.innerHTML = `<div style="padding:10px 12px;border-radius:8px;background:var(--red-soft);color:var(--red)">Lỗi import: ${esc(e.message)}</div>`;
        toast(`Import thất bại: ${e.message}`, 'error');
      }
    };

    dz.onclick = () => fi.click();
    fi.onchange = (e) => handleFile(e.target.files?.[0]);
    dz.ondragover = (e) => { e.preventDefault(); dz.style.borderColor = 'var(--accent)'; };
    dz.ondragleave = () => { dz.style.borderColor = ''; };
    dz.ondrop = (e) => {
      e.preventDefault();
      dz.style.borderColor = '';
      handleFile(e.dataTransfer?.files?.[0]);
    };
  }

  function renderExtensionTab(stage) {
    const serverUrl = location.origin;
    const token = syncConfig?.sync_token || '';
    const extDir = syncConfig?.extension_dir || 'tools\\fb-personal-extension';

    stage.innerHTML = `
      <div class="hb-card" style="margin-bottom:16px;border-color:rgba(99,132,255,0.35);background:var(--blue-soft)">
        <div style="font-weight:600;margin-bottom:4px">⚡ Tự động đồng bộ Real-time ngay khi bạn bấm Share / Lưu trên Facebook</div>
        <div style="font-size:12.5px;color:var(--text-secondary)">
          Tiện ích <b>FuxRead-M FB Sync v1.1</b> lắng nghe thụ động ngay lúc bạn bấm <b>Chia sẻ ngay (Share)</b> hoặc <b>Lưu bài viết (Save)</b> trên tab Facebook đang mở và tự đẩy tức thì về FuxRead-M (màn hình này tự cập nhật Live không cần F5). <b>Không</b> chạm mật khẩu, <b>không</b> đọc cookie <code>c_user/xs</code>, an toàn tuyệt đối cho nick chính.
        </div>
      </div>

      <div class="hb-grid-2" style="margin-bottom:18px">
        <div class="hb-card">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Thông tin kết nối cho Extension</h3>
              <p class="hb-card-desc">Dán 2 giá trị này vào popup của tiện ích Chrome để xác thực an toàn.</p>
            </div>
            <span class="hb-pill purple">X-FB-Sync-Token</span>
          </div>

          <div class="hb-field" style="margin-top:10px">
            <label>Server URL</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" value="${esc(serverUrl)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="copySrvBtn">${icon('copy', 13)}<span>Sao chép</span></button>
            </div>
          </div>

          <div class="hb-field">
            <label>Sync Token (bí mật riêng của máy bạn)</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" type="${showToken ? 'text' : 'password'}" value="${esc(token)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="toggleTokBtn">${showToken ? 'Ẩn' : 'Hiện'}</button>
              <button type="button" class="hb-btn sm primary" id="copyTokBtn">${icon('copy', 13)}<span>Copy</span></button>
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:10px;gap:8px;flex-wrap:wrap">
            <span style="font-size:12px;color:var(--text-muted)">Lần đồng bộ gần nhất: <b>${fmtDateTime(metaStats.last_sync_at)}</b></span>
            <button type="button" class="hb-btn sm danger" id="rotateTokBtn">${icon('refresh', 13)}<span>Tạo token mới</span></button>
          </div>
        </div>

        <div class="hb-card">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Cài đặt Chrome / Edge Extension (1 phút)</h3>
              <p class="hb-card-desc">Mã nguồn tiện ích đã có sẵn ngay trong thư mục dự án.</p>
            </div>
            <a class="hb-btn sm primary" href="/fb-personal/extension.zip">${icon('download', 13)}<span>Tải file .ZIP</span></a>
          </div>

          <div class="hb-field" style="margin-top:10px">
            <label>Đường dẫn thư mục trên máy bạn (Load unpacked trực tiếp)</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" value="${esc(extDir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="copyDirBtn">${icon('copy', 13)}<span>Copy</span></button>
            </div>
          </div>

          <ol style="margin:8px 0 0;padding-left:18px;color:var(--text-secondary);font-size:13px;line-height:1.7">
            <li>Mở <code>chrome://extensions</code> (hoặc <code>edge://extensions</code>) trên trình duyệt.</li>
            <li>Bật <b>Chế độ cho nhà phát triển (Developer mode)</b> ở góc phải trên.</li>
            <li>Bấm <b>Tải tiện ích đã giải nén (Load unpacked)</b> → chọn đúng thư mục ở trên.</li>
            <li>Bấm biểu tượng tiện ích <b>FuxRead-M FB Sync</b> → dán <b>Server URL</b> + <b>Sync Token</b> → bấm <b>Lưu &amp; Kiểm tra</b>.</li>
            <li>Mở <a href="https://www.facebook.com/saved/" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">facebook.com/saved ↗</a> (bài đã lưu) hoặc <a href="https://www.facebook.com/me" target="_blank" rel="noopener" style="color:var(--accent);font-weight:600;text-decoration:underline">trang cá nhân Facebook ↗</a> (bài đã share) → bấm <b>Quét &amp; Đồng bộ ngay</b>.</li>
          </ol>
        </div>
      </div>
    `;

    stage.querySelector('#copySrvBtn').onclick = () => copyText(serverUrl, 'Server URL');
    stage.querySelector('#copyTokBtn').onclick = () => copyText(token, 'Sync Token');
    stage.querySelector('#copyDirBtn').onclick = () => copyText(extDir, 'đường dẫn Extension');
    stage.querySelector('#toggleTokBtn').onclick = () => { showToken = !showToken; draw(); };
    stage.querySelector('#rotateTokBtn').onclick = async () => {
      if (!confirm('Tạo Sync Token mới? Extension đang dùng token cũ sẽ cần dán lại token mới.')) return;
      try {
        const r = await api.fbPersonalRotateToken();
        if (syncConfig) syncConfig.sync_token = r.sync_token;
        toast('Đã tạo Sync Token mới!', 'success');
        draw();
      } catch (e) {
        toast(`Lỗi tạo token: ${e.message}`, 'error');
      }
    };
  }

  function draw() {
    const active = document.activeElement;
    const keepSearchFocus = active && active.id === 'fbSearch';
    const selStart = keepSearchFocus ? active.selectionStart : null;
    const selEnd = keepSearchFocus ? active.selectionEnd : null;

    const st = data.stats || { total: 0, saved: 0, shared: 0, both: 0, pinned: 0 };

    root.innerHTML = `
      <div class="hb-page-head" style="margin-bottom:14px">
        <div>
          <h1 class="hb-page-title">Facebook Cá Nhân — Bài đã lưu &amp; Đã share</h1>
          <p class="hb-page-sub">Lọc nhanh, tìm kiếm toàn văn (FTS5), phân loại bộ sưu tập &amp; ghi chú cho toàn bộ bài viết bạn đã lưu và đã chia sẻ trên tài khoản Facebook cá nhân.</p>
        </div>
        <div class="hb-page-actions">
          <span id="fbLiveBadge" class="hb-pill ${liveConnected ? 'green' : ''}" title="Tự động nhận bài mới từ Chrome Extension theo thời gian thực">${liveConnected ? '● Live Auto-Sync' : '○ Live'}</span>
          <button type="button" class="hb-btn primary" id="fbAnalyzeAllBtn" ${analyzingAll ? 'disabled' : ''}>${icon('sparkles', 14)}<span>${analyzingAll ? 'Đang phân tích...' : 'Phân tích AI & Quét GitHub'}</span></button>
          <button type="button" class="hb-btn" id="fbManualBtn">${icon('plus', 14)}<span>Thêm thủ công</span></button>
          <a class="hb-btn" href="${esc(buildExportUrl('csv'))}">${icon('download', 14)}<span>Xuất CSV</span></a>
          <a class="hb-btn" href="${esc(buildExportUrl('md'))}">${icon('download', 14)}<span>Xuất Markdown</span></a>
          <button type="button" class="hb-btn" id="fbRefreshBtn">${icon('refresh', 14)}<span>Làm mới</span></button>
        </div>
      </div>

      <!-- KPI Summary Strip -->
      <div class="hb-kpi-grid" style="margin-bottom:16px">
        <div class="hb-kpi-card">
          <div class="hb-kpi-label">Tổng bài trong kho</div>
          <div class="hb-kpi-num">${st.total}</div>
          <div class="hb-kpi-meta">Tìm kiếm tức thì FTS5</div>
        </div>
        <div class="hb-kpi-card">
          <div class="hb-kpi-label">Bài đã lưu (Saved)</div>
          <div class="hb-kpi-num" style="color:var(--blue)">${st.saved}</div>
          <div class="hb-kpi-meta">${(data.facets?.collections || []).length} bộ sưu tập</div>
        </div>
        <div class="hb-kpi-card">
          <div class="hb-kpi-label">Bài đã chia sẻ (Shared)</div>
          <div class="hb-kpi-num" style="color:var(--purple)">${st.shared}</div>
          <div class="hb-kpi-meta">${st.both} bài vừa lưu vừa share</div>
        </div>
        <div class="hb-kpi-card">
          <div class="hb-kpi-label">Bài có GitHub / Source</div>
          <div class="hb-kpi-num" style="color:var(--green)">${st.with_github || 0}</div>
          <div class="hb-kpi-meta">${(data.facets?.topics || []).length} chủ đề · ${st.pinned} đã ghim ★</div>
        </div>
      </div>

      <!-- Subtabs -->
      <div class="hb-subtabs" id="fbTabs">
        <button type="button" class="hb-subtab ${tab === 'list' ? 'active' : ''}" data-t="list">${icon('filter', 14)}<span>Danh sách &amp; Bộ lọc (${st.total})</span></button>
        <button type="button" class="hb-subtab ${tab === 'import' ? 'active' : ''}" data-t="import">${icon('upload', 14)}<span>Import Facebook Export (ZIP/JSON)</span></button>
        <button type="button" class="hb-subtab ${tab === 'extension' ? 'active' : ''}" data-t="extension">${icon('plug', 14)}<span>Chrome Extension (Đồng bộ nhanh)</span></button>
      </div>

      <div id="fbStage"></div>
    `;

    root.querySelector('#fbAnalyzeAllBtn').onclick = async () => {
      analyzingAll = true;
      draw();
      toast('Đang phân tích chủ đề, quét link GitHub & mô tả YouTube cho toàn bộ bài viết...', 'info');
      try {
        const r = await api.fbPersonalAnalyzeAll(false, 60);
        toast(`Đã phân tích ${r.analyzed} bài · Tìm thấy ${r.github_found} link GitHub!`, 'success');
        await loadPosts(true);
      } catch (e) {
        toast(`Lỗi phân tích: ${e.message}`, 'error');
      } finally {
        analyzingAll = false;
        draw();
      }
    };

    root.querySelector('#fbManualBtn').onclick = openManualModal;
    root.querySelector('#fbRefreshBtn').onclick = async () => {
      await Promise.all([loadPosts(true), loadMeta()]);
      toast('Đã làm mới kho Facebook cá nhân', 'success');
    };

    root.querySelectorAll('#fbTabs .hb-subtab').forEach((b) => {
      b.onclick = async () => {
        tab = b.dataset.t;
        if (tab === 'import') await loadMeta();
        if (tab === 'extension') await Promise.all([loadMeta(), loadSyncConfig()]);
        draw();
      };
    });

    const stage = root.querySelector('#fbStage');
    if (tab === 'list') renderListTab(stage);
    else if (tab === 'import') renderImportTab(stage);
    else renderExtensionTab(stage);

    if (keepSearchFocus) {
      const inp = root.querySelector('#fbSearch');
      if (inp) {
        inp.focus();
        if (selStart !== null && selEnd !== null) {
          try { inp.setSelectionRange(selStart, selEnd); } catch {}
        }
      }
    }
  }

  draw();
  loadPosts();
  loadMeta();
  connectLiveStream();
}
