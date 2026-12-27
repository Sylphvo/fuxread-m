// Auto-Capture Real-Time Listener cho Facebook (bắt sự kiện người dùng bấm Chia sẻ & Lưu bài viết).
// 100% thụ động trên DOM người dùng đang xem — KHÔNG đọc cookie, KHÔNG gọi API ẩn của Facebook.

(() => {
  if (window.__FUXREAD_AUTO_CAPTURE__) return;
  window.__FUXREAD_AUTO_CAPTURE__ = true;

  let lastArticleMeta = null;
  let lastArticleAt = 0;
  let lastSentSig = '';
  let lastSentAt = 0;

  const SHARE_TRIGGER_RE = /^(chia sẻ|share)$/i;
  const SHARE_CONFIRM_RE = /(chia sẻ ngay|share now|chia sẻ lên bảng feed|share to feed|chia sẻ lên trang cá nhân|share to your profile|đăng$|post$)/i;
  const SAVE_TRIGGER_RE = /^(lưu bài viết|save post|lưu video|save video|lưu liên kết|save link|lưu thước phim|save reel|lưu mục|save item)/i;

  function cleanText(s, maxLen = 1800) {
    return String(s || '')
      .replace(/\u200b/g, '')
      .replace(/\s+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function unwrapFbLink(rawHref) {
    if (!rawHref) return '';
    try {
      const u = new URL(rawHref, location.origin);
      if (u.hostname.endsWith('facebook.com') && u.pathname === '/l.php') {
        const real = u.searchParams.get('u');
        if (real) return unwrapFbLink(real);
      }
      const drop = ['fbclid', '__tn__', 'mibextid', 'rdid', 'share_url', 'ref', 'refsrc'];
      for (const key of Array.from(u.searchParams.keys())) {
        if (drop.includes(key) || key.startsWith('__cft__')) u.searchParams.delete(key);
      }
      u.hash = '';
      return u.toString();
    } catch {
      return rawHref;
    }
  }

  function isPostLikeUrl(href) {
    if (!href) return false;
    try {
      const u = new URL(href, location.origin);
      if (!u.hostname.endsWith('facebook.com')) {
        return u.protocol === 'http:' || u.protocol === 'https:';
      }
      const p = u.pathname;
      if (p === '/' || p.startsWith('/hashtag/') || p.startsWith('/login')) return false;
      return (
        /\/(posts|permalink|videos|watch|reel|reels|photo|photos|story\.php|permalink\.php|groups\/[^/]+\/(posts|permalink))/.test(p)
        || u.searchParams.has('story_fbid')
        || u.searchParams.has('v')
        || u.searchParams.has('fbid')
      );
    } catch {
      return false;
    }
  }

  function extractFromContainer(el) {
    if (!el) return null;
    const heading = el.querySelector('h2, h3, h4, strong a, [data-ad-rendering-role="profile_name"]');
    const author = cleanText(heading ? heading.innerText : '', 120).split('\n')[0] || '';

    const msgEls = Array.from(el.querySelectorAll('[data-ad-preview="message"], [data-ad-comet-preview="message"], [dir="auto"]'));
    let content = '';
    for (const m of msgEls) {
      if (m.closest('[role="dialog"] [contenteditable="true"]')) continue;
      const t = cleanText(m.innerText, 1800);
      if (t.length > content.length && t.length >= 12) content = t;
    }

    let bestUrl = '';
    let linkTitle = '';
    for (const a of el.querySelectorAll('a[href]')) {
      const u = unwrapFbLink(a.getAttribute('href') || '');
      if (!isPostLikeUrl(u)) continue;
      bestUrl = bestUrl || u;
      const at = cleanText(a.innerText || a.getAttribute('aria-label') || '', 220);
      if (at && at.length > linkTitle.length && at.length >= 6) linkTitle = at;
      if (!u.includes('facebook.com')) {
        bestUrl = u;
        if (at && at.length >= 6) linkTitle = at;
        break;
      }
    }

    if (!bestUrl && isPostLikeUrl(location.href)) {
      bestUrl = unwrapFbLink(location.href);
    }

    const title = linkTitle || (content ? content.split('\n')[0].slice(0, 140) : (author ? `Bài viết của ${author}` : document.title.replace(/\s*\|\s*Facebook$/i, '')));
    if (!title && !bestUrl && !content) return null;

    let imageUrl = '';
    let bestArea = 0;
    for (const img of el.querySelectorAll('img[src]')) {
      const s = img.getAttribute('src') || '';
      if (!s.startsWith('http') || /emoji\.php|\/images\/emoji/i.test(s)) continue;
      const rc = img.getBoundingClientRect();
      const w = Math.max(img.naturalWidth || 0, rc.width || 0);
      const h = Math.max(img.naturalHeight || 0, rc.height || 0);
      if (w >= 60 && h >= 60 && w * h > bestArea) {
        bestArea = w * h;
        imageUrl = s;
      }
    }

    const extraLinks = [];
    for (const a of el.querySelectorAll('a[href]')) {
      const u = unwrapFbLink(a.getAttribute('href') || '');
      if (u && /github\.com\/[^/]+\/[^/]+|youtu\.be\/|youtube\.com\/(watch|shorts)|huggingface\.co\//i.test(u)) {
        if (!extraLinks.includes(u)) extraLinks.push(u);
      }
    }

    return {
      title: cleanText(title, 300),
      content: cleanText(content, 2000),
      author,
      url: bestUrl,
      image_url: imageUrl,
      extra_links: extraLinks,
      timestamp: Math.floor(Date.now() / 1000),
    };
  }

  function showMiniToast(msg, ok = true) {
    const existing = document.getElementById('fuxread-fb-toast');
    if (existing) existing.remove();
    const div = document.createElement('div');
    div.id = 'fuxread-fb-toast';
    div.textContent = msg;
    Object.assign(div.style, {
      position: 'fixed',
      right: '18px',
      bottom: '18px',
      zIndex: '2147483647',
      padding: '10px 14px',
      borderRadius: '10px',
      fontSize: '12.5px',
      fontWeight: '600',
      fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      background: ok ? 'rgba(15, 23, 42, 0.94)' : 'rgba(127, 29, 29, 0.94)',
      color: ok ? '#86efac' : '#fecaca',
      border: ok ? '1px solid rgba(34, 197, 94, 0.45)' : '1px solid rgba(239, 68, 68, 0.5)',
      boxShadow: '0 10px 28px rgba(0,0,0,0.4)',
      transition: 'opacity 0.25s ease',
      pointerEvents: 'none',
    });
    document.body.appendChild(div);
    setTimeout(() => {
      div.style.opacity = '0';
      setTimeout(() => div.remove(), 300);
    }, 3200);
  }

  function pushToFuxRead(item, kindLabel) {
    const sig = `${kindLabel}|${item.url}|${(item.title || '').slice(0, 60)}`;
    const now = Date.now();
    if (sig === lastSentSig && now - lastSentAt < 5000) return;
    lastSentSig = sig;
    lastSentAt = now;

    chrome.storage.local.get(['autoCapture', 'serverUrl', 'syncToken'], (cfg) => {
      if (cfg.autoCapture === false) return;
      const syncToken = String(cfg.syncToken || '').trim();
      if (!syncToken) return;
      const serverUrl = String(cfg.serverUrl || 'http://localhost:7788').trim();
      chrome.runtime.sendMessage(
        {
          type: 'FUX_SYNC',
          serverUrl,
          syncToken,
          items: [item],
          pageLabel: `Auto-${kindLabel} (Real-time)`,
        },
        (resp) => {
          if (chrome.runtime.lastError || !resp || !resp.ok) {
            showMiniToast('FuxRead-M: Không đồng bộ được (kiểm tra server đang chạy)', false);
            return;
          }
          showMiniToast(
            kindLabel === 'Share'
              ? '⚡ FuxRead-M: Đã tự động đồng bộ bài vừa Share!'
              : '⚡ FuxRead-M: Đã tự động đồng bộ bài vừa Lưu!',
            true
          );
        }
      );
    });
  }

  function findButtonLabel(target) {
    const btn = target.closest('[role="button"], [role="menuitem"], button, a');
    if (!btn) return { btn: null, text: '' };
    const txt = cleanText(btn.innerText || btn.getAttribute('aria-label') || '', 120);
    return { btn, text: txt };
  }

  // Lắng nghe click ở capture phase để bắt trước khi Facebook đóng dialog/menu
  document.addEventListener(
    'click',
    (ev) => {
      const target = ev.target;
      if (!target || !(target instanceof Element)) return;

      const { btn, text } = findButtonLabel(target);
      if (!btn) return;

      // 1. Nhớ bài viết mỗi khi người dùng bấm nút Chia sẻ hoặc menu "..." trên 1 bài
      const art = btn.closest('[role="article"]') || btn.closest('[data-pagelet^="FeedUnit"]') || btn.closest('[role="dialog"]');
      const aria = cleanText(btn.getAttribute('aria-label') || '', 100).toLowerCase();
      if (art && !btn.closest('[role="menu"]')) {
        if (SHARE_TRIGGER_RE.test(text) || /hành động|actions for this post|more options|chia sẻ|share/i.test(aria)) {
          const meta = extractFromContainer(art);
          if (meta) {
            lastArticleMeta = meta;
            lastArticleAt = Date.now();
          }
        }
      }

      // 2. Người dùng xác nhận Share trong hộp thoại Share của Facebook
      const dialog = btn.closest('[role="dialog"]');
      if (dialog && SHARE_CONFIRM_RE.test(text)) {
        const dialogBox = dialog.querySelector('[contenteditable="true"]');
        const userCaption = cleanText(dialogBox ? dialogBox.innerText : '', 1500);
        const dialogMeta = extractFromContainer(dialog);
        const recentMeta = (Date.now() - lastArticleAt < 120000) ? lastArticleMeta : null;
        const base = recentMeta || dialogMeta || {
          title: userCaption.split('\n')[0].slice(0, 140) || document.title.replace(/\s*\|\s*Facebook$/i, ''),
          content: '',
          author: '',
          url: isPostLikeUrl(location.href) ? unwrapFbLink(location.href) : '',
          timestamp: Math.floor(Date.now() / 1000),
        };
        const mergedContent = [userCaption, base.content].filter(Boolean).join('\n\n');
        pushToFuxRead(
          {
            is_saved: false,
            is_shared: true,
            title: base.title || userCaption.split('\n')[0].slice(0, 140) || 'Bài vừa chia sẻ',
            content: cleanText(mergedContent, 3000),
            author: base.author || '',
            url: base.url || (dialogMeta && dialogMeta.url) || '',
            image_url: base.image_url || (dialogMeta && dialogMeta.image_url) || '',
            extra_links: base.extra_links || (dialogMeta && dialogMeta.extra_links) || [],
            timestamp: Math.floor(Date.now() / 1000),
          },
          'Share'
        );
        return;
      }

      // 3. Người dùng bấm "Lưu bài viết / Save post / Lưu video / Lưu liên kết"
      if (SAVE_TRIGGER_RE.test(text)) {
        const recentMeta = (Date.now() - lastArticleAt < 120000) ? lastArticleMeta : null;
        const fallback = extractFromContainer(document.querySelector('[role="main"]'));
        const base = recentMeta || fallback;
        if (base) {
          pushToFuxRead(
            {
              is_saved: true,
              is_shared: false,
              title: base.title || 'Bài vừa lưu',
              content: base.content || '',
              author: base.author || '',
              url: base.url || '',
              image_url: base.image_url || '',
              extra_links: base.extra_links || [],
              timestamp: Math.floor(Date.now() / 1000),
            },
            'Save'
          );
        }
      }
    },
    true
  );

  // 4. Tự động gom & đẩy bài liên tục khi người dùng tự cuộn trên trang Đã lưu (/saved)
  //    hoặc trang cá nhân của CHÍNH MÌNH (có nút "Chỉnh sửa trang cá nhân" / "Chỉnh sửa tin nổi bật")
  //    → khắc phục triệt để Virtual Scrolling của Facebook (cuộn tới đâu lưu tới đó, không mất bài ở trên!)
  const scrollSentKeys = new Set();
  let scrollTimer = null;

  function isOwnProfileOrSaved() {
    if (location.pathname.startsWith('/saved')) return true;
    const bodyTxt = (document.body && document.body.innerText) ? document.body.innerText.slice(0, 6000) : '';
    return /chỉnh sửa trang cá nhân|chỉnh sửa tin nổi bật|edit profile|edit featured|quản lý bài viết|manage posts/i.test(bodyTxt);
  }

  function flushVisibleOnScroll() {
    if (typeof window.__FUXREAD_SCAN_ONCE__ !== 'function') return;
    if (!isOwnProfileOrSaved()) return;

    chrome.storage.local.get(['autoCapture', 'autoScrollSync', 'serverUrl', 'syncToken'], (cfg) => {
      if (cfg.autoCapture === false || cfg.autoScrollSync === false) return;
      const syncToken = String(cfg.syncToken || '').trim();
      if (!syncToken) return;
      const serverUrl = String(cfg.serverUrl || 'http://localhost:7788').trim();

      const { mode, items } = window.__FUXREAD_SCAN_ONCE__('auto', '');
      const fresh = [];
      for (const it of (items || [])) {
        const k = `${mode}|${(it.url || '').toLowerCase()}|${(it.author || '').toLowerCase()}|${(it.title || '').slice(0, 60).toLowerCase()}`;
        if (!scrollSentKeys.has(k)) {
          scrollSentKeys.add(k);
          fresh.push(it);
        }
      }
      if (!fresh.length) return;

      chrome.runtime.sendMessage(
        {
          type: 'FUX_SYNC',
          serverUrl,
          syncToken,
          items: fresh,
          pageLabel: `Auto-Scroll (${mode === 'saved' ? 'Saved' : 'Profile'})`,
        },
        (resp) => {
          if (!chrome.runtime.lastError && resp && resp.ok && ((resp.data?.added || 0) > 0 || (resp.data?.updated || 0) > 0)) {
            const add = resp.data.added || 0;
            const upd = resp.data.updated || 0;
            showMiniToast(
              `⚡ FuxRead-M: Đã gom khi bạn cuộn (${add ? `+${add} bài mới` : `${upd} bài cập nhật`})`,
              true
            );
          }
        }
      );
    });
  }

  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(scrollTimer);
      scrollTimer = setTimeout(flushVisibleOnScroll, 1100);
    },
    { passive: true }
  );
  // Quét 1 lần sau khi trang cá nhân / saved vừa mở xong
  setTimeout(flushVisibleOnScroll, 3000);
})();
