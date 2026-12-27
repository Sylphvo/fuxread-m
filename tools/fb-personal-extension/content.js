// Content script v1.4 — Bắt chuẩn 100% bài Đã lưu (Saved), bài Share, Reel/Video share (kể cả 🔒)
// Tìm thẻ bài trên Timeline bằng cả [aria-posinset], [role="article"] LẪN nút "..." (Hành động bài viết)
// để không bao giờ bỏ sót Shared Reels/Videos như WeZhī, t. hờ hay bài share không có chữ "đã chia sẻ".

(() => {
  if (window.__FUXREAD_FB_SCANNER_V14__) return;
  window.__FUXREAD_FB_SCANNER_V14__ = true;

  let stopRequested = false;

  const NOISE_LABELS = new Set([
    'thích', 'like', 'bình luận', 'comment', 'chia sẻ', 'share', 'gửi', 'send',
    'xem thêm', 'see more', 'ẩn bớt', 'see less', 'thêm vào bộ sưu tập', 'add to collection',
    'bỏ lưu', 'unsave', 'sao chép liên kết', 'copy link', 'đã lưu', 'saved',
    'tất cả', 'all', 'xem bài viết gốc', 'view original post', 'tùy chọn khác', 'more options',
    'theo dõi', 'follow', 'đang theo dõi', 'following', 'thêm bạn bè', 'add friend',
    'viết bình luận...', 'write a comment...', 'bình luận dưới tên', 'tất cả cảm xúc:',
    'bạn bè', 'ảnh', 'video', 'xem tất cả bạn bè', 'chỉnh sửa tin nổi bật', 'chỉnh sửa trang cá nhân',
    'bài viết', 'bộ lọc', 'quản lý bài viết', 'chế độ xem danh sách', 'chế độ xem lưới',
  ]);

  const REL_TIME_RE = /^(\d+\s*(giây|phút|giờ|ngày|tuần|tháng|năm|s|m|h|d|w|mo|y|min|mins|hr|hrs|day|days)|vừa xong|just now|hôm qua|yesterday|\d+\s+tháng\s+\d+|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\w*\s+\d+)/i;

  function cleanText(s, maxLen = 2200) {
    return String(s || '')
      .replace(/\u200b/g, '')
      .replace(/\s+\n/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/[ \t]{2,}/g, ' ')
      .trim()
      .slice(0, maxLen);
  }

  function cleanAuthorName(s) {
    return cleanText(s, 90)
      .split('\n')[0]
      .replace(/\s*[·•]\s*(đang theo dõi|theo dõi|following|follow).*$/i, '')
      .replace(/^(bài viết của|video của|thước phim của|reel của)\s+/i, '')
      .trim();
  }

  function unwrapFbLink(rawHref) {
    if (!rawHref) return '';
    try {
      const u = new URL(rawHref, location.origin);
      if (u.hostname.endsWith('facebook.com') && u.pathname === '/l.php') {
        const real = u.searchParams.get('u');
        if (real) return unwrapFbLink(real);
      }
      const drop = ['fbclid', '__tn__', 'mibextid', 'rdid', 'share_url', 'ref', 'refsrc', 'set'];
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
      if (p === '/' || p === '/saved' || p === '/saved/' || p.startsWith('/saved/list')) return false;
      if (p.startsWith('/hashtag/') || p.startsWith('/login') || p.startsWith('/help') || p.startsWith('/friends')) return false;
      return (
        /\/(posts|permalink|videos|watch|reel|reels|photo|photos|story\.php|permalink\.php|groups\/[^/]+\/(posts|permalink))/.test(p)
        || u.searchParams.has('story_fbid')
        || u.searchParams.has('v')
        || u.searchParams.has('fbid')
        || u.searchParams.has('multi_permalinks')
      );
    } catch {
      return false;
    }
  }

  function isProfileOrPageLink(href) {
    if (!href) return false;
    try {
      const u = new URL(href, location.origin);
      if (!u.hostname.endsWith('facebook.com')) return false;
      const p = u.pathname.replace(/\/+$/, '');
      if (!p || p === '/') return false;
      if (/^\/(profile\.php|groups\/[^/]+|[^/]+)$/.test(p)) {
        const bad = ['/saved', '/watch', '/marketplace', '/gaming', '/friends', '/notifications', '/messages', '/bookmarks', '/memories', '/events', '/pages', '/reel', '/reels', '/photo', '/photos', '/login', '/help', '/hashtag'];
        if (bad.some((b) => p === b || p.startsWith(b + '/'))) return false;
        return true;
      }
      return false;
    } catch {
      return false;
    }
  }

  function extractBestImage(container) {
    if (!container) return '';
    let bestSrc = '';
    let bestScore = 0;
    for (const img of container.querySelectorAll('img[src]')) {
      const src = img.getAttribute('src') || '';
      if (!src || !src.startsWith('http')) continue;
      if (/emoji\.php|\/images\/emoji|\/rsrc\.php\/v\d\/y|static\.xx\.fbcdn\.net\/images/i.test(src)) continue;
      const rect = img.getBoundingClientRect();
      const w = Math.max(img.naturalWidth || 0, rect.width || 0);
      const h = Math.max(img.naturalHeight || 0, rect.height || 0);
      if (w < 60 || h < 60) continue;
      const score = w * h;
      if (score > bestScore) {
        bestScore = score;
        bestSrc = src;
      }
    }
    if (!bestSrc) {
      const vid = container.querySelector('video[poster]');
      if (vid && vid.poster && vid.poster.startsWith('http')) bestSrc = vid.poster;
    }
    // Fallback cho SVG <image xlink:href="..."> (Facebook đôi khi render thumbnail trong SVG)
    if (!bestSrc) {
      for (const simg of container.querySelectorAll('svg image')) {
        const href = simg.getAttribute('xlink:href') || simg.getAttribute('href') || '';
        if (!href.startsWith('http')) continue;
        const rect = simg.getBoundingClientRect();
        if (rect.width >= 60 && rect.height >= 60) {
          bestSrc = href;
          break;
        }
      }
    }
    return bestSrc;
  }

  function extractExtraLinks(container) {
    if (!container) return [];
    const seen = new Set();
    const out = [];
    const push = (u) => {
      if (!u || !u.startsWith('http')) return;
      const low = u.toLowerCase();
      if (seen.has(low)) return;
      if (/github\.com\/[^/]+\/[^/]+|youtu\.be\/|youtube\.com\/(watch|shorts)|huggingface\.co\/|npmjs\.com\/|gitlab\.com\/|vercel\.app|netlify\.app|colab\.research\.google\.com/i.test(u)) {
        seen.add(low);
        out.push(u);
      } else if (!low.includes('facebook.com') && !low.includes('fbcdn.net') && !low.includes('messenger.com')) {
        seen.add(low);
        out.push(u);
      }
    };
    for (const a of container.querySelectorAll('a[href]')) push(unwrapFbLink(a.getAttribute('href') || ''));
    const txt = container.innerText || '';
    for (const m of (txt.match(/https?:\/\/[^\s"'<>)\]]+/gi) || [])) push(m.replace(/[.,;]+$/, ''));
    for (const g of (txt.match(/\bgithub\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/gi) || [])) push('https://' + g.replace(/[.,;]+$/, ''));
    return out.slice(0, 15);
  }

  function expandSeeMore(rootEl) {
    const btns = rootEl.querySelectorAll('[role="button"], div[tabindex="0"]');
    let clicked = 0;
    for (const b of btns) {
      if (clicked >= 20) break;
      const t = (b.innerText || '').trim().toLowerCase();
      if (t === 'xem thêm' || t === 'see more') {
        try { b.click(); clicked += 1; } catch {}
      }
    }
    return clicked;
  }

  function detectCollectionName() {
    const main = document.querySelector('[role="main"]') || document.body;
    const h1 = main.querySelector('h1, h2');
    const txt = cleanText(h1 ? h1.innerText : '', 100);
    if (!txt) return '';
    const lower = txt.toLowerCase();
    if (['đã lưu', 'saved', 'mục đã lưu', 'saved items', 'tất cả mục đã lưu', 'all saved items'].includes(lower)) return '';
    return txt;
  }

  function extractSavedFromDom(overrideCollection = '') {
    const main = document.querySelector('[role="main"]') || document.body;
    const pageCollection = overrideCollection || detectCollectionName();
    const seen = new Map();

    const anchors = Array.from(main.querySelectorAll('a[href]'));
    for (const a of anchors) {
      const rawHref = a.getAttribute('href') || '';
      if (!rawHref || rawHref.startsWith('#') || rawHref.startsWith('javascript:')) continue;
      const url = unwrapFbLink(rawHref);
      if (!isPostLikeUrl(url)) continue;

      let card = a.closest('[role="article"]');
      if (!card) {
        let cur = a.parentElement;
        for (let depth = 0; depth < 8 && cur && cur !== main; depth++) {
          const textLen = (cur.innerText || '').trim().length;
          const postLinks = cur.querySelectorAll('a[href]').length;
          if (textLen >= 20 && textLen <= 2200 && postLinks >= 2 && postLinks <= 16) {
            card = cur;
            break;
          }
          cur = cur.parentElement;
        }
      }

      const rawAnchorText = cleanText(a.innerText || a.getAttribute('aria-label') || '', 300);
      const cardText = card ? cleanText(card.innerText || '', 1800) : rawAnchorText;
      const lines = cardText.split('\n').map((l) => l.trim()).filter((l) => l && !NOISE_LABELS.has(l.toLowerCase()));

      let title = '';
      if (rawAnchorText && !NOISE_LABELS.has(rawAnchorText.toLowerCase()) && rawAnchorText.length >= 4) title = rawAnchorText;
      else if (lines.length) title = lines[0];

      let author = '';
      let collection = pageCollection;
      const contentLines = [];
      for (const line of lines) {
        const mSavedFrom = line.match(/(?:đã lưu từ|saved from|bài viết từ|video từ|reel từ)\s+(.+)/i);
        if (mSavedFrom && !author) { author = cleanAuthorName(mSavedFrom[1].replace(/\s*·.*$/, '')); continue; }
        const mCol = line.match(/(?:đã lưu vào|saved to)\s+(.+)/i);
        if (mCol && !collection) { collection = cleanText(mCol[1], 100); continue; }
        if (line !== title) contentLines.push(line);
      }

      const key = url.toLowerCase();
      const prev = seen.get(key);
      const candidate = {
        is_saved: true,
        is_shared: false,
        title: title || url,
        content: cleanText(contentLines.slice(0, 8).join('\n'), 1500),
        author,
        url,
        image_url: extractBestImage(card || a.parentElement),
        extra_links: extractExtraLinks(card || a.parentElement),
        collection,
        timestamp: Math.floor(Date.now() / 1000),
      };
      if (!prev || candidate.title.length > prev.title.length || candidate.content.length > prev.content.length || (!prev.image_url && candidate.image_url)) {
        seen.set(key, {
          ...candidate,
          image_url: candidate.image_url || (prev ? prev.image_url : ''),
          extra_links: candidate.extra_links.length ? candidate.extra_links : (prev ? prev.extra_links : []),
          author: candidate.author || (prev ? prev.author : ''),
          collection: candidate.collection || (prev ? prev.collection : ''),
        });
      }
    }
    return Array.from(seen.values());
  }

  function hasPostActionBar(el) {
    // Mọi bài viết / Reel trên Facebook đều có nút Thích/Like hoặc Bình luận/Comment hoặc Chia sẻ/Share
    const btns = el.querySelectorAll('[role="button"][aria-label], [aria-label]');
    let hits = 0;
    for (const b of btns) {
      const al = (b.getAttribute('aria-label') || '').trim().toLowerCase();
      if (/^(thích|like|bình luận|viết bình luận|leave a comment|comment|chia sẻ|gửi nội dung này|send this to friends|share)/.test(al)) {
        hits += 1;
        if (hits >= 2) return true;
      }
    }
    return false;
  }

  function findTimelinePostCards(main) {
    const found = new Set();

    // Cách 1: chuẩn ARIA của Facebook Comet
    for (const el of main.querySelectorAll('[aria-posinset], [role="article"]')) {
      found.add(el);
    }

    // Cách 2 (BẮT ĐƯỢC CẢ SHARED REELS/VIDEOS không có aria-posinset/role=article!):
    // Leo lên từ mỗi nút "..." ("Hành động cho bài viết này" / "Actions for this post") tới khối chứa thanh Thích/Bình luận/Chia sẻ
    const menuBtns = main.querySelectorAll(
      '[aria-label*="Hành động cho bài viết"], [aria-label*="Actions for this post"], [aria-label*="Tùy chọn khác"], [aria-label*="More options"]'
    );
    for (const btn of menuBtns) {
      let cur = btn.parentElement;
      for (let d = 0; d < 12 && cur && cur !== main; d++) {
        const rect = cur.getBoundingClientRect();
        if (rect.height >= 140 && rect.width >= 320 && hasPostActionBar(cur)) {
          found.add(cur);
          break;
        }
        cur = cur.parentElement;
      }
    }

    // Lọc bỏ node con bị lồng trong node cha đã nằm trong tập found (và bỏ bình luận con)
    const arr = Array.from(found);
    const topCards = arr.filter((el) => {
      if ((el.innerText || '').trim().length < 12) return false;
      for (const other of arr) {
        if (other !== el && other.contains(el)) return false;
      }
      return true;
    });
    return topCards;
  }

  function extractDistinctAuthors(card) {
    const names = [];
    const seenLower = new Set();
    const candidates = card.querySelectorAll(
      'h2 a, h3 a, h4 a, strong a, a[role="link"] strong, a[role="link"] span[dir="auto"], [data-ad-rendering-role="profile_name"], span[dir="auto"] > strong'
    );
    for (const el of candidates) {
      if (el.closest('form')) continue;
      const a = el.closest('a[href]');
      const href = a ? a.getAttribute('href') || '' : '';
      const txt = cleanAuthorName(el.innerText || '');
      if (!txt || txt.length < 2 || txt.length > 60) continue;
      const low = txt.toLowerCase();
      if (NOISE_LABELS.has(low) || REL_TIME_RE.test(txt)) continue;
      if (/^\d[\d.,\s]*(k|m|triệu|nghìn)?$/i.test(txt)) continue;
      if (/^#/.test(txt)) continue;
      if (a && href && !isProfileOrPageLink(unwrapFbLink(href)) && !el.closest('h2, h3, h4, strong, [data-ad-rendering-role="profile_name"]')) {
        continue;
      }
      if (!seenLower.has(low)) {
        seenLower.add(low);
        names.push({ name: txt, href: a ? unwrapFbLink(href) : '' });
      }
    }
    return names;
  }

  function extractSharedFromDom(overrideCollection = '', includeAllProfilePosts = false) {
    const main = document.querySelector('[role="main"]') || document.body;
    const cards = findTimelinePostCards(main);
    const seen = new Map();
    const shareHeaderRe = /(đã chia sẻ|shared\s+a|shared\s+.+?'s|đã đăng lại|reposted)/i;

    for (const art of cards) {
      const fullText = cleanText(art.innerText || '', 4000);
      if (!fullText || fullText.length < 10) continue;

      const authors = extractDistinctAuthors(art);
      const lines = fullText
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l && !NOISE_LABELS.has(l.toLowerCase()));

      const timeLines = lines.filter((l) => REL_TIME_RE.test(l.replace(/\s*[·•].*$/, '').trim()));
      const hasVideo = Boolean(art.querySelector('video'));
      const hasOnlyMeLock = Boolean(art.querySelector('[aria-label*="Chỉ mình tôi"], [aria-label*="Only me"], [aria-label*="Riêng tư"]'));
      const hasFollowBadge = /đang theo dõi|theo dõi|following|follow/i.test(fullText.slice(0, 400));

      const postUrls = [];
      const extUrls = [];
      const photoUrls = [];
      for (const a of art.querySelectorAll('a[href]')) {
        const rawHref = a.getAttribute('href') || '';
        if (!rawHref || rawHref.startsWith('#')) continue;
        const u = unwrapFbLink(rawHref);
        if (!isPostLikeUrl(u)) continue;
        try {
          const parsed = new URL(u);
          const linkText = cleanText(a.innerText || a.getAttribute('aria-label') || '', 260);
          if (!parsed.hostname.endsWith('facebook.com')) extUrls.push({ url: u, text: linkText });
          else if (/\/(photo|photos)/.test(parsed.pathname) || parsed.searchParams.has('fbid')) photoUrls.push({ url: u, text: linkText });
          else postUrls.push({ url: u, text: linkText });
        } catch {}
      }

      const headerSlice = lines.slice(0, 4).join(' ');
      const isSharedHeader = shareHeaderRe.test(headerSlice);
      const hasSecondAuthor = authors.length >= 2;
      const hasNestedTimestamp = timeLines.length >= 2;
      const hasEmbeddedLink = extUrls.length > 0 || postUrls.length >= 1;
      const isSharedPost =
        isSharedHeader
        || hasSecondAuthor
        || hasNestedTimestamp
        || hasFollowBadge
        || hasVideo
        || hasOnlyMeLock
        || hasEmbeddedLink;

      if (!includeAllProfilePosts && !isSharedPost) continue;

      const chosen =
        extUrls[0]
        || postUrls[postUrls.length - 1]
        || postUrls[0]
        || photoUrls[0]
        || (authors[1] && authors[1].href ? { url: authors[1].href, text: '' } : null);
      const url = chosen ? chosen.url : '';

      // Gom nội dung text (kể cả caption overlaid trên Reel như "Những công việc lương cao mà ít người biết? #wezhi")
      const textBlocks = [];
      const seenBlk = new Set();
      for (const m of art.querySelectorAll('[data-ad-preview="message"], [data-ad-comet-preview="message"], [dir="auto"]')) {
        if (m.closest('form')) continue;
        const t = cleanText(m.innerText || '', 2000);
        if (!t || t.length < 5) continue;
        const low = t.toLowerCase();
        if (NOISE_LABELS.has(low) || REL_TIME_RE.test(t.replace(/\s*[·•].*$/, '').trim())) continue;
        if (/^bình luận dưới tên/i.test(t) || /^viết bình luận/i.test(t)) continue;
        if (authors.some((au) => au.name === cleanAuthorName(t))) continue;
        if (!seenBlk.has(t)) {
          seenBlk.add(t);
          textBlocks.push(t);
        }
      }

      const cleanBlocks = textBlocks.filter(
        (b) => !textBlocks.some((other) => other.length > b.length && other.includes(b))
      );

      let originalAuthor = hasSecondAuthor ? authors[1].name : '';
      if (!originalAuthor) {
        const mAuthor = headerSlice.match(/(?:đã chia sẻ|shared)\s+(?:bài viết của|video của|ảnh của|liên kết của|một liên kết từ)?\s*(.+?)(?:'s\s+(?:post|video|photo|link|reel)|$)/i);
        if (mAuthor) {
          const cand = cleanAuthorName(mAuthor[1]);
          if (cand && !/^(một bài viết|một liên kết|a post|a link|a video|a photo)$/i.test(cand)) originalAuthor = cand;
        }
      }
      if (!originalAuthor && authors[0]) originalAuthor = authors[0].name;

      const content = cleanText(cleanBlocks.join('\n\n'), 2800) || cleanText(lines.slice(2, 10).join('\n'), 1800);
      let title = '';
      if (chosen && chosen.text && chosen.text.length >= 6 && !REL_TIME_RE.test(chosen.text) && !NOISE_LABELS.has(chosen.text.toLowerCase())) {
        title = chosen.text;
      }
      if (!title && cleanBlocks.length) title = cleanBlocks[0].split('\n')[0].slice(0, 150);
      if (!title && originalAuthor) title = `${hasVideo ? 'Video / Reel' : 'Bài chia sẻ'} từ ${originalAuthor}`;
      if (!title) title = (lines[1] || lines[0] || 'Bài viết đã chia sẻ').slice(0, 140);

      const sig = (url && !isProfileOrPageLink(url))
        ? url.toLowerCase()
        : `${originalAuthor.toLowerCase()}|${title.slice(0, 80).toLowerCase()}|${content.slice(0, 100).toLowerCase()}`;

      if (!seen.has(sig)) {
        seen.set(sig, {
          is_saved: false,
          is_shared: true,
          title,
          content,
          author: originalAuthor,
          url,
          image_url: extractBestImage(art),
          extra_links: extractExtraLinks(art),
          collection: overrideCollection || '',
          timestamp: Math.floor(Date.now() / 1000),
        });
      }
    }

    return Array.from(seen.values());
  }

  function resolveMode(requestedMode) {
    if (requestedMode === 'saved' || requestedMode === 'shared' || requestedMode === 'all_profile') return requestedMode;
    return location.pathname.startsWith('/saved') ? 'saved' : 'shared';
  }

  function scanOnce(mode, overrideCollection) {
    const actual = resolveMode(mode);
    if (actual === 'saved') return { mode: 'saved', items: extractSavedFromDom(overrideCollection) };
    return { mode: 'shared', items: extractSharedFromDom(overrideCollection, actual === 'all_profile') };
  }

  // Expose helper để auto_capture.js gọi được khi người dùng tự cuộn trang cá nhân / Đã lưu
  window.__FUXREAD_SCAN_ONCE__ = (mode = 'auto', col = '') => {
    const mainEl = document.querySelector('[role="main"]') || document.body;
    expandSeeMore(mainEl);
    return scanOnce(mode, col);
  };

  function sleep(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }

  async function scanWithScroll(mode, rounds, overrideCollection) {
    stopRequested = false;
    const actual = resolveMode(mode);
    const merged = new Map();

    const collect = () => {
      const mainEl = document.querySelector('[role="main"]') || document.body;
      expandSeeMore(mainEl);
      const { items } = scanOnce(actual, overrideCollection);
      for (const it of items) {
        const k = (it.url && !isProfileOrPageLink(it.url)
          ? it.url
          : `${it.author}|${it.title}|${(it.content || '').slice(0, 70)}`).toLowerCase();
        const prev = merged.get(k);
        if (!prev || (it.content || '').length > (prev.content || '').length || (!prev.image_url && it.image_url)) {
          merged.set(k, {
            ...it,
            image_url: it.image_url || (prev ? prev.image_url : ''),
            extra_links: (it.extra_links && it.extra_links.length) ? it.extra_links : (prev ? prev.extra_links : []),
          });
        }
      }
    };

    collect();
    const totalRounds = Math.max(0, Math.min(Number(rounds) || 0, 35));
    let lastHeight = document.body.scrollHeight;
    let stagnant = 0;

    for (let i = 0; i < totalRounds; i++) {
      if (stopRequested) break;
      window.scrollBy({ top: Math.floor(window.innerHeight * 0.9), behavior: 'smooth' });
      await sleep(1300 + Math.floor(Math.random() * 500));
      collect();
      const newHeight = document.body.scrollHeight;
      if (newHeight <= lastHeight + 25) {
        stagnant += 1;
        if (stagnant >= 2) break;
      } else {
        stagnant = 0;
        lastHeight = newHeight;
      }
    }

    return {
      mode: actual === 'saved' ? 'saved' : 'shared',
      stopped: stopRequested,
      items: Array.from(merged.values()),
      pageLabel: `${actual === 'saved' ? 'Saved' : 'Shared'} — ${location.pathname}`,
    };
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || !msg.type) return;
    if (msg.type === 'FUX_STOP') {
      stopRequested = true;
      sendResponse({ ok: true });
      return;
    }
    if (msg.type === 'FUX_SCAN') {
      scanWithScroll(msg.mode || 'auto', msg.rounds || 0, msg.collection || '')
        .then((res) => sendResponse({ ok: true, ...res }))
        .catch((err) => sendResponse({ ok: false, error: err.message || String(err) }));
      return true;
    }
  });
})();
