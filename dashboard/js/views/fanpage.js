// Harbor View — Facebook Fanpage Studio + AI Content & Video Factory + Daily Auto-Pilot
import { api } from '../api.js?v=12';
import { icon } from '../icons.js?v=7';
import { store, esc, toast, openModal } from '../store.js';
import { renderFactoryTab, renderNewsRadarTab, renderAutopilotTab } from './fanpage_factory.js?v=3';

let _FP_CACHE_STATUS = null;
let _FP_CACHE_POSTS = [];
let _FP_CACHE_LINKS = [];
let _FP_CACHE_UPLOADS = [];
let _FP_SELECTED_PAGE = '';
let _FP_FACTORY_STATUS = null;
let _FP_FACTORY_JOBS = [];
let _FP_FACTORY_NEWS = [];
let _FP_AUTOPILOT_LOGS = [];
let _FP_POLL_TIMER = null;

function fmtNum(n) {
  const v = Number(n || 0);
  return Number.isNaN(v) ? '0' : v.toLocaleString('vi-VN');
}

function fmtDateTime(val) {
  if (!val) return '—';
  const d = typeof val === 'number' ? new Date(val * 1000) : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', year: 'numeric',
    hour: '2-digit', minute: '2-digit',
  });
}

export function renderFanpage(root) {
  let tab = store.fanpageDraft ? 'compose' : 'factory'; // factory | radar | autopilot | compose | posts | guide
  let status = _FP_CACHE_STATUS;
  let posts = _FP_CACHE_POSTS;
  let affLinks = _FP_CACHE_LINKS;
  let uploads = _FP_CACHE_UPLOADS;
  let factoryStatus = _FP_FACTORY_STATUS;
  let factoryJobs = _FP_FACTORY_JOBS;
  let factoryNews = _FP_FACTORY_NEWS;
  let autopilotLogs = _FP_AUTOPILOT_LOGS;

  const factoryFormState = {
    idea: '',
    format: 'reel_9x16',
    videoMode: 'ffmpeg_fast',
    voice: 'vi-VN-HoaiMyNeural',
    brandName: _FP_FACTORY_STATUS?.autopilot?.brand_name || 'FuxRead News',
    affId: '__auto__',
    autoPublish: false,
    submitting: false,
  };
  const radarState = {
    selectedNiches: _FP_FACTORY_STATUS?.autopilot?.niches?.length
      ? [..._FP_FACTORY_STATUS.autopilot.niches]
      : ['tech_ai', 'hot_trends'],
    keywords: _FP_FACTORY_STATUS?.autopilot?.keywords || '',
    filterQ: '',
    unusedOnly: false,
    pulling: false,
  };

  let selectedPageId = _FP_SELECTED_PAGE;
  let postType = 'text'; // text | photo | video | reel
  let composerText = '';
  let firstComment = '';
  let rewriteStyle = 'viral_sharing';
  let rewriting = false;
  let publishing = false;
  let loadingPosts = false;

  if (_FP_POLL_TIMER) {
    clearInterval(_FP_POLL_TIMER);
    _FP_POLL_TIMER = null;
  }

  // Nhận ý tưởng bàn giao 1 chạm từ tab "FB Đã lưu & Share"
  if (store.fanpageDraft) {
    composerText = store.fanpageDraft.text || '';
    if (store.fanpageDraft.linkHint) {
      firstComment = `👉 Link tài nguyên / công cụ chi tiết mình để ở đây nhé:\n${store.fanpageDraft.linkHint}`;
    }
    store.fanpageDraft = null;
    toast('Đã nạp ý tưởng từ FB Đã lưu & Share — bấm "Viết lại chuẩn tương tác" trước khi đăng nhé!', 'info');
  }

  const copyText = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  if (window.__fuxFanpageOauthListener) {
    window.removeEventListener('message', window.__fuxFanpageOauthListener);
  }
  window.__fuxFanpageOauthListener = async (ev) => {
    if (ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || msg.type !== 'fux_creator_oauth' || msg.slot !== 'facebook_pages') return;
    if (msg.ok) {
      toast('Đã đăng nhập Facebook Fanpage thành công!', 'success');
      await loadAll();
    } else {
      toast(`Đăng nhập Facebook thất bại: ${msg.error || 'Không rõ lỗi'}`, 'error');
    }
  };
  window.addEventListener('message', window.__fuxFanpageOauthListener);

  function openOauthPopup(url) {
    const w = 600, h = 700;
    const left = Math.max(0, (screen.width - w) / 2);
    const top = Math.max(0, (screen.height - h) / 2);
    const pop = window.open(url, 'fb_fanpage_oauth', `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (!pop) toast('Trình duyệt đang chặn popup. Hãy cho phép popup.', 'error');
  }

  async function loadStatus() {
    try {
      status = await api.creatorStatus();
      _FP_CACHE_STATUS = status;
      const pages = status?.facebook_pages?.pages || [];
      if (pages.length && !pages.some((p) => p.id === selectedPageId)) {
        selectedPageId = pages[0].id;
        _FP_SELECTED_PAGE = selectedPageId;
      }
    } catch (e) {
      toast(`Lỗi tải trạng thái Fanpage: ${e.message}`, 'error');
    }
  }

  async function loadPosts() {
    if (!status?.facebook_pages?.connected || !selectedPageId) return;
    loadingPosts = true;
    draw();
    try {
      const r = await api.fbPagePosts(selectedPageId, 20);
      posts = r.posts || [];
      _FP_CACHE_POSTS = posts;
    } catch (e) {
      toast(`Bài viết Fanpage: ${e.message}`, 'error');
    } finally {
      loadingPosts = false;
      draw();
    }
  }

  async function loadAffLinksAndUploads() {
    const [al, up] = await Promise.allSettled([api.affLinks('', 'all'), api.creatorUploads(50)]);
    if (al.status === 'fulfilled') {
      affLinks = al.value?.links || [];
      _FP_CACHE_LINKS = affLinks;
    }
    if (up.status === 'fulfilled') {
      uploads = (up.value?.uploads || []).filter((u) => u.platform === 'facebook');
      _FP_CACHE_UPLOADS = uploads;
    }
  }

  function syncPoll() {
    const hasActive = (factoryJobs || []).some((j) =>
      ['queued', 'scripting', 'tts', 'visuals', 'rendering', 'publishing'].includes(j.status)
    );
    if (hasActive && !_FP_POLL_TIMER) {
      _FP_POLL_TIMER = setInterval(async () => {
        if (!document.body.contains(root) || store.route !== 'fanpage') {
          clearInterval(_FP_POLL_TIMER);
          _FP_POLL_TIMER = null;
          return;
        }
        await refreshFactory(true);
      }, 3000);
    } else if (!hasActive && _FP_POLL_TIMER) {
      clearInterval(_FP_POLL_TIMER);
      _FP_POLL_TIMER = null;
    }
  }

  async function refreshFactoryStatusOnly() {
    try {
      const r = await api.factoryStatus();
      factoryStatus = r;
      _FP_FACTORY_STATUS = r;
      if (!factoryFormState.brandName && r?.autopilot?.brand_name) {
        factoryFormState.brandName = r.autopilot.brand_name;
      }
    } catch (_) {}
  }

  async function refreshFactory(silent = false) {
    const [stRes, jbRes] = await Promise.allSettled([api.factoryStatus(), api.factoryJobs(40)]);
    if (stRes.status === 'fulfilled') {
      factoryStatus = stRes.value;
      _FP_FACTORY_STATUS = factoryStatus;
    }
    if (jbRes.status === 'fulfilled') {
      factoryJobs = jbRes.value?.jobs || [];
      _FP_FACTORY_JOBS = factoryJobs;
    }
    syncPoll();
    if (!silent || tab === 'factory') draw();
  }

  async function loadNews() {
    try {
      const r = await api.factoryNews({
        q: radarState.filterQ || '',
        unused_only: radarState.unusedOnly ? 'true' : 'false',
        limit: 60,
      });
      factoryNews = r.items || [];
      _FP_FACTORY_NEWS = factoryNews;
      draw();
    } catch (e) {
      toast(`Lỗi tải tin tức: ${e.message}`, 'error');
    }
  }

  async function refreshAutopilot() {
    const [stRes, apRes] = await Promise.allSettled([api.factoryStatus(), api.factoryAutopilotGet()]);
    if (stRes.status === 'fulfilled') {
      factoryStatus = stRes.value;
      _FP_FACTORY_STATUS = factoryStatus;
    }
    if (apRes.status === 'fulfilled') {
      autopilotLogs = apRes.value?.logs || [];
      _FP_AUTOPILOT_LOGS = autopilotLogs;
      if (factoryStatus && apRes.value?.config) {
        factoryStatus.autopilot = apRes.value.config;
      }
    }
    draw();
  }

  async function loadAll() {
    await Promise.all([loadStatus(), loadAffLinksAndUploads(), refreshFactory(true), loadNews()]);
    if (tab === 'autopilot') await refreshAutopilot();
    draw();
    if (tab === 'posts' && status?.facebook_pages?.connected) await loadPosts();
  }

  function openEditPostModal(p) {
    openModal({
      title: 'Chỉnh sửa bài viết Fanpage',
      bodyHtml: `
        <div class="hb-field">
          <label>Nội dung bài viết</label>
          <textarea class="hb-textarea" id="fpeMsg" rows="6">${esc(p.message)}</textarea>
        </div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="fpeSave">Lưu thay đổi</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#fpeSave').onclick = async () => {
          try {
            await api.fbPageEdit(p.id, selectedPageId, body.querySelector('#fpeMsg').value);
            toast('Đã cập nhật bài viết Fanpage!', 'success');
            close();
            await loadPosts();
          } catch (e) {
            toast(`Lỗi sửa bài: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openCommentsModal(p) {
    openModal({
      title: 'Bình luận bài viết Fanpage',
      bodyHtml: `<div id="fpcBox" style="max-height:430px;overflow-y:auto;display:flex;flex-direction:column;gap:10px">Đang tải bình luận...</div>`,
      footHtml: `<button type="button" class="hb-btn" data-close>Đóng</button>`,
      async onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        const box = body.querySelector('#fpcBox');
        const refreshCmt = async () => {
          try {
            const r = await api.fbPageComments(selectedPageId, p.id);
            const list = r.comments || [];
            if (!list.length) {
              box.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">Chưa có bình luận nào trên bài viết này.</div>`;
              return;
            }
            box.innerHTML = list
              .map(
                (c) => `
                <div class="hb-card" style="padding:10px 12px">
                  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                    <b data-i18n-skip>${esc(c.author)}</b>
                    <span style="color:var(--text-dim)">${fmtDateTime(c.created_time)} · 👍 ${c.likes}</span>
                  </div>
                  <div data-i18n-content style="font-size:13px;color:var(--text-secondary);white-space:pre-line;margin-bottom:8px">${esc(c.message)}</div>
                  ${(c.replies || [])
                    .map(
                      (rep) => `<div style="margin:4px 0 4px 14px;padding:6px 10px;border-left:2px solid var(--accent);font-size:12px;color:var(--text-secondary)"><b data-i18n-skip>${esc(rep.author)}:</b> <span data-i18n-content>${esc(rep.message)}</span></div>`
                    )
                    .join('')}
                  <div style="display:flex;gap:6px;margin-top:6px">
                    <input class="hb-input" data-fp-rep-inp="${esc(c.id)}" placeholder="Trả lời khách hàng (có thể gắn link Affiliate)...">
                    <button type="button" class="hb-btn sm primary" data-fp-rep-btn="${esc(c.id)}">Trả lời</button>
                  </div>
                </div>
              `
              )
              .join('');
            box.querySelectorAll('[data-fp-rep-btn]').forEach((btn) => {
              btn.onclick = async () => {
                const cid = btn.dataset.fpRepBtn;
                const inp = box.querySelector(`[data-fp-rep-inp="${CSS.escape(cid)}"]`);
                const msg = inp?.value.trim();
                if (!msg) return;
                btn.disabled = true;
                try {
                  await api.fbPageReply(selectedPageId, cid, msg);
                  toast('Đã trả lời bình luận!', 'success');
                  await refreshCmt();
                } catch (e) {
                  toast(`Lỗi trả lời: ${e.message}`, 'error');
                  btn.disabled = false;
                }
              };
            });
          } catch (e) {
            box.innerHTML = `<div style="color:var(--red);font-size:13px">Lỗi tải bình luận: ${esc(e.message)}</div>`;
          }
        };
        await refreshCmt();
      },
    });
  }

  // ═══════════════════ TAB 1: COMPOSE & MONETIZE ═══════════════════

  function renderComposeTab(stage) {
    const fb = status?.facebook_pages || {};
    const pages = fb.pages || [];
    const curPage = pages.find((p) => p.id === selectedPageId) || pages[0] || null;
    const redir = status?.redirects?.facebook || `http://localhost:${location.port || '7788'}/creator/facebook/oauth/callback`;
    const is127 = location.hostname === '127.0.0.1';

    stage.innerHTML = `
      ${
        is127
          ? `<div class="hb-card" style="margin-bottom:14px;border-color:rgba(245,158,11,0.45);background:var(--amber-soft);color:var(--amber);display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
              <span style="font-size:13px"><b>Lưu ý:</b> Facebook OAuth chỉ chấp nhận <code>localhost</code> (không nhận <code>127.0.0.1</code>).</span>
              <a class="hb-btn sm primary" href="${esc(location.href.replace('127.0.0.1', 'localhost'))}">Mở bằng localhost →</a>
            </div>`
          : ''
      }

      <!-- Connection Card -->
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div style="display:flex;align-items:center;gap:12px">
            ${curPage?.picture ? `<img src="${esc(curPage.picture)}" alt="" style="width:44px;height:44px;border-radius:50%;object-fit:cover">` : `<span class="hb-avatar blue">${icon('share', 18)}</span>`}
            <div>
              <h3 class="hb-card-title">${fb.connected ? (curPage ? esc(curPage.name) : `Đã kết nối Facebook (${pages.length} Fanpage)`) : 'Kết nối Facebook Fanpage (Graph API v25.0)'}</h3>
              <p class="hb-card-desc">${
                fb.connected && curPage
                  ? `${esc(curPage.category || 'Fanpage')} · ${fmtNum(curPage.followers_count)} người theo dõi · Token ~60 ngày tự gia hạn`
                  : 'Đăng nhập 1 chạm bằng Facebook App (chế độ Development, không cần xác minh doanh nghiệp). Chưa có Fanpage? Tạo mới miễn phí ngay.'
              }</p>
            </div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <a class="hb-btn sm" href="https://www.facebook.com/pages/create" target="_blank" rel="noopener">Tạo Fanpage mới ↗</a>
            <span class="hb-pill ${fb.connected ? 'green' : 'amber'}">${fb.connected ? 'Đã kết nối' : 'Chưa đăng nhập'}</span>
            ${
              fb.connected
                ? `<button type="button" class="hb-btn sm" id="fpRefreshPagesBtn">${icon('refresh', 13)}<span>Tải Trang</span></button>
                   <button type="button" class="hb-btn sm danger" id="fpDiscBtn">Ngắt kết nối</button>`
                : ''
            }
          </div>
        </div>

        ${
          fb.connected && pages.length
            ? `<div style="display:flex;align-items:center;gap:10px;margin-top:12px;padding-top:12px;border-top:1px solid var(--border);flex-wrap:wrap">
                <label style="font-size:12.5px;color:var(--text-secondary);font-weight:500">Chọn Fanpage đăng bài:</label>
                <select class="hb-select" id="fpPageSelect" style="max-width:340px">
                  ${pages
                    .map((p) => `<option value="${esc(p.id)}" ${p.id === selectedPageId ? 'selected' : ''}>${esc(p.name)} (${fmtNum(p.followers_count)} followers)</option>`)
                    .join('')}
                </select>
                <span style="font-size:12px;color:var(--text-dim)">ID: <code data-i18n-skip>${esc(selectedPageId)}</code></span>
              </div>`
            : `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                <div class="hb-grid-2">
                  <div class="hb-field">
                    <label>Facebook App ID</label>
                    <input class="hb-input" id="fpAppId" value="${esc(fb.app_id || '')}" placeholder="Ví dụ: 123456789012345">
                  </div>
                  <div class="hb-field">
                    <label>Facebook App Secret ${fb.app_secret_masked ? `(${esc(fb.app_secret_masked)})` : ''}</label>
                    <input class="hb-input" id="fpAppSec" type="password" placeholder="Dán App Secret từ App Settings → Basic...">
                  </div>
                </div>
                <div class="hb-field">
                  <label>Valid OAuth Redirect URI (dán vào Facebook Login → Settings)</label>
                  <div style="display:flex;gap:6px">
                    <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
                    <button type="button" class="hb-btn sm" id="fpCopyRedir">${icon('copy', 13)}<span>Sao chép</span></button>
                  </div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px">
                  <button type="button" class="hb-btn primary" id="fpOauthBtn">${icon('globe', 14)}<span>Đăng nhập Facebook (chọn Fanpage) →</span></button>
                  <details style="margin-left:auto;font-size:12px;color:var(--text-muted)">
                    <summary style="cursor:pointer">Hoặc dán User Access Token thủ công</summary>
                    <div style="display:flex;gap:6px;margin-top:6px">
                      <input class="hb-input" id="fpManualTok" placeholder="EAAG..." style="min-width:220px">
                      <button type="button" class="hb-btn sm" id="fpSaveTokBtn">Lưu token</button>
                    </div>
                  </details>
                </div>
              </div>`
        }
      </div>

      <!-- Composer Card (luôn hiển thị để bạn soạn & viết lại bài nháp kể cả trước khi nối Fanpage) -->
      <div class="hb-card">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Soạn &amp; Đăng bài kiếm tiền lên Fanpage</h3>
            <p class="hb-card-desc">Mẹo tối ưu tương tác kiếm tiền: không nhét link ngoài vào bài chính — hệ thống sẽ <b>tự động đăng Bình luận đầu tiên (First Comment)</b> gắn link Shopee / TikTok Affiliate / GitHub ngay sau khi bài lên sóng.</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <select class="hb-select" id="fpStyleSel" style="height:30px;font-size:12px;width:190px">
              <option value="viral_sharing" ${rewriteStyle === 'viral_sharing' ? 'selected' : ''}>Giọng chia sẻ hút tương tác</option>
              <option value="review_affiliate" ${rewriteStyle === 'review_affiliate' ? 'selected' : ''}>Giọng Review gắn Affiliate</option>
              <option value="concise" ${rewriteStyle === 'concise' ? 'selected' : ''}>Ngắn gọn đọc nhanh 15 giây</option>
            </select>
            <button type="button" class="hb-btn sm primary" id="fpRewriteBtn" ${rewriting ? 'disabled' : ''}>
              ${icon('sparkles', 13)}<span>${rewriting ? 'Đang viết lại...' : 'Viết lại chuẩn tương tác'}</span>
            </button>
          </div>
        </div>

        <div style="display:flex;gap:6px;margin:10px 0 12px;flex-wrap:wrap" id="fpTypePills">
          ${[
            ['text', 'Bài viết chữ (Text)'],
            ['photo', 'Bài kèm Ảnh (Photo)'],
            ['reel', 'Facebook Reels (9:16)'],
            ['video', 'Video dài / Ngang (16:9)'],
          ]
            .map(([k, lbl]) => `<button type="button" class="hb-btn sm ${postType === k ? 'primary' : ''}" data-pt="${k}">${esc(lbl)}</button>`)
            .join('')}
        </div>

        <div class="hb-field">
          <label>Nội dung bài viết chính (Caption)</label>
          <textarea class="hb-textarea" id="fpMsg" rows="7" placeholder="Nhập nội dung bài viết của bạn, hoặc bấm 'Tạo bài Fanpage' từ tab FB Đã lưu & Share rồi bấm 'Viết lại chuẩn tương tác'...">${esc(composerText)}</textarea>
        </div>

        ${
          postType === 'photo'
            ? `<div class="hb-field">
                <label>Chọn ảnh đăng kèm (.jpg, .png, .webp)</label>
                <input type="file" class="hb-input" id="fpMediaFile" accept="image/*">
              </div>`
            : postType === 'video' || postType === 'reel'
            ? `<div class="hb-grid-2">
                <div class="hb-field">
                  <label>Chọn file ${postType === 'reel' ? 'Video Reels dọc 9:16 (.mp4)' : 'Video (.mp4, .mov)'}</label>
                  <input type="file" class="hb-input" id="fpMediaFile" accept="video/*">
                </div>
                <div class="hb-field">
                  <label>Tiêu đề ${postType === 'reel' ? 'Reel' : 'Video'}</label>
                  <input class="hb-input" id="fpVidTitle" placeholder="Tiêu đề ngắn gọn...">
                </div>
              </div>`
            : ''
        }

        <!-- First Comment Affiliate Box -->
        <div style="margin-top:12px;padding:12px 14px;border-radius:10px;background:var(--bg-input);border:1px solid var(--border)">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:8px">
            <div>
              <div style="font-weight:600;font-size:13px">💬 Bình luận đầu tiên tự động (First Comment — Né bóp reach!)</div>
              <div style="font-size:11.5px;color:var(--text-muted)">Tự động bình luận ngay dưới bài viết vừa đăng để đặt Link Shopee / TikTok Affiliate hoặc Link GitHub.</div>
            </div>
            ${
              affLinks.length
                ? `<button type="button" class="hb-btn sm" id="fpInsertAffBtn">${icon('dollar', 13)}<span>Chèn Link từ Kho Affiliate (${affLinks.length})</span></button>`
                : ''
            }
          </div>
          <textarea class="hb-textarea" id="fpFirstCmt" rows="3" placeholder="Ví dụ: 👉 Link mua sản phẩm chính hãng giảm 30% mình để ở đây nhé: https://s.shopee.vn/...">${esc(firstComment)}</textarea>
        </div>

        <div style="display:flex;justify-content:space-between;align-items:center;margin-top:14px;gap:8px;flex-wrap:wrap">
          <span style="font-size:12px;color:var(--text-muted)">${
            fb.connected ? `Sẵn sàng đăng lên <b>${esc(curPage?.name || 'Fanpage')}</b>` : 'Kết nối Fanpage ở khung trên để bấm đăng trực tiếp.'
          }</span>
          <button type="button" class="hb-btn primary" id="fpPublishBtn" ${!fb.connected || publishing ? 'disabled' : ''}>
            ${icon('send', 14)}<span>${publishing ? 'Đang đăng lên Fanpage...' : 'Đăng lên Fanpage'}</span>
          </button>
        </div>
      </div>
    `;

    const cRedir = stage.querySelector('#fpCopyRedir');
    if (cRedir) cRedir.onclick = () => copyText(redir, 'Facebook Redirect URI');

    const oaBtn = stage.querySelector('#fpOauthBtn');
    if (oaBtn) {
      oaBtn.onclick = async () => {
        try {
          const r = await api.fbPageOauthStart({
            app_id: stage.querySelector('#fpAppId').value.trim(),
            app_secret: stage.querySelector('#fpAppSec').value.trim(),
          });
          openOauthPopup(r.auth_url);
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const tokBtn = stage.querySelector('#fpSaveTokBtn');
    if (tokBtn) {
      tokBtn.onclick = async () => {
        try {
          await api.fbPageSaveConfig({
            app_id: stage.querySelector('#fpAppId')?.value.trim() || '',
            app_secret: stage.querySelector('#fpAppSec')?.value.trim() || '',
            access_token: stage.querySelector('#fpManualTok').value.trim(),
          });
          toast('Đã lưu token Facebook Fanpage!', 'success');
          await loadAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const refPages = stage.querySelector('#fpRefreshPagesBtn');
    if (refPages) {
      refPages.onclick = async () => {
        try {
          await api.fbPagesList();
          await loadStatus();
          toast('Đã cập nhật danh sách Fanpage!', 'success');
          draw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const discBtn = stage.querySelector('#fpDiscBtn');
    if (discBtn) {
      discBtn.onclick = async () => {
        if (!confirm('Ngắt kết nối Facebook Fanpage?')) return;
        await api.fbPageDisconnect();
        posts = [];
        _FP_CACHE_POSTS = [];
        toast('Đã ngắt kết nối Facebook Fanpage', 'success');
        await loadAll();
      };
    }

    const pgSel = stage.querySelector('#fpPageSelect');
    if (pgSel) {
      pgSel.onchange = (e) => {
        selectedPageId = e.target.value;
        _FP_SELECTED_PAGE = selectedPageId;
        draw();
      };
    }

    const msgEl = stage.querySelector('#fpMsg');
    msgEl.oninput = (e) => { composerText = e.target.value; };
    const fcEl = stage.querySelector('#fpFirstCmt');
    fcEl.oninput = (e) => { firstComment = e.target.value; };

    stage.querySelectorAll('[data-pt]').forEach((b) => {
      b.onclick = () => { postType = b.dataset.pt; draw(); };
    });

    stage.querySelector('#fpStyleSel').onchange = (e) => { rewriteStyle = e.target.value; };

    stage.querySelector('#fpRewriteBtn').onclick = async () => {
      if (!composerText.trim()) return toast('Hãy nhập ý tưởng hoặc nội dung tham khảo vào khung bài viết trước.', 'error');
      rewriting = true;
      draw();
      try {
        const r = await api.fbPageRewrite({ text: composerText, style: rewriteStyle });
        if (r.message) composerText = r.message;
        if (r.first_comment && !firstComment.trim()) firstComment = r.first_comment;
        toast(r.used_ai ? 'AI đã viết lại bài chuẩn tương tác & tách link xuống Bình luận đầu tiên!' : 'Đã định dạng lại khung bài chuẩn tương tác & tách link xuống Bình luận đầu tiên!', 'success');
      } catch (e) {
        toast(e.message, 'error');
      } finally {
        rewriting = false;
        draw();
      }
    };

    const insAff = stage.querySelector('#fpInsertAffBtn');
    if (insAff) {
      insAff.onclick = () => {
        const block = affLinks
          .slice(0, 4)
          .map((l) => `🛒 ${l.title}: ${l.promo_url}`)
          .join('\n');
        firstComment = (firstComment.trim() ? firstComment.trim() + '\n\n' : '') + block;
        draw();
        toast('Đã chèn link từ Kho Affiliate vào Bình luận đầu tiên!', 'success');
      };
    }

    stage.querySelector('#fpPublishBtn').onclick = async () => {
      if (!selectedPageId) return toast('Chưa chọn Fanpage.', 'error');
      const fd = new FormData();
      fd.append('page_id', selectedPageId);
      fd.append('post_type', postType);
      fd.append('message', composerText);
      fd.append('first_comment', firstComment);
      const vidTitle = stage.querySelector('#fpVidTitle')?.value.trim() || '';
      if (vidTitle) fd.append('video_title', vidTitle);
      const mediaInp = stage.querySelector('#fpMediaFile');
      if (mediaInp && mediaInp.files?.[0]) {
        fd.append('media', mediaInp.files[0]);
      } else if (postType !== 'text') {
        return toast(`Hãy chọn file ${postType === 'photo' ? 'ảnh' : 'video'} trước khi đăng.`, 'error');
      }

      publishing = true;
      draw();
      try {
        const r = await api.fbPagePublish(fd);
        const fcNote = r.first_comment_ok ? ' + Đã tự động đăng Bình luận đầu tiên!' : (r.first_comment_error ? ` (Lưu ý bình luận đầu: ${r.first_comment_error})` : '');
        toast(`Đăng bài thành công lên ${r.page_name}!${fcNote}`, 'success');
        composerText = '';
        firstComment = '';
        await Promise.all([loadPosts(), loadAffLinksAndUploads()]);
      } catch (e) {
        toast(`Đăng bài thất bại: ${e.message}`, 'error');
      } finally {
        publishing = false;
        draw();
      }
    };
  }

  // ═══════════════════ TAB 2: POSTS & COMMENTS ═══════════════════

  function renderPostsTab(stage) {
    const fb = status?.facebook_pages || {};
    if (!fb.connected) {
      stage.innerHTML = `<div class="hb-card" style="text-align:center;padding:36px;color:var(--text-muted)">Hãy kết nối Facebook Fanpage ở tab <b>Đăng bài &amp; Kiếm tiền</b> để quản lý bài viết và trả lời bình luận.</div>`;
      return;
    }

    stage.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;flex-wrap:wrap;gap:8px">
        <span style="font-size:13px;color:var(--text-secondary)">Bài viết gần đây trên Fanpage (${posts.length})</span>
        <button type="button" class="hb-btn sm primary" id="fpReloadPostsBtn">${icon('refresh', 13)}<span>Tải lại bài viết</span></button>
      </div>
      ${
        loadingPosts && !posts.length
          ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Đang tải bài viết từ Facebook Graph API...</div>`
          : !posts.length
          ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Chưa có bài viết nào trên Fanpage này.</div>`
          : `<div style="display:flex;flex-direction:column;gap:10px">
              ${posts
                .map(
                  (p) => `
                  <div class="hb-card" style="padding:14px 16px;display:flex;gap:14px;align-items:flex-start">
                    ${p.picture ? `<img src="${esc(p.picture)}" alt="" referrerpolicy="no-referrer" style="width:110px;height:82px;border-radius:8px;object-fit:cover;flex-shrink:0">` : ''}
                    <div style="flex:1;min-width:0">
                      <div data-i18n-content style="font-size:13.5px;color:var(--text);line-height:1.5;white-space:pre-line;word-break:break-word;margin-bottom:8px">${esc((p.message || '(Không nội dung)').slice(0, 320))}</div>
                      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap">
                        <div style="font-size:12px;color:var(--text-muted)">
                          👍 ${fmtNum(p.likes)} · 💬 ${fmtNum(p.comments)} · ↗ ${fmtNum(p.shares)} · ${fmtDateTime(p.created_time)}
                          ${p.url ? ` · <a href="${esc(p.url)}" target="_blank" rel="noopener" style="color:var(--accent)">Mở trên FB ↗</a>` : ''}
                        </div>
                        <div style="display:flex;gap:4px">
                          <button type="button" class="hb-btn sm" data-fp-cmt="${esc(p.id)}">${icon('chat', 13)}<span>Bình luận (${p.comments})</span></button>
                          <button type="button" class="hb-btn sm ghost" data-fp-edit="${esc(p.id)}" title="Sửa bài">${icon('edit', 13)}</button>
                          <button type="button" class="hb-btn sm ghost" data-fp-del="${esc(p.id)}" title="Xoá bài" style="color:var(--red)">${icon('trash', 13)}</button>
                        </div>
                      </div>
                    </div>
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    `;

    stage.querySelector('#fpReloadPostsBtn').onclick = loadPosts;
    stage.querySelectorAll('[data-fp-cmt]').forEach((b) => {
      b.onclick = () => {
        const p = posts.find((x) => x.id === b.dataset.fpCmt);
        if (p) openCommentsModal(p);
      };
    });
    stage.querySelectorAll('[data-fp-edit]').forEach((b) => {
      b.onclick = () => {
        const p = posts.find((x) => x.id === b.dataset.fpEdit);
        if (p) openEditPostModal(p);
      };
    });
    stage.querySelectorAll('[data-fp-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Xoá bài viết này khỏi Fanpage Facebook?')) return;
        try {
          await api.fbPageDelete(b.dataset.fpDel, selectedPageId);
          toast('Đã xoá bài viết khỏi Fanpage', 'success');
          await loadPosts();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    });
  }

  // ═══════════════════ TAB 3: HISTORY & GUIDE ═══════════════════

  function renderGuideTab(stage) {
    const redir = status?.redirects?.facebook || `http://localhost:${location.port || '7788'}/creator/facebook/oauth/callback`;
    stage.innerHTML = `
      <div class="hb-card" style="margin-bottom:18px">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Hướng dẫn tạo Facebook App để kết nối Fanpage (2 phút, miễn phí)</h3>
            <p class="hb-card-desc">Giữ app ở chế độ Development — vì bạn là Admin của App và Fanpage nên <b>không cần</b> Xác minh doanh nghiệp hay App Review.</p>
          </div>
          <a class="hb-btn sm primary" href="https://developers.facebook.com/apps" target="_blank" rel="noopener">Mở Meta Developers ↗</a>
        </div>
        <ol style="margin:10px 0 0;padding-left:18px;font-size:13px;color:var(--text-secondary);line-height:1.75">
          <li>Tạo Fanpage mới tại <a href="https://www.facebook.com/pages/create" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline">facebook.com/pages/create ↗</a> (nếu chưa có).</li>
          <li>Vào <a href="https://developers.facebook.com/apps" target="_blank" rel="noopener" style="color:var(--accent);text-decoration:underline">developers.facebook.com/apps ↗</a> → <b>Create App</b> → chọn <b>Other → Business</b>.</li>
          <li>Thêm sản phẩm <b>Facebook Login</b> (chọn bản thường, không phải <i>for Business</i>) → dán Redirect URI sau vào <b>Valid OAuth Redirect URIs</b>:
            <div style="display:flex;gap:6px;margin:6px 0">
              <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="fpGuideCopy">Sao chép</button>
            </div>
          </li>
          <li>Vào <b>App Settings → Basic</b> copy <b>App ID</b> + <b>App Secret</b> dán vào tab <b>Đăng bài &amp; Kiếm tiền</b> → bấm <b>Đăng nhập Facebook</b> và tick chọn Fanpage của bạn.</li>
        </ol>
      </div>

      <div class="hb-sec-head"><h2 class="hb-sec-title">Lịch sử đăng bài Fanpage (${uploads.length})</h2></div>
      ${
        !uploads.length
          ? `<div class="hb-card" style="text-align:center;padding:28px;color:var(--text-muted);font-size:13px">Chưa có bài viết nào được đăng lên Fanpage từ FuxRead-M.</div>`
          : `<div class="hb-table-wrap">
              <table class="hb-table">
                <thead><tr><th>Thời gian</th><th>Tiêu đề</th><th>Loại</th><th>Link bài viết</th></tr></thead>
                <tbody>
                  ${uploads
                    .map(
                      (u) => `
                      <tr>
                        <td style="font-size:12px;color:var(--text-muted)">${fmtDateTime(u.created_at)}</td>
                        <td data-i18n-content style="font-weight:500">${esc(u.title)}</td>
                        <td><span class="hb-pill blue">${esc(u.mode)}</span></td>
                        <td>${u.url ? `<a href="${esc(u.url)}" target="_blank" rel="noopener" style="color:var(--accent)">Mở trên Facebook ↗</a>` : '—'}</td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    `;
    stage.querySelector('#fpGuideCopy').onclick = () => copyText(redir, 'Facebook Redirect URI');
  }

  function draw() {
    const fbOk = Boolean(status?.facebook_pages?.connected);
    const apOn = Boolean(factoryStatus?.autopilot?.enabled);
    root.innerHTML = `
      <div class="hb-page-head" style="margin-bottom:14px">
        <div>
          <h1 class="hb-page-title">Facebook Fanpage &amp; Xưởng Video AI</h1>
          <p class="hb-page-sub">Nhận ý tưởng hoặc kéo tin tức mới nhất → AI tự dựng Facebook Reels 9:16, News Card ảnh, Video 16:9 kèm giọng đọc tiếng Việt, phụ đề tự động, First Comment Affiliate &amp; Auto-Pilot 24/7.</p>
        </div>
        <div class="hb-page-actions">
          ${
            !fbOk
              ? `<button type="button" class="hb-btn" id="fpQuickConnectBtn">${icon('plug', 14)}<span>Kết nối Facebook</span></button>`
              : ''
          }
          <a class="hb-btn" href="https://www.facebook.com/pages/create" target="_blank" rel="noopener">${icon('plus', 14)}<span>Tạo Fanpage</span></a>
          <button type="button" class="hb-btn primary" id="fpRefreshAllBtn">${icon('refresh', 14)}<span>Làm mới</span></button>
        </div>
      </div>

      <div class="hb-subtabs" id="fpTabs">
        <button type="button" class="hb-subtab ${tab === 'factory' ? 'active' : ''}" data-ft="factory">
          ${icon('sparkles', 14)}<span>Xưởng Video &amp; Content AI (${factoryJobs.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'radar' ? 'active' : ''}" data-ft="radar">
          ${icon('globe', 14)}<span>Radar Tin Tức (${factoryNews.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'autopilot' ? 'active' : ''}" data-ft="autopilot">
          ${icon('bot', 14)}<span>Auto-Pilot 24/7 ${apOn ? '●' : ''}</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'compose' ? 'active' : ''}" data-ft="compose">
          ${icon('send', 14)}<span>Đăng thủ công ${fbOk ? '●' : ''}</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'posts' ? 'active' : ''}" data-ft="posts">
          ${icon('chat', 14)}<span>Bài viết &amp; Bình luận (${posts.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'guide' ? 'active' : ''}" data-ft="guide">
          ${icon('bookOpen', 14)}<span>Lịch sử &amp; Hướng dẫn (${uploads.length})</span>
        </button>
      </div>

      <div id="fpStage"></div>
    `;

    const qConn = root.querySelector('#fpQuickConnectBtn');
    if (qConn) {
      qConn.onclick = () => {
        tab = 'compose';
        draw();
      };
    }

    root.querySelector('#fpRefreshAllBtn').onclick = async () => {
      await loadAll();
      toast('Đã làm mới Facebook Fanpage & Xưởng Video AI', 'success');
    };
    root.querySelectorAll('#fpTabs .hb-subtab').forEach((b) => {
      b.onclick = async () => {
        tab = b.dataset.ft;
        draw();
        if (tab === 'posts' && status?.facebook_pages?.connected && !posts.length) await loadPosts();
        if (tab === 'autopilot') await refreshAutopilot();
        if (tab === 'radar' && !factoryNews.length) await loadNews();
      };
    });

    const fCtx = {
      platform: 'facebook',
      getFactoryStatus: () => factoryStatus,
      getFactoryJobs: () => factoryJobs,
      getFactoryNews: () => factoryNews,
      getAutopilotLogs: () => autopilotLogs,
      getAffLinks: () => affLinks,
      getPages: () => status?.facebook_pages?.pages || [],
      isFbConnected: () => fbOk,
      isYtConnected: () => Boolean(status?.youtube?.connected),
      isTtConnected: () => Boolean(status?.tiktok_creator?.connected),
      getSelectedPageId: () => selectedPageId,
      factoryFormState,
      radarState,
      switchTab: (t) => {
        tab = t;
        draw();
        if (t === 'autopilot') refreshAutopilot();
      },
      redraw: draw,
      refreshFactory,
      refreshFactoryStatusOnly,
      loadNews,
      refreshAutopilot,
    };

    const stage = root.querySelector('#fpStage');
    if (tab === 'factory') renderFactoryTab(stage, fCtx);
    else if (tab === 'radar') renderNewsRadarTab(stage, fCtx);
    else if (tab === 'autopilot') renderAutopilotTab(stage, fCtx);
    else if (tab === 'compose') renderComposeTab(stage);
    else if (tab === 'posts') renderPostsTab(stage);
    else renderGuideTab(stage);
  }

  draw();
  loadAll();
}
