const $ = (id) => document.getElementById(id);

const statusEl = $('status');
const serverUrlEl = $('serverUrl');
const syncTokenEl = $('syncToken');
const autoCaptureEl = $('autoCapture');
const autoScrollSyncEl = $('autoScrollSync');
const bgIntervalEl = $('bgInterval');
const bgIncludeAllEl = $('bgIncludeAll');
const bgScanNowBtn = $('bgScanNowBtn');
const bgLastMetaEl = $('bgLastMeta');
const modeEl = $('mode');
const roundsEl = $('rounds');
const collectionEl = $('collection');
const savePingBtn = $('savePingBtn');
const syncBtn = $('syncBtn');
const stopBtn = $('stopBtn');

function setStatus(text, kind = '') {
  statusEl.textContent = text;
  statusEl.className = 'status' + (kind ? ` ${kind}` : '');
}

function getConfig() {
  return {
    serverUrl: (serverUrlEl.value || 'http://localhost:7788').trim().replace(/\/+$/, ''),
    syncToken: (syncTokenEl.value || '').trim(),
  };
}

function renderLastBg(last) {
  if (!last || !last.at) {
    bgLastMetaEl.textContent = 'Chưa chạy lượt quét ngầm nào.';
    return;
  }
  const t = new Date(last.at).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit' });
  bgLastMetaEl.textContent = `Quét ngầm gần nhất lúc ${t}: gom ${last.scanned} bài (+${last.added} mới, ${last.updated} cập nhật).`;
}

chrome.storage.local.get(['serverUrl', 'syncToken', 'autoCapture', 'autoScrollSync', 'bgIntervalMin', 'bgIncludeAll', 'lastBgScan'], (res) => {
  serverUrlEl.value = res.serverUrl || 'http://localhost:7788';
  syncTokenEl.value = res.syncToken || '';
  autoCaptureEl.checked = res.autoCapture !== false;
  autoScrollSyncEl.checked = res.autoScrollSync !== false;
  bgIntervalEl.value = String(res.bgIntervalMin ?? 15);
  bgIncludeAllEl.checked = Boolean(res.bgIncludeAll);
  renderLastBg(res.lastBgScan);
});

autoScrollSyncEl.onchange = () => {
  chrome.storage.local.set({ autoScrollSync: autoScrollSyncEl.checked });
  setStatus(
    autoScrollSyncEl.checked
      ? 'Đã BẬT tự gom liên tục: cứ cuộn trên trang cá nhân hoặc /saved là tự đồng bộ về FuxRead-M.'
      : 'Đã TẮT tự gom khi cuộn.',
    autoScrollSyncEl.checked ? 'ok' : ''
  );
};

autoCaptureEl.onchange = () => {
  chrome.storage.local.set({ autoCapture: autoCaptureEl.checked });
  setStatus(
    autoCaptureEl.checked
      ? 'Đã BẬT tự động đồng bộ Real-time khi bấm Share / Lưu.'
      : 'Đã TẮT tự động bắt Real-time.',
    autoCaptureEl.checked ? 'ok' : ''
  );
};

bgIntervalEl.onchange = () => {
  const mins = Number(bgIntervalEl.value) || 0;
  chrome.storage.local.set({ bgIntervalMin: mins });
  chrome.runtime.sendMessage({ type: 'FUX_SET_BG_SCHEDULE', intervalMinutes: mins }, () => {
    setStatus(
      mins > 0
        ? `Đã đặt lịch tự động quét ngầm mỗi ${mins} phút (không cần bạn mở tab FB).`
        : 'Đã tắt lịch quét ngầm định kỳ.',
      mins > 0 ? 'ok' : ''
    );
  });
};

bgIncludeAllEl.onchange = () => {
  chrome.storage.local.set({ bgIncludeAll: bgIncludeAllEl.checked });
};

$('openSavedLink').onclick = (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://www.facebook.com/saved/' });
};

$('openAppLink').onclick = (e) => {
  e.preventDefault();
  const { serverUrl } = getConfig();
  chrome.tabs.create({ url: `${serverUrl}/#fb-personal` });
};

savePingBtn.onclick = async () => {
  const { serverUrl, syncToken } = getConfig();
  if (!syncToken) {
    setStatus('Hãy dán Sync Token lấy từ FuxRead-M (mục FB Đã lưu & Share → Chrome Extension).', 'err');
    return;
  }
  await chrome.storage.local.set({ serverUrl, syncToken });
  setStatus('Đang kiểm tra kết nối tới FuxRead-M...');
  savePingBtn.disabled = true;
  chrome.runtime.sendMessage({ type: 'FUX_PING', serverUrl, syncToken }, (resp) => {
    savePingBtn.disabled = false;
    if (chrome.runtime.lastError || !resp || !resp.ok) {
      setStatus(`Kết nối thất bại: ${(resp && resp.error) || chrome.runtime.lastError?.message || 'Không phản hồi'}`, 'err');
      return;
    }
    const d = resp.data;
    setStatus(`Kết nối thành công tới ${d.app}!\nKho hiện có: ${d.total_posts} bài (${d.saved} đã lưu, ${d.shared} đã share).`, 'ok');
  });
};

bgScanNowBtn.onclick = async () => {
  const { serverUrl, syncToken } = getConfig();
  if (!syncToken) {
    setStatus('Chưa có Sync Token. Hãy dán token trước.', 'err');
    return;
  }
  await chrome.storage.local.set({ serverUrl, syncToken, bgIncludeAll: bgIncludeAllEl.checked });
  bgScanNowBtn.disabled = true;
  setStatus('Đang mở tab nền quét bài Đã Share (facebook.com/me) & Đã Lưu (facebook.com/saved)...\n(~20 giây, bạn không cần làm gì)');

  chrome.runtime.sendMessage(
    {
      type: 'FUX_BG_SCAN_NOW',
      serverUrl,
      syncToken,
      rounds: Number(roundsEl.value) || 5,
      includeAll: bgIncludeAllEl.checked,
    },
    (resp) => {
      bgScanNowBtn.disabled = false;
      if (chrome.runtime.lastError || !resp || !resp.ok) {
        setStatus(`Quét ngầm lỗi: ${(resp && resp.error) || chrome.runtime.lastError?.message || 'Không phản hồi'}`, 'err');
        return;
      }
      renderLastBg(resp);
      const warn = resp.warning ? `\n⚠ ${resp.warning}` : '';
      setStatus(
        `Quét ngầm hoàn tất!\n• Bài đã Share: ${resp.shareScanned} | Bài đã Lưu: ${resp.savedScanned}\n• Thêm mới: +${resp.added} | Cập nhật: ${resp.updated}${warn}`,
        'ok'
      );
    }
  );
};

let activeTabId = null;

stopBtn.onclick = () => {
  if (activeTabId !== null) {
    chrome.tabs.sendMessage(activeTabId, { type: 'FUX_STOP' });
    setStatus('Đang dừng cuộn và gửi các bài đã gom được...');
  }
};

syncBtn.onclick = async () => {
  const { serverUrl, syncToken } = getConfig();
  if (!syncToken) {
    setStatus('Chưa có Sync Token. Hãy dán token từ FuxRead-M rồi thử lại.', 'err');
    return;
  }
  await chrome.storage.local.set({ serverUrl, syncToken });

  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id || !/^https:\/\/([^/]+\.)?facebook\.com\//i.test(tab.url || '')) {
    setStatus('Tab hiện tại không phải Facebook. Bạn có thể bấm nút xanh "⚡ Quét ngầm ngay" ở trên mà không cần mở tab FB!', 'err');
    return;
  }

  activeTabId = tab.id;
  syncBtn.disabled = true;
  stopBtn.style.display = 'inline-block';
  setStatus('Đang quét bài viết trên tab Facebook hiện tại...');

  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['content.js'],
    });
  } catch (err) {
    syncBtn.disabled = false;
    stopBtn.style.display = 'none';
    setStatus(`Không thể đọc tab hiện tại: ${err.message || err}`, 'err');
    return;
  }

  chrome.tabs.sendMessage(
    tab.id,
    {
      type: 'FUX_SCAN',
      mode: modeEl.value,
      rounds: Number(roundsEl.value) || 0,
      collection: collectionEl.value.trim(),
    },
    (scanResp) => {
      stopBtn.style.display = 'none';
      if (chrome.runtime.lastError || !scanResp || !scanResp.ok) {
        syncBtn.disabled = false;
        const msg = chrome.runtime.lastError?.message || (scanResp && scanResp.error) || 'Không đọc được nội dung';
        setStatus(`Lỗi khi quét: ${msg}`, 'err');
        return;
      }

      const items = scanResp.items || [];
      if (!items.length) {
        syncBtn.disabled = false;
        setStatus('Chưa thấy bài nào khớp. Hãy thử chọn chế độ "Tất cả bài trên trang cá nhân" rồi quét lại!', 'err');
        return;
      }

      setStatus(`Đã gom ${items.length} bài. Đang gửi về FuxRead-M...`);
      chrome.runtime.sendMessage(
        {
          type: 'FUX_SYNC',
          serverUrl,
          syncToken,
          items,
          pageLabel: scanResp.pageLabel,
        },
        (syncResp) => {
          syncBtn.disabled = false;
          if (chrome.runtime.lastError || !syncResp || !syncResp.ok) {
            setStatus(`Đồng bộ thất bại: ${(syncResp && syncResp.error) || chrome.runtime.lastError?.message || 'Lỗi'}`, 'err');
            return;
          }
          const d = syncResp.data;
          setStatus(
            `Đồng bộ thành công!\n• Quét được: ${items.length} bài\n• Thêm mới: +${d.added} | Cập nhật: ${d.updated} | Trùng: ${d.skipped}\n• Tổng kho hiện tại: ${d.total_posts} bài`,
            'ok'
          );
        }
      );
    }
  );
};
