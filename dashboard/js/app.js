// FuxRead-M — Harbor Application Shell, Navigation, Command Palette & Live Sync
import { api } from './api.js?v=15';
import { icon } from './icons.js?v=8';
import { store, esc, toast, openModal, closeModal, onStore } from './store.js';
import { initI18nObserver, setLanguage, setTranslateContent, getLang, isTranslateContentOn, scheduleI18n, applyI18n, t } from './i18n.js?v=3';

import { renderHome } from './views/home.js?v=2';
import { renderChat } from './views/chat.js?v=2';
import { renderTasks } from './views/tasks.js?v=2';
import { renderBrain } from './views/brain.js?v=4';
import { renderDbFlow } from './views/db_flow.js?v=1';
import { renderModels } from './views/models.js?v=2';
import { renderStudio } from './views/studio.js';
import { renderHub } from './views/hub.js?v=2';
import { renderGuides } from './views/guides.js?v=1';
import { renderFbPersonal } from './views/fb_personal.js?v=7';
import { renderFanpage } from './views/fanpage.js?v=4';
import { renderYouTubeStudio, renderTikTokStudio } from './views/creator.js?v=5';
import { renderShopee } from './views/shopee.js?v=2';
import { renderSettings } from './views/settings.js?v=2';

const ROUTES = {
  home: { title: 'Home', crumb: ['Home'], render: renderHome },
  chat: { title: 'Chat & Voice', crumb: ['Personal', 'Chat & Voice'], flush: true, render: renderChat },
  tasks: { title: 'My Tasks', crumb: ['Workspace', 'Tasks'], render: renderTasks },
  board: { title: 'Kanban Board', crumb: ['Brains', 'Kanban Board'], render: (el) => renderTasks(el, 'board') },
  timeline: { title: 'Timeline', crumb: ['Workspace', 'Timeline'], render: (el) => renderTasks(el, 'timeline') },
  brain: { title: 'Second Brain', crumb: ['Brains', 'Vault & Graph'], flush: true, render: renderBrain },
  'db-flow': { title: 'Database Flow', crumb: ['Workspace', 'Database Flow'], flush: true, render: renderDbFlow },
  'fb-personal': { title: 'FB Đã lưu & Share', crumb: ['Personal', 'FB Đã lưu & Share'], render: renderFbPersonal },
  fanpage: { title: 'Facebook Fanpage', crumb: ['Personal', 'Facebook Fanpage'], render: renderFanpage },
  youtube: { title: 'YouTube Studio', crumb: ['Personal', 'YouTube Studio'], render: renderYouTubeStudio },
  tiktok: { title: 'TikTok & Affiliate', crumb: ['Personal', 'TikTok & Affiliate'], render: renderTikTokStudio },
  shopee: { title: 'Shopee Seller & Affiliate', crumb: ['Personal', 'Shopee'], render: renderShopee },
  creator: { title: 'YouTube Studio', crumb: ['Personal', 'YouTube Studio'], render: renderYouTubeStudio },
  models: { title: 'AI Models', crumb: ['Workspace', '12 AI Providers'], render: renderModels },
  studio: { title: 'Agents & Workflows', crumb: ['Workspace', 'Agents & Workflows'], render: renderStudio },
  schedules: { title: 'Loops & Schedules', crumb: ['Workspace', 'Schedules'], render: (el) => renderStudio(el, 'schedules') },
  hub: { title: 'MCP Hub & Plugins', crumb: ['Workspace', 'MCP Hub'], render: renderHub },
  guides: { title: 'Kết nối Facebook & VPS', crumb: ['Workspace', 'Hướng dẫn Facebook & VPS'], render: renderGuides },
  chatbots: { title: 'Chatbots Inbox', crumb: ['Workspace', 'Chatbots'], render: (el) => renderHub(el, 'chatbots') },
  terminal: { title: 'Code & Terminal', crumb: ['Workspace', 'Terminal'], render: (el) => renderHub(el, 'terminal') },
  settings: { title: 'Settings', crumb: ['System', 'Settings'], render: renderSettings },
};

export function navigate(route, opts = {}) {
  if (!ROUTES[route]) route = 'home';
  if (route === store.route && !opts.force && !opts.subtab) {
    closeMobileNav();
    return;
  }
  store.route = route;
  if (opts.subtab) store.subtab = opts.subtab;
  if (location.hash !== `#${route}`) {
    history.replaceState(null, '', `#${route}`);
  }
  closeMobileNav();
  updateSidebarActive();
  renderTopbar();
  updateMobileActive();
  renderCurrentView();
}

function updateSidebarActive() {
  const nav = document.getElementById('sidebarNav');
  if (!nav || !nav.children.length) {
    renderSidebar();
    return;
  }
  nav.querySelectorAll('[data-route]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.route === store.route);
  });
  nav.querySelectorAll('[data-brain-open]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.brainOpen === store.activeBrain && store.route === 'brain');
  });
}

function updateMobileActive() {
  const mnav = document.getElementById('mobileNav');
  if (!mnav || !mnav.children.length) {
    renderMobileNav();
    return;
  }
  mnav.querySelectorAll('[data-mroute]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mroute === store.route);
  });
}

function renderCurrentView() {
  const root = document.getElementById('viewRoot');
  const def = ROUTES[store.route] || ROUTES.home;
  root.classList.toggle('flush', Boolean(def.flush));
  def.render(root, { navigate, refreshData });
  applyI18n(root);
}

function renderTopbar() {
  const def = ROUTES[store.route] || ROUTES.home;
  const bc = document.getElementById('topbarBreadcrumb');
  bc.innerHTML = def.crumb
    .map((c, idx) =>
      idx === def.crumb.length - 1
        ? `<span class="crumb-current">${esc(t(c, c))}</span>`
        : `<span>${esc(t(c, c))}</span><span class="crumb-sep">›</span>`
    )
    .join('');
  applyI18n(bc);

  const themeBtn = document.getElementById('themeBtn');
  themeBtn.innerHTML = icon(store.theme === 'dark' ? 'sun' : 'moon', 17);

  const langBtn = document.getElementById('langBtn');
  if (langBtn) {
    const lg = getLang();
    const tc = isTranslateContentOn();
    langBtn.innerHTML = `${icon('globe', 14)}<span data-i18n-skip style="font-weight:600;font-size:12px">${lg === 'en' ? 'EN' : 'VI'}</span>${tc ? `<span data-i18n-skip style="width:6px;height:6px;border-radius:50%;background:var(--green)"></span>` : ''}`;
  }

  const badge = document.getElementById('notiBadge');
  const unread = (store.notifications || []).filter((n) => !n.read).length + (store.inbox || []).filter((i) => !i.read).length;
  if (unread > 0) {
    badge.textContent = unread > 99 ? '99+' : String(unread);
    badge.hidden = false;
  } else {
    badge.hidden = true;
  }
}

function renderSidebar() {
  const nav = document.getElementById('sidebarNav');
  const openTasks = (store.kanban.tasks || []).filter((t) => t.status !== 'done' && t.status !== 'cancelled').length;
  const unreadNoti = (store.notifications || []).filter((n) => !n.read).length;
  const activeBrains = store.brains.length ? store.brains : [{ name: store.activeBrain || 'default' }];

  const item = (id, ico, label, badge = null, badgeCls = '') => `
    <button type="button" class="hb-nav-item ${store.route === id ? 'active' : ''}" data-route="${id}">
      ${icon(ico, 15)}
      <span class="hb-nav-label">${esc(label)}</span>
      ${badge !== null && badge > 0 ? `<span class="hb-nav-badge ${badgeCls}">${badge}</span>` : ''}
    </button>
  `;

  nav.innerHTML = `
    <div class="hb-nav-section">
      <div class="hb-nav-section-head"><span>Personal</span></div>
      ${item('home', 'home', 'Home')}
      ${item('chat', 'chat', 'Chat & Voice', store.sessions.length || null, 'blue')}
      ${item('tasks', 'checkCircle', 'My Tasks', openTasks || null)}
      ${item('brain', 'brain', 'Second Brain')}
      ${item('fb-personal', 'bookmark', 'FB Đã lưu & Share')}
      ${item('fanpage', 'share', 'Facebook Fanpage')}
      ${item('youtube', 'video', 'YouTube Studio')}
      ${item('tiktok', 'dollar', 'TikTok & Affiliate')}
      ${item('shopee', 'shoppingBag', 'Shopee')}
      ${item('chatbots', 'inbox', 'Omnichannel Inbox', unreadNoti || null)}
    </div>

    <div class="hb-nav-section">
      <div class="hb-nav-section-head"><span>Workspace</span></div>
      ${item('models', 'cpu', 'AI Models (12)')}
      ${item('board', 'board', 'Kanban Board')}
      ${item('db-flow', 'database', 'Database Flow')}
      ${item('schedules', 'calendar', 'Loops & Cron')}
      ${item('timeline', 'timeline', 'Timeline')}
      ${item('studio', 'users', 'Agents & Workflows')}
      ${item('hub', 'plug', 'MCP Hub & Plugins')}
      ${item('guides', 'bookOpen', 'HD Facebook & VPS')}
      ${item('terminal', 'terminal', 'Code & Terminal')}
    </div>

    <div class="hb-nav-section">
      <div class="hb-nav-section-head">
        <span>Second Brains</span>
        <button type="button" class="hb-nav-add" id="addBrainQuickBtn" title="Tạo Second Brain mới">${icon('plus', 13)}</button>
      </div>
      ${activeBrains
        .slice(0, 5)
        .map((b, i) => {
          const bName = typeof b === 'string' ? b : b.name || b.id || 'default';
          const isCur = bName === store.activeBrain || (i === 0 && !store.activeBrain);
          return `
            <button type="button" class="hb-nav-item ${isCur && store.route === 'brain' ? 'active' : ''}" data-brain-open="${esc(bName)}">
              ${icon('globe', 15)}
              <span class="hb-nav-label" data-i18n-skip>${esc(bName)}</span>
            </button>
            ${
              isCur
                ? `<div class="hb-nav-sublist">
                    ${item('board', 'board', 'Board')}
                    ${item('brain', 'file', 'Vault & Graph')}
                    ${item('timeline', 'timeline', 'Timeline')}
                    ${item('settings', 'settings', 'Settings')}
                  </div>`
                : ''
            }
          `;
        })
        .join('')}
    </div>
  `;

  nav.querySelectorAll('[data-route]').forEach((btn) => {
    btn.addEventListener('click', () => navigate(btn.dataset.route));
  });
  applyI18n(nav);
  nav.querySelectorAll('[data-brain-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      store.activeBrain = btn.dataset.brainOpen;
      document.getElementById('wsBrainSub').textContent = `Brain: ${store.activeBrain}`;
      navigate('brain');
    });
  });
  const addBrainBtn = nav.querySelector('#addBrainQuickBtn');
  if (addBrainBtn) addBrainBtn.addEventListener('click', openCreateBrainModal);
}

function renderMobileNav() {
  const el = document.getElementById('mobileNav');
  const tabs = [
    { id: 'home', ico: 'home', label: 'Home' },
    { id: 'chat', ico: 'chat', label: 'Chat' },
    { id: 'tasks', ico: 'checkCircle', label: 'Tasks' },
    { id: 'brain', ico: 'brain', label: 'Brain' },
    { id: 'more', ico: 'more', label: 'More' },
  ];
  el.innerHTML = tabs
    .map(
      (t) => `
      <button type="button" class="hb-mnav-btn ${store.route === t.id ? 'active' : ''}" data-mroute="${t.id}">
        ${icon(t.ico, 17)}
        <span>${t.label}</span>
      </button>
    `
    )
    .join('');

  el.querySelectorAll('[data-mroute]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.mroute === 'more') {
        document.getElementById('appShell').classList.toggle('mobile-nav-open');
      } else {
        navigate(btn.dataset.mroute);
      }
    });
  });
}

function closeMobileNav() {
  document.getElementById('appShell')?.classList.remove('mobile-nav-open');
}

function applyTheme(t) {
  store.theme = t;
  localStorage.setItem('fuxread.theme', t);
  if (t === 'light') {
    document.documentElement.setAttribute('data-theme', 'light');
  } else {
    document.documentElement.removeAttribute('data-theme');
  }
  renderTopbar();
}

function showPopover(anchorEl, items) {
  const pop = document.getElementById('popover');
  const rect = anchorEl.getBoundingClientRect();
  pop.innerHTML = items
    .map((it) =>
      it === 'sep'
        ? '<div class="hb-pop-sep"></div>'
        : `<button type="button" class="hb-pop-item" data-act="${esc(it.id)}">${it.ico ? icon(it.ico, 14) : ''}<span>${esc(it.label)}</span></button>`
    )
    .join('');
  pop.hidden = false;
  const top = Math.min(window.innerHeight - 260, rect.bottom + 6);
  const left = Math.min(window.innerWidth - 235, Math.max(10, rect.left));
  pop.style.top = `${top}px`;
  pop.style.left = `${left}px`;

  pop.querySelectorAll('.hb-pop-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      pop.hidden = true;
      const found = items.find((i) => i !== 'sep' && i.id === btn.dataset.act);
      if (found && found.action) found.action();
    });
  });
}

export function openCreateTaskModal() {
  openModal({
    title: 'Tạo Kanban Task mới (Background AI Work)',
    bodyHtml: `
      <div class="hb-field">
        <label>Mục tiêu / Tiêu đề công việc</label>
        <input class="hb-input" id="mTaskTitle" placeholder="VD: Tổng hợp báo cáo doanh thu tuần này và gửi Telegram">
      </div>
      <div class="hb-field">
        <label>Mô tả chi tiết (AI tự viết kế hoạch & chia bước)</label>
        <textarea class="hb-textarea" id="mTaskDesc" rows="3" placeholder="Mô tả ngữ cảnh, dữ liệu nguồn MCP hoặc yêu cầu đầu ra..."></textarea>
      </div>
      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Trạng thái</label>
          <select class="hb-select" id="mTaskStatus">
            <option value="backlog">Backlog</option>
            <option value="todo" selected>To Do (Queued)</option>
            <option value="in_progress">In Progress</option>
          </select>
        </div>
        <div class="hb-field">
          <label>Độ ưu tiên</label>
          <select class="hb-select" id="mTaskPrio">
            <option value="low">Low</option>
            <option value="med" selected>Medium</option>
            <option value="high">High</option>
            <option value="urgent">Urgent</option>
          </select>
        </div>
      </div>
    `,
    footHtml: `
      <button type="button" class="hb-btn ghost" id="mCancel">Huỷ</button>
      <button type="button" class="hb-btn primary" id="mSave">Tạo Task</button>
    `,
    onMount(body, foot, close) {
      foot.querySelector('#mCancel').onclick = close;
      foot.querySelector('#mSave').onclick = async () => {
        const title = body.querySelector('#mTaskTitle').value.trim();
        const desc = body.querySelector('#mTaskDesc').value.trim();
        const status = body.querySelector('#mTaskStatus').value;
        const priority = body.querySelector('#mTaskPrio').value;
        if (!title) return toast('Vui lòng nhập tiêu đề task', 'error');
        try {
          await api.kanbanAddTask({ title, description: desc, goal: desc || title, status, priority });
          toast('Đã tạo Kanban Task mới', 'success');
          close();
          await refreshData();
          renderCurrentView();
        } catch (e) {
          // Local fallback so UI stays responsive even if backend requires auth/config
          store.kanban.tasks.unshift({
            id: `FUX-${Math.floor(100 + Math.random() * 900)}`,
            title,
            description: desc,
            status,
            priority,
            tags: ['AI Work'],
            due: 'Today',
          });
          toast(`Đã thêm task (${e.message})`, 'info');
          close();
          renderCurrentView();
        }
      };
    },
  });
}

function openCreateBrainModal() {
  openModal({
    title: 'Tạo Second Brain mới',
    bodyHtml: `
      <div class="hb-field">
        <label>Tên Brain (thư mục trong brains/)</label>
        <input class="hb-input" id="mBrainName" placeholder="VD: personal-wiki, marketing-ops">
      </div>
    `,
    footHtml: `
      <button type="button" class="hb-btn ghost" id="mCancel">Huỷ</button>
      <button type="button" class="hb-btn primary" id="mCreate">Tạo Brain</button>
    `,
    onMount(body, foot, close) {
      foot.querySelector('#mCancel').onclick = close;
      foot.querySelector('#mCreate').onclick = async () => {
        const name = body.querySelector('#mBrainName').value.trim();
        if (!name) return toast('Nhập tên brain trước', 'error');
        try {
          await api.createBrain(name);
          toast(`Đã tạo brain "${name}"`, 'success');
          close();
          await refreshData();
          renderSidebar();
        } catch (e) {
          toast(`Không thể tạo brain: ${e.message}`, 'error');
        }
      };
    },
  });
}

function openCommandPalette() {
  openModal({
    title: 'Tìm kiếm toàn hệ thống (Ctrl K)',
    bodyHtml: `
      <input class="hb-input" id="cmdInput" placeholder="Tìm hội thoại (FTS5), ghi chú Markdown, trang hoặc lệnh..." autofocus>
      <div id="cmdResults" style="display:flex;flex-direction:column;gap:4px;max-height:320px;overflow-y:auto"></div>
    `,
    onMount(body, _foot, close) {
      const input = body.querySelector('#cmdInput');
      const resEl = body.querySelector('#cmdResults');
      const quick = [
        { label: 'Home Dashboard', sub: 'Tổng quan KPI & công việc', ico: 'home', run: () => navigate('home') },
        { label: 'Chat & Voice rảnh tay', sub: 'WebSocket streaming + Edge/OpenAI TTS', ico: 'chat', run: () => navigate('chat') },
        { label: 'Kanban Board (Background AI)', sub: 'Giao việc tự động chạy ngầm', ico: 'board', run: () => navigate('board') },
        { label: 'Second Brain & Knowledge Graph', sub: 'Obsidian Markdown + [[wikilink]]', ico: 'brain', run: () => navigate('brain') },
        { label: 'FB Đã lưu & Share (Tài khoản cá nhân)', sub: 'Lọc bài đã lưu, bài đã share từ Export ZIP/JSON & Chrome Extension', ico: 'bookmark', run: () => navigate('fb-personal') },
        { label: 'Facebook Fanpage (Đăng bài & Kiếm tiền)', sub: 'Đăng bài/ảnh/video, tự gắn bình luận đầu tiên Affiliate & trả lời bình luận', ico: 'share', run: () => navigate('fanpage') },
        { label: 'YouTube Studio (Đăng & Quản lý Video)', sub: 'Đăng nhập Google OAuth2, upload video/Shorts, sửa thumbnail, bình luận, playlist', ico: 'video', run: () => navigate('youtube') },
        { label: 'TikTok & Affiliate (Video & Kiếm tiền)', sub: 'Đăng nhập TikTok OAuth2, đăng video Nháp/Trực tiếp, tìm sản phẩm & kho link Affiliate', ico: 'dollar', run: () => navigate('tiktok') },
        { label: 'Shopee (Bán hàng & Affiliate)', sub: 'Quản lý gian hàng Shopee, sản phẩm, đơn hàng & kiếm tiền Shopee Affiliate', ico: 'shoppingBag', run: () => navigate('shopee') },
        { label: '12 AI Providers (Đổi não AI)', sub: 'Claude Code, Codex, Grok, Gemini, Ollama...', ico: 'cpu', run: () => navigate('models') },
        { label: 'MCP Hub & Plugins', sub: 'Quản lý kết nối & phân quyền readonly/safe/full', ico: 'plug', run: () => navigate('hub') },
        { label: 'Hướng dẫn Kết nối Facebook & Deploy VPS', sub: 'Fanpage, Meta Ads OAuth & thay thế fux-manager', ico: 'bookOpen', run: () => navigate('guides') },
        { label: 'Tạo Kanban Task mới', sub: 'Giao mục tiêu mới cho AI', ico: 'plus', run: () => openCreateTaskModal() },
      ];

      const draw = (items) => {
        resEl.innerHTML = items
          .map(
            (it, i) => `
            <button type="button" class="hb-pop-item" data-idx="${i}" style="justify-content:space-between">
              <span style="display:flex;align-items:center;gap:9px">${icon(it.ico || 'search', 14)}<span>${esc(it.label)}</span></span>
              <span style="font-size:11.5px;color:var(--text-dim)">${esc(it.sub || '')}</span>
            </button>
          `
          )
          .join('');
        resEl.querySelectorAll('[data-idx]').forEach((b) => {
          b.onclick = () => {
            close();
            items[Number(b.dataset.idx)].run();
          };
        });
      };

      draw(quick);
      let timer;
      input.addEventListener('input', () => {
        const q = input.value.trim().toLowerCase();
        const filtered = quick.filter((x) => x.label.toLowerCase().includes(q) || x.sub.toLowerCase().includes(q));
        draw(filtered);
        clearTimeout(timer);
        if (q.length >= 2) {
          timer = setTimeout(async () => {
            try {
              const [notes, chats] = await Promise.allSettled([api.fileSearch(q), api.searchSessions(q)]);
              const extra = [];
              if (notes.status === 'fulfilled' && Array.isArray(notes.value?.results || notes.value)) {
                (notes.value.results || notes.value).slice(0, 4).forEach((n) => {
                  const p = typeof n === 'string' ? n : n.path || n.name;
                  extra.push({ label: p, sub: 'Vault Note', ico: 'file', run: () => navigate('brain') });
                });
              }
              if (chats.status === 'fulfilled' && Array.isArray(chats.value?.results || chats.value)) {
                (chats.value.results || chats.value).slice(0, 4).forEach((c) => {
                  extra.push({ label: c.title || c.id || 'Chat', sub: 'FTS5 Chat', ico: 'chat', run: () => navigate('chat') });
                });
              }
              if (extra.length) draw([...filtered, ...extra]);
            } catch {}
          }, 220);
        }
      });
    },
  });
}

function openAuthModal(authInfo) {
  const isSetup = Boolean(authInfo?.needs_setup);
  store.authLocked = true;
  const closeBtn = document.getElementById('modalCloseBtn');
  if (closeBtn) closeBtn.style.visibility = 'hidden';

  openModal({
    title: isSetup ? 'Tạo tài khoản Quản trị FuxRead-M' : 'Đăng nhập FuxRead-M',
    bodyHtml: isSetup
      ? `
        <p style="margin:0 0 8px;color:var(--text-muted);font-size:12.5px">Lần đầu truy cập từ tên miền công khai: hãy tạo tài khoản quản trị (mật khẩu tối thiểu 8 ký tự) để bảo vệ hệ thống.</p>
        <div class="hb-field"><label>Tên đăng nhập</label><input class="hb-input" id="lgUser" value="admin" placeholder="admin" autocomplete="username"></div>
        <div class="hb-field"><label>Mật khẩu (tối thiểu 8 ký tự)</label><input class="hb-input" id="lgPass" type="password" placeholder="••••••••" autocomplete="new-password"></div>
        <div class="hb-field"><label>Nhập lại mật khẩu</label><input class="hb-input" id="lgPass2" type="password" placeholder="••••••••" autocomplete="new-password"></div>
        <div id="lgErr" style="color:var(--red);font-size:12px;margin-top:6px"></div>
      `
      : `
        <p style="margin:0 0 8px;color:var(--text-muted);font-size:12.5px">Hệ thống đang bật bảo vệ mật khẩu${authInfo?.totp_enabled ? ' + 2FA (TOTP)' : ''}.</p>
        <div class="hb-field"><label>Tài khoản</label><input class="hb-input" id="lgUser" placeholder="admin" autocomplete="username"></div>
        <div class="hb-field"><label>Mật khẩu</label><input class="hb-input" id="lgPass" type="password" placeholder="••••••••" autocomplete="current-password"></div>
        <div class="hb-field" id="lgCodeWrap" style="display:${authInfo?.totp_enabled ? 'block' : 'none'}"><label>Mã 2FA (6 số hoặc mã khôi phục)</label><input class="hb-input" id="lgCode" inputmode="numeric" placeholder="123456" autocomplete="one-time-code"></div>
        <div id="lgErr" style="color:var(--red);font-size:12px;margin-top:6px"></div>
      `,
    footHtml: `<button type="button" class="hb-btn primary" id="lgGo">${isSetup ? 'Tạo tài khoản & Vào hệ thống' : 'Đăng nhập'}</button>`,
    onMount(body, foot, close) {
      const btn = foot.querySelector('#lgGo');
      const errEl = body.querySelector('#lgErr');
      const submit = async () => {
        const u = (body.querySelector('#lgUser')?.value || '').trim();
        const p = body.querySelector('#lgPass')?.value || '';
        const p2 = body.querySelector('#lgPass2')?.value || '';
        const c = (body.querySelector('#lgCode')?.value || '').trim();
        errEl.textContent = '';

        if (!u) { errEl.textContent = 'Vui lòng nhập tên đăng nhập.'; return; }
        if (isSetup) {
          if (p.length < 8) { errEl.textContent = 'Mật khẩu phải có tối thiểu 8 ký tự.'; return; }
          if (p !== p2) { errEl.textContent = 'Mật khẩu nhập lại không khớp.'; return; }
        } else if (!p) {
          errEl.textContent = 'Vui lòng nhập mật khẩu.'; return;
        }

        btn.disabled = true;
        try {
          if (isSetup) {
            await api.setup(u, p);
            toast('Đã tạo tài khoản quản trị & đăng nhập thành công', 'success');
          } else {
            await api.login(u, p, c);
            toast('Đăng nhập thành công', 'success');
          }
          store.authLocked = false;
          if (closeBtn) closeBtn.style.visibility = '';
          close();
          await refreshData();
          renderCurrentView();
        } catch (e) {
          if (e?.data?.needs_2fa) {
            const cw = body.querySelector('#lgCodeWrap');
            if (cw) cw.style.display = 'block';
            body.querySelector('#lgCode')?.focus();
          }
          errEl.textContent = e?.data?.error || e?.message || 'Sai thông tin đăng nhập';
        } finally {
          btn.disabled = false;
        }
      };

      btn.onclick = submit;
      body.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); submit(); }
        });
      });
      setTimeout(() => (isSetup ? body.querySelector('#lgPass') : body.querySelector('#lgUser'))?.focus(), 40);
    },
  });
}

export async function refreshData() {
  const safe = (p, fallback) => p.catch(() => fallback);
  const [
    settings,
    brains,
    providers,
    kanban,
    loops,
    reminders,
    agents,
    skills,
    workflows,
    sessions,
    mcp,
    plugins,
    chatbots,
    notifications,
    inbox,
    usage,
    memStats,
    learnLog,
  ] = await Promise.all([
    safe(api.settings(), {}),
    safe(api.brains(), []),
    safe(api.providers(), []),
    safe(api.kanban(), { tasks: [] }),
    safe(api.loops(), []),
    safe(api.reminders(), []),
    safe(api.agents(), []),
    safe(api.skills(), []),
    safe(api.workflows(), []),
    safe(api.sessions(), []),
    safe(api.mcpList(), []),
    safe(api.plugins(), []),
    safe(api.chatbots(), []),
    safe(api.notifications(), []),
    safe(api.inbox(), []),
    safe(api.usageSummary(), {}),
    safe(api.memoryStats(), {}),
    safe(api.learnLog(), []),
  ]);

  store.connected = true;
  store.settings = settings || {};
  store.brains = Array.isArray(brains) ? brains : brains?.brains || [];
  store.activeBrain = brains?.current || settings?.active_brain || (store.brains[0]?.name || store.brains[0] || 'default');
  store.providers = Array.isArray(providers) ? providers : providers?.providers || [];
  store.kanban = Array.isArray(kanban) ? { tasks: kanban } : { tasks: kanban?.tasks || kanban?.items || [], running: Boolean(kanban?.running || kanban?.dispatcher_running) };
  store.loops = Array.isArray(loops) ? loops : loops?.loops || [];
  store.reminders = Array.isArray(reminders) ? reminders : reminders?.reminders || [];
  store.agents = Array.isArray(agents) ? agents : agents?.agents || [];
  store.skills = Array.isArray(skills) ? skills : skills?.skills || [];
  store.workflows = Array.isArray(workflows) ? workflows : workflows?.workflows || [];
  store.sessions = Array.isArray(sessions) ? sessions : sessions?.sessions || [];
  store.mcp = Array.isArray(mcp) ? mcp : mcp?.connections || mcp?.servers || [];
  store.plugins = Array.isArray(plugins) ? plugins : plugins?.plugins || [];
  store.chatbots = Array.isArray(chatbots) ? chatbots : chatbots?.chatbots || [];
  store.notifications = Array.isArray(notifications) ? notifications : notifications?.items || [];
  store.inbox = Array.isArray(inbox) ? inbox : inbox?.items || [];
  store.usage = usage || {};
  store.memoryStats = memStats || {};
  store.learnLog = Array.isArray(learnLog) ? learnLog : learnLog?.entries || learnLog?.commits || [];

  const wsName = store.settings?.workspace_name || 'FuxRead-M';
  document.getElementById('wsTitle').textContent = wsName;
  document.getElementById('wsBrainSub').textContent = `Brain: ${store.activeBrain}`;
  renderSidebar();
  renderTopbar();
}

function wireChrome() {
  document.getElementById('wsChev').innerHTML = icon('chevUpDown', 14);
  document.getElementById('userChev').innerHTML = icon('chevUpDown', 14);
  document.getElementById('sidebarToggle').innerHTML = icon('panelLeft', 16);
  document.querySelector('#cmdOpenBtn .search-ico').innerHTML = icon('search', 14);
  document.querySelector('#notiBtn .noti-ico').innerHTML = icon('bell', 17);
  document.querySelector('#quickNewBtn .new-ico').innerHTML = icon('plus', 14);
  document.querySelector('#quickNewBtn .new-chev').innerHTML = icon('chevDown', 13);
  document.getElementById('modalCloseBtn').innerHTML = icon('x', 16);

  if (store.sidebarCollapsed) {
    document.getElementById('appShell').classList.add('sidebar-collapsed');
  }

  document.getElementById('sidebarToggle').onclick = () => {
    if (window.innerWidth <= 820) {
      document.getElementById('appShell').classList.toggle('mobile-nav-open');
    } else {
      store.sidebarCollapsed = !store.sidebarCollapsed;
      localStorage.setItem('fuxread.sidebar', store.sidebarCollapsed ? '1' : '0');
      document.getElementById('appShell').classList.toggle('sidebar-collapsed', store.sidebarCollapsed);
    }
  };

  document.getElementById('mobileBackdrop').onclick = closeMobileNav;
  document.getElementById('themeBtn').onclick = () => applyTheme(store.theme === 'dark' ? 'light' : 'dark');

  const openLangPopover = (anchor) => {
    const pop = document.getElementById('popover');
    if (!pop) return;
    const lg = getLang();
    const tc = isTranslateContentOn();
    pop.innerHTML = `
      <div style="padding:8px 10px;width:274px">
        <div style="font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;color:var(--text-dim);margin-bottom:6px">${t('Ngôn ngữ giao diện', 'Interface Language')}</div>
        <div style="display:flex;gap:6px;margin-bottom:10px">
          <button type="button" class="hb-btn sm ${lg === 'vi' ? 'primary' : ''}" id="popLangVi" data-i18n-skip style="flex:1">🇻🇳 Tiếng Việt</button>
          <button type="button" class="hb-btn sm ${lg === 'en' ? 'primary' : ''}" id="popLangEn" data-i18n-skip style="flex:1">🇺🇸 English</button>
        </div>
        <div style="padding-top:9px;border-top:1px solid var(--border);display:flex;align-items:flex-start;justify-content:space-between;gap:10px">
          <div>
            <div style="font-size:12.5px;font-weight:600;color:var(--text)">${t('Dịch luôn cả nội dung', 'Translate content too')}</div>
            <div style="font-size:11px;color:var(--text-muted);line-height:1.45;margin-top:2px">${t('Mặc định chỉ dịch menu, nút, tiêu đề. Bật tùy chọn này để dịch luôn nội dung bài viết & mô tả.', 'By default only UI menus, buttons & titles change. Enable to also translate post content & descriptions.')}</div>
          </div>
          <button type="button" class="hb-switch ${tc ? 'on' : ''}" id="popTransContent" style="flex-shrink:0;margin-top:2px"></button>
        </div>
      </div>
    `;
    const r = anchor.getBoundingClientRect();
    pop.hidden = false;
    pop.style.top = `${Math.min(window.innerHeight - 190, r.bottom + 6)}px`;
    pop.style.left = `${Math.max(12, Math.min(window.innerWidth - 294, r.right - 274))}px`;

    pop.querySelector('#popLangVi').onclick = () => {
      setLanguage('vi');
      renderSidebar(); renderTopbar(); renderMobileNav(); renderCurrentView();
      openLangPopover(anchor);
      toast('Đã chuyển giao diện sang Tiếng Việt', 'success');
    };
    pop.querySelector('#popLangEn').onclick = () => {
      setLanguage('en');
      renderSidebar(); renderTopbar(); renderMobileNav(); renderCurrentView();
      openLangPopover(anchor);
      toast('Switched interface to English', 'success');
    };
    pop.querySelector('#popTransContent').onclick = () => {
      const next = !isTranslateContentOn();
      setTranslateContent(next);
      renderTopbar();
      openLangPopover(anchor);
      toast(
        next
          ? t('Đã bật dịch luôn cả nội dung bài viết', 'Content translation enabled')
          : t('Đã tắt dịch nội dung (giữ nguyên ngôn ngữ gốc)', 'Content translation disabled (original text restored)'),
        'info'
      );
    };
  };

  const langBtnEl = document.getElementById('langBtn');
  if (langBtnEl) {
    langBtnEl.onclick = (e) => {
      e.stopPropagation();
      openLangPopover(e.currentTarget);
    };
  }

  document.getElementById('cmdOpenBtn').onclick = openCommandPalette;
  document.getElementById('modalCloseBtn').onclick = () => {
    if (!store.authLocked) closeModal();
  };
  document.getElementById('modalBackdrop').addEventListener('click', (e) => {
    if (e.target.id === 'modalBackdrop' && !store.authLocked) closeModal();
  });

  document.getElementById('quickNewBtn').onclick = (e) => {
    e.stopPropagation();
    showPopover(e.currentTarget, [
      { id: 'task', ico: 'checkCircle', label: t('Tạo công việc Kanban mới', 'New Kanban Task'), action: openCreateTaskModal },
      { id: 'chat', ico: 'chat', label: t('Phiên trò chuyện AI mới', 'New AI Chat Session'), action: () => navigate('chat') },
      { id: 'brain', ico: 'brain', label: t('Tạo Bộ não thứ hai mới', 'New Second Brain'), action: openCreateBrainModal },
      'sep',
      { id: 'loop', ico: 'calendar', label: t('Tạo Vòng lặp / Nhắc hẹn', 'New Loop / Reminder'), action: () => navigate('schedules') },
      { id: 'agent', ico: 'bot', label: t('Tạo Trợ lý chuyên môn', 'New Specialist Agent'), action: () => navigate('studio') },
    ]);
  };

  document.getElementById('brainSwitchBtn').onclick = (e) => {
    e.stopPropagation();
    const list = (store.brains.length ? store.brains : [{ name: 'default' }]).map((b) => {
      const n = typeof b === 'string' ? b : b.name || 'default';
      return {
        id: `br-${n}`,
        ico: 'brain',
        label: n === store.activeBrain ? `${n} (active)` : n,
        action: () => {
          store.activeBrain = n;
          document.getElementById('wsBrainSub').textContent = `Brain: ${n}`;
          toast(`Đã chuyển sang Brain: ${n}`, 'success');
          renderSidebar();
          renderCurrentView();
        },
      };
    });
    list.push('sep', { id: 'new-b', ico: 'plus', label: 'Tạo Second Brain mới', action: openCreateBrainModal });
    showPopover(e.currentTarget, list);
  };

  document.getElementById('userMenuBtn').onclick = (e) => {
    e.stopPropagation();
    showPopover(e.currentTarget, [
      { id: 'settings', ico: 'settings', label: 'Cài đặt & 2FA', action: () => navigate('settings') },
      { id: 'models', ico: 'cpu', label: 'Đổi não AI (12 Providers)', action: () => navigate('models') },
      { id: 'theme', ico: store.theme === 'dark' ? 'sun' : 'moon', label: store.theme === 'dark' ? 'Chuyển sang Light Mode' : 'Chuyển sang Dark Mode', action: () => applyTheme(store.theme === 'dark' ? 'light' : 'dark') },
      'sep',
      {
        id: 'logout',
        ico: 'shield',
        label: 'Đăng xuất',
        action: async () => {
          try { await api.logout(); } catch {}
          toast('Đã đăng xuất', 'info');
          try {
            const auth = await api.authStatus();
            if (auth && (auth.auth_required || auth.require_login || auth.needs_setup) && !auth.authed) {
              openAuthModal(auth);
            }
          } catch {}
        },
      },
    ]);
  };

  document.getElementById('notiBtn').onclick = () => {
    const items = [...(store.inbox || []), ...(store.notifications || [])];
    openModal({
      title: 'Thông báo & Kết quả chạy ngầm',
      bodyHtml: items.length
        ? items
            .slice(0, 15)
            .map(
              (n) => `
              <div class="hb-card" style="padding:12px">
                <div style="font-weight:600;font-size:13px">${esc(n.title || n.subject || 'Thông báo hệ thống')}</div>
                <div style="font-size:12px;color:var(--text-muted);margin-top:4px">${esc(n.body || n.summary || n.message || '')}</div>
              </div>
            `
            )
            .join('')
        : `<div style="color:var(--text-muted);text-align:center;padding:24px 0">Chưa có thông báo mới. Kết quả từ Kanban Tasks, Loops & Reminders sẽ xuất hiện tại đây.</div>`,
    });
  };

  document.addEventListener('click', (e) => {
    const pop = document.getElementById('popover');
    if (pop && !pop.hidden && !pop.contains(e.target)) pop.hidden = true;
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      openCommandPalette();
    } else if (e.key === 'Escape') {
      if (!store.authLocked) closeModal();
      const pop = document.getElementById('popover');
      if (pop) pop.hidden = true;
    }
  });
}

async function boot() {
  wireChrome();
  initI18nObserver();
  onStore((ev) => {
    if (ev === 'lang') {
      renderSidebar();
      renderTopbar();
      renderMobileNav();
    }
  });
  const initial = location.hash.replace(/^#/, '') || 'home';
  store.route = ROUTES[initial] ? initial : 'home';
  renderSidebar();
  renderTopbar();
  renderMobileNav();
  scheduleI18n();

  try {
    const auth = await api.authStatus();
    const requiresAuth = Boolean(auth && (auth.auth_required || auth.require_login || auth.required || auth.needs_setup));
    const isAuthed = Boolean(auth && (auth.authed || auth.authenticated));
    if (requiresAuth && !isAuthed) {
      openAuthModal(auth);
      return;
    }
    if (auth?.username) {
      const un = document.getElementById('userName');
      if (un) un.textContent = auth.username;
    }
  } catch {}

  renderCurrentView();
  await refreshData();
  renderCurrentView();
}

boot();
