// Background service worker v1.2 — gọi API FuxRead-M + Quét ngầm tự động theo lịch (không cần user mở tab FB)

const ALARM_NAME = 'fuxread_fb_bg_scan';
let bgScanRunning = false;

function cleanBaseUrl(url) {
  return String(url || 'http://localhost:7788').trim().replace(/\/+$/, '');
}

async function pingServer(serverUrl, syncToken) {
  const base = cleanBaseUrl(serverUrl);
  const res = await fetch(`${base}/fb-personal/ext-ping`, {
    method: 'GET',
    headers: {
      'Accept': 'application/json',
      'X-FB-Sync-Token': String(syncToken || '').trim(),
    },
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

async function syncItems(serverUrl, syncToken, items, pageLabel) {
  const base = cleanBaseUrl(serverUrl);
  const res = await fetch(`${base}/fb-personal/ext-sync`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'X-FB-Sync-Token': String(syncToken || '').trim(),
    },
    body: JSON.stringify({
      page: pageLabel || 'Chrome Extension',
      items: items || [],
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) {
    throw new Error(data.error || `HTTP ${res.status}`);
  }
  return data;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function waitTabComplete(tabId, timeoutMs = 20000) {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      resolve();
    };
    const onUpd = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    chrome.tabs.onUpdated.addListener(onUpd);
    setTimeout(finish, timeoutMs);
  });
}

async function scanOneBackgroundPage(url, mode, rounds, serverUrl, syncToken) {
  let tab = null;
  try {
    // Mở tab nền không chiếm màn hình (active: false), dùng chính phiên FB đã đăng nhập của Chrome
    tab = await chrome.tabs.create({ url, active: false });
    await waitTabComplete(tab.id, 22000);
    // Đợi React Comet render xong các thẻ bài đầu tiên
    await sleep(3200);

    // Kiểm tra xem có bị chuyển sang trang login hay checkpoint không
    const tabInfo = await chrome.tabs.get(tab.id).catch(() => null);
    const curUrl = (tabInfo && tabInfo.url) || '';
    if (/\/(login|checkpoint)/i.test(curUrl)) {
      return { ok: false, skippedReason: 'Chưa đăng nhập Facebook trên Chrome', scanned: 0, added: 0, updated: 0 };
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });

    const scanResp = await new Promise((resolve) => {
      chrome.tabs.sendMessage(tab.id, { type: 'FUX_SCAN', mode, rounds, collection: '' }, (resp) => {
        if (chrome.runtime.lastError || !resp) {
          resolve({ ok: false, error: chrome.runtime.lastError?.message || 'No response', items: [] });
        } else {
          resolve(resp);
        }
      });
    });

    const items = (scanResp && scanResp.items) || [];
    if (!items.length) {
      return { ok: true, scanned: 0, added: 0, updated: 0 };
    }

    const syncRes = await syncItems(serverUrl, syncToken, items, `Auto-Bg (${mode})`);
    return {
      ok: true,
      scanned: items.length,
      added: syncRes.added || 0,
      updated: syncRes.updated || 0,
      total_posts: syncRes.total_posts || 0,
    };
  } catch (err) {
    return { ok: false, error: err.message || String(err), scanned: 0, added: 0, updated: 0 };
  } finally {
    if (tab && tab.id) {
      chrome.tabs.remove(tab.id).catch(() => {});
    }
  }
}

async function runBackgroundScan(opts = {}) {
  if (bgScanRunning) {
    return { ok: false, error: 'Đang có lượt quét ngầm chạy rồi, đợi vài giây nhé.' };
  }
  const cfg = await chrome.storage.local.get(['serverUrl', 'syncToken', 'bgRounds', 'bgIncludeAll']);
  const serverUrl = cleanBaseUrl(opts.serverUrl || cfg.serverUrl);
  const syncToken = String(opts.syncToken || cfg.syncToken || '').trim();
  if (!syncToken) {
    return { ok: false, error: 'Chưa cấu hình Sync Token.' };
  }

  bgScanRunning = true;
  try {
    // Ping server trước — nếu FuxRead-M đang tắt thì dừng gọn, khỏi mở tab nền vô ích
    await pingServer(serverUrl, syncToken);

    const rounds = Math.max(2, Math.min(Number(opts.rounds ?? cfg.bgRounds ?? 5), 20));
    const shareMode = (opts.includeAll ?? cfg.bgIncludeAll) ? 'all_profile' : 'shared';

    // 1. Quét bài đã Share trên trang cá nhân (facebook.com/me tự chuyển tới đúng profile của bạn)
    const rShare = await scanOneBackgroundPage('https://www.facebook.com/me', shareMode, rounds, serverUrl, syncToken);
    // 2. Quét bài đã Lưu (facebook.com/saved/)
    const rSaved = await scanOneBackgroundPage('https://www.facebook.com/saved/', 'saved', rounds, serverUrl, syncToken);

    const summary = {
      ok: true,
      at: Date.now(),
      scanned: (rShare.scanned || 0) + (rSaved.scanned || 0),
      added: (rShare.added || 0) + (rSaved.added || 0),
      updated: (rShare.updated || 0) + (rSaved.updated || 0),
      shareScanned: rShare.scanned || 0,
      savedScanned: rSaved.scanned || 0,
      warning: rShare.skippedReason || rSaved.skippedReason || '',
    };
    await chrome.storage.local.set({ lastBgScan: summary });
    return summary;
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  } finally {
    bgScanRunning = false;
  }
}

async function applyBgSchedule(intervalMinutes) {
  await chrome.alarms.clear(ALARM_NAME);
  const mins = Number(intervalMinutes) || 0;
  if (mins >= 5) {
    chrome.alarms.create(ALARM_NAME, { periodInMinutes: mins });
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await chrome.storage.local.set({ bgIntervalMin: 15, autoCapture: true });
  await applyBgSchedule(15);
});

chrome.runtime.onStartup.addListener(async () => {
  const cfg = await chrome.storage.local.get(['bgIntervalMin']);
  await applyBgSchedule(cfg.bgIntervalMin ?? 15);
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm && alarm.name === ALARM_NAME) {
    runBackgroundScan();
  }
});

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'FUX_PING') {
    pingServer(msg.serverUrl, msg.syncToken)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }
  if (msg.type === 'FUX_SYNC') {
    syncItems(msg.serverUrl, msg.syncToken, msg.items, msg.pageLabel)
      .then((data) => sendResponse({ ok: true, data }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }
  if (msg.type === 'FUX_BG_SCAN_NOW') {
    runBackgroundScan(msg)
      .then((data) => sendResponse(data))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }
  if (msg.type === 'FUX_SET_BG_SCHEDULE') {
    applyBgSchedule(msg.intervalMinutes)
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
    return true;
  }
});
