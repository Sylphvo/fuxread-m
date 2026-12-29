// Harbor View — YouTube Studio, TikTok Video Studio, TikTok Affiliate & Multi-Platform AI Video Factory
import { api } from '../api.js?v=12';
import { icon } from '../icons.js?v=7';
import { store, esc, toast, openModal } from '../store.js';
import { renderFactoryTab, renderNewsRadarTab, renderAutopilotTab } from './fanpage_factory.js?v=3';
import { renderSurvivalPlaybookTab } from './yt_survival_playbook.js?v=1';
import { renderVideoAnalyzerTab } from './video_analyzer.js?v=1';

function fmtNum(n) {
  const v = Number(n || 0);
  if (Number.isNaN(v)) return '0';
  return v.toLocaleString('vi-VN');
}

function fmtDate(val) {
  if (!val) return '—';
  const d = typeof val === 'number' ? new Date(val * 1000) : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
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

let _CREATOR_CACHE_STATUS = null;
let _CREATOR_CACHE_LINKS = null;
let _CREATOR_CACHE_UPLOADS = null;
let _CR_FACTORY_STATUS = null;
let _CR_FACTORY_JOBS = [];
let _CR_FACTORY_NEWS = [];
let _CR_AUTOPILOT_LOGS = [];
let _CR_POLL_TIMER = null;

export function renderCreator(root, _ctx, platform = 'youtube') {
  const isYt = platform !== 'tiktok';
  const curPlat = isYt ? 'youtube' : 'tiktok';
  let tab = 'factory'; // factory | radar | autopilot | yt_studio | yt_guide | tt_video | tt_affiliate | tt_guide
  let status = _CREATOR_CACHE_STATUS;
  let factoryStatus = _CR_FACTORY_STATUS;
  let factoryJobs = _CR_FACTORY_JOBS;
  let factoryNews = _CR_FACTORY_NEWS;
  let autopilotLogs = _CR_AUTOPILOT_LOGS;

  const factoryFormState = {
    idea: '',
    format: isYt ? 'reel_9x16' : 'reel_9x16',
    videoMode: 'ffmpeg_fast',
    voice: 'vi-VN-HoaiMyNeural',
    brandName: _CR_FACTORY_STATUS?.autopilot?.brand_name || 'FuxRead News',
    affId: '__auto__',
    autoPublish: false,
    submitting: false,
  };
  const radarState = {
    selectedNiches: _CR_FACTORY_STATUS?.autopilot?.niches?.length
      ? [..._CR_FACTORY_STATUS.autopilot.niches]
      : ['tech_ai', 'hot_trends'],
    keywords: _CR_FACTORY_STATUS?.autopilot?.keywords || '',
    filterQ: '',
    unusedOnly: false,
    pulling: false,
  };

  if (_CR_POLL_TIMER) {
    clearInterval(_CR_POLL_TIMER);
    _CR_POLL_TIMER = null;
  }

  // YouTube state
  let ytVideos = [];
  let ytPlaylists = [];
  let ytLoading = false;
  let ytUploading = false;

  // TikTok Creator state
  let ttVideos = [];
  let ttLoading = false;
  let ttUploading = false;
  let ttLastPublishId = '';

  // Affiliate state
  let affSearchResults = [];
  let affSearching = false;
  let affOrders = [];
  let affOrderDays = 14;
  let affLinks = _CREATOR_CACHE_LINKS || [];
  let affLinkQuery = '';

  // History
  let uploads = _CREATOR_CACHE_UPLOADS || [];

  const copyText = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  // Lắng nghe OAuth popup callback
  if (window.__fuxCreatorOauthListener) {
    window.removeEventListener('message', window.__fuxCreatorOauthListener);
  }
  window.__fuxCreatorOauthListener = async (ev) => {
    if (ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || msg.type !== 'fux_creator_oauth') return;
    if (msg.ok) {
      toast('Đăng nhập OAuth thành công!', 'success');
      await loadAll();
    } else {
      toast(`Đăng nhập thất bại: ${msg.error || 'Không rõ lỗi'}`, 'error');
    }
  };
  window.addEventListener('message', window.__fuxCreatorOauthListener);

  async function loadStatus() {
    try {
      status = await api.creatorStatus();
      _CREATOR_CACHE_STATUS = status;
    } catch (e) {
      toast(`Lỗi tải trạng thái Creator Studio: ${e.message}`, 'error');
    }
  }

  async function loadYouTubeData() {
    if (!status?.youtube?.connected) return;
    ytLoading = true;
    draw();
    try {
      const [ch, vids, pls] = await Promise.all([
        api.ytChannel().catch(() => null),
        api.ytVideos(25).catch((e) => ({ ok: false, error: e.message })),
        api.ytPlaylists().catch(() => ({ ok: false, playlists: [] })),
      ]);
      if (ch?.ok && ch.channel) status.youtube.channel = ch.channel;
      if (vids?.ok) ytVideos = vids.videos || [];
      else if (vids?.error) toast(`YouTube: ${vids.error}`, 'error');
      if (pls?.ok) ytPlaylists = pls.playlists || [];
    } finally {
      ytLoading = false;
      draw();
    }
  }

  async function loadTikTokData() {
    if (!status?.tiktok_creator?.connected) return;
    ttLoading = true;
    draw();
    try {
      const [prof, vids] = await Promise.all([
        api.ttProfile().catch(() => null),
        api.ttVideos(20).catch((e) => ({ ok: false, error: e.message })),
      ]);
      if (prof?.ok && prof.profile) status.tiktok_creator.profile = prof.profile;
      if (vids?.ok) ttVideos = vids.videos || [];
      else if (vids?.error) toast(`TikTok: ${vids.error}`, 'error');
    } finally {
      ttLoading = false;
      draw();
    }
  }

  async function loadAffiliateLinks() {
    try {
      const r = await api.affLinks(affLinkQuery, 'all');
      affLinks = r.links || [];
      if (!affLinkQuery) _CREATOR_CACHE_LINKS = affLinks;
    } catch {}
  }

  async function loadUploads() {
    try {
      const r = await api.creatorUploads(50);
      uploads = r.uploads || [];
      _CREATOR_CACHE_UPLOADS = uploads;
    } catch {}
  }

  function syncFactoryPoll() {
    const hasActive = (factoryJobs || []).some((j) =>
      ['queued', 'scripting', 'tts', 'visuals', 'rendering', 'publishing'].includes(j.status)
    );
    if (hasActive && !_CR_POLL_TIMER) {
      _CR_POLL_TIMER = setInterval(async () => {
        if (!document.body.contains(root) || !['youtube', 'tiktok', 'creator'].includes(store.route)) {
          clearInterval(_CR_POLL_TIMER);
          _CR_POLL_TIMER = null;
          return;
        }
        await refreshFactory(true);
      }, 3000);
    } else if (!hasActive && _CR_POLL_TIMER) {
      clearInterval(_CR_POLL_TIMER);
      _CR_POLL_TIMER = null;
    }
  }

  async function refreshFactoryStatusOnly() {
    try {
      const r = await api.factoryStatus();
      factoryStatus = r;
      _CR_FACTORY_STATUS = r;
    } catch (_) {}
  }

  async function refreshFactory(silent = false) {
    const [stRes, jbRes] = await Promise.allSettled([api.factoryStatus(), api.factoryJobs(40)]);
    if (stRes.status === 'fulfilled') {
      factoryStatus = stRes.value;
      _CR_FACTORY_STATUS = factoryStatus;
    }
    if (jbRes.status === 'fulfilled') {
      factoryJobs = jbRes.value?.jobs || [];
      _CR_FACTORY_JOBS = factoryJobs;
    }
    syncFactoryPoll();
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
      _CR_FACTORY_NEWS = factoryNews;
      draw();
    } catch (e) {
      toast(`Lỗi tải tin tức: ${e.message}`, 'error');
    }
  }

  async function refreshAutopilot() {
    const [stRes, apRes] = await Promise.allSettled([api.factoryStatus(), api.factoryAutopilotGet()]);
    if (stRes.status === 'fulfilled') {
      factoryStatus = stRes.value;
      _CR_FACTORY_STATUS = factoryStatus;
    }
    if (apRes.status === 'fulfilled') {
      autopilotLogs = apRes.value?.logs || [];
      _CR_AUTOPILOT_LOGS = autopilotLogs;
      if (factoryStatus && apRes.value?.config) factoryStatus.autopilot = apRes.value.config;
    }
    draw();
  }

  async function loadAll() {
    await Promise.all([loadStatus(), loadAffiliateLinks(), loadUploads(), refreshFactory(true), loadNews()]);
    if (tab === 'autopilot') await refreshAutopilot();
    draw();
    if (isYt && tab === 'yt_studio' && status?.youtube?.connected) await loadYouTubeData();
    if (!isYt && tab === 'tt_video' && status?.tiktok_creator?.connected) await loadTikTokData();
  }

  function openOauthPopup(url, title) {
    const w = 560, h = 680;
    const left = Math.max(0, (screen.width - w) / 2);
    const top = Math.max(0, (screen.height - h) / 2);
    const pop = window.open(url, title, `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (!pop) {
      toast('Trình duyệt đang chặn popup. Hãy cho phép popup hoặc mở link thủ công.', 'error');
    }
  }

  // ── Modals YouTube ──

  function openYtEditModal(v) {
    openModal({
      title: `Chỉnh sửa video YouTube`,
      bodyHtml: `
        <div class="hb-field">
          <label>Tiêu đề</label>
          <input class="hb-input" id="yteTitle" value="${esc(v.title)}" maxlength="100">
        </div>
        <div class="hb-field">
          <label>Mô tả</label>
          <textarea class="hb-textarea" id="yteDesc" rows="5">${esc(v.description || '')}</textarea>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Chế độ hiển thị</label>
            <select class="hb-select" id="ytePriv">
              <option value="private" ${v.privacy === 'private' ? 'selected' : ''}>Riêng tư (Private)</option>
              <option value="unlisted" ${v.privacy === 'unlisted' ? 'selected' : ''}>Không công khai (Unlisted)</option>
              <option value="public" ${v.privacy === 'public' ? 'selected' : ''}>Công khai (Public)</option>
            </select>
          </div>
          <div class="hb-field">
            <label>Tags (cách nhau dấu phẩy)</label>
            <input class="hb-input" id="yteTags" value="${esc((v.tags || []).join(', '))}">
          </div>
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="yteSave">Lưu thay đổi</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#yteSave').onclick = async () => {
          try {
            await api.ytUpdateVideo(v.video_id, {
              title: body.querySelector('#yteTitle').value.trim(),
              description: body.querySelector('#yteDesc').value,
              privacy: body.querySelector('#ytePriv').value,
              tags: body.querySelector('#yteTags').value,
            });
            toast('Đã cập nhật video YouTube!', 'success');
            close();
            await loadYouTubeData();
          } catch (e) {
            toast(`Lỗi cập nhật: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openYtThumbModal(v) {
    openModal({
      title: `Đổi ảnh thu nhỏ (Thumbnail)`,
      bodyHtml: `
        <p style="font-size:12.5px;color:var(--text-secondary);margin:0 0 10px">Video: <b>${esc(v.title)}</b> (JPG/PNG ≤ 2MB, chuẩn 1280×720).</p>
        <input type="file" id="yttFile" accept="image/jpeg,image/png,image/webp" class="hb-input">
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="yttSave">Tải lên Thumbnail</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#yttSave').onclick = async () => {
          const f = body.querySelector('#yttFile').files?.[0];
          if (!f) return toast('Hãy chọn file ảnh.', 'error');
          const fd = new FormData();
          fd.append('thumbnail', f);
          try {
            await api.ytSetThumbnail(v.video_id, fd);
            toast('Đã cập nhật Thumbnail!', 'success');
            close();
            await loadYouTubeData();
          } catch (e) {
            toast(`Lỗi đổi thumbnail: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openYtCommentsModal(v) {
    openModal({
      title: `Bình luận — ${v.title.slice(0, 50)}`,
      bodyHtml: `<div id="ytcBox" style="max-height:420px;overflow-y:auto;display:flex;flex-direction:column;gap:10px">Đang tải bình luận...</div>`,
      footHtml: `<button type="button" class="hb-btn" data-close>Đóng</button>`,
      async onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        const box = body.querySelector('#ytcBox');
        const refreshComments = async () => {
          try {
            const res = await api.ytComments(v.video_id);
            const list = res.comments || [];
            if (!list.length) {
              box.innerHTML = `<div style="color:var(--text-muted);font-size:13px;text-align:center;padding:24px">Chưa có bình luận nào trên video này.</div>`;
              return;
            }
            box.innerHTML = list
              .map(
                (c) => `
                <div class="hb-card" style="padding:10px 12px">
                  <div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px">
                    <b>${esc(c.author)}</b>
                    <span style="color:var(--text-dim)">${fmtDate(c.published_at)} · 👍 ${c.likes}</span>
                  </div>
                  <div style="font-size:13px;color:var(--text-secondary);white-space:pre-line;margin-bottom:8px">${esc(c.text)}</div>
                  ${(c.replies || [])
                    .map(
                      (r) => `<div style="margin:4px 0 4px 14px;padding:6px 10px;border-left:2px solid var(--accent);font-size:12px;color:var(--text-secondary)"><b>${esc(r.author)}:</b> ${esc(r.text)}</div>`
                    )
                    .join('')}
                  <div style="display:flex;gap:6px;margin-top:6px">
                    <input class="hb-input" data-reply-inp="${esc(c.id)}" placeholder="Viết câu trả lời...">
                    <button type="button" class="hb-btn sm primary" data-reply-btn="${esc(c.id)}">Trả lời</button>
                  </div>
                </div>
              `
              )
              .join('');
            box.querySelectorAll('[data-reply-btn]').forEach((btn) => {
              btn.onclick = async () => {
                const pid = btn.dataset.replyBtn;
                const inp = box.querySelector(`[data-reply-inp="${CSS.escape(pid)}"]`);
                const text = inp?.value.trim();
                if (!text) return;
                btn.disabled = true;
                try {
                  await api.ytReplyComment(pid, text);
                  toast('Đã trả lời bình luận!', 'success');
                  await refreshComments();
                } catch (e) {
                  toast(`Lỗi trả lời: ${e.message}`, 'error');
                  btn.disabled = false;
                }
              };
            });
          } catch (e) {
            box.innerHTML = `<div style="color:var(--red);font-size:13px">Không tải được bình luận: ${esc(e.message)}</div>`;
          }
        };
        await refreshComments();
      },
    });
  }

  function openCreatePlaylistModal() {
    openModal({
      title: 'Tạo Playlist YouTube mới',
      bodyHtml: `
        <div class="hb-field"><label>Tên Playlist</label><input class="hb-input" id="plTitle" placeholder="Ví dụ: Review Sản Phẩm Hot 2026" autofocus></div>
        <div class="hb-field"><label>Mô tả</label><textarea class="hb-textarea" id="plDesc" rows="3"></textarea></div>
        <div class="hb-field">
          <label>Chế độ</label>
          <select class="hb-select" id="plPriv">
            <option value="public">Công khai (Public)</option>
            <option value="unlisted">Không công khai (Unlisted)</option>
            <option value="private">Riêng tư (Private)</option>
          </select>
        </div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="plSave">Tạo Playlist</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#plSave').onclick = async () => {
          const title = body.querySelector('#plTitle').value.trim();
          if (!title) return toast('Nhập tên playlist.', 'error');
          try {
            await api.ytCreatePlaylist({
              title,
              description: body.querySelector('#plDesc').value,
              privacy: body.querySelector('#plPriv').value,
            });
            toast('Đã tạo Playlist mới!', 'success');
            close();
            await loadYouTubeData();
          } catch (e) {
            toast(`Lỗi tạo playlist: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openAddAffLinkModal() {
    openModal({
      title: 'Lưu Link Affiliate vào Kho',
      bodyHtml: `
        <div class="hb-field"><label>Tên sản phẩm / Chiến dịch</label><input class="hb-input" id="alTitle" placeholder="Ví dụ: Tai nghe Bluetooth XYZ" autofocus></div>
        <div class="hb-field"><label>Đường dẫn Affiliate (Promotion URL)</label><input class="hb-input" id="alUrl" placeholder="https://vt.tiktok.com/... hoặc https://shope.ee/..."></div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Nền tảng</label>
            <select class="hb-select" id="alPlat">
              <option value="tiktok">TikTok Affiliate</option>
              <option value="youtube">YouTube Shopping / Aff</option>
              <option value="shopee">Shopee Affiliate</option>
              <option value="other">Khác</option>
            </select>
          </div>
          <div class="hb-field"><label>Hoa hồng (% hoặc tiền)</label><input class="hb-input" id="alComm" placeholder="12% (~35.000đ)"></div>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field"><label>Giá bán</label><input class="hb-input" id="alPrice" placeholder="299.000đ"></div>
          <div class="hb-field"><label>Tag chiến dịch</label><input class="hb-input" id="alCamp" placeholder="review-tet, tech"></div>
        </div>
        <div class="hb-field"><label>Ghi chú / Hook bán hàng</label><textarea class="hb-textarea" id="alNote" rows="2"></textarea></div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="alSave">Lưu vào Kho</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#alSave').onclick = async () => {
          const url = body.querySelector('#alUrl').value.trim();
          if (!url) return toast('Cần nhập link Affiliate.', 'error');
          try {
            await api.affSaveLink({
              title: body.querySelector('#alTitle').value.trim() || url,
              promo_url: url,
              platform: body.querySelector('#alPlat').value,
              commission_rate: body.querySelector('#alComm').value.trim(),
              price: body.querySelector('#alPrice').value.trim(),
              campaign: body.querySelector('#alCamp').value.trim(),
              note: body.querySelector('#alNote').value.trim(),
            });
            toast('Đã lưu link Affiliate!', 'success');
            close();
            await loadAffiliateLinks();
            draw();
          } catch (e) {
            toast(`Lỗi lưu link: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  // ═══════════════════ TAB 1: YOUTUBE STUDIO ═══════════════════

  function renderYouTubeTab(stage) {
    const yt = status?.youtube || {};
    const ch = yt.channel;
    const redir = status?.redirects?.youtube || `${location.origin}/creator/youtube/oauth/callback`;

    stage.innerHTML = `
      <!-- Connection & Channel Header -->
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div style="display:flex;align-items:center;gap:12px">
            ${ch?.avatar ? `<img src="${esc(ch.avatar)}" alt="" style="width:44px;height:44px;border-radius:50%;object-fit:cover">` : `<span class="hb-avatar red">${icon('video', 18)}</span>`}
            <div>
              <h3 class="hb-card-title">${yt.connected ? esc(ch?.title || 'Kênh YouTube đã kết nối') : 'Đăng nhập YouTube (Google OAuth 2.0)'}</h3>
              <p class="hb-card-desc">${
                yt.connected
                  ? `${esc(ch?.custom_url || ch?.channel_id || '')} · Sẵn sàng đăng video, sửa tiêu đề/thumbnail, quản lý bình luận & playlist`
                  : 'Kết nối 1 chạm qua Google OAuth 2.0 (tự gia hạn token, đồng bộ tự động với AI Chat tools yt_*).'
              }</p>
            </div>
          </div>
          <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">
            <span class="hb-pill ${yt.connected ? 'green' : 'amber'}">${yt.connected ? 'Đã kết nối' : 'Chưa đăng nhập'}</span>
            ${
              yt.connected
                ? `<button type="button" class="hb-btn sm" id="ytReloadBtn">${icon('refresh', 13)}<span>Tải lại kênh</span></button>
                   <button type="button" class="hb-btn sm danger" id="ytDiscBtn">Ngắt kết nối</button>`
                : ''
            }
          </div>
        </div>

        ${
          yt.connected && ch
            ? `<div class="hb-kpi-grid" style="margin-top:12px">
                <div class="hb-kpi-card"><div class="hb-kpi-label">Người đăng ký</div><div class="hb-kpi-num">${fmtNum(ch.subscribers)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Tổng lượt xem</div><div class="hb-kpi-num" style="color:var(--blue)">${fmtNum(ch.view_count)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Tổng video</div><div class="hb-kpi-num" style="color:var(--purple)">${fmtNum(ch.video_count)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Playlists</div><div class="hb-kpi-num" style="color:var(--teal)">${ytPlaylists.length}</div></div>
              </div>`
            : `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                <div class="hb-grid-2">
                  <div class="hb-field">
                    <label>Google OAuth Client ID</label>
                    <input class="hb-input" id="ytCid" value="${esc(yt.client_id || '')}" placeholder="xxxx.apps.googleusercontent.com">
                  </div>
                  <div class="hb-field">
                    <label>Google OAuth Client Secret ${yt.client_secret_masked ? `(${esc(yt.client_secret_masked)})` : ''}</label>
                    <input class="hb-input" id="ytCsec" type="password" placeholder="GOCSPX-... (để trống nếu giữ nguyên)">
                  </div>
                </div>
                <div class="hb-field">
                  <label>Authorized Redirect URI (dán vào Google Cloud Console → OAuth Client Web)</label>
                  <div style="display:flex;gap:6px">
                    <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
                    <button type="button" class="hb-btn sm" id="ytCopyRedir">${icon('copy', 13)}<span>Sao chép</span></button>
                  </div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px">
                  <button type="button" class="hb-btn primary" id="ytOauthBtn">${icon('globe', 14)}<span>Đăng nhập bằng Google (OAuth 2.0) →</span></button>
                  <label class="hb-btn" style="cursor:pointer;margin:0">
                    ${icon('upload', 14)}<span>Nạp file client_secret.json</span>
                    <input type="file" id="ytJsonFile" accept=".json" style="display:none">
                  </label>
                  <details style="margin-left:auto;font-size:12px;color:var(--text-muted)">
                    <summary style="cursor:pointer">Hoặc dán Refresh Token thủ công</summary>
                    <div style="display:flex;gap:6px;margin-top:6px">
                      <input class="hb-input" id="ytRtok" placeholder="1//0g..." style="min-width:220px">
                      <button type="button" class="hb-btn sm" id="ytSaveManualBtn">Lưu token</button>
                    </div>
                  </details>
                </div>
              </div>`
        }
      </div>

      ${
        yt.connected
          ? `
        <!-- Upload Video Form -->
        <div class="hb-card" style="margin-bottom:16px">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Đăng Video lên YouTube (Video thường &amp; Shorts)</h3>
              <p class="hb-card-desc">Tải trực tiếp file video từ máy tính qua Resumable Upload API, kèm ảnh thu nhỏ, hẹn giờ đăng và chèn nhanh link Affiliate.</p>
            </div>
            ${affLinks.length ? `<button type="button" class="hb-btn sm" id="ytInsertAffBtn">${icon('link', 13)}<span>Chèn Link Affiliate vào mô tả</span></button>` : ''}
          </div>
          <div class="hb-grid-2" style="margin-top:10px">
            <div class="hb-field">
              <label>File Video (.mp4, .mov, .mkv, .webm)</label>
              <input type="file" class="hb-input" id="ytUpVideo" accept="video/*">
            </div>
            <div class="hb-field">
              <label>Ảnh Thumbnail tuỳ chọn (.jpg, .png)</label>
              <input type="file" class="hb-input" id="ytUpThumb" accept="image/jpeg,image/png,image/webp">
            </div>
          </div>
          <div class="hb-field">
            <label>Tiêu đề video (thêm #Shorts nếu là video dọc ngắn)</label>
            <input class="hb-input" id="ytUpTitle" maxlength="100" placeholder="Ví dụ: Top 5 công cụ AI kiếm tiền 2026 #Shorts">
          </div>
          <div class="hb-field">
            <label>Mô tả video (có thể gắn link Affiliate, timestamps, hashtags)</label>
            <textarea class="hb-textarea" id="ytUpDesc" rows="4" placeholder="Mô tả nội dung video + link sản phẩm..."></textarea>
          </div>
          <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(170px, 1fr));gap:10px">
            <div class="hb-field">
              <label>Tags (cách nhau dấu phẩy)</label>
              <input class="hb-input" id="ytUpTags" placeholder="ai, review, affiliate">
            </div>
            <div class="hb-field">
              <label>Danh mục</label>
              <select class="hb-select" id="ytUpCat">
                <option value="22">People &amp; Blogs (22)</option>
                <option value="28">Science &amp; Tech (28)</option>
                <option value="27">Education (27)</option>
                <option value="26">Howto &amp; Style (26)</option>
                <option value="24">Entertainment (24)</option>
                <option value="20">Gaming (20)</option>
              </select>
            </div>
            <div class="hb-field">
              <label>Chế độ hiển thị</label>
              <select class="hb-select" id="ytUpPriv">
                <option value="private" selected>Riêng tư (Private — an toàn)</option>
                <option value="unlisted">Không công khai (Unlisted)</option>
                <option value="public">Công khai ngay (Public)</option>
              </select>
            </div>
            <div class="hb-field">
              <label>Hẹn giờ công khai (tuỳ chọn)</label>
              <input type="datetime-local" class="hb-input" id="ytUpSchedule">
            </div>
          </div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;flex-wrap:wrap;gap:8px">
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer">
              <input type="checkbox" id="ytUpKids"> Nội dung dành cho trẻ em (Made for Kids)
            </label>
            <button type="button" class="hb-btn primary" id="ytUploadSubmitBtn" ${ytUploading ? 'disabled' : ''}>
              ${icon('upload', 14)}<span>${ytUploading ? 'Đang tải video lên YouTube...' : 'Đăng video lên YouTube'}</span>
            </button>
          </div>
        </div>

        <!-- Videos List -->
        <div class="hb-sec-head" style="display:flex;justify-content:space-between;align-items:center">
          <h2 class="hb-sec-title">Video trên kênh (${ytVideos.length})</h2>
          <button type="button" class="hb-btn sm" id="ytNewPlBtn">${icon('plus', 13)}<span>Tạo Playlist mới</span></button>
        </div>

        ${
          ytLoading && !ytVideos.length
            ? `<div class="hb-card" style="text-align:center;padding:32px;color:var(--text-muted)">Đang tải danh sách video YouTube...</div>`
            : !ytVideos.length
            ? `<div class="hb-card" style="text-align:center;padding:32px;color:var(--text-muted)">Chưa có video nào (hoặc bấm Tải lại kênh).</div>`
            : `<div class="hb-table-wrap" style="margin-bottom:16px">
                <table class="hb-table">
                  <thead><tr><th>Video</th><th>Trạng thái</th><th>Lượt xem</th><th>Thích / Bình luận</th><th>Ngày đăng</th><th>Thao tác</th></tr></thead>
                  <tbody>
                    ${ytVideos
                      .map(
                        (v) => `
                        <tr>
                          <td>
                            <div style="display:flex;align-items:center;gap:10px;max-width:360px">
                              ${v.thumbnail ? `<img src="${esc(v.thumbnail)}" alt="" style="width:72px;height:40px;border-radius:6px;object-fit:cover;flex-shrink:0">` : ''}
                              <div style="min-width:0">
                                <a href="${esc(v.url)}" target="_blank" rel="noopener" style="color:var(--text);font-weight:500;text-decoration:none;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.title)}</a>
                                <span style="font-size:11px;color:var(--text-dim);font-family:var(--font-mono)">${esc(v.video_id)}</span>
                              </div>
                            </div>
                          </td>
                          <td><span class="hb-pill ${v.privacy === 'public' ? 'green' : v.privacy === 'unlisted' ? 'blue' : 'amber'}">${esc(v.privacy)}</span></td>
                          <td style="font-weight:600">${fmtNum(v.views)}</td>
                          <td style="font-size:12.5px;color:var(--text-secondary)">👍 ${fmtNum(v.likes)} · 💬 ${fmtNum(v.comments)}</td>
                          <td style="font-size:12px;color:var(--text-muted)">${fmtDate(v.published_at)}</td>
                          <td>
                            <div style="display:flex;gap:4px">
                              <button type="button" class="hb-btn sm ghost" data-yt-edit="${esc(v.video_id)}" title="Sửa tiêu đề / mô tả / quyền">${icon('edit', 13)}</button>
                              <button type="button" class="hb-btn sm ghost" data-yt-thumb="${esc(v.video_id)}" title="Đổi Thumbnail">${icon('upload', 13)}</button>
                              <button type="button" class="hb-btn sm ghost" data-yt-cmt="${esc(v.video_id)}" title="Xem & trả lời bình luận">${icon('chat', 13)}</button>
                              <button type="button" class="hb-btn sm ghost" data-yt-del="${esc(v.video_id)}" title="Xoá vĩnh viễn" style="color:var(--red)">${icon('trash', 13)}</button>
                            </div>
                          </td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }

        ${
          ytPlaylists.length
            ? `<div class="hb-sec-head"><h2 class="hb-sec-title">Danh sách phát (Playlists)</h2></div>
               <div class="hb-grid-3">
                 ${ytPlaylists
                   .map(
                     (p) => `
                     <div class="hb-card">
                       <div class="hb-card-head">
                         <a href="${esc(p.url)}" target="_blank" rel="noopener" style="font-weight:600;color:var(--text);text-decoration:none">${esc(p.title)} ↗</a>
                         <span class="hb-pill">${p.item_count} video</span>
                       </div>
                       <p class="hb-card-desc">${esc(p.description || p.privacy)}</p>
                     </div>
                   `
                   )
                   .join('')}
               </div>`
            : ''
        }
      `
          : ''
      }
    `;

    // Bind events
    const copyRedir = stage.querySelector('#ytCopyRedir');
    if (copyRedir) copyRedir.onclick = () => copyText(redir, 'YouTube Redirect URI');

    const jsonInp = stage.querySelector('#ytJsonFile');
    if (jsonInp) {
      jsonInp.onchange = async (e) => {
        const f = e.target.files?.[0];
        if (!f) return;
        try {
          const j = JSON.parse(await f.text());
          const box = j.web || j.installed || j;
          if (box.client_id) stage.querySelector('#ytCid').value = box.client_id;
          if (box.client_secret) stage.querySelector('#ytCsec').value = box.client_secret;
          toast('Đã tự động điền Client ID & Secret từ file JSON!', 'success');
        } catch {
          toast('File JSON không đúng định dạng OAuth Client của Google.', 'error');
        }
      };
    }

    const oauthBtn = stage.querySelector('#ytOauthBtn');
    if (oauthBtn) {
      oauthBtn.onclick = async () => {
        try {
          const r = await api.ytOauthStart({
            client_id: stage.querySelector('#ytCid').value.trim(),
            client_secret: stage.querySelector('#ytCsec').value.trim(),
          });
          openOauthPopup(r.auth_url, 'youtube_oauth');
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const manualBtn = stage.querySelector('#ytSaveManualBtn');
    if (manualBtn) {
      manualBtn.onclick = async () => {
        try {
          await api.ytSaveConfig({
            client_id: stage.querySelector('#ytCid').value.trim(),
            client_secret: stage.querySelector('#ytCsec').value.trim(),
            refresh_token: stage.querySelector('#ytRtok').value.trim(),
          });
          toast('Đã lưu thông tin YouTube!', 'success');
          await loadAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const relBtn = stage.querySelector('#ytReloadBtn');
    if (relBtn) relBtn.onclick = loadYouTubeData;

    const discBtn = stage.querySelector('#ytDiscBtn');
    if (discBtn) {
      discBtn.onclick = async () => {
        if (!confirm('Ngắt kết nối tài khoản YouTube hiện tại?')) return;
        await api.ytDisconnect();
        ytVideos = [];
        ytPlaylists = [];
        toast('Đã ngắt kết nối YouTube', 'success');
        await loadAll();
      };
    }

    const insertAffBtn = stage.querySelector('#ytInsertAffBtn');
    if (insertAffBtn) {
      insertAffBtn.onclick = () => {
        const desc = stage.querySelector('#ytUpDesc');
        if (!desc) return;
        const block = affLinks
          .slice(0, 5)
          .map((l) => `👉 ${l.title}: ${l.promo_url}`)
          .join('\n');
        desc.value = (desc.value ? desc.value.trim() + '\n\n' : '') + '🛒 Sản phẩm đề xuất trong video:\n' + block;
        toast('Đã chèn link từ Kho Affiliate vào mô tả!', 'success');
      };
    }

    const upBtn = stage.querySelector('#ytUploadSubmitBtn');
    if (upBtn) {
      upBtn.onclick = async () => {
        const vf = stage.querySelector('#ytUpVideo').files?.[0];
        if (!vf) return toast('Hãy chọn file video trước khi đăng.', 'error');
        const fd = new FormData();
        fd.append('video', vf);
        const tf = stage.querySelector('#ytUpThumb').files?.[0];
        if (tf) fd.append('thumbnail', tf);
        fd.append('title', stage.querySelector('#ytUpTitle').value.trim() || vf.name);
        fd.append('description', stage.querySelector('#ytUpDesc').value);
        fd.append('tags', stage.querySelector('#ytUpTags').value);
        fd.append('category_id', stage.querySelector('#ytUpCat').value);
        fd.append('privacy', stage.querySelector('#ytUpPriv').value);
        const sched = stage.querySelector('#ytUpSchedule').value;
        if (sched) fd.append('publish_at', new Date(sched).toISOString());
        fd.append('made_for_kids', stage.querySelector('#ytUpKids').checked ? '1' : '0');

        ytUploading = true;
        draw();
        try {
          const r = await api.ytUpload(fd);
          toast(`Đăng video thành công! (${r.video_id})`, 'success');
          await Promise.all([loadYouTubeData(), loadUploads()]);
        } catch (e) {
          toast(`Đăng video thất bại: ${e.message}`, 'error');
        } finally {
          ytUploading = false;
          draw();
        }
      };
    }

    const plBtn = stage.querySelector('#ytNewPlBtn');
    if (plBtn) plBtn.onclick = openCreatePlaylistModal;

    stage.querySelectorAll('[data-yt-edit]').forEach((b) => {
      b.onclick = () => {
        const v = ytVideos.find((x) => x.video_id === b.dataset.ytEdit);
        if (v) openYtEditModal(v);
      };
    });
    stage.querySelectorAll('[data-yt-thumb]').forEach((b) => {
      b.onclick = () => {
        const v = ytVideos.find((x) => x.video_id === b.dataset.ytThumb);
        if (v) openYtThumbModal(v);
      };
    });
    stage.querySelectorAll('[data-yt-cmt]').forEach((b) => {
      b.onclick = () => {
        const v = ytVideos.find((x) => x.video_id === b.dataset.ytCmt);
        if (v) openYtCommentsModal(v);
      };
    });
    stage.querySelectorAll('[data-yt-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Xoá VĨNH VIỄN video này khỏi kênh YouTube? Không thể hoàn tác!')) return;
        try {
          await api.ytDeleteVideo(b.dataset.ytDel);
          toast('Đã xoá video khỏi YouTube', 'success');
          await loadYouTubeData();
        } catch (e) {
          toast(`Lỗi xoá: ${e.message}`, 'error');
        }
      };
    });
  }

  // ═══════════════════ TAB 2: TIKTOK VIDEO STUDIO ═══════════════════

  function renderTikTokTab(stage) {
    const tt = status?.tiktok_creator || {};
    const prof = tt.profile;
    const redir = status?.redirects?.tiktok_creator || `${location.origin}/creator/tiktok/oauth/callback`;

    stage.innerHTML = `
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div style="display:flex;align-items:center;gap:12px">
            ${prof?.avatar_url ? `<img src="${esc(prof.avatar_url)}" alt="" style="width:44px;height:44px;border-radius:50%;object-fit:cover">` : `<span class="hb-avatar purple">${icon('video', 18)}</span>`}
            <div>
              <h3 class="hb-card-title">${tt.connected ? esc(prof?.display_name || prof?.username || 'Tài khoản TikTok đã kết nối') : 'Đăng nhập TikTok Creator (OAuth 2.0 + PKCE)'}</h3>
              <p class="hb-card-desc">${
                tt.connected
                  ? `@${esc(prof?.username || 'creator')} · Đẩy video vào Hộp thư Nháp (để gắn giỏ hàng Affiliate) hoặc Đăng thẳng lên kênh.`
                  : 'Sử dụng TikTok Login Kit + Content Posting API v2 chính chủ từ developers.tiktok.com.'
              }</p>
            </div>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <span class="hb-pill ${tt.connected ? 'green' : 'amber'}">${tt.connected ? 'Đã kết nối' : 'Chưa đăng nhập'}</span>
            ${
              tt.connected
                ? `<button type="button" class="hb-btn sm" id="ttReloadBtn">${icon('refresh', 13)}<span>Làm mới</span></button>
                   <button type="button" class="hb-btn sm danger" id="ttDiscBtn">Ngắt kết nối</button>`
                : ''
            }
          </div>
        </div>

        ${
          tt.connected && prof
            ? `<div class="hb-kpi-grid" style="margin-top:12px">
                <div class="hb-kpi-card"><div class="hb-kpi-label">Followers</div><div class="hb-kpi-num">${fmtNum(prof.follower_count)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Tổng lượt thích</div><div class="hb-kpi-num" style="color:var(--pink)">${fmtNum(prof.likes_count)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Video đã đăng</div><div class="hb-kpi-num" style="color:var(--purple)">${fmtNum(prof.video_count)}</div></div>
                <div class="hb-kpi-card"><div class="hb-kpi-label">Đang theo dõi</div><div class="hb-kpi-num">${fmtNum(prof.following_count)}</div></div>
              </div>`
            : `<div style="margin-top:12px;padding-top:12px;border-top:1px solid var(--border)">
                <div class="hb-grid-2">
                  <div class="hb-field">
                    <label>TikTok Client Key</label>
                    <input class="hb-input" id="ttCkey" value="${esc(tt.client_key || '')}" placeholder="awxxxxxxxxxxxxxx">
                  </div>
                  <div class="hb-field">
                    <label>TikTok Client Secret ${tt.client_secret_masked ? `(${esc(tt.client_secret_masked)})` : ''}</label>
                    <input class="hb-input" id="ttCsec" type="password" placeholder="Dán Client Secret...">
                  </div>
                </div>
                <div class="hb-field">
                  <label>Redirect URI (khai trong developers.tiktok.com → Login Kit → Redirect URI)</label>
                  <div style="display:flex;gap:6px">
                    <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
                    <button type="button" class="hb-btn sm" id="ttCopyRedir">${icon('copy', 13)}<span>Sao chép</span></button>
                  </div>
                </div>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:10px">
                  <button type="button" class="hb-btn primary" id="ttOauthBtn">${icon('globe', 14)}<span>Đăng nhập bằng TikTok (OAuth 2.0) →</span></button>
                  <details style="margin-left:auto;font-size:12px;color:var(--text-muted)">
                    <summary style="cursor:pointer">Hoặc dán Access Token thủ công</summary>
                    <div style="display:flex;gap:6px;margin-top:6px">
                      <input class="hb-input" id="ttAtok" placeholder="act...." style="min-width:220px">
                      <button type="button" class="hb-btn sm" id="ttSaveManualBtn">Lưu token</button>
                    </div>
                  </details>
                </div>
              </div>`
        }
      </div>

      ${
        tt.connected
          ? `
        <!-- TikTok Upload Form -->
        <div class="hb-card" style="margin-bottom:16px">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Đăng Video lên TikTok (Content Posting API v2)</h3>
              <p class="hb-card-desc"><b>Mẹo làm Affiliate:</b> Chọn chế độ <b>Đẩy vào Hộp thư Nháp (Inbox Draft)</b> để video lên thẳng điện thoại, bạn chỉ cần gắn giỏ hàng sản phẩm Affiliate &amp; chọn nhạc hot rồi bấm Đăng.</p>
            </div>
          </div>

          <div class="hb-grid-2" style="margin-top:10px">
            <div class="hb-field">
              <label>File Video dọc (.mp4, .mov, .webm)</label>
              <input type="file" class="hb-input" id="ttUpVideo" accept="video/*">
            </div>
            <div class="hb-field">
              <label>Chế độ đăng</label>
              <select class="hb-select" id="ttUpMode">
                <option value="inbox" selected>Đẩy vào Hộp thư Nháp TikTok (Inbox Draft — Khuyên dùng cho Affiliate)</option>
                <option value="direct">Đăng thẳng lên kênh (Direct Post — cần app đã duyệt)</option>
              </select>
            </div>
          </div>

          <div class="hb-field">
            <label>Caption &amp; Hashtags (dùng cho Direct Post)</label>
            <textarea class="hb-textarea" id="ttUpTitle" rows="3" placeholder="Review chi tiết sản phẩm siêu hời #review #tiktokshop #xuhuong"></textarea>
          </div>

          <div class="hb-grid-2">
            <div class="hb-field">
              <label>Quyền riêng tư (Direct Post)</label>
              <select class="hb-select" id="ttUpPriv">
                <option value="SELF_ONLY">Chỉ mình tôi (SELF_ONLY — an toàn cho Sandbox)</option>
                <option value="FOLLOWER_OF_CREATOR">Người theo dõi</option>
                <option value="MUTUAL_FOLLOW_FRIENDS">Bạn bè</option>
                <option value="PUBLIC_TO_EVERYONE">Công khai (PUBLIC_TO_EVERYONE)</option>
              </select>
            </div>
            <div class="hb-field" style="display:flex;align-items:center;gap:14px;padding-top:18px;font-size:12.5px">
              <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0"><input type="checkbox" id="ttNoCmt"> Tắt bình luận</label>
              <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0"><input type="checkbox" id="ttNoDuet"> Tắt Duet</label>
              <label style="display:flex;align-items:center;gap:5px;cursor:pointer;margin:0"><input type="checkbox" id="ttNoStitch"> Tắt Stitch</label>
            </div>
          </div>

          <div style="display:flex;justify-content:space-between;align-items:center;margin-top:8px;flex-wrap:wrap;gap:8px">
            ${
              ttLastPublishId
                ? `<div style="display:flex;align-items:center;gap:6px;font-size:12px">
                     <span>Publish ID: <code>${esc(ttLastPublishId)}</code></span>
                     <button type="button" class="hb-btn sm" id="ttCheckStatusBtn">Kiểm tra trạng thái</button>
                   </div>`
                : `<span style="font-size:12px;color:var(--text-muted)">Hỗ trợ tự động chia chunk 10 MB cho video lớn.</span>`
            }
            <button type="button" class="hb-btn primary" id="ttUploadSubmitBtn" ${ttUploading ? 'disabled' : ''}>
              ${icon('upload', 14)}<span>${ttUploading ? 'Đang tải video lên TikTok...' : 'Tải video lên TikTok'}</span>
            </button>
          </div>
        </div>

        <!-- TikTok Videos -->
        <div class="hb-sec-head"><h2 class="hb-sec-title">Video gần đây trên kênh (${ttVideos.length})</h2></div>
        ${
          ttLoading && !ttVideos.length
            ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Đang tải video TikTok...</div>`
            : !ttVideos.length
            ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Chưa có video nào hiển thị (hoặc app chưa được cấp scope <code>video.list</code>).</div>`
            : `<div class="hb-grid-3">
                ${ttVideos
                  .map(
                    (v) => `
                    <div class="hb-card" style="padding:12px">
                      ${v.cover_image_url ? `<img src="${esc(v.cover_image_url)}" alt="" style="width:100%;height:150px;object-fit:cover;border-radius:8px;margin-bottom:8px">` : ''}
                      <div style="font-weight:600;font-size:13.5px;margin-bottom:4px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(v.title || v.video_description || '(Không tiêu đề)')}</div>
                      <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">👁 ${fmtNum(v.view_count)} · ❤️ ${fmtNum(v.like_count)} · 💬 ${fmtNum(v.comment_count)} · ↗ ${fmtNum(v.share_count)}</div>
                      <div style="display:flex;justify-content:space-between;align-items:center;font-size:11.5px;color:var(--text-dim)">
                        <span>${fmtDate(v.create_time)}</span>
                        ${v.share_url ? `<a href="${esc(v.share_url)}" target="_blank" rel="noopener" style="color:var(--accent)">Mở TikTok ↗</a>` : ''}
                      </div>
                    </div>
                  `
                  )
                  .join('')}
              </div>`
        }
      `
          : ''
      }
    `;

    const cRedir = stage.querySelector('#ttCopyRedir');
    if (cRedir) cRedir.onclick = () => copyText(redir, 'TikTok Redirect URI');

    const oaBtn = stage.querySelector('#ttOauthBtn');
    if (oaBtn) {
      oaBtn.onclick = async () => {
        try {
          const r = await api.ttOauthStart({
            client_key: stage.querySelector('#ttCkey').value.trim(),
            client_secret: stage.querySelector('#ttCsec').value.trim(),
          });
          openOauthPopup(r.auth_url, 'tiktok_oauth');
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const manBtn = stage.querySelector('#ttSaveManualBtn');
    if (manBtn) {
      manBtn.onclick = async () => {
        try {
          await api.ttSaveConfig({
            client_key: stage.querySelector('#ttCkey').value.trim(),
            client_secret: stage.querySelector('#ttCsec').value.trim(),
            access_token: stage.querySelector('#ttAtok').value.trim(),
          });
          toast('Đã lưu token TikTok Creator!', 'success');
          await loadAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const rel = stage.querySelector('#ttReloadBtn');
    if (rel) rel.onclick = loadTikTokData;

    const disc = stage.querySelector('#ttDiscBtn');
    if (disc) {
      disc.onclick = async () => {
        if (!confirm('Ngắt kết nối tài khoản TikTok Creator?')) return;
        await api.ttDisconnect();
        ttVideos = [];
        toast('Đã ngắt kết nối TikTok Creator', 'success');
        await loadAll();
      };
    }

    const upBtn = stage.querySelector('#ttUploadSubmitBtn');
    if (upBtn) {
      upBtn.onclick = async () => {
        const vf = stage.querySelector('#ttUpVideo').files?.[0];
        if (!vf) return toast('Hãy chọn file video.', 'error');
        const fd = new FormData();
        fd.append('video', vf);
        fd.append('title', stage.querySelector('#ttUpTitle').value.trim() || vf.name);
        fd.append('mode', stage.querySelector('#ttUpMode').value);
        fd.append('privacy_level', stage.querySelector('#ttUpPriv').value);
        fd.append('disable_comment', stage.querySelector('#ttNoCmt').checked ? '1' : '0');
        fd.append('disable_duet', stage.querySelector('#ttNoDuet').checked ? '1' : '0');
        fd.append('disable_stitch', stage.querySelector('#ttNoStitch').checked ? '1' : '0');

        ttUploading = true;
        draw();
        try {
          const r = await api.ttUpload(fd);
          ttLastPublishId = r.publish_id || '';
          toast(r.message || 'Đã gửi video lên TikTok!', 'success');
          await loadUploads();
        } catch (e) {
          toast(`Lỗi đăng video TikTok: ${e.message}`, 'error');
        } finally {
          ttUploading = false;
          draw();
        }
      };
    }

    const chkBtn = stage.querySelector('#ttCheckStatusBtn');
    if (chkBtn) {
      chkBtn.onclick = async () => {
        try {
          const r = await api.ttPublishStatus(ttLastPublishId);
          toast(`Trạng thái TikTok: ${r.status?.status || JSON.stringify(r.status)}`, 'success');
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }
  }

  // ═══════════════════ TAB 3: TIKTOK AFFILIATE (KIẾM TIỀN) ═══════════════════

  function renderAffiliateTab(stage) {
    const aff = status?.tiktok_affiliate || {};
    const redir = status?.redirects?.tiktok_affiliate || `${location.origin}/creator/tiktok-affiliate/oauth/callback`;

    stage.innerHTML = `
      <!-- Affiliate Connection -->
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Kết nối TikTok Shop &amp; Affiliate API v2</h3>
            <p class="hb-card-desc">Tìm sản phẩm hoa hồng cao, tạo link tiếp thị liên kết 1 chạm và theo dõi đơn hàng hoa hồng (tự đồng bộ với AI tools <code>tiktok_affiliate_*</code>).</p>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <span class="hb-pill ${aff.connected ? 'green' : 'amber'}">${aff.connected ? 'API Đã kết nối' : 'Chưa nối API'}</span>
            ${
              aff.connected
                ? `<button type="button" class="hb-btn sm" id="affShopsBtn">Lấy Shop Cipher</button>
                   <button type="button" class="hb-btn sm danger" id="affDiscBtn">Ngắt kết nối</button>`
                : ''
            }
          </div>
        </div>

        <details ${aff.connected ? '' : 'open'} style="margin-top:10px">
          <summary style="cursor:pointer;font-size:12.5px;color:var(--text-secondary);font-weight:500">Cấu hình kết nối TikTok Shop Partner Center</summary>
          <div class="hb-grid-2" style="margin-top:10px">
            <div class="hb-field">
              <label>App Key</label>
              <input class="hb-input" id="affKey" value="${esc(aff.app_key || '')}" placeholder="Dán App Key từ partner.tiktokshop.com...">
            </div>
            <div class="hb-field">
              <label>App Secret ${aff.app_secret_masked ? `(${esc(aff.app_secret_masked)})` : ''}</label>
              <input class="hb-input" id="affSec" type="password" placeholder="Dán App Secret...">
            </div>
            <div class="hb-field">
              <label>Access Token (nếu đã có sẵn)</label>
              <input class="hb-input" id="affTok" type="password" placeholder="ROW_... / TTP_...">
            </div>
            <div class="hb-field">
              <label>Shop Cipher (tuỳ chọn cho tính năng Shop)</label>
              <input class="hb-input" id="affCipher" value="${esc(aff.shop_cipher || '')}" placeholder="TTP_...">
            </div>
          </div>
          <div class="hb-field">
            <label>Redirect URL khai báo trong TikTok Shop Partner Center</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="affCopyRedir">${icon('copy', 13)}<span>Sao chép</span></button>
            </div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:8px">
            <button type="button" class="hb-btn primary" id="affOauthBtn">${icon('globe', 14)}<span>Uỷ quyền OAuth TikTok Shop →</span></button>
            <button type="button" class="hb-btn" id="affSaveBtn">Lưu cấu hình / Token</button>
          </div>
        </details>
      </div>

      ${
        aff.connected
          ? `
        <!-- Product Finder & Orders -->
        <div class="hb-grid-2" style="margin-bottom:16px">
          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">Tìm sản phẩm Affiliate hoa hồng cao</h3>
              <span class="hb-pill green">Creator Open API</span>
            </div>
            <div style="display:flex;gap:6px;margin-top:8px">
              <input class="hb-input" id="affSearchKw" placeholder="Nhập từ khoá sản phẩm (vd: tai nghe, kem chống nắng)..." style="flex:1">
              <button type="button" class="hb-btn primary" id="affSearchBtn" ${affSearching ? 'disabled' : ''}>${affSearching ? 'Đang tìm...' : 'Tìm sản phẩm'}</button>
            </div>
            <div style="margin-top:12px;max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px">
              ${
                !affSearchResults.length
                  ? `<div style="font-size:12.5px;color:var(--text-muted);padding:12px 0">Nhập từ khoá để tìm các sản phẩm đang mở chiến dịch Affiliate trên TikTok Shop.</div>`
                  : affSearchResults
                      .map((p) => {
                        const pid = p.id || p.product_id || '';
                        const title = p.title || p.product_name || '(Sản phẩm)';
                        const comm = p.commission?.rate || p.commission_rate || '';
                        const price = p.price?.sale_price?.amount || p.original_price?.minimum_amount || '';
                        return `
                          <div style="padding:10px;border:1px solid var(--border);border-radius:8px;display:flex;justify-content:space-between;gap:10px;align-items:center">
                            <div style="min-width:0">
                              <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(title)}</div>
                              <div style="font-size:12px;color:var(--text-muted)">ID: <code>${esc(pid)}</code>${price ? ` · Giá: <b>${esc(String(price))}</b>` : ''}${comm ? ` · Hoa hồng: <b style="color:var(--green)">${esc(String(comm))}</b>` : ''}</div>
                            </div>
                            <button type="button" class="hb-btn sm primary" data-gen-pid="${esc(pid)}" data-gen-title="${esc(title)}" data-gen-price="${esc(String(price))}" data-gen-comm="${esc(String(comm))}">Tạo Link</button>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>

          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">Đơn hàng &amp; Hoa hồng Affiliate</h3>
              <div style="display:flex;gap:6px">
                <select class="hb-select" id="affOrderDays" style="height:28px;font-size:12px">
                  <option value="7" ${affOrderDays === 7 ? 'selected' : ''}>7 ngày</option>
                  <option value="14" ${affOrderDays === 14 ? 'selected' : ''}>14 ngày</option>
                  <option value="30" ${affOrderDays === 30 ? 'selected' : ''}>30 ngày</option>
                </select>
                <button type="button" class="hb-btn sm" id="affLoadOrdersBtn">${icon('refresh', 13)}<span>Tải đơn</span></button>
              </div>
            </div>
            <div style="margin-top:10px;max-height:360px;overflow-y:auto">
              ${
                !affOrders.length
                  ? `<div style="font-size:12.5px;color:var(--text-muted);padding:12px 0">Bấm <b>Tải đơn</b> để xem danh sách đơn hàng Affiliate và hoa hồng trong ${affOrderDays} ngày qua.</div>`
                  : `<table class="hb-table">
                      <thead><tr><th>Mã đơn</th><th>Trạng thái</th><th>Hoa hồng ước tính</th></tr></thead>
                      <tbody>
                        ${affOrders
                          .map((o) => `
                            <tr>
                              <td style="font-family:var(--font-mono);font-size:11.5px">${esc(o.id || o.order_id || '—')}</td>
                              <td><span class="hb-pill blue">${esc(o.status || '—')}</span></td>
                              <td style="color:var(--green);font-weight:600">${esc(String(o.estimated_commission_base?.amount || o.commission_amount || '—'))}</td>
                            </tr>
                          `)
                          .join('')}
                      </tbody>
                    </table>`
              }
            </div>
          </div>
        </div>
      `
          : ''
      }

      <!-- Personal Affiliate Link Vault (always works even without Partner API!) -->
      <div class="hb-card">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Kho Link Affiliate cá nhân (${affLinks.length})</h3>
            <p class="hb-card-desc">Lưu trữ tập trung tất cả link tiếp thị liên kết (TikTok, YouTube Shopping, Shopee...) để copy nhanh hoặc chèn tự động vào mô tả video khi đăng.</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <input class="hb-input" id="affLinkFilter" value="${esc(affLinkQuery)}" placeholder="Tìm link / sản phẩm..." style="width:200px;height:30px">
            <button type="button" class="hb-btn sm primary" id="affAddLinkBtn">${icon('plus', 13)}<span>Thêm link Affiliate</span></button>
          </div>
        </div>

        ${
          !affLinks.length
            ? `<div style="text-align:center;padding:28px;color:var(--text-muted);font-size:13px">Chưa có link Affiliate nào. Bấm <b>Thêm link Affiliate</b> hoặc tạo link trực tiếp từ mục tìm sản phẩm ở trên.</div>`
            : `<div class="hb-table-wrap" style="margin-top:10px">
                <table class="hb-table">
                  <thead><tr><th>Sản phẩm / Chiến dịch</th><th>Nền tảng</th><th>Giá</th><th>Hoa hồng</th><th>Link Affiliate</th><th>Thao tác</th></tr></thead>
                  <tbody>
                    ${affLinks
                      .map(
                        (l) => `
                        <tr>
                          <td>
                            <div style="font-weight:500">${esc(l.title)}</div>
                            ${l.campaign ? `<span class="hb-tag purple">#${esc(l.campaign)}</span>` : ''}
                            ${l.note ? `<div style="font-size:11.5px;color:var(--text-muted);margin-top:2px">${esc(l.note)}</div>` : ''}
                          </td>
                          <td><span class="hb-pill ${l.platform === 'tiktok' ? 'purple' : l.platform === 'youtube' ? 'red' : 'amber'}">${esc(l.platform)}</span></td>
                          <td style="font-size:12.5px">${esc(l.price || '—')}</td>
                          <td style="color:var(--green);font-weight:600;font-size:12.5px">${esc(l.commission_rate || l.est_commission || '—')}</td>
                          <td style="max-width:220px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                            <a href="${esc(l.promo_url)}" target="_blank" rel="noopener" style="color:var(--accent);font-size:12px">${esc(l.promo_url)}</a>
                          </td>
                          <td>
                            <div style="display:flex;gap:4px">
                              <button type="button" class="hb-btn sm ghost" data-aff-copy="${esc(l.promo_url)}" title="Copy Link">${icon('copy', 13)}</button>
                              <button type="button" class="hb-btn sm ghost" data-aff-del="${esc(l.id)}" title="Xoá" style="color:var(--red)">${icon('trash', 13)}</button>
                            </div>
                          </td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    stage.querySelector('#affCopyRedir').onclick = () => copyText(redir, 'TikTok Shop Redirect URL');

    stage.querySelector('#affOauthBtn').onclick = async () => {
      try {
        const r = await api.affOauthStart({
          app_key: stage.querySelector('#affKey').value.trim(),
          app_secret: stage.querySelector('#affSec').value.trim(),
        });
        openOauthPopup(r.auth_url, 'tiktok_aff_oauth');
      } catch (e) {
        toast(e.message, 'error');
      }
    };

    stage.querySelector('#affSaveBtn').onclick = async () => {
      try {
        await api.affSaveConfig({
          app_key: stage.querySelector('#affKey').value.trim(),
          app_secret: stage.querySelector('#affSec').value.trim(),
          access_token: stage.querySelector('#affTok').value.trim(),
          shop_cipher: stage.querySelector('#affCipher').value.trim(),
        });
        toast('Đã lưu cấu hình TikTok Shop & Affiliate!', 'success');
        await loadAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    };

    const shopsBtn = stage.querySelector('#affShopsBtn');
    if (shopsBtn) {
      shopsBtn.onclick = async () => {
        try {
          const r = await api.affShops();
          toast(`Tìm thấy ${(r.shops || []).length} shop đã uỷ quyền!`, 'success');
          await loadAll();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const discBtn = stage.querySelector('#affDiscBtn');
    if (discBtn) {
      discBtn.onclick = async () => {
        if (!confirm('Ngắt kết nối TikTok Shop & Affiliate API?')) return;
        await api.affDisconnect();
        toast('Đã ngắt kết nối TikTok Shop & Affiliate', 'success');
        await loadAll();
      };
    }

    const searchBtn = stage.querySelector('#affSearchBtn');
    if (searchBtn) {
      searchBtn.onclick = async () => {
        const kw = stage.querySelector('#affSearchKw').value.trim();
        affSearching = true;
        draw();
        try {
          const r = await api.affSearch({ keyword: kw, limit: 20 });
          affSearchResults = r.products || [];
          if (!affSearchResults.length) toast('Không tìm thấy sản phẩm Affiliate phù hợp.', 'info');
        } catch (e) {
          toast(e.message, 'error');
        } finally {
          affSearching = false;
          draw();
        }
      };
    }

    stage.querySelectorAll('[data-gen-pid]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        try {
          const r = await api.affGenLink({
            product_id: b.dataset.genPid,
            title: b.dataset.genTitle,
            price: b.dataset.genPrice,
            commission_rate: b.dataset.genComm,
          });
          if (r.promotion_link) copyText(r.promotion_link, 'link Affiliate mới tạo');
          else toast('Đã tạo link Affiliate!', 'success');
          await loadAffiliateLinks();
          draw();
        } catch (e) {
          toast(e.message, 'error');
          b.disabled = false;
        }
      };
    });

    const ordBtn = stage.querySelector('#affLoadOrdersBtn');
    if (ordBtn) {
      ordBtn.onclick = async () => {
        affOrderDays = Number(stage.querySelector('#affOrderDays').value) || 14;
        try {
          const r = await api.affOrders(affOrderDays);
          affOrders = r.orders || [];
          toast(`Đã tải ${affOrders.length} đơn hàng Affiliate`, 'success');
          draw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    stage.querySelector('#affAddLinkBtn').onclick = openAddAffLinkModal;

    const flt = stage.querySelector('#affLinkFilter');
    let tmr;
    flt.oninput = (e) => {
      affLinkQuery = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(async () => {
        await loadAffiliateLinks();
        draw();
      }, 220);
    };

    stage.querySelectorAll('[data-aff-copy]').forEach((b) => {
      b.onclick = () => copyText(b.dataset.affCopy, 'link Affiliate');
    });
    stage.querySelectorAll('[data-aff-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Xoá link Affiliate này khỏi kho?')) return;
        await api.affDeleteLink(b.dataset.affDel);
        await loadAffiliateLinks();
        draw();
      };
    });
  }

  // ═══════════════════ HISTORY & SETUP GUIDE (RIÊNG TỪNG NỀN TẢNG) ═══════════════════

  function renderHistoryTab(stage) {
    const r = status?.redirects || {};
    const filteredUploads = uploads.filter((u) => (isYt ? u.platform === 'youtube' : u.platform === 'tiktok'));

    const guideHtml = isYt
      ? `
        <div class="hb-card" style="margin-bottom:18px">
          <div class="hb-card-head">
            <div>
              <h3 class="hb-card-title">Hướng dẫn tạo Google OAuth App cho YouTube (chỉ làm 1 lần)</h3>
              <p class="hb-card-desc">Dùng YouTube Data API v3 chính chủ để đăng video, sửa thumbnail, quản lý bình luận &amp; playlist.</p>
            </div>
            <a class="hb-btn sm primary" href="https://console.cloud.google.com/apis/library/youtube.googleapis.com" target="_blank" rel="noopener">Mở Google Cloud ↗</a>
          </div>
          <ol style="margin:10px 0 0;padding-left:18px;font-size:13px;color:var(--text-secondary);line-height:1.75">
            <li>Vào Google Cloud Console → Tạo Project mới (hoặc dùng project sẵn có) → Bật <b>YouTube Data API v3</b>.</li>
            <li>Vào <b>OAuth consent screen</b> → chọn <b>External</b> → thêm email Google của bạn vào mục <b>Test users</b>.</li>
            <li>Vào <b>Credentials → Create Credentials → OAuth client ID</b> → chọn loại <b>Web application</b>.</li>
            <li>Dán chính xác địa chỉ này vào <b>Authorized redirect URIs</b>:
              <div style="display:flex;gap:6px;margin:6px 0">
                <input class="hb-input" value="${esc(r.youtube || '')}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
                <button type="button" class="hb-btn sm" data-copy-redir="${esc(r.youtube || '')}">Sao chép</button>
              </div>
            </li>
            <li>Tải file <code>client_secret_*.json</code> rồi nạp vào tab <b>Kênh &amp; Đăng Video</b> → bấm <b>Đăng nhập bằng Google (OAuth 2.0)</b>.</li>
          </ol>
        </div>
      `
      : `
        <div class="hb-grid-2" style="margin-bottom:18px">
          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">1. TikTok Video API v2 (Đăng video)</h3>
              <a class="hb-btn sm" href="https://developers.tiktok.com/" target="_blank" rel="noopener">TikTok Dev ↗</a>
            </div>
            <ol style="margin:8px 0 0;padding-left:16px;font-size:12.5px;color:var(--text-secondary);line-height:1.7">
              <li>Vào <b>developers.tiktok.com</b> → Create App (dùng Sandbox để test ngay).</li>
              <li>Thêm sản phẩm <b>Login Kit</b> &amp; <b>Content Posting API</b> (bật scope <code>video.upload</code>, <code>video.publish</code>, <code>video.list</code>).</li>
              <li>Khai báo Redirect URI:
                <div style="display:flex;gap:6px;margin:6px 0">
                  <input class="hb-input" value="${esc(r.tiktok_creator || '')}" readonly style="flex:1;font-family:var(--font-mono);font-size:11.5px">
                  <button type="button" class="hb-btn sm" data-copy-redir="${esc(r.tiktok_creator || '')}">Copy</button>
                </div>
              </li>
              <li>Copy <b>Client Key</b> + <b>Client Secret</b> vào tab <b>TikTok Video</b> → bấm Đăng nhập.</li>
            </ol>
          </div>

          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">2. TikTok Affiliate API v2 (Kiếm tiền)</h3>
              <a class="hb-btn sm" href="https://partner.tiktokshop.com/" target="_blank" rel="noopener">Shop Partner ↗</a>
            </div>
            <ol style="margin:8px 0 0;padding-left:16px;font-size:12.5px;color:var(--text-secondary);line-height:1.7">
              <li>Vào <b>partner.tiktokshop.com</b> → Tạo ứng dụng <b>Creator / Affiliate</b> (hoặc Custom Seller).</li>
              <li>Bật quyền <b>Affiliate Creator API</b> (tìm sản phẩm, tạo link, xem đơn hoa hồng).</li>
              <li>Đặt Redirect URL:
                <div style="display:flex;gap:6px;margin:6px 0">
                  <input class="hb-input" value="${esc(r.tiktok_affiliate || '')}" readonly style="flex:1;font-family:var(--font-mono);font-size:11.5px">
                  <button type="button" class="hb-btn sm" data-copy-redir="${esc(r.tiktok_affiliate || '')}">Copy</button>
                </div>
              </li>
              <li>Copy <b>App Key</b> + <b>App Secret</b> vào tab <b>TikTok Affiliate</b> → bấm Uỷ quyền.</li>
            </ol>
          </div>
        </div>
      `;

    stage.innerHTML = `
      ${guideHtml}

      <div class="hb-sec-head"><h2 class="hb-sec-title">Lịch sử đăng Video ${isYt ? 'YouTube' : 'TikTok'} (${filteredUploads.length})</h2></div>
      ${
        !filteredUploads.length
          ? `<div class="hb-card" style="text-align:center;padding:28px;color:var(--text-muted);font-size:13px">Chưa có video ${isYt ? 'YouTube' : 'TikTok'} nào được đăng từ FuxRead-M.</div>`
          : `<div class="hb-table-wrap">
              <table class="hb-table">
                <thead><tr><th>Thời gian</th><th>Tiêu đề</th><th>Chế độ</th><th>ID / Link</th></tr></thead>
                <tbody>
                  ${filteredUploads
                    .map(
                      (u) => `
                      <tr>
                        <td style="font-size:12px;color:var(--text-muted)">${fmtDateTime(u.created_at)}</td>
                        <td style="font-weight:500">${esc(u.title)}</td>
                        <td><span class="hb-pill">${esc(u.privacy || u.mode)}</span></td>
                        <td>
                          ${
                            u.url
                              ? `<a href="${esc(u.url)}" target="_blank" rel="noopener" style="color:var(--accent)">Mở video ↗</a>`
                              : `<code style="font-size:11.5px">${esc(u.remote_id || '—')}</code>`
                          }
                        </td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    `;

    stage.querySelectorAll('[data-copy-redir]').forEach((b) => {
      b.onclick = () => copyText(b.dataset.copyRedir, 'Redirect URI');
    });
  }

  function draw() {
    const ytOk = Boolean(status?.youtube?.connected);
    const ttOk = Boolean(status?.tiktok_creator?.connected);
    const fbOk = Boolean(status?.facebook_pages?.connected);
    const affOk = Boolean(status?.tiktok_affiliate?.connected);
    const apOn = Boolean(factoryStatus?.autopilot?.enabled);
    const platUploadsCount = uploads.filter((u) => (isYt ? u.platform === 'youtube' : u.platform === 'tiktok')).length;

    root.innerHTML = `
      <div class="hb-page-head" style="margin-bottom:14px">
        <div>
          <h1 class="hb-page-title">${isYt ? 'YouTube Studio &amp; Xưởng Video AI' : 'TikTok Video, Affiliate &amp; Xưởng Video AI'}</h1>
          <p class="hb-page-sub">${
            isYt
              ? 'Tạo tự động YouTube Shorts 9:16 & Video 16:9 từ ý tưởng / tin tức nóng, đăng thực chiến qua Chrome YouTube Studio (không cần duyệt OAuth) hoặc YouTube Data API v3.'
              : 'Tạo tự động Video TikTok 9:16 từ ý tưởng / tin tức nóng, đăng thực chiến qua Chrome TikTok Studio (gắn giỏ hàng Affiliate) hoặc TikTok API v2 & Kho Affiliate.'
          }</p>
        </div>
        <div class="hb-page-actions">
          ${!isYt ? `<button type="button" class="hb-btn" id="crAddAffQuick">${icon('dollar', 14)}<span>Lưu Link Affiliate</span></button>` : ''}
          <button type="button" class="hb-btn primary" id="crRefreshAll">${icon('refresh', 14)}<span>Làm mới</span></button>
        </div>
      </div>

      <div class="hb-subtabs" id="crTabs">
        <button type="button" class="hb-subtab ${tab === 'factory' ? 'active' : ''}" data-ct="factory">
          ${icon('sparkles', 14)}<span>Xưởng Video AI (${factoryJobs.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'video_analyzer' ? 'active' : ''}" data-ct="video_analyzer">
          ${icon('eye', 14)}<span>Phân tích Video AI</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'radar' ? 'active' : ''}" data-ct="radar">
          ${icon('globe', 14)}<span>Radar Tin Tức (${factoryNews.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'autopilot' ? 'active' : ''}" data-ct="autopilot">
          ${icon('bot', 14)}<span>Auto-Pilot 24/7 ${apOn ? '●' : ''}</span>
        </button>
        ${
          isYt
            ? `
              <button type="button" class="hb-subtab ${tab === 'yt_studio' ? 'active' : ''}" data-ct="yt_studio">
                ${icon('video', 14)}<span>Kênh &amp; API YouTube ${ytOk ? '●' : ''}</span>
              </button>
              <button type="button" class="hb-subtab ${tab === 'yt_playbook' ? 'active' : ''}" data-ct="yt_playbook">
                ${icon('star', 14)}<span>Kế hoạch Hoạt Hình Sinh Tồn</span>
              </button>
              <button type="button" class="hb-subtab ${tab === 'yt_guide' ? 'active' : ''}" data-ct="yt_guide">
                ${icon('bookOpen', 14)}<span>Lịch sử &amp; Hướng dẫn (${platUploadsCount})</span>
              </button>
            `
            : `
              <button type="button" class="hb-subtab ${tab === 'tt_video' ? 'active' : ''}" data-ct="tt_video">
                ${icon('play', 14)}<span>TikTok API ${ttOk ? '●' : ''}</span>
              </button>
              <button type="button" class="hb-subtab ${tab === 'tt_affiliate' ? 'active' : ''}" data-ct="tt_affiliate">
                ${icon('dollar', 14)}<span>TikTok Affiliate (${affLinks.length}) ${affOk ? '●' : ''}</span>
              </button>
              <button type="button" class="hb-subtab ${tab === 'tt_guide' ? 'active' : ''}" data-ct="tt_guide">
                ${icon('bookOpen', 14)}<span>Lịch sử &amp; Hướng dẫn (${platUploadsCount})</span>
              </button>
            `
        }
      </div>

      <div id="crStage"></div>
    `;

    const quickAff = root.querySelector('#crAddAffQuick');
    if (quickAff) quickAff.onclick = openAddAffLinkModal;
    root.querySelector('#crRefreshAll').onclick = async () => {
      await loadAll();
      toast(`Đã làm mới ${isYt ? 'YouTube Studio' : 'TikTok & Affiliate'}`, 'success');
    };
    root.querySelectorAll('#crTabs .hb-subtab').forEach((b) => {
      b.onclick = async () => {
        tab = b.dataset.ct;
        draw();
        if (tab === 'yt_studio' && status?.youtube?.connected && !ytVideos.length) await loadYouTubeData();
        if (tab === 'tt_video' && status?.tiktok_creator?.connected && !ttVideos.length) await loadTikTokData();
        if (tab === 'yt_guide' || tab === 'tt_guide') { await loadUploads(); draw(); }
        if (tab === 'autopilot') await refreshAutopilot();
        if (tab === 'radar' && !factoryNews.length) await loadNews();
      };
    });

    const fCtx = {
      platform: curPlat,
      getFactoryStatus: () => factoryStatus,
      getFactoryJobs: () => factoryJobs,
      getFactoryNews: () => factoryNews,
      getAutopilotLogs: () => autopilotLogs,
      getAffLinks: () => affLinks,
      getPages: () => status?.facebook_pages?.pages || [],
      isFbConnected: () => fbOk,
      isYtConnected: () => ytOk,
      isTtConnected: () => ttOk,
      getSelectedPageId: () => (status?.facebook_pages?.pages?.[0]?.id || ''),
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

    const stage = root.querySelector('#crStage');
    if (tab === 'factory') renderFactoryTab(stage, fCtx);
    else if (tab === 'video_analyzer') renderVideoAnalyzerTab(stage, fCtx);
    else if (tab === 'radar') renderNewsRadarTab(stage, fCtx);
    else if (tab === 'autopilot') renderAutopilotTab(stage, fCtx);
    else if (isYt) {
      if (tab === 'yt_studio') renderYouTubeTab(stage);
      else if (tab === 'yt_playbook') renderSurvivalPlaybookTab(stage, fCtx);
      else renderHistoryTab(stage);
    } else {
      if (tab === 'tt_video') renderTikTokTab(stage);
      else if (tab === 'tt_affiliate') renderAffiliateTab(stage);
      else renderHistoryTab(stage);
    }
  }

  draw();
  loadAll();
}

export function renderYouTubeStudio(root, ctx) {
  return renderCreator(root, ctx, 'youtube');
}

export function renderTikTokStudio(root, ctx) {
  return renderCreator(root, ctx, 'tiktok');
}
