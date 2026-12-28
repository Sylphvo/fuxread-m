// Harbor Sub-Views — Multi-Platform Content & Video Factory, News Radar & Daily Auto-Pilot (FB + YouTube + TikTok)
import { api } from '../api.js?v=12';
import { icon } from '../icons.js?v=7';
import { esc, toast, openModal } from '../store.js';

const FMT_META = {
  reel_9x16: { label: 'Video Dọc 9:16 (Reels / Shorts / TikTok)', short: 'Dọc 9:16', pill: 'blue' },
  news_card: { label: 'News Card Ảnh (4:5 Facebook)', short: 'News Card', pill: 'green' },
  video_16x9: { label: 'Video Ngang 16:9 (YouTube / FB Ads)', short: 'Ngang 16:9', pill: 'amber' },
};

const STATUS_META = {
  queued: { label: 'Đang chờ', pill: 'amber' },
  scripting: { label: 'AI viết kịch bản', pill: 'blue' },
  tts: { label: 'Tạo giọng đọc & phụ đề', pill: 'blue' },
  visuals: { label: 'Lấy cảnh quay', pill: 'blue' },
  rendering: { label: 'Đang dựng FFmpeg', pill: 'blue' },
  publishing: { label: 'Đang đăng FB', pill: 'amber' },
  ready: { label: 'Sẵn sàng đăng', pill: 'green' },
  published: { label: 'Đã đăng Fanpage', pill: 'green' },
  error: { label: 'Lỗi', pill: 'red' },
};

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return String(ts);
  return d.toLocaleString('vi-VN', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

function isJobActive(j) {
  return ['queued', 'scripting', 'tts', 'visuals', 'rendering', 'publishing'].includes(j?.status);
}

// ═══════════════════ MODAL XEM & SỬA TRƯỚC KHI ĐĂNG ═══════════════════

function openJobInspectModal(job, ctx) {
  const fstat = ctx.getFactoryStatus() || {};
  const bstat = fstat.browser || {};
  const ap = fstat.autopilot || {};
  const pages = ctx.getPages ? ctx.getPages() : [];
  const fbConnected = ctx.isFbConnected ? ctx.isFbConnected() : false;
  const ytConnected = ctx.isYtConnected ? ctx.isYtConnected() : false;
  const ttConnected = ctx.isTtConnected ? ctx.isTtConnected() : false;
  const curPid = job.page_id || (ctx.getSelectedPageId ? ctx.getSelectedPageId() : '') || (pages[0]?.id || '');
  const isImg = job.format === 'news_card';
  const mediaUrl = job.media_file ? `/factory/media/${encodeURIComponent(job.media_file)}` : '';
  const fm = FMT_META[job.format] || FMT_META.reel_9x16;

  let targetPlat = (!isImg && ctx.platform && ['facebook', 'youtube', 'tiktok'].includes(ctx.platform)) ? ctx.platform : 'facebook';

  const chanOptionsFor = (plat) => {
    if (plat === 'youtube') {
      const def = ap.youtube_publish_channel || (ytConnected ? 'youtube_api' : 'browser_assisted');
      return `
        <option value="browser_assisted" ${def === 'browser_assisted' ? 'selected' : ''}>🚀 Mở Chrome điền sẵn trên YouTube Studio (Không cần duyệt App)</option>
        <option value="browser_auto" ${def === 'browser_auto' ? 'selected' : ''}>🤖 Tự động đăng luôn qua YouTube Studio (Auto)</option>
        <option value="youtube_api" ${def === 'youtube_api' ? 'selected' : ''} ${!ytConnected ? 'disabled' : ''}>🔌 YouTube Data API v3 ${ytConnected ? '(Đã kết nối OAuth)' : '(Chưa nối OAuth)'}</option>
      `;
    }
    if (plat === 'tiktok') {
      const def = ap.tiktok_publish_channel || (ttConnected ? 'tiktok_api_inbox' : 'browser_assisted');
      return `
        <option value="browser_assisted" ${def === 'browser_assisted' ? 'selected' : ''}>🚀 Mở Chrome điền sẵn trên TikTok Studio (Gắn thêm giỏ hàng Affiliate)</option>
        <option value="browser_auto" ${def === 'browser_auto' ? 'selected' : ''}>🤖 Tự động đăng luôn qua TikTok Studio (Không cần Direct Post Audit)</option>
        <option value="tiktok_api_inbox" ${def === 'tiktok_api_inbox' ? 'selected' : ''} ${!ttConnected ? 'disabled' : ''}>🔌 TikTok API — Nháp Hộp thư ${ttConnected ? '(Đã kết nối)' : '(Chưa nối OAuth)'}</option>
        <option value="tiktok_api_direct" ${def === 'tiktok_api_direct' ? 'selected' : ''} ${!ttConnected ? 'disabled' : ''}>🔌 TikTok API — Đăng thẳng ${ttConnected ? '(Đã kết nối)' : '(Chưa nối OAuth)'}</option>
      `;
    }
    const def = ap.publish_channel || (fbConnected ? 'graph_api' : 'browser_assisted');
    return `
      <option value="browser_assisted" ${def === 'browser_assisted' ? 'selected' : ''}>🚀 Mở Chrome điền sẵn trên Meta Business Suite (Không cần App Review)</option>
      <option value="browser_auto" ${def === 'browser_auto' ? 'selected' : ''}>🤖 Tự động đăng luôn qua Meta Business Suite (Công khai 100%)</option>
      <option value="graph_api" ${def === 'graph_api' ? 'selected' : ''} ${!fbConnected ? 'disabled' : ''}>🔌 Meta Graph API v25.0 ${fbConnected ? '(Đã kết nối)' : '(Chưa nối App)'}</option>
    `;
  };

  openModal({
    title: `${fm.label} — ${job.title || 'Sản phẩm AI'}`,
    bodyHtml: `
      <div style="display:grid;grid-template-columns:minmax(220px,275px) 1fr;gap:16px;align-items:start">
        <div style="background:#0a0d14;border:1px solid var(--border);border-radius:10px;overflow:hidden;text-align:center">
          ${
            mediaUrl
              ? isImg
                ? `<img src="${mediaUrl}" alt="" style="width:100%;max-height:400px;object-fit:contain;display:block">`
                : `<video src="${mediaUrl}" controls playsinline style="width:100%;max-height:400px;display:block;background:#000"></video>`
              : `<div style="padding:40px 14px;color:var(--text-muted);font-size:12.5px">Chưa có file media</div>`
          }
          <div style="padding:8px 10px;font-size:11.5px;color:var(--text-muted);display:flex;justify-content:space-between;align-items:center">
            <span>${job.duration_sec ? `${job.duration_sec}s` : fm.short}</span>
            ${mediaUrl ? `<a href="${mediaUrl}" download class="hb-btn sm" style="padding:2px 8px;font-size:11px">Tải về ↓</a>` : ''}
          </div>
        </div>
        <div>
          <div style="display:flex;gap:6px;margin-bottom:10px;flex-wrap:wrap" id="fjPlatPills">
            <button type="button" class="hb-btn sm ${targetPlat === 'facebook' ? 'primary' : ''}" data-fjp="facebook">Facebook Fanpage</button>
            <button type="button" class="hb-btn sm ${targetPlat === 'youtube' ? 'primary' : ''}" data-fjp="youtube" ${isImg ? 'disabled title="YouTube chỉ nhận Video"' : ''}>YouTube Shorts / Video</button>
            <button type="button" class="hb-btn sm ${targetPlat === 'tiktok' ? 'primary' : ''}" data-fjp="tiktok" ${isImg ? 'disabled title="TikTok chỉ nhận Video"' : ''}>TikTok Video</button>
          </div>

          <div class="hb-field">
            <label>Kênh đăng thực tế</label>
            <select class="hb-select" id="fjPubChannel">${chanOptionsFor(targetPlat)}</select>
          </div>

          <div class="hb-field" id="fjYtTitleWrap" style="display:${targetPlat === 'youtube' ? 'block' : 'none'}">
            <label>Tiêu đề YouTube (tự gắn #Shorts nếu là video 9:16)</label>
            <input class="hb-input" id="fjPubTitle" value="${esc(job.title || '')}">
          </div>

          <div class="hb-field">
            <label>Caption / Mô tả bài đăng</label>
            <textarea class="hb-textarea" id="fjPubCaption" rows="5">${esc(job.caption || '')}</textarea>
          </div>

          <div class="hb-field">
            <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:4px">
              <label style="margin:0">💬 Bình luận đầu tiên / Link Affiliate (FB dùng làm First Comment; YT tự gộp vào Mô tả)</label>
              <button type="button" class="hb-btn sm" id="fjCopyFcBtn" style="padding:2px 8px;font-size:11px">${icon('copy', 11)}<span>Sao chép</span></button>
            </div>
            <textarea class="hb-textarea" id="fjPubFirstCmt" rows="2">${esc(job.first_comment || '')}</textarea>
          </div>

          <div style="display:flex;gap:10px;flex-wrap:wrap;font-size:12px">
            ${job.fb_url ? `<a href="${esc(job.fb_url)}" target="_blank" rel="noopener" style="color:var(--green)">✅ Facebook ↗</a>` : ''}
            ${job.yt_url ? `<a href="${esc(job.yt_url)}" target="_blank" rel="noopener" style="color:var(--green)">✅ YouTube ↗</a>` : ''}
            ${job.tt_url ? `<a href="${esc(job.tt_url)}" target="_blank" rel="noopener" style="color:var(--green)">✅ TikTok ↗</a>` : ''}
          </div>
        </div>
      </div>
    `,
    footHtml: `
      <button type="button" class="hb-btn" data-close>Đóng</button>
      <button type="button" class="hb-btn" id="fjBrowserLoginBtn">${icon('globe', 13)}<span>Mở Chrome đăng nhập</span></button>
      ${
        !isImg && mediaUrl
          ? `<button type="button" class="hb-btn" id="fjDoMultiBtn">${icon('sparkles', 13)}<span>Đăng Đa Kênh (FB+YT+TT)</span></button>`
          : ''
      }
      <button type="button" class="hb-btn primary" id="fjDoPubBtn" ${!mediaUrl ? 'disabled' : ''}>
        ${icon('send', 14)}<span id="fjPubBtnLbl">Đăng lên ${targetPlat.toUpperCase()}</span>
      </button>
    `,
    onMount(body, foot, close) {
      foot.querySelector('[data-close]').onclick = close;
      const chanSel = body.querySelector('#fjPubChannel');
      const ytWrap = body.querySelector('#fjYtTitleWrap');
      const pubLbl = foot.querySelector('#fjPubBtnLbl');

      body.querySelectorAll('[data-fjp]').forEach((b) => {
        b.onclick = () => {
          targetPlat = b.dataset.fjp;
          body.querySelectorAll('[data-fjp]').forEach((x) => x.classList.toggle('primary', x.dataset.fjp === targetPlat));
          chanSel.innerHTML = chanOptionsFor(targetPlat);
          ytWrap.style.display = targetPlat === 'youtube' ? 'block' : 'none';
          pubLbl.textContent = `Đăng lên ${targetPlat === 'facebook' ? 'Facebook' : targetPlat === 'youtube' ? 'YouTube' : 'TikTok'}`;
        };
      });

      body.querySelector('#fjCopyFcBtn').onclick = () => {
        const t = body.querySelector('#fjPubFirstCmt').value.trim();
        if (t) {
          navigator.clipboard?.writeText(t);
          toast('Đã sao chép Bình luận đầu tiên!', 'success');
        }
      };

      foot.querySelector('#fjBrowserLoginBtn').onclick = async () => {
        try {
          const r = await api.factoryBrowserLogin({ platform: targetPlat });
          toast(r.message || `Đã mở Chrome đăng nhập ${targetPlat}!`, 'info');
        } catch (e) {
          toast(e.message, 'error');
        }
      };

      const pubBtn = foot.querySelector('#fjDoPubBtn');
      pubBtn.onclick = async () => {
        const ch = chanSel.value;
        pubBtn.disabled = true;
        pubLbl.textContent = ch === 'browser_assisted' ? 'Đang mở Chrome & nạp bài...' : 'Đang đăng...';
        try {
          const capVal = body.querySelector('#fjPubCaption').value;
          const fcVal = body.querySelector('#fjPubFirstCmt').value;
          if (ch === 'browser_assisted' && fcVal.trim()) {
            try { await navigator.clipboard?.writeText(fcVal.trim()); } catch (_) {}
          }
          let r;
          if (targetPlat === 'youtube') {
            r = await api.factoryPublishYouTube(job.id, {
              channel: ch,
              title: body.querySelector('#fjPubTitle')?.value || job.title,
              description: capVal,
            });
          } else if (targetPlat === 'tiktok') {
            r = await api.factoryPublishTikTok(job.id, {
              channel: ch,
              caption: capVal,
            });
          } else {
            r = await api.factoryPublishJob(job.id, {
              page_id: curPid,
              publish_channel: ch,
              caption: capVal,
              first_comment: fcVal,
            });
          }
          toast(r.message || `Đã đăng lên ${targetPlat.toUpperCase()} thành công!`, 'success');
          close();
          await ctx.refreshFactory();
        } catch (e) {
          toast(`Lỗi đăng ${targetPlat.toUpperCase()}: ${e.message}`, 'error');
          pubBtn.disabled = false;
          pubLbl.textContent = `Đăng lên ${targetPlat.toUpperCase()}`;
        }
      };

      const multiBtn = foot.querySelector('#fjDoMultiBtn');
      if (multiBtn) {
        multiBtn.onclick = async () => {
          multiBtn.disabled = true;
          try {
            const r = await api.factoryPublishMulti(job.id, {
              platforms: ['facebook', 'youtube', 'tiktok'],
              page_id: curPid,
              caption: body.querySelector('#fjPubCaption').value,
              first_comment: body.querySelector('#fjPubFirstCmt').value,
            });
            const okList = Object.entries(r.results || {}).filter(([, v]) => v?.ok).map(([k]) => k.toUpperCase());
            toast(`Đã xử lý đa kênh thành công: ${okList.join(', ') || 'Hoàn tất'}!`, 'success');
            close();
            await ctx.refreshFactory();
          } catch (e) {
            toast(`Đăng đa kênh: ${e.message}`, 'error');
            multiBtn.disabled = false;
          }
        };
      }
    },
  });
}

// ═══════════════════ TAB A: XƯỞNG VIDEO & CONTENT AI ═══════════════════

export function renderFactoryTab(stage, ctx) {
  const plat = ctx.platform || 'facebook';
  const platName = plat === 'youtube' ? 'YouTube' : plat === 'tiktok' ? 'TikTok' : 'Facebook';
  const fstat = ctx.getFactoryStatus() || {};
  const bstat = fstat.browser || {};
  const jobs = ctx.getFactoryJobs() || [];
  const affLinks = ctx.getAffLinks() || [];
  const fbConnected = ctx.isFbConnected ? ctx.isFbConnected() : false;
  const ytConnected = ctx.isYtConnected ? ctx.isYtConnected() : false;
  const ttConnected = ctx.isTtConnected ? ctx.isTtConnected() : false;
  const canAutoPub = fbConnected || ytConnected || ttConnected || (bstat.browser_found && bstat.session_ready);
  const ap = fstat.autopilot || {};
  const voices = fstat.voices || [
    { id: 'vi-VN-HoaiMyNeural', label: 'Hoài My (Nữ miền Bắc)' },
    { id: 'vi-VN-NamMinhNeural', label: 'Nam Minh (Nam trầm ấm)' },
  ];

  const st = ctx.factoryFormState;
  const activeCount = jobs.filter(isJobActive).length;

  stage.innerHTML = `
    <!-- System Readiness Bar -->
    <div class="hb-card" style="margin-bottom:14px;padding:12px 16px;display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap">
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <span class="hb-pill ${fstat.ffmpeg_ok ? 'green' : 'red'}">FFmpeg: ${fstat.ffmpeg_ok ? 'Sẵn sàng' : 'Thiếu'}</span>
        <span class="hb-pill ${fstat.edge_tts_ok ? 'green' : 'amber'}">Giọng AI Việt: ${fstat.edge_tts_ok ? 'Edge-TTS OK' : 'Chưa cài'}</span>
        <span class="hb-pill ${bstat.session_ready ? 'green' : 'amber'}">Chrome Thực Chiến: ${bstat.session_ready ? 'Đã đăng nhập FB' : (bstat.browser_found ? 'Chưa đăng nhập' : 'Thiếu Chrome')}</span>
        <span class="hb-pill blue">Não AI: ${esc(fstat.ai_provider || 'Template')}</span>
        <span class="hb-pill ${ap.enabled ? 'green' : ''}">Auto-Pilot 24/7: ${ap.enabled ? 'ĐANG BẬT' : 'Đang tắt'}</span>
      </div>
      <div style="display:flex;gap:6px;align-items:center;font-size:12px;color:var(--text-muted);flex-wrap:wrap">
        ${
          bstat.browser_found
            ? `<button type="button" class="hb-btn sm ${bstat.session_ready ? '' : 'primary'}" id="facBrowserLoginBtn">${icon('globe', 13)}<span>${bstat.session_ready ? `Mở Chrome ${platName}` : `Đăng nhập Chrome ${platName} (1 lần)`}</span></button>`
            : ''
        }
        <button type="button" class="hb-btn sm" id="facQuickGoRadar">${icon('globe', 13)}<span>Kéo tin nóng →</span></button>
        <button type="button" class="hb-btn sm" id="facQuickGoAp">${icon('bot', 13)}<span>Cài Auto-Pilot</span></button>
      </div>
    </div>

    <!-- Idea -> Video/Content Studio -->
    <div class="hb-card" style="margin-bottom:18px">
      <div class="hb-card-head">
        <div>
          <h3 class="hb-card-title">Đưa Ý Tưởng → AI Tự Dựng Video / News Card &amp; Đăng Fanpage</h3>
          <p class="hb-card-desc">Chỉ cần gõ 1 ý tưởng ngắn (hoặc lấy từ Radar Tin Tức), hệ thống sẽ tự viết kịch bản viral, lồng giọng đọc tiếng Việt, burn phụ đề chuẩn Reels/Video, thiết kế ảnh News Card và gắn First Comment Affiliate.</p>
        </div>
      </div>

      <div style="display:flex;gap:8px;margin:10px 0 12px;flex-wrap:wrap" id="facFmtPills">
        ${Object.entries(FMT_META)
          .map(
            ([k, m]) => `
            <button type="button" class="hb-btn sm ${st.format === k ? 'primary' : ''}" data-ffmt="${k}">
              ${icon(k === 'news_card' ? 'file' : 'video', 13)}<span>${esc(m.label)}</span>
            </button>`
          )
          .join('')}
      </div>

      <div class="hb-field">
        <label>Ý tưởng / Chủ đề / Nội dung muốn làm bài hoặc video</label>
        <textarea class="hb-textarea" id="facIdea" rows="4" placeholder="Ví dụ: 5 công cụ AI miễn phí mới ra mắt năm 2026 giúp dân văn phòng tiết kiệm 3 tiếng mỗi ngày — phân tích điểm mạnh và hỏi khán giả đang dùng công cụ nào...">${esc(st.idea)}</textarea>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Chế độ dựng Video</label>
          <select class="hb-select" id="facVidMode">
            <option value="ffmpeg_fast" ${st.videoMode === 'ffmpeg_fast' ? 'selected' : ''}>FFmpeg Nhanh 0đ (Giọng AI + Phụ đề + Ken Burns / Stock)</option>
            <option value="hybrid_ai_video" ${st.videoMode === 'hybrid_ai_video' ? 'selected' : ''}>Kết hợp AI Video API (Nâng cấp cảnh Hook + Fallback FFmpeg)</option>
          </select>
        </div>
        <div class="hb-field">
          <label>Giọng đọc AI tiếng Việt (Edge-TTS)</label>
          <select class="hb-select" id="facVoice">
            ${voices.map((v) => `<option value="${esc(v.id)}" ${st.voice === v.id ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Tên thương hiệu / Watermark trên Video &amp; News Card</label>
          <input class="hb-input" id="facBrand" value="${esc(st.brandName || ap.brand_name || 'FuxRead News')}" placeholder="Tên Fanpage của bạn...">
        </div>
        <div class="hb-field">
          <label>Link Affiliate gắn Bình luận đầu tiên</label>
          <select class="hb-select" id="facAffSel">
            <option value="__auto__" ${st.affId === '__auto__' ? 'selected' : ''}>Tự động chọn link phù hợp nhất từ Kho Affiliate (${affLinks.length})</option>
            <option value="__none__" ${st.affId === '__none__' ? 'selected' : ''}>Không chèn Affiliate (chỉ kêu gọi bình luận / link nguồn)</option>
            ${affLinks.map((lk) => `<option value="${esc(lk.id)}" ${st.affId === lk.id ? 'selected' : ''}>[${esc(lk.platform)}] ${esc(lk.title)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div class="hb-grid-2" style="align-items:end">
        <div class="hb-field" style="margin-bottom:0">
          <label>Ảnh nền tuỳ chọn (để trống AI tự lấy ảnh tin tức / Pexels / Studio)</label>
          <input type="file" class="hb-input" id="facBgFile" accept="image/*">
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:6px 0">
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;cursor:pointer">
            <input type="checkbox" id="facAutoPub" ${st.autoPublish ? 'checked' : ''} ${!canAutoPub ? 'disabled' : ''}>
            <span>Dựng xong tự đăng lên Fanpage ${canAutoPub ? '' : '(đăng nhập Chrome FB trước)'}</span>
          </label>
          <button type="button" class="hb-btn primary" id="facCreateBtn" ${st.submitting ? 'disabled' : ''}>
            ${icon('sparkles', 14)}<span>${st.submitting ? 'Đang khởi chạy...' : 'Chạy tạo Video / Content ngay'}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Jobs Gallery -->
    <div class="hb-sec-head" style="display:flex;justify-content:space-between;align-items:center">
      <h2 class="hb-sec-title">Sản phẩm đã tạo (${jobs.length}) ${activeCount ? `· <span style="color:var(--accent)">${activeCount} đang xử lý...</span>` : ''}</h2>
      <button type="button" class="hb-btn sm" id="facReloadJobsBtn">${icon('refresh', 13)}<span>Cập nhật</span></button>
    </div>

    ${
      !jobs.length
        ? `<div class="hb-card" style="text-align:center;padding:34px;color:var(--text-muted);font-size:13px">Chưa có video hoặc News Card nào. Nhập ý tưởng ở trên hoặc sang tab <b>Radar Tin Tức</b> để tạo sản phẩm đầu tiên!</div>`
        : `<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(310px,1fr));gap:14px">
            ${jobs
              .map((j) => {
                const fm = FMT_META[j.format] || FMT_META.reel_9x16;
                const sm = STATUS_META[j.status] || { label: j.status, pill: '' };
                const active = isJobActive(j);
                const thumbUrl = j.thumb_file ? `/factory/media/${encodeURIComponent(j.thumb_file)}` : '';
                const mediaUrl = j.media_file ? `/factory/media/${encodeURIComponent(j.media_file)}` : '';
                return `
                  <div class="hb-card" style="padding:12px;display:flex;flex-direction:column;gap:10px">
                    <div style="display:flex;justify-content:space-between;align-items:center;gap:6px">
                      <span class="hb-pill ${fm.pill}">${esc(fm.short)}</span>
                      <span class="hb-pill ${sm.pill}">${esc(sm.label)}${active ? ` (${j.progress || 0}%)` : ''}</span>
                    </div>

                    ${
                      mediaUrl
                        ? `<div style="position:relative;border-radius:8px;overflow:hidden;background:#0a0d14;height:185px;display:flex;align-items:center;justify-content:center;cursor:pointer" data-fj-inspect="${esc(j.id)}">
                            ${
                              j.format === 'news_card'
                                ? `<img src="${mediaUrl}" alt="" style="width:100%;height:100%;object-fit:contain">`
                                : thumbUrl
                                ? `<img src="${thumbUrl}" alt="" style="width:100%;height:100%;object-fit:contain"><span style="position:absolute;width:44px;height:44px;border-radius:50%;background:rgba(0,0,0,0.68);color:#fff;display:flex;align-items:center;justify-content:center">${icon('play', 20)}</span>`
                                : `<video src="${mediaUrl}" muted style="width:100%;height:100%;object-fit:contain"></video>`
                            }
                            ${j.duration_sec ? `<span style="position:absolute;bottom:6px;right:8px;background:rgba(0,0,0,0.75);color:#fff;font-size:11px;padding:2px 6px;border-radius:4px">${j.duration_sec}s</span>` : ''}
                          </div>`
                        : `<div style="border-radius:8px;background:var(--bg-input);border:1px dashed var(--border);padding:22px 12px;text-align:center">
                            <div style="font-size:12.5px;color:var(--text-secondary);margin-bottom:8px">${esc(j.step_label || 'Đang xử lý...')}</div>
                            ${
                              active
                                ? `<div style="height:6px;background:var(--border);border-radius:99px;overflow:hidden"><div style="height:100%;width:${Math.max(8, j.progress || 10)}%;background:var(--accent);transition:width .3s"></div></div>`
                                : j.error
                                ? `<div style="font-size:11.5px;color:var(--red);word-break:break-word">${esc(j.error)}</div>`
                                : ''
                            }
                          </div>`
                    }

                    <div style="font-weight:600;font-size:13.5px;line-height:1.4" data-i18n-content>${esc(j.title || '(Đang tạo tiêu đề...)')}</div>
                    <div style="font-size:11.5px;color:var(--text-dim);display:flex;justify-content:space-between">
                      <span>${j.source_type === 'autopilot' ? '🤖 Auto-Pilot' : j.source_type === 'news' ? '📰 Từ tin tức' : '💡 Từ ý tưởng'}</span>
                      <span>${fmtTime(j.created_at)}</span>
                    </div>

                    <div style="display:flex;gap:6px;margin-top:auto;flex-wrap:wrap">
                      ${
                        mediaUrl
                          ? `<button type="button" class="hb-btn sm primary" data-fj-inspect="${esc(j.id)}">${icon('eye', 13)}<span>Xem &amp; Đăng Đa Kênh</span></button>`
                          : ''
                      }
                      ${j.fb_url ? `<a class="hb-btn sm" href="${esc(j.fb_url)}" target="_blank" rel="noopener">FB ↗</a>` : ''}
                      ${j.yt_url ? `<a class="hb-btn sm" href="${esc(j.yt_url)}" target="_blank" rel="noopener">YT ↗</a>` : ''}
                      ${j.tt_url ? `<a class="hb-btn sm" href="${esc(j.tt_url)}" target="_blank" rel="noopener">TT ↗</a>` : ''}
                      <button type="button" class="hb-btn sm danger" style="margin-left:auto" data-fj-del="${esc(j.id)}">${icon('trash', 13)}</button>
                    </div>
                  </div>
                `;
              })
              .join('')}
          </div>`
    }
  `;

  const blBtn = stage.querySelector('#facBrowserLoginBtn');
  if (blBtn) {
    blBtn.onclick = async () => {
      try {
        const r = await api.factoryBrowserLogin({ platform: plat });
        toast(r.message || `Đã mở Chrome đăng nhập ${platName}!`, 'info');
      } catch (e) {
        toast(e.message, 'error');
      }
    };
  }
  stage.querySelector('#facQuickGoRadar').onclick = () => ctx.switchTab('radar');
  stage.querySelector('#facQuickGoAp').onclick = () => ctx.switchTab('autopilot');
  stage.querySelector('#facReloadJobsBtn').onclick = () => ctx.refreshFactory();

  stage.querySelectorAll('[data-ffmt]').forEach((b) => {
    b.onclick = () => {
      st.idea = stage.querySelector('#facIdea').value;
      st.brandName = stage.querySelector('#facBrand').value;
      st.format = b.dataset.ffmt;
      ctx.redraw();
    };
  });

  const syncInputs = () => {
    st.idea = stage.querySelector('#facIdea')?.value || '';
    st.videoMode = stage.querySelector('#facVidMode')?.value || 'ffmpeg_fast';
    st.voice = stage.querySelector('#facVoice')?.value || 'vi-VN-HoaiMyNeural';
    st.brandName = stage.querySelector('#facBrand')?.value || '';
    st.affId = stage.querySelector('#facAffSel')?.value || '__auto__';
    st.autoPublish = Boolean(stage.querySelector('#facAutoPub')?.checked);
  };
  ['#facIdea', '#facVidMode', '#facVoice', '#facBrand', '#facAffSel', '#facAutoPub'].forEach((sel) => {
    const el = stage.querySelector(sel);
    if (el) el.onchange = syncInputs;
  });

  stage.querySelector('#facCreateBtn').onclick = async () => {
    syncInputs();
    if (!st.idea.trim()) return toast('Hãy nhập ý tưởng hoặc chủ đề muốn tạo video/bài viết!', 'error');
    st.submitting = true;
    ctx.redraw();
    try {
      const fd = new FormData();
      fd.append('idea', st.idea.trim());
      fd.append('format', st.format);
      fd.append('video_mode', st.videoMode);
      fd.append('voice', st.voice);
      fd.append('page_id', ctx.getSelectedPageId() || '');
      fd.append('brand_name', st.brandName || 'FuxRead News');
      fd.append('auto_publish', st.autoPublish ? 'true' : 'false');
      if (st.affId === '__none__') {
        fd.append('auto_affiliate', 'false');
      } else if (st.affId !== '__auto__') {
        fd.append('auto_affiliate', 'true');
        fd.append('affiliate_link_id', st.affId);
      } else {
        fd.append('auto_affiliate', 'true');
      }
      const bgFile = stage.querySelector('#facBgFile')?.files?.[0];
      if (bgFile) fd.append('image', bgFile);

      await api.factoryCreate(fd);
      st.idea = '';
      toast('Đã đưa vào xưởng sản xuất — tiến độ đang cập nhật trực tiếp bên dưới!', 'success');
      await ctx.refreshFactory();
    } catch (e) {
      toast(`Lỗi tạo nội dung: ${e.message}`, 'error');
    } finally {
      st.submitting = false;
      ctx.redraw();
    }
  };

  stage.querySelectorAll('[data-fj-inspect]').forEach((el) => {
    el.onclick = () => {
      const j = jobs.find((x) => x.id === el.dataset.fjInspect);
      if (j) openJobInspectModal(j, ctx);
    };
  });

  stage.querySelectorAll('[data-fj-del]').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('Xoá sản phẩm và file media này?')) return;
      try {
        await api.factoryDeleteJob(btn.dataset.fjDel);
        toast('Đã xoá sản phẩm', 'success');
        await ctx.refreshFactory();
      } catch (e) {
        toast(e.message, 'error');
      }
    };
  });
}

// ═══════════════════ TAB B: RADAR TIN TỨC NÓNG ═══════════════════

export function renderNewsRadarTab(stage, ctx) {
  const fstat = ctx.getFactoryStatus() || {};
  const presets = fstat.presets || {};
  const news = ctx.getFactoryNews() || [];
  const rs = ctx.radarState;

  stage.innerHTML = `
    <div class="hb-card" style="margin-bottom:16px">
      <div class="hb-card-head">
        <div>
          <h3 class="hb-card-title">Radar Kéo Tin Tức Mới Nhất (Báo Việt Nam &amp; Google News)</h3>
          <p class="hb-card-desc">Chọn ngách hoặc nhập từ khoá chủ đề để kéo tin nóng mới nhất, chấm điểm khả năng viral rồi bấm 1 chạm để AI dựng Reels 9:16, News Card hoặc Video 16:9.</p>
        </div>
        <button type="button" class="hb-btn primary" id="radPullBtn" ${rs.pulling ? 'disabled' : ''}>
          ${icon('refresh', 14)}<span>${rs.pulling ? 'Đang kéo tin...' : 'Kéo tin nóng ngay'}</span>
        </button>
      </div>

      <div style="display:flex;gap:6px;flex-wrap:wrap;margin:10px 0 12px">
        ${Object.entries(presets)
          .map(([k, p]) => {
            const on = rs.selectedNiches.includes(k);
            return `<button type="button" class="hb-btn sm ${on ? 'primary' : ''}" data-rniche="${esc(k)}">${esc(p.label)}</button>`;
          })
          .join('')}
      </div>

      <div class="hb-grid-2">
        <div class="hb-field" style="margin-bottom:0">
          <label>Từ khoá Google News VN (tuỳ chọn, cách nhau bằng dấu phẩy)</label>
          <input class="hb-input" id="radKw" value="${esc(rs.keywords)}" placeholder="VD: ChatGPT, giá vàng hôm nay, TikTok Shop, review công nghệ">
        </div>
        <div class="hb-field" style="margin-bottom:0">
          <label>Lọc nhanh danh sách tin đã kéo</label>
          <div style="display:flex;gap:8px">
            <input class="hb-input" id="radFilterQ" value="${esc(rs.filterQ)}" placeholder="Tìm tiêu đề tin..." style="flex:1">
            <label style="display:flex;align-items:center;gap:5px;font-size:12px;white-space:nowrap;cursor:pointer">
              <input type="checkbox" id="radUnusedOnly" ${rs.unusedOnly ? 'checked' : ''}> Chưa đăng
            </label>
          </div>
        </div>
      </div>
    </div>

    ${
      !news.length
        ? `<div class="hb-card" style="text-align:center;padding:36px;color:var(--text-muted);font-size:13px">Chưa có tin tức nào trong kho Radar. Chọn ngách ở trên rồi bấm <b>Kéo tin nóng ngay</b>!</div>`
        : `<div style="display:flex;flex-direction:column;gap:10px">
            ${news
              .map(
                (it) => `
                <div class="hb-card" style="padding:12px 14px;display:flex;gap:14px;align-items:flex-start;flex-wrap:wrap">
                  ${
                    it.image_url
                      ? `<img src="${esc(it.image_url)}" alt="" style="width:116px;height:78px;object-fit:cover;border-radius:8px;flex-shrink:0;background:var(--bg-input)" onerror="this.style.display='none'">`
                      : ''
                  }
                  <div style="flex:1;min-width:240px">
                    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-bottom:4px">
                      <span class="hb-pill ${it.viral_score >= 75 ? 'green' : 'blue'}">🔥 ${it.viral_score}/100</span>
                      <span class="hb-pill">${esc(it.source || 'Tin tức')}</span>
                      ${it.used ? `<span class="hb-pill amber">Đã sản xuất</span>` : ''}
                      <span style="font-size:11.5px;color:var(--text-dim);margin-left:auto">${fmtTime(it.published_at)}</span>
                    </div>
                    <a href="${esc(it.url)}" target="_blank" rel="noopener" style="font-weight:600;font-size:14px;color:var(--text-primary);text-decoration:none;display:block;margin-bottom:4px" data-i18n-content>${esc(it.title)}</a>
                    <div style="font-size:12.5px;color:var(--text-secondary);line-height:1.45;margin-bottom:10px" data-i18n-content>${esc((it.summary || '').slice(0, 220))}</div>
                    <div style="display:flex;gap:6px;flex-wrap:wrap">
                      <button type="button" class="hb-btn sm primary" data-rad-make="${esc(it.id)}" data-rad-fmt="reel_9x16">${icon('video', 12)}<span>Dựng Reels 9:16</span></button>
                      <button type="button" class="hb-btn sm" data-rad-make="${esc(it.id)}" data-rad-fmt="news_card">${icon('file', 12)}<span>Tạo News Card</span></button>
                      <button type="button" class="hb-btn sm" data-rad-make="${esc(it.id)}" data-rad-fmt="video_16x9">${icon('video', 12)}<span>Dựng Video 16:9</span></button>
                    </div>
                  </div>
                </div>
              `
              )
              .join('')}
          </div>`
    }
  `;

  stage.querySelectorAll('[data-rniche]').forEach((b) => {
    b.onclick = () => {
      const k = b.dataset.rniche;
      if (rs.selectedNiches.includes(k)) {
        if (rs.selectedNiches.length > 1) rs.selectedNiches = rs.selectedNiches.filter((x) => x !== k);
      } else {
        rs.selectedNiches.push(k);
      }
      ctx.redraw();
    };
  });

  stage.querySelector('#radKw').onchange = (e) => {
    rs.keywords = e.target.value;
  };
  stage.querySelector('#radFilterQ').onkeydown = async (e) => {
    if (e.key === 'Enter') {
      rs.filterQ = e.target.value;
      await ctx.loadNews();
    }
  };
  stage.querySelector('#radUnusedOnly').onchange = async (e) => {
    rs.unusedOnly = e.target.checked;
    rs.filterQ = stage.querySelector('#radFilterQ').value;
    await ctx.loadNews();
  };

  stage.querySelector('#radPullBtn').onclick = async () => {
    rs.keywords = stage.querySelector('#radKw').value.trim();
    rs.pulling = true;
    ctx.redraw();
    try {
      const r = await api.factoryPullNews({
        niches: rs.selectedNiches,
        keywords: rs.keywords,
      });
      toast(`Đã kéo ${r.fetched || 0} tin mới từ ${r.feeds_checked || 0} nguồn!`, 'success');
      await ctx.loadNews();
      await ctx.refreshFactoryStatusOnly();
    } catch (e) {
      toast(`Lỗi kéo tin: ${e.message}`, 'error');
    } finally {
      rs.pulling = false;
      ctx.redraw();
    }
  };

  stage.querySelectorAll('[data-rad-make]').forEach((btn) => {
    btn.onclick = async () => {
      const nid = btn.dataset.radMake;
      const fmt = btn.dataset.radFmt;
      btn.disabled = true;
      try {
        await api.factoryCreate({
          news_id: nid,
          format: fmt,
          video_mode: ctx.factoryFormState.videoMode || 'ffmpeg_fast',
          voice: ctx.factoryFormState.voice || 'vi-VN-HoaiMyNeural',
          page_id: ctx.getSelectedPageId() || '',
          brand_name: ctx.factoryFormState.brandName || fstat.autopilot?.brand_name || 'FuxRead News',
          auto_publish: false,
          auto_affiliate: true,
        });
        toast('Đã bắt đầu dựng sản phẩm từ bài báo — chuyển sang Xưởng Video để xem tiến độ!', 'success');
        ctx.switchTab('factory');
        await ctx.refreshFactory();
      } catch (e) {
        toast(`Lỗi: ${e.message}`, 'error');
        btn.disabled = false;
      }
    };
  });
}

// ═══════════════════ TAB C: AUTO-PILOT QUẢN LÝ FANPAGE HÀNG NGÀY ═══════════════════

export function renderAutopilotTab(stage, ctx) {
  const fstat = ctx.getFactoryStatus() || {};
  const bstat = fstat.browser || {};
  const ap = fstat.autopilot || {};
  const presets = fstat.presets || {};
  const logs = ctx.getAutopilotLogs() || [];
  const pages = ctx.getPages();
  const fbConnected = ctx.isFbConnected();
  const voices = fstat.voices || [
    { id: 'vi-VN-HoaiMyNeural', label: 'Hoài My (Nữ miền Bắc)' },
    { id: 'vi-VN-NamMinhNeural', label: 'Nam Minh (Nam trầm ấm)' },
  ];

  const selNiches = new Set(ap.niches || ['tech_ai', 'hot_trends']);
  const selPlats = new Set(ap.target_platforms || ['facebook']);
  const pchan = ap.publish_channel || 'browser_assisted';
  const ytChan = ap.youtube_publish_channel || 'browser_assisted';
  const ttChan = ap.tiktok_publish_channel || 'browser_assisted';

  stage.innerHTML = `
    <!-- Master Auto-Pilot Switch -->
    <div class="hb-card" style="margin-bottom:16px;border-color:${ap.enabled ? 'rgba(34,197,94,0.5)' : 'var(--border)'}">
      <div class="hb-card-head">
        <div>
          <h3 class="hb-card-title">🤖 Chế Độ Auto-Pilot — Giao Quyền AI Quản Lý Fanpage Hàng Ngày</h3>
          <p class="hb-card-desc">Khi bật, FuxRead-M tự động canh đúng khung giờ vàng (giờ Việt Nam — hiện tại <b>${esc(fstat.now_vn || '')}</b>), tự kéo tin mới nhất, tự dựng Reels / News Card / Video 16:9 và tự đăng công khai lên Fanpage.</p>
        </div>
        <span class="hb-pill ${ap.enabled ? 'green' : 'amber'}" style="font-size:12.5px;padding:4px 12px">${ap.enabled ? '● ĐANG CHẠY 24/7' : '○ ĐANG TẮT'}</span>
      </div>

      <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:10px">
        <button type="button" class="hb-btn ${ap.enabled ? 'danger' : 'primary'}" id="apToggleNowBtn">
          ${icon(ap.enabled ? 'stop' : 'play', 14)}<span>${ap.enabled ? 'Tạm dừng Auto-Pilot' : 'Bật Auto-Pilot quản lý Fanpage 24/7'}</span>
        </button>
        <button type="button" class="hb-btn" id="apRunNowBtn">${icon('sparkles', 14)}<span>Chạy thử 1 chu kỳ ngay</span></button>
        <button type="button" class="hb-btn" id="apReplyNowBtn" ${!fbConnected ? 'disabled' : ''}>${icon('chat', 14)}<span>Quét &amp; trả lời bình luận ngay</span></button>
      </div>
    </div>

    <!-- Practical Multi-Platform Browser Publishing Mode (FB + YouTube + TikTok — No App Review needed!) -->
    <div class="hb-card" style="margin-bottom:16px;border-color:rgba(59,130,246,0.4)">
      <div class="hb-card-head">
        <div>
          <h3 class="hb-card-title">🚀 Kênh Đăng Thực Chiến Đa Nền Tảng (Facebook + YouTube + TikTok — Không cần chờ duyệt App)</h3>
          <p class="hb-card-desc">Dùng chính <b>Google Chrome / Edge thật</b> trên máy bạn để đăng thẳng lên <b>Meta Business Suite</b>, <b>YouTube Studio</b> và <b>TikTok Studio</b> — video lên <b>công khai 100%</b> nhận full reach kiếm tiền ngay.</p>
        </div>
        <span class="hb-pill ${bstat.session_ready ? 'green' : 'amber'}">${bstat.session_ready ? 'Chrome đã có phiên' : (bstat.browser_found ? 'Chưa đăng nhập Chrome' : 'Chưa thấy Chrome')}</span>
      </div>

      <div class="hb-field" style="margin-top:10px">
        <label>Nền tảng Auto-Pilot sẽ tự đăng (có thể tick cả 3 để 1 video bắn đồng thời lên Facebook Reels + YouTube Shorts + TikTok!)</label>
        <div style="display:flex;gap:12px;flex-wrap:wrap;padding:6px 0">
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;padding:6px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)">
            <input type="checkbox" name="apPlat" value="facebook" ${selPlats.has('facebook') ? 'checked' : ''}><span>📘 Facebook Fanpage (Reels + News Card + 16:9)</span>
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;padding:6px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)">
            <input type="checkbox" name="apPlat" value="youtube" ${selPlats.has('youtube') ? 'checked' : ''}><span>▶️ YouTube (Shorts 9:16 + Video 16:9)</span>
          </label>
          <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;padding:6px 12px;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)">
            <input type="checkbox" name="apPlat" value="tiktok" ${selPlats.has('tiktok') ? 'checked' : ''}><span>🎵 TikTok (Video 9:16)</span>
          </label>
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Kênh đăng Facebook Fanpage</label>
          <select class="hb-select" id="apPubChannel">
            <option value="browser_assisted" ${pchan === 'browser_assisted' ? 'selected' : ''}>🚀 Chrome Mở sẵn điền sẵn (Assisted)</option>
            <option value="browser_auto" ${pchan === 'browser_auto' ? 'selected' : ''}>🤖 Chrome Tự bấm Đăng (Auto-Pilot 24/7)</option>
            <option value="graph_api" ${pchan === 'graph_api' ? 'selected' : ''}>🔌 Meta Graph API v25.0 (App Live)</option>
          </select>
        </div>
        <div class="hb-field">
          <label>Kênh đăng YouTube (Shorts &amp; 16:9)</label>
          <select class="hb-select" id="apYtChannel">
            <option value="browser_assisted" ${ytChan === 'browser_assisted' ? 'selected' : ''}>🚀 Chrome YouTube Studio (Mở sẵn điền sẵn)</option>
            <option value="browser_auto" ${ytChan === 'browser_auto' ? 'selected' : ''}>🤖 Chrome YouTube Studio (Tự động Xuất bản)</option>
            <option value="youtube_api" ${ytChan === 'youtube_api' ? 'selected' : ''}>🔌 YouTube Data API v3 (OAuth)</option>
          </select>
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Kênh đăng TikTok Video</label>
          <select class="hb-select" id="apTtChannel">
            <option value="browser_assisted" ${ttChan === 'browser_assisted' ? 'selected' : ''}>🚀 Chrome TikTok Studio (Mở sẵn để gắn giỏ hàng Affiliate)</option>
            <option value="browser_auto" ${ttChan === 'browser_auto' ? 'selected' : ''}>🤖 Chrome TikTok Studio (Tự động bấm Đăng)</option>
            <option value="tiktok_api_inbox" ${ttChan === 'tiktok_api_inbox' ? 'selected' : ''}>🔌 TikTok API — Nháp Hộp thư (Inbox Draft)</option>
            <option value="tiktok_api_direct" ${ttChan === 'tiktok_api_direct' ? 'selected' : ''}>🔌 TikTok API — Đăng thẳng (Direct Post)</option>
          </select>
        </div>
        <div class="hb-field">
          <label>Meta Business Suite Page Asset ID (tuỳ chọn nếu nhiều Fanpage)</label>
          <input class="hb-input" id="apAssetId" value="${esc(ap.browser_page_asset_id || '')}" placeholder="VD: 109876543210987 (số sau ?asset_id=)">
        </div>
      </div>

      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <button type="button" class="hb-btn primary sm" data-ap-login="facebook" ${!bstat.browser_found ? 'disabled' : ''}>${icon('globe', 13)}<span>Đăng nhập Chrome Facebook</span></button>
        <button type="button" class="hb-btn sm" data-ap-login="youtube" ${!bstat.browser_found ? 'disabled' : ''}>${icon('video', 13)}<span>Đăng nhập Chrome YouTube Studio</span></button>
        <button type="button" class="hb-btn sm" data-ap-login="tiktok" ${!bstat.browser_found ? 'disabled' : ''}>${icon('play', 13)}<span>Đăng nhập Chrome TikTok Studio</span></button>
      </div>
    </div>

    <!-- Settings Form -->
    <div class="hb-card" style="margin-bottom:16px">
      <div class="hb-card-head">
        <h3 class="hb-card-title">Cấu hình chiến lược nội dung &amp; lịch đăng</h3>
        <button type="button" class="hb-btn primary sm" id="apSaveBtn">${icon('checkCircle', 14)}<span>Lưu cấu hình</span></button>
      </div>

      <div class="hb-grid-2" style="margin-top:10px">
        <div class="hb-field">
          <label>Fanpage Facebook được giao quyền</label>
          ${
            pages.length
              ? `<select class="hb-select" id="apPageId">
                  ${pages.map((p) => `<option value="${esc(p.id)}" ${(ap.page_id || ctx.getSelectedPageId()) === p.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
                </select>`
              : `<input class="hb-input" id="apPageId" value="${esc(ap.page_id || '')}" placeholder="Kết nối Facebook ở tab Đăng thủ công trước...">`
          }
        </div>
        <div class="hb-field">
          <label>Tên thương hiệu / Watermark hiển thị trên Video &amp; Ảnh</label>
          <input class="hb-input" id="apBrand" value="${esc(ap.brand_name || 'FuxRead News')}">
        </div>
      </div>

      <div class="hb-field">
        <label>Ngách tin tức theo dõi tự động</label>
        <div style="display:flex;gap:10px;flex-wrap:wrap;padding:6px 0">
          ${Object.entries(presets)
            .map(
              ([k, p]) => `
              <label style="display:flex;align-items:center;gap:6px;font-size:13px;cursor:pointer;padding:5px 10px;border:1px solid var(--border);border-radius:8px;background:var(--bg-input)">
                <input type="checkbox" name="apNiche" value="${esc(k)}" ${selNiches.has(k) ? 'checked' : ''}>
                <span>${esc(p.label)}</span>
              </label>`
            )
            .join('')}
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Từ khoá Google News VN bổ sung (cách nhau bằng dấu phẩy)</label>
          <input class="hb-input" id="apKeywords" value="${esc(ap.keywords || '')}" placeholder="VD: AI miễn phí, kinh doanh online, review đồ công nghệ">
        </div>
        <div class="hb-field">
          <label>Link RSS riêng (tuỳ chọn, mỗi dòng 1 URL)</label>
          <input class="hb-input" id="apCustomRss" value="${esc(ap.custom_rss || '')}" placeholder="https://...">
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Khung giờ đăng tự động mỗi ngày (Giờ VN, cách nhau dấu phẩy)</label>
          <input class="hb-input" id="apTimes" value="${esc((ap.schedule_times || ['08:00', '12:00', '17:30', '20:30']).join(', '))}" placeholder="08:00, 12:00, 17:30, 20:30">
        </div>
        <div class="hb-field">
          <label>Vòng xoay định dạng (news_card, reel_9x16, video_16x9)</label>
          <input class="hb-input" id="apMix" value="${esc((ap.format_mix || ['news_card', 'reel_9x16', 'reel_9x16', 'video_16x9']).join(', '))}">
        </div>
      </div>

      <div class="hb-grid-2">
        <div class="hb-field">
          <label>Chế độ dựng Video mặc định</label>
          <select class="hb-select" id="apVidMode">
            <option value="ffmpeg_fast" ${ap.video_mode !== 'hybrid_ai_video' ? 'selected' : ''}>FFmpeg Nhanh 0đ (Ổn định, không tốn phí API)</option>
            <option value="hybrid_ai_video" ${ap.video_mode === 'hybrid_ai_video' ? 'selected' : ''}>Hybrid AI Video API (Ưu tiên AI Video, lỗi tự về FFmpeg)</option>
          </select>
        </div>
        <div class="hb-field">
          <label>Giọng đọc AI &amp; Giới hạn bài/ngày</label>
          <div style="display:flex;gap:8px">
            <select class="hb-select" id="apVoice" style="flex:1">
              ${voices.map((v) => `<option value="${esc(v.id)}" ${ap.voice === v.id ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}
            </select>
            <input class="hb-input" id="apMaxDay" type="number" min="1" max="20" value="${Number(ap.max_posts_per_day || 4)}" style="width:76px" title="Số bài tối đa / ngày">
          </div>
        </div>
      </div>

      <div class="hb-field">
        <label>Phong cách giọng văn &amp; định hướng tương tác của Fanpage</label>
        <input class="hb-input" id="apStyle" value="${esc(ap.style_note || '')}" placeholder="Giọng gần gũi, dễ hiểu, có câu hỏi kích thích tranh luận ở cuối bài...">
      </div>

      <div style="display:flex;gap:18px;flex-wrap:wrap;padding:8px 0 12px;border-bottom:1px solid var(--border);margin-bottom:12px">
        <label style="display:flex;align-items:center;gap:7px;font-size:13px;cursor:pointer">
          <input type="checkbox" id="apAutoPublish" ${ap.auto_publish !== false ? 'checked' : ''}>
          <span><b>Tự động đăng thẳng lên Fanpage</b> (tắt = chỉ dựng sẵn nháp chờ bạn duyệt)</span>
        </label>
        <label style="display:flex;align-items:center;gap:7px;font-size:13px;cursor:pointer">
          <input type="checkbox" id="apAutoAff" ${ap.auto_affiliate_comment !== false ? 'checked' : ''}>
          <span>Tự gắn First Comment Affiliate</span>
        </label>
        <label style="display:flex;align-items:center;gap:7px;font-size:13px;cursor:pointer">
          <input type="checkbox" id="apAutoReply" ${ap.auto_reply_comments ? 'checked' : ''}>
          <span>Tự trả lời bình luận mới mỗi 30 phút (kéo tương tác)</span>
        </label>
      </div>

      <details>
        <summary style="cursor:pointer;font-size:13px;font-weight:600;color:var(--text-secondary)">🔑 Tuỳ chọn nâng cao: Pexels HD Stock &amp; AI Video API (mã hoá Fernet)</summary>
        <div class="hb-grid-2" style="margin-top:10px">
          <div class="hb-field">
            <label>Pexels API Key (miễn phí tại pexels.com/api — tự kéo video HD 9:16/16:9)</label>
            <input class="hb-input" id="apPexelsKey" type="password" placeholder="${ap.has_pexels_api_key ? `Đã lưu (${esc(ap.pexels_api_key)}) — nhập mới để đổi` : 'Dán Pexels API Key...'}">
          </div>
          <div class="hb-field">
            <label>Nhà cung cấp AI Video API (chế độ Hybrid)</label>
            <select class="hb-select" id="apAiVidProv">
              <option value="none" ${ap.ai_video_provider === 'none' ? 'selected' : ''}>Không dùng (Thuần FFmpeg + Stock)</option>
              <option value="custom_webhook" ${ap.ai_video_provider === 'custom_webhook' ? 'selected' : ''}>Custom AI Video Webhook (Kling/Veo/n8n/Runway proxy)</option>
            </select>
          </div>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field" style="margin-bottom:0">
            <label>AI Video Endpoint URL (POST trả về video/mp4 hoặc JSON {video_url})</label>
            <input class="hb-input" id="apAiVidEp" value="${esc(ap.ai_video_endpoint || '')}" placeholder="https://...">
          </div>
          <div class="hb-field" style="margin-bottom:0">
            <label>AI Video Bearer API Key</label>
            <input class="hb-input" id="apAiVidKey" type="password" placeholder="${ap.has_ai_video_api_key ? `Đã lưu (${esc(ap.ai_video_api_key)})` : 'Dán API Key...'}">
          </div>
        </div>
      </details>
    </div>

    <!-- Activity Logs -->
    <div class="hb-sec-head" style="display:flex;justify-content:space-between;align-items:center">
      <h2 class="hb-sec-title">Nhật ký hoạt động Auto-Pilot (${logs.length})</h2>
      <button type="button" class="hb-btn sm" id="apReloadLogsBtn">${icon('refresh', 13)}<span>Tải nhật ký</span></button>
    </div>
    ${
      !logs.length
        ? `<div class="hb-card" style="text-align:center;padding:24px;color:var(--text-muted);font-size:13px">Chưa có nhật ký hoạt động nào.</div>`
        : `<div class="hb-table-wrap">
            <table class="hb-table">
              <thead><tr><th>Thời gian</th><th>Hành động</th><th>Trạng thái</th><th>Chi tiết</th></tr></thead>
              <tbody>
                ${logs
                  .map(
                    (lg) => `
                    <tr>
                      <td style="font-size:12px;color:var(--text-muted);white-space:nowrap">${fmtTime(lg.created_at)}</td>
                      <td style="font-size:12px;font-weight:500">${esc(lg.action)}</td>
                      <td><span class="hb-pill ${lg.status === 'ok' ? 'green' : lg.status === 'error' ? 'red' : 'amber'}">${esc(lg.status)}</span></td>
                      <td style="font-size:12.5px" data-i18n-content>${esc(lg.detail)}</td>
                    </tr>`
                  )
                  .join('')}
              </tbody>
            </table>
          </div>`
    }
  `;

  const collectPatch = (overrideEnabled = undefined) => {
    const niches = Array.from(stage.querySelectorAll('input[name="apNiche"]:checked')).map((el) => el.value);
    const plats = Array.from(stage.querySelectorAll('input[name="apPlat"]:checked')).map((el) => el.value);
    const patch = {
      page_id: stage.querySelector('#apPageId')?.value.trim() || '',
      target_platforms: plats.length ? plats : ['facebook'],
      publish_channel: stage.querySelector('#apPubChannel')?.value || 'browser_assisted',
      youtube_publish_channel: stage.querySelector('#apYtChannel')?.value || 'browser_assisted',
      tiktok_publish_channel: stage.querySelector('#apTtChannel')?.value || 'browser_assisted',
      browser_page_asset_id: stage.querySelector('#apAssetId')?.value.trim() || '',
      brand_name: stage.querySelector('#apBrand')?.value.trim() || 'FuxRead News',
      niches: niches.length ? niches : ['hot_trends'],
      keywords: stage.querySelector('#apKeywords')?.value.trim() || '',
      custom_rss: stage.querySelector('#apCustomRss')?.value.trim() || '',
      schedule_times: stage.querySelector('#apTimes')?.value || '08:00, 12:00, 17:30, 20:30',
      format_mix: stage.querySelector('#apMix')?.value || 'news_card, reel_9x16, reel_9x16, video_16x9',
      video_mode: stage.querySelector('#apVidMode')?.value || 'ffmpeg_fast',
      voice: stage.querySelector('#apVoice')?.value || 'vi-VN-HoaiMyNeural',
      max_posts_per_day: Number(stage.querySelector('#apMaxDay')?.value || 4),
      style_note: stage.querySelector('#apStyle')?.value.trim() || '',
      auto_publish: Boolean(stage.querySelector('#apAutoPublish')?.checked),
      auto_affiliate_comment: Boolean(stage.querySelector('#apAutoAff')?.checked),
      auto_reply_comments: Boolean(stage.querySelector('#apAutoReply')?.checked),
      ai_video_provider: stage.querySelector('#apAiVidProv')?.value || 'none',
      ai_video_endpoint: stage.querySelector('#apAiVidEp')?.value.trim() || '',
    };
    const px = stage.querySelector('#apPexelsKey')?.value.trim();
    if (px) patch.pexels_api_key = px;
    const avk = stage.querySelector('#apAiVidKey')?.value.trim();
    if (avk) patch.ai_video_api_key = avk;
    if (overrideEnabled !== undefined) patch.enabled = overrideEnabled;
    return patch;
  };

  stage.querySelectorAll('[data-ap-login]').forEach((btn) => {
    btn.onclick = async () => {
      try {
        const aid = stage.querySelector('#apAssetId')?.value.trim() || '';
        const r = await api.factoryBrowserLogin({ platform: btn.dataset.apLogin, page_asset_id: aid });
        toast(r.message || 'Đã mở trình duyệt đăng nhập!', 'info');
      } catch (e) {
        toast(e.message, 'error');
      }
    };
  });

  stage.querySelector('#apSaveBtn').onclick = async () => {
    try {
      await api.factoryAutopilotSave(collectPatch());
      toast('Đã lưu cấu hình Auto-Pilot!', 'success');
      await ctx.refreshAutopilot();
    } catch (e) {
      toast(`Lỗi lưu cấu hình: ${e.message}`, 'error');
    }
  };

  stage.querySelector('#apToggleNowBtn').onclick = async () => {
    const nextEn = !ap.enabled;
    try {
      await api.factoryAutopilotSave(collectPatch(nextEn));
      toast(nextEn ? 'Đã BẬT Auto-Pilot 24/7 quản lý Fanpage hàng ngày!' : 'Đã tạm dừng Auto-Pilot.', 'success');
      await ctx.refreshAutopilot();
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  stage.querySelector('#apRunNowBtn').onclick = async () => {
    try {
      await api.factoryAutopilotSave(collectPatch());
      const r = await api.factoryAutopilotRunNow({});
      toast(r.message || 'Đã kích hoạt 1 chu kỳ Auto-Pilot!', 'success');
      ctx.switchTab('factory');
      await ctx.refreshFactory();
    } catch (e) {
      toast(`Lỗi chạy Auto-Pilot: ${e.message}`, 'error');
    }
  };

  stage.querySelector('#apReplyNowBtn').onclick = async () => {
    const btn = stage.querySelector('#apReplyNowBtn');
    btn.disabled = true;
    try {
      const r = await api.factoryAutopilotReplyComments({ page_id: stage.querySelector('#apPageId')?.value || '' });
      toast(`Đã tự động trả lời ${r.replied || 0} bình luận mới trên ${r.page_name || 'Fanpage'}!`, 'success');
      await ctx.refreshAutopilot();
    } catch (e) {
      toast(`Lỗi trả lời bình luận: ${e.message}`, 'error');
    } finally {
      btn.disabled = false;
    }
  };

  stage.querySelector('#apReloadLogsBtn').onclick = () => ctx.refreshAutopilot();
}
