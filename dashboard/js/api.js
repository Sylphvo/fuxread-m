// Live API Client for FuxRead-M (Fux Manager FastAPI Backend)

async function request(url, opts = {}) {
  const headers = Object.assign({ 'Accept': 'application/json' }, opts.headers || {});
  let body = opts.body;
  if (body && typeof body === 'object' && !(body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(url, {
    method: opts.method || 'GET',
    headers,
    body,
    credentials: 'same-origin',
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json().catch(() => ({})) : await res.text();
  if (!res.ok) {
    const err = new Error((data && (data.detail || data.error)) || `HTTP ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const api = {
  get: (url) => request(url),
  post: (url, body) => request(url, { method: 'POST', body }),

  // Health & Auth
  health: () => request('/health'),
  authStatus: () => request('/auth/status'),
  setup: (username, password) => {
    const fd = new FormData();
    fd.append('username', username);
    fd.append('password', password);
    return request('/auth/setup', { method: 'POST', body: fd });
  },
  login: (username, password, code = '') => {
    const fd = new FormData();
    fd.append('username', username);
    fd.append('password', password);
    if (code) fd.append('code', code);
    return request('/auth/login', { method: 'POST', body: fd });
  },
  logout: () => request('/auth/logout', { method: 'POST' }),

  // Settings & Providers (12 AI Brains)
  settings: () => request('/settings'),
  saveSettings: (patch) => request('/settings', { method: 'POST', body: patch }),
  providers: () => request('/providers'),
  providerModels: (provider) => request(`/provider/models?provider=${encodeURIComponent(provider)}`),

  // Second Brains & Vault
  brains: () => request('/brains'),
  createBrain: (name) => request('/brains/new', { method: 'POST', body: { name } }),
  deleteBrain: (name) => request('/brains/delete', { method: 'POST', body: { name } }),
  filesList: (dir = null, brain = null) => {
    const sp = new URLSearchParams();
    if (brain) sp.set('brain', brain);
    if (dir !== null && dir !== undefined) sp.set('path', dir);
    const qs = sp.toString();
    return request(qs ? `/files/list?${qs}` : '/files/list');
  },
  fileRead: (path, brain = null) => {
    const sp = new URLSearchParams({ path });
    if (brain) sp.set('brain', brain);
    return request(`/files/read?${sp.toString()}`);
  },
  fileSearch: (q, mode = 'all', brain = null) => {
    const sp = new URLSearchParams({ q, mode });
    if (brain) sp.set('brain', brain);
    return request(`/files/search?${sp.toString()}`);
  },
  fileWrite: (path, content, brain = 'brain') => {
    const fd = new FormData();
    fd.append('brain', brain || 'brain');
    fd.append('path', path);
    fd.append('content', content);
    return request('/files/write', { method: 'POST', body: fd });
  },
  fileMkdir: (path, name, brain = 'brain') => {
    const fd = new FormData();
    fd.append('brain', brain || 'brain');
    fd.append('path', path || '');
    fd.append('name', name);
    return request('/files/mkdir', { method: 'POST', body: fd });
  },
  graph: (source = 'all') => request(`/graph?source=${encodeURIComponent(source)}`),
  memoryStats: () => request('/memory/stats'),
  backupStatus: () => request('/backup/status'),
  backupNow: () => request('/backup/now', { method: 'POST' }),

  // Chat & Sessions (SQLite FTS5)
  sessions: () => request('/sessions'),
  newSession: () => request('/sessions/new', { method: 'POST' }),
  sessionMessages: (id) => request(`/sessions/${encodeURIComponent(id)}/messages`),
  searchSessions: (q) => request(`/sessions/search?q=${encodeURIComponent(q)}`),
  deleteSession: (id) => request(`/sessions/${encodeURIComponent(id)}/delete`, { method: 'POST' }),

  // Kanban Tasks
  kanban: () => request('/kanban'),
  kanbanHealth: () => request('/kanban/health'),
  kanbanAddTask: (payload) => request('/kanban/task', { method: 'POST', body: payload }),
  kanbanMoveTask: (id, status) => request('/kanban/task/move', { method: 'POST', body: { id, status } }),
  kanbanDeleteTask: (id) => request('/kanban/task/delete', { method: 'POST', body: { id } }),
  kanbanRun: () => request('/kanban/run', { method: 'POST' }),
  kanbanStop: () => request('/kanban/stop', { method: 'POST' }),

  // Loops & Reminders
  loops: () => request('/loops'),
  loopToggle: (slug, enabled) => request('/loops/toggle', { method: 'POST', body: { slug, enabled } }),
  loopRunNow: (slug) => request('/loops/run-now', { method: 'POST', body: { slug } }),
  reminders: () => request('/reminders'),
  addReminder: (payload) => request('/reminders', { method: 'POST', body: payload }),
  deleteReminder: (id) => request('/reminders/delete', { method: 'POST', body: { id } }),

  // Self-Learning
  learnConfig: () => request('/learn/config'),
  learnLog: () => request('/learn/log'),
  learnMetrics: () => request('/learn/metrics'),
  learnRunNow: () => request('/learn/run-now', { method: 'POST' }),
  learnUndo: (commit) => request('/learn/undo', { method: 'POST', body: { commit } }),

  // Agents, Skills, Workflows
  agents: () => request('/agents'),
  skills: () => request('/skills'),
  toggleSkill: (slug, enabled) => request('/skills/toggle', { method: 'POST', body: { slug, enabled } }),
  workflows: () => request('/workflows'),
  workflowRuns: () => request('/workflows/runs'),

  // MCP Hub, Store Packs & Plugins
  mcpList: () => request('/mcp/list'),
  connectCatalog: () => request('/connect/catalog'),
  connectHealth: () => request('/connect/health'),
  connectAdd: (payload) => request('/connect/add', { method: 'POST', body: payload }),
  connectOauthStart: (payload) => request('/connect/oauth/start', { method: 'POST', body: payload }),
  connectUpdate: (payload) => request('/connect/update', { method: 'POST', body: payload }),
  connectTest: (id) => request('/connect/test', { method: 'POST', body: { id } }),
  connectToggle: (id) => request('/connect/toggle', { method: 'POST', body: { id } }),
  connectDelete: (id) => request('/connect/delete', { method: 'POST', body: { id } }),
  packsStore: (refresh = false) => request(`/packs/store?refresh=${refresh ? 1 : 0}`),
  packsInstallUrl: (url) => request('/packs/install-url', { method: 'POST', body: { url } }),
  packsInstall: (payload) => request('/packs/install', { method: 'POST', body: payload }),
  plugins: () => request('/plugins'),
  togglePlugin: (id, enabled) => request('/plugins/toggle', { method: 'POST', body: { id, enabled } }),

  // Chatbots & Omnichannel
  chatbots: () => request('/chatbots'),
  conversations: () => request('/conversations'),
  channels: () => request('/channels'),

  // Usage, Notifications, Inbox
  usageSummary: () => request('/usage/summary'),
  notifications: () => request('/notifications'),
  inbox: () => request('/inbox'),
  terminalStatus: () => request('/terminal/status'),

  // Facebook Personal (Saved & Shared Posts)
  fbPersonalPosts: (params = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return request(`/fb-personal/posts?${sp.toString()}`);
  },
  fbPersonalStats: () => request('/fb-personal/stats'),
  fbPersonalSyncConfig: () => request('/fb-personal/sync-config'),
  fbPersonalRotateToken: () => request('/fb-personal/sync-token/rotate', { method: 'POST' }),
  fbPersonalImport: (formData) => request('/fb-personal/import', { method: 'POST', body: formData }),
  fbPersonalAddManual: (payload) => request('/fb-personal/posts/manual', { method: 'POST', body: payload }),
  fbPersonalUpdate: (id, patch) => request(`/fb-personal/posts/${encodeURIComponent(id)}/update`, { method: 'POST', body: patch }),
  fbPersonalBulkUpdate: (payload) => request('/fb-personal/posts/bulk-update', { method: 'POST', body: payload }),
  fbPersonalDelete: (payload) => request('/fb-personal/posts/delete', { method: 'POST', body: payload }),
  fbPersonalAnalyzeAll: (onlyUnanalyzed = false, limit = 50) => request('/fb-personal/analyze', { method: 'POST', body: { only_unanalyzed: onlyUnanalyzed, limit } }),
  fbPersonalAnalyzeOne: (id) => request(`/fb-personal/posts/${encodeURIComponent(id)}/analyze`, { method: 'POST' }),

  // Creator Studio (YouTube, TikTok Video & TikTok Affiliate)
  creatorStatus: () => request('/creator/status'),
  creatorUploads: (limit = 40) => request(`/creator/uploads?limit=${limit}`),
  ytSaveConfig: (payload) => request('/creator/youtube/config', { method: 'POST', body: payload }),
  ytOauthStart: (payload) => request('/creator/youtube/oauth/start', { method: 'POST', body: payload }),
  ytDisconnect: () => request('/creator/youtube/disconnect', { method: 'POST' }),
  ytChannel: () => request('/creator/youtube/channel'),
  ytVideos: (limit = 25) => request(`/creator/youtube/videos?limit=${limit}`),
  ytUpload: (formData) => request('/creator/youtube/upload', { method: 'POST', body: formData }),
  ytUpdateVideo: (id, patch) => request(`/creator/youtube/videos/${encodeURIComponent(id)}/update`, { method: 'POST', body: patch }),
  ytSetThumbnail: (id, formData) => request(`/creator/youtube/videos/${encodeURIComponent(id)}/thumbnail`, { method: 'POST', body: formData }),
  ytDeleteVideo: (id) => request(`/creator/youtube/videos/${encodeURIComponent(id)}/delete`, { method: 'POST' }),
  ytComments: (videoId) => request(`/creator/youtube/comments?video_id=${encodeURIComponent(videoId)}`),
  ytReplyComment: (parentId, text) => request('/creator/youtube/comments/reply', { method: 'POST', body: { parent_id: parentId, text } }),
  ytPlaylists: () => request('/creator/youtube/playlists'),
  ytCreatePlaylist: (payload) => request('/creator/youtube/playlists', { method: 'POST', body: payload }),

  ttSaveConfig: (payload) => request('/creator/tiktok/config', { method: 'POST', body: payload }),
  ttOauthStart: (payload) => request('/creator/tiktok/oauth/start', { method: 'POST', body: payload }),
  ttDisconnect: () => request('/creator/tiktok/disconnect', { method: 'POST' }),
  ttProfile: () => request('/creator/tiktok/profile'),
  ttVideos: (limit = 20) => request(`/creator/tiktok/videos?limit=${limit}`),
  ttUpload: (formData) => request('/creator/tiktok/upload', { method: 'POST', body: formData }),
  ttPublishStatus: (publishId) => request(`/creator/tiktok/publish-status?publish_id=${encodeURIComponent(publishId)}`),

  affSaveConfig: (payload) => request('/creator/affiliate/config', { method: 'POST', body: payload }),
  affOauthStart: (payload) => request('/creator/affiliate/oauth/start', { method: 'POST', body: payload }),
  affDisconnect: () => request('/creator/affiliate/disconnect', { method: 'POST' }),
  affShops: () => request('/creator/affiliate/shops'),
  affSearch: (payload) => request('/creator/affiliate/search', { method: 'POST', body: payload }),
  affGenLink: (payload) => request('/creator/affiliate/generate-link', { method: 'POST', body: payload }),
  affOrders: (days = 14) => request(`/creator/affiliate/orders?days=${days}`),
  affLinks: (q = '', platform = 'all') => request(`/creator/affiliate/links?q=${encodeURIComponent(q)}&platform=${encodeURIComponent(platform)}`),
  affSaveLink: (payload) => request('/creator/affiliate/links', { method: 'POST', body: payload }),
  affDeleteLink: (id) => request(`/creator/affiliate/links/${encodeURIComponent(id)}/delete`, { method: 'POST' }),

  // Shopee Seller & Shopee Affiliate
  shopeeSaveConfig: (payload) => request('/creator/shopee/config', { method: 'POST', body: payload }),
  shopeeOauthStart: (payload) => request('/creator/shopee/oauth/start', { method: 'POST', body: payload }),
  shopeeDisconnect: () => request('/creator/shopee/disconnect', { method: 'POST' }),
  shopeeInfo: () => request('/creator/shopee/info'),
  shopeeProducts: (status = 'NORMAL', limit = 20, offset = 0) => request(`/creator/shopee/products?status=${encodeURIComponent(status)}&limit=${limit}&offset=${offset}`),
  shopeeUploadImage: (formData) => request('/creator/shopee/upload-image', { method: 'POST', body: formData }),
  shopeeCreateProduct: (payload) => request('/creator/shopee/products', { method: 'POST', body: payload }),
  shopeeUpdateProduct: (id, patch) => request(`/creator/shopee/products/${encodeURIComponent(id)}/update`, { method: 'POST', body: patch }),
  shopeeOrders: (orderStatus = '', days = 7, limit = 20) => request(`/creator/shopee/orders?order_status=${encodeURIComponent(orderStatus)}&days=${days}&limit=${limit}`),
  shopeeShipOrder: (sn) => request(`/creator/shopee/orders/${encodeURIComponent(sn)}/ship`, { method: 'POST' }),
  shopeeAffSaveConfig: (payload) => request('/creator/shopee-affiliate/config', { method: 'POST', body: payload }),
  shopeeAffDisconnect: () => request('/creator/shopee-affiliate/disconnect', { method: 'POST' }),
  shopeeAffSearch: (payload) => request('/creator/shopee-affiliate/search', { method: 'POST', body: payload }),
  shopeeAffShortLink: (payload) => request('/creator/shopee-affiliate/short-link', { method: 'POST', body: payload }),
  shopeeAffConversions: (days = 14) => request(`/creator/shopee-affiliate/conversions?days=${days}`),

  // Facebook Fanpage Studio (Graph API v25.0)
  fbPageSaveConfig: (payload) => request('/creator/facebook/config', { method: 'POST', body: payload }),
  fbPageOauthStart: (payload) => request('/creator/facebook/oauth/start', { method: 'POST', body: payload }),
  fbPageDisconnect: () => request('/creator/facebook/disconnect', { method: 'POST' }),
  fbPagesList: () => request('/creator/facebook/pages'),
  fbPagePosts: (pageId = '', limit = 20) => request(`/creator/facebook/posts?page_id=${encodeURIComponent(pageId)}&limit=${limit}`),
  fbPagePublish: (formData) => request('/creator/facebook/publish', { method: 'POST', body: formData }),
  fbPageEdit: (postId, pageId, message) => request(`/creator/facebook/posts/${encodeURIComponent(postId)}/edit`, { method: 'POST', body: { page_id: pageId, message } }),
  fbPageDelete: (postId, pageId) => request(`/creator/facebook/posts/${encodeURIComponent(postId)}/delete`, { method: 'POST', body: { page_id: pageId } }),
  fbPageComments: (pageId, postId) => request(`/creator/facebook/comments?page_id=${encodeURIComponent(pageId)}&post_id=${encodeURIComponent(postId)}`),
  fbPageReply: (pageId, targetId, message) => request('/creator/facebook/comments/reply', { method: 'POST', body: { page_id: pageId, target_id: targetId, message } }),
  fbPageRewrite: (payload) => request('/creator/facebook/rewrite', { method: 'POST', body: payload }),

  // Facebook Content & Video Factory + Auto-Pilot
  factoryStatus: () => request('/factory/status'),
  factoryNews: (params = {}) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => {
      if (v !== undefined && v !== null && String(v) !== '') sp.set(k, String(v));
    });
    return request(`/factory/news?${sp.toString()}`);
  },
  factoryPullNews: (payload = {}) => request('/factory/news/pull', { method: 'POST', body: payload }),
  factoryJobs: (limit = 40) => request(`/factory/jobs?limit=${limit}`),
  factoryJobDetail: (id) => request(`/factory/jobs/${encodeURIComponent(id)}`),
  factoryCreate: (body) => request('/factory/create', { method: 'POST', body }),
  factoryPublishJob: (id, payload = {}) => request(`/factory/jobs/${encodeURIComponent(id)}/publish`, { method: 'POST', body: payload }),
  factoryPublishYouTube: (id, payload = {}) => request(`/factory/jobs/${encodeURIComponent(id)}/publish-youtube`, { method: 'POST', body: payload }),
  factoryPublishTikTok: (id, payload = {}) => request(`/factory/jobs/${encodeURIComponent(id)}/publish-tiktok`, { method: 'POST', body: payload }),
  factoryPublishMulti: (id, payload = {}) => request(`/factory/jobs/${encodeURIComponent(id)}/publish-multi`, { method: 'POST', body: payload }),
  factoryDeleteJob: (id) => request(`/factory/jobs/${encodeURIComponent(id)}/delete`, { method: 'POST' }),
  factoryAutopilotGet: () => request('/factory/autopilot'),
  factoryAutopilotSave: (payload) => request('/factory/autopilot', { method: 'POST', body: payload }),
  factoryAutopilotRunNow: (payload = {}) => request('/factory/autopilot/run-now', { method: 'POST', body: payload }),
  factoryAutopilotReplyComments: (payload = {}) => request('/factory/autopilot/reply-comments', { method: 'POST', body: payload }),
  factoryAutopilotLogs: (limit = 60) => request(`/factory/autopilot/logs?limit=${limit}`),
  factoryBrowserStatus: () => request('/factory/browser/status'),
  factoryBrowserLogin: (payload = {}) => request('/factory/browser/login', { method: 'POST', body: payload }),

  // OpenFactory Multi-Agent Kanban Board
  ofState: () => request('/openfactory/state'),
  ofEvents: (taskId = '', limit = 50) => request(`/openfactory/events?task_id=${encodeURIComponent(taskId)}&limit=${limit}`),
  ofLaunchMission: (payload) => request('/openfactory/mission', { method: 'POST', body: payload }),
  ofCreateTask: (payload) => request('/openfactory/tasks', { method: 'POST', body: payload }),
  ofRunTask: (id, startFrom = '') => request(`/openfactory/tasks/${encodeURIComponent(id)}/run`, { method: 'POST', body: { start_from: startFrom } }),
  ofMoveTask: (id, status) => request(`/openfactory/tasks/${encodeURIComponent(id)}/move`, { method: 'POST', body: { status } }),
  ofApproveTask: (id) => request(`/openfactory/tasks/${encodeURIComponent(id)}/approve`, { method: 'POST', body: {} }),
  ofRejectTask: (id, feedback) => request(`/openfactory/tasks/${encodeURIComponent(id)}/reject`, { method: 'POST', body: { feedback } }),
  ofHandoverTask: (id, agentId, autoRun = true) => request(`/openfactory/tasks/${encodeURIComponent(id)}/handover`, { method: 'POST', body: { agent_id: agentId, auto_run: autoRun } }),
  ofDeleteTask: (id) => request(`/openfactory/tasks/${encodeURIComponent(id)}/delete`, { method: 'POST', body: {} }),
  ofSaveAgent: (payload) => request('/openfactory/agents', { method: 'POST', body: payload }),
  ofDeleteAgent: (id) => request(`/openfactory/agents/${encodeURIComponent(id)}/delete`, { method: 'POST', body: {} }),

  // Database Flow & ERD Analyzer
  dbFlowSchema: (db = 'all') => request(`/db-flow/schema?db=${encodeURIComponent(db)}`),
  dbFlowParseSql: (sql, name = 'Custom Schema') => request('/db-flow/parse-sql', { method: 'POST', body: { sql, name } }),

  // Video Analyzer AI (Upload MP4 / URL -> FFmpeg Keyframes + STT + Vision)
  vaStatus: () => request('/video-analyzer/status'),
  vaJobs: (limit = 30) => request(`/video-analyzer/jobs?limit=${limit}`),
  vaJobDetail: (id) => request(`/video-analyzer/jobs/${encodeURIComponent(id)}`),
  vaAnalyzeUpload: (formData) => request('/video-analyzer/analyze-upload', { method: 'POST', body: formData }),
  vaAnalyzeUrl: (payload) => request('/video-analyzer/analyze-url', { method: 'POST', body: payload }),
  vaDeleteJob: (id) => request(`/video-analyzer/jobs/${encodeURIComponent(id)}/delete`, { method: 'POST', body: {} }),

  // i18n Translation (cached SQLite)
  i18nTranslate: (texts, target) => request('/i18n/translate', { method: 'POST', body: { texts, target } }),
};

export function wsUrl(path) {
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${location.host}${path}`;
}
