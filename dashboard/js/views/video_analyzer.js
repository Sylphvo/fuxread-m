// Harbor Sub-View — Phân tích Video AI (Upload MP4/MOV/WebM hoặc Dán Link YouTube/TikTok/Reels)
import { api } from '../api.js?v=16';
import { icon } from '../icons.js?v=8';
import { esc, toast, openModal } from '../store.js';

const VA_STATUS_META = {
  queued: { label: 'Đang xếp hàng', pill: 'amber' },
  downloading: { label: 'Đang tải video', pill: 'blue' },
  probing: { label: 'Đo thông số', pill: 'blue' },
  extracting_frames: { label: 'Cắt khung hình', pill: 'blue' },
  transcribing: { label: 'Bóc lời thoại', pill: 'blue' },
  analyzing: { label: 'AI Vision phân tích', pill: 'blue' },
  ready: { label: 'Hoàn tất', pill: 'green' },
  error: { label: 'Lỗi', pill: 'red' },
};

const GOAL_LABELS = {
  clone_style: 'Giải mã công thức Viral & Làm lại (Đa năng)',
  faceless_survival: 'Phân tích Kênh Giấu Mặt / Hoạt hình 2D Sinh tồn',
  hook_retention: 'Soi Hook 0–30s & Điểm giữ chân (Retention)',
  affiliate_sales: 'Phân tích Video Bán hàng / Review / Affiliate',
};

let _VA_STATE = {
  status: null,
  jobs: [],
  selectedId: '',
  goal: 'clone_style',
  maxFrames: 10,
  notes: '',
  urlInput: '',
  submitting: false,
  pollTimer: null,
  loadedOnce: false,
};

function isVaActive(j) {
  return ['queued', 'downloading', 'probing', 'extracting_frames', 'transcribing', 'analyzing'].includes(j?.status);
}

function fmtDur(sec) {
  const s = Math.max(0, Math.round(Number(sec || 0)));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h) return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
  return `${String(m).padStart(2, '0')}:${String(r).padStart(2, '0')}`;
}

function fmtTime(ts) {
  if (!ts) return '—';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('vi-VN', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

function openFrameZoomModal(jobId, frame, title) {
  const url = `/video-analyzer/media/${encodeURIComponent(jobId)}/${encodeURIComponent(frame.file)}`;
  openModal({
    title: `Khung hình #${frame.index} · Mốc ${frame.ts} — ${title || ''}`,
    bodyHtml: `
      <div style="text-align:center;background:#0a0d14;border-radius:10px;padding:8px;border:1px solid var(--border)">
        <img src="${url}" alt="Frame ${frame.index}" style="max-width:100%;max-height:68vh;border-radius:6px;display:block;margin:0 auto">
      </div>
    `,
    footHtml: `<button type="button" class="hb-btn primary" data-close>Đóng</button>`,
    onMount(_b, foot, close) {
      foot.querySelector('[data-close]').onclick = close;
    },
  });
}

export function renderVideoAnalyzerTab(stage, ctx) {
  const copy = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  function stopPoll() {
    if (_VA_STATE.pollTimer) {
      clearInterval(_VA_STATE.pollTimer);
      _VA_STATE.pollTimer = null;
    }
  }

  function syncPoll() {
    const anyActive = (_VA_STATE.jobs || []).some(isVaActive);
    if (anyActive && !_VA_STATE.pollTimer) {
      _VA_STATE.pollTimer = setInterval(async () => {
        if (!document.body.contains(stage)) {
          stopPoll();
          return;
        }
        await refresh(true);
      }, 2800);
    } else if (!anyActive) {
      stopPoll();
    }
  }

  async function refresh(silent = false) {
    try {
      const [st, jb] = await Promise.all([api.vaStatus(), api.vaJobs(30)]);
      _VA_STATE.status = st;
      _VA_STATE.jobs = jb?.jobs || [];
      if (!_VA_STATE.selectedId && _VA_STATE.jobs.length) {
        _VA_STATE.selectedId = _VA_STATE.jobs[0].id;
      } else if (_VA_STATE.selectedId && !_VA_STATE.jobs.some((x) => x.id === _VA_STATE.selectedId)) {
        _VA_STATE.selectedId = _VA_STATE.jobs[0]?.id || '';
      }
      _VA_STATE.loadedOnce = true;
      syncPoll();
      draw();
    } catch (e) {
      if (!silent) toast(`Lỗi tải Phân tích Video AI: ${e.message}`, 'error');
    }
  }

  function sendFormulaToFactory(job) {
    const an = job?.analysis || {};
    const ar = job?.meta?.aspect_ratio || '';
    const fmt = ar === '16:9' ? 'video_16x9' : 'reel_9x16';
    const idea = an.remake_factory_idea || an.clone_formula || an.summary || job?.title || '';
    if (ctx?.factoryFormState) {
      ctx.factoryFormState.idea = idea;
      ctx.factoryFormState.format = fmt;
    }
    toast(`Đã đẩy công thức từ "${job?.title || 'video'}" sang Xưởng Video AI (${fmt === 'video_16x9' ? '16:9' : '9:16'})!`, 'success');
    if (ctx?.switchTab) ctx.switchTab('factory');
  }

  function renderJobDetail(job) {
    if (!job) {
      return `
        <div class="hb-card" style="text-align:center;padding:36px 20px;color:var(--text-muted)">
          <div style="font-size:14px;font-weight:600;color:var(--text-primary);margin-bottom:6px">Chưa có video nào được phân tích</div>
          <div style="font-size:13px">Hãy tải lên file <code>.mp4 / .mov / .webm</code> hoặc dán link YouTube / TikTok / Reels ở khung bên trên để AI mổ xẻ Hook, khung hình, lời thoại &amp; rút công thức.</div>
        </div>
      `;
    }

    const sm = VA_STATUS_META[job.status] || VA_STATUS_META.queued;
    const meta = job.meta || {};
    const frames = job.frames || [];
    const an = job.analysis || {};
    const hook = an.hook_analysis || {};
    const vis = an.pacing_and_visuals || {};
    const breakdown = Array.isArray(an.structure_breakdown) ? an.structure_breakdown : [];
    const strengths = Array.isArray(an.strengths) ? an.strengths : [];
    const improvements = Array.isArray(an.improvements) ? an.improvements : [];
    const score = Number(an.viral_score || 0);
    const scoreColor = score >= 80 ? 'var(--green)' : score >= 60 ? 'var(--amber)' : 'var(--text-secondary)';

    return `
      <div class="hb-card" style="margin-bottom:14px">
        <div class="hb-card-head" style="align-items:flex-start;gap:12px">
          <div style="min-width:0;flex:1">
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;margin-bottom:6px">
              <span class="hb-pill ${sm.pill}">${esc(sm.label)}</span>
              <span class="hb-pill">${job.source_type === 'upload' ? 'Upload File' : esc(meta.platform || 'URL')}</span>
              ${meta.aspect_ratio && meta.aspect_ratio !== 'unknown' ? `<span class="hb-pill blue">${esc(meta.aspect_ratio)} · ${meta.width || 0}×${meta.height || 0}</span>` : ''}
              ${meta.duration_sec ? `<span class="hb-pill">${fmtDur(meta.duration_sec)}</span>` : ''}
              ${job.ai_model ? `<span class="hb-pill" title="AI Engine">${esc(job.ai_provider || '')}: ${esc(job.ai_model)}</span>` : ''}
            </div>
            <h3 class="hb-card-title" style="font-size:16px;word-break:break-word">${esc(job.title || job.source_url || job.id)}</h3>
            ${job.source_url ? `<div style="font-size:12px;margin-top:3px"><a href="${esc(job.source_url)}" target="_blank" rel="noopener" style="color:var(--accent)">Mở link gốc ↗</a></div>` : ''}
          </div>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
            ${job.status === 'ready' ? `<button type="button" class="hb-btn primary sm" id="vaPushFactory">${icon('sparkles', 13)}<span>Đẩy công thức sang Xưởng AI</span></button>` : ''}
            <button type="button" class="hb-btn sm" id="vaDelCur" style="color:var(--red)">${icon('trash', 13)}<span>Xoá</span></button>
          </div>
        </div>

        ${
          isVaActive(job)
            ? `<div style="margin-top:12px;padding:12px 14px;border-radius:8px;background:color-mix(in srgb, var(--accent) 10%, transparent);border:1px solid color-mix(in srgb, var(--accent) 30%, var(--border));font-size:13px">
                ⏳ <b>${esc(job.progress_msg || 'Đang xử lý video...')}</b> (Tự động cập nhật mỗi 3 giây)
              </div>`
            : ''
        }

        ${
          job.status === 'error'
            ? `<div style="margin-top:12px;padding:12px 14px;border-radius:8px;background:color-mix(in srgb, var(--red) 10%, transparent);border:1px solid color-mix(in srgb, var(--red) 35%, var(--border));color:var(--red);font-size:13px">
                ⚠️ ${esc(job.error || 'Phân tích video thất bại.')}
              </div>`
            : ''
        }

        ${
          frames.length
            ? `
              <div style="margin-top:14px">
                <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:8px">
                  STORYBOARD KHUNG HÌNH TRÍCH XUẤT (${frames.length} cảnh · bấm ảnh để phóng to)
                </div>
                <div style="display:flex;gap:10px;overflow-x:auto;padding-bottom:6px">
                  ${frames
                    .map(
                      (f) => `
                        <button type="button" data-va-frame="${f.index}" style="flex:0 0 auto;width:152px;padding:0;border:1px solid var(--border);border-radius:8px;overflow:hidden;background:#0a0d14;cursor:pointer;text-align:left">
                          <img src="/video-analyzer/media/${encodeURIComponent(job.id)}/${encodeURIComponent(f.file)}" alt="Frame ${f.index}" loading="lazy" style="width:100%;height:88px;object-fit:cover;display:block">
                          <div style="padding:4px 7px;display:flex;justify-content:space-between;font-size:11px;color:var(--text-secondary)">
                            <span>#${f.index}</span>
                            <code style="color:var(--accent)">${esc(f.ts)}</code>
                          </div>
                        </button>
                      `
                    )
                    .join('')}
                </div>
              </div>
            `
            : ''
        }
      </div>

      ${
        job.status === 'ready'
          ? `
            <!-- Tóm tắt + Điểm Viral -->
            <div class="hb-grid-2" style="margin-bottom:14px">
              <div class="hb-card">
                <div style="font-size:11.5px;text-transform:uppercase;color:var(--text-muted);letter-spacing:0.04em;margin-bottom:6px">Tóm tắt &amp; Ngách nội dung</div>
                <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:8px">
                  ${an.niche ? `<span class="hb-pill blue">${esc(an.niche)}</span>` : ''}
                  ${an.target_audience ? `<span class="hb-pill">${esc(an.target_audience)}</span>` : ''}
                </div>
                <p style="margin:0;font-size:13.5px;line-height:1.65;color:var(--text-primary)">${esc(an.summary || '—')}</p>
              </div>

              <div class="hb-card" style="display:flex;flex-direction:column;justify-content:space-between">
                <div>
                  <div style="display:flex;justify-content:space-between;align-items:center">
                    <span style="font-size:11.5px;text-transform:uppercase;color:var(--text-muted);letter-spacing:0.04em">Điểm tiềm năng Viral</span>
                    <span style="font-size:26px;font-weight:800;color:${scoreColor}">${score || '—'}<span style="font-size:13px;color:var(--text-muted)">/100</span></span>
                  </div>
                  <p style="margin:8px 0 0;font-size:13px;line-height:1.6;color:var(--text-secondary)">${esc(an.viral_reason || '')}</p>
                </div>
                ${
                  an.remake_title
                    ? `<div style="margin-top:10px;padding-top:10px;border-top:1px solid var(--border);font-size:12.5px">
                        <span style="color:var(--text-muted)">Tiêu đề làm lại gợi ý:</span>
                        <div style="font-weight:600;color:var(--accent);margin-top:2px">${esc(an.remake_title)}</div>
                      </div>`
                    : ''
                }
              </div>
            </div>

            <!-- Hook + Visual & Pacing -->
            <div class="hb-grid-2" style="margin-bottom:14px">
              <div class="hb-card">
                <h4 class="hb-card-title" style="font-size:14px;margin-bottom:8px">1. Phân tích Hook 0–15 giây đầu</h4>
                <div style="font-size:13px;line-height:1.65;color:var(--text-secondary);display:flex;flex-direction:column;gap:6px">
                  <div><b style="color:var(--text-primary)">Visual Hook:</b> ${esc(hook.visual_hook || '—')}</div>
                  <div><b style="color:var(--text-primary)">Verbal Hook:</b> ${esc(hook.verbal_hook || '—')}</div>
                  <div><b style="color:var(--text-primary)">Độ giữ chân:</b> ${esc(hook.retention_rating || '—')}</div>
                </div>
              </div>

              <div class="hb-card">
                <h4 class="hb-card-title" style="font-size:14px;margin-bottom:8px">2. Hình ảnh, Nhịp dựng &amp; Âm thanh</h4>
                <div style="font-size:13px;line-height:1.65;color:var(--text-secondary);display:flex;flex-direction:column;gap:6px">
                  <div><b style="color:var(--text-primary)">Phong cách hình ảnh:</b> ${esc(vis.visual_style || '—')}</div>
                  <div><b style="color:var(--text-primary)">Nhịp chuyển cảnh:</b> ${esc(vis.cutting_pace || '—')}</div>
                  <div><b style="color:var(--text-primary)">Chữ / Nhân vật:</b> ${esc(vis.on_screen_text || '—')} · ${esc(vis.character_or_subject || '')}</div>
                  <div><b style="color:var(--text-primary)">Âm thanh &amp; SFX:</b> ${esc(an.audio_and_sfx || '—')}</div>
                </div>
              </div>
            </div>

            <!-- Phân rã cấu trúc theo mốc thời gian -->
            ${
              breakdown.length
                ? `
                  <div class="hb-card" style="margin-bottom:14px">
                    <h4 class="hb-card-title" style="font-size:14px;margin-bottom:10px">3. Phân rã cấu trúc theo mốc thời gian</h4>
                    <div class="hb-table-wrap">
                      <table class="hb-table">
                        <thead><tr><th style="width:120px">Mốc giây</th><th style="width:150px">Giai đoạn</th><th>Diễn biến</th><th>Vì sao giữ chân được</th></tr></thead>
                        <tbody>
                          ${breakdown
                            .map(
                              (b) => `
                                <tr>
                                  <td><code style="font-size:11.5px;color:var(--accent)">${esc(b.time_range || '')}</code></td>
                                  <td style="font-weight:600">${esc(b.stage || '')}</td>
                                  <td style="font-size:12.5px">${esc(b.what_happens || '')}</td>
                                  <td style="font-size:12.5px;color:var(--text-secondary)">${esc(b.why_it_works || '')}</td>
                                </tr>
                              `
                            )
                            .join('')}
                        </tbody>
                      </table>
                    </div>
                  </div>
                `
                : ''
            }

            <!-- Điểm mạnh & Cơ hội làm tốt hơn -->
            <div class="hb-grid-2" style="margin-bottom:14px">
              <div class="hb-card">
                <h4 class="hb-card-title" style="font-size:14px;margin-bottom:8px;color:var(--green)">Điểm mạnh cần học hỏi</h4>
                <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.7;color:var(--text-secondary)">
                  ${strengths.length ? strengths.map((s) => `<li>${esc(s)}</li>`).join('') : '<li>—</li>'}
                </ul>
              </div>
              <div class="hb-card">
                <h4 class="hb-card-title" style="font-size:14px;margin-bottom:8px;color:var(--amber)">Điểm yếu / Cơ hội làm hay hơn bản gốc</h4>
                <ul style="margin:0;padding-left:18px;font-size:13px;line-height:1.7;color:var(--text-secondary)">
                  ${improvements.length ? improvements.map((s) => `<li>${esc(s)}</li>`).join('') : '<li>—</li>'}
                </ul>
              </div>
            </div>

            <!-- Công thức làm lại + Prompt ảnh mẫu -->
            <div class="hb-card" style="margin-bottom:14px">
              <div class="hb-card-head" style="margin-bottom:8px">
                <div>
                  <h4 class="hb-card-title" style="font-size:14px">4. Công thức áp dụng lại &amp; Prompt hình ảnh chuẩn phong cách</h4>
                  <p class="hb-card-desc">Dùng để tạo video mới cùng chất liệu viral nhưng 100% nội dung gốc.</p>
                </div>
                <div style="display:flex;gap:6px;flex-wrap:wrap">
                  <button type="button" class="hb-btn sm" id="vaCopyPrompt">${icon('copy', 13)}<span>Copy Prompt ảnh</span></button>
                  <button type="button" class="hb-btn sm primary" id="vaPushFactoryBottom">${icon('sparkles', 13)}<span>Đẩy sang Xưởng Video AI</span></button>
                </div>
              </div>
              <div style="font-size:13px;line-height:1.65;color:var(--text-primary);white-space:pre-line;margin-bottom:10px">${esc(an.clone_formula || '—')}</div>
              ${
                an.visual_prompt_template
                  ? `<div style="font-size:11.5px;color:var(--text-muted);margin-bottom:4px">Prompt tạo hình ảnh/nhân vật tương tự (Tiếng Anh):</div>
                     <pre style="margin:0;padding:10px 12px;background:var(--bg-subtle, rgba(0,0,0,0.22));border:1px solid var(--border);border-radius:8px;font-family:var(--font-mono);font-size:12px;line-height:1.55;white-space:pre-wrap;color:var(--text-secondary)">${esc(an.visual_prompt_template)}</pre>`
                  : ''
              }
            </div>

            <!-- Transcript bóc băng -->
            ${
              job.transcript
                ? `
                  <div class="hb-card">
                    <div class="hb-card-head" style="margin-bottom:8px">
                      <h4 class="hb-card-title" style="font-size:14px">5. Lời thoại bóc băng đầy đủ (Transcript)</h4>
                      <button type="button" class="hb-btn sm" id="vaCopyTranscript">${icon('copy', 13)}<span>Copy Transcript</span></button>
                    </div>
                    <details>
                      <summary style="cursor:pointer;font-size:12.5px;color:var(--accent);margin-bottom:8px">Mở rộng / Thu gọn toàn bộ lời thoại (${job.transcript.length.toLocaleString('vi-VN')} ký tự)</summary>
                      <pre style="margin:0;padding:10px 12px;max-height:320px;overflow:auto;background:var(--bg-subtle, rgba(0,0,0,0.22));border:1px solid var(--border);border-radius:8px;font-family:var(--font-mono);font-size:12px;line-height:1.6;white-space:pre-wrap;color:var(--text-secondary)">${esc(job.transcript)}</pre>
                    </details>
                  </div>
                `
                : ''
            }
          `
          : ''
      }
    `;
  }

  function draw() {
    const st = _VA_STATE.status || {};
    const jobs = _VA_STATE.jobs || [];
    const curJob = jobs.find((j) => j.id === _VA_STATE.selectedId) || jobs[0] || null;

    stage.innerHTML = `
      <!-- Thanh trạng thái công cụ -->
      <div class="hb-card" style="margin-bottom:14px">
        <div class="hb-card-head" style="margin-bottom:10px">
          <div>
            <h2 class="hb-card-title" style="font-size:16px">Phân tích Video AI (Hình ảnh + Lời thoại + Công thức Viral)</h2>
            <p class="hb-card-desc">Gửi trực tiếp file video từ máy (<code>.mp4 / .mov / .webm</code> ≤ ${st.max_upload_mb || 250}MB) hoặc dán link YouTube / TikTok / Reels để AI trích khung hình, bóc lời thoại và giải mã công thức làm lại.</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <span class="hb-pill ${st.ffmpeg_ok ? 'green' : 'red'}">FFmpeg: ${st.ffmpeg_ok ? 'Sẵn sàng' : 'Thiếu'}</span>
            <span class="hb-pill ${st.yt_dlp_ok ? 'green' : 'amber'}">yt-dlp: ${st.yt_dlp_ok ? 'Sẵn sàng' : 'Chưa cài'}</span>
            <span class="hb-pill ${st.stt_ok ? 'green' : 'amber'}">Whisper STT: ${st.stt_ok ? 'Groq OK' : 'Chưa nối Groq'}</span>
            <span class="hb-pill ${st.vision_ok ? 'blue' : 'amber'}">AI Vision: ${esc(st.ai_model || 'Đang tải...')}</span>
          </div>
        </div>

        <!-- Tuỳ chọn chung -->
        <div class="hb-grid-2" style="margin-bottom:10px">
          <div class="hb-field" style="margin-bottom:0">
            <label>Mục tiêu phân tích</label>
            <select class="hb-select" id="vaGoal">
              ${Object.entries(GOAL_LABELS)
                .map(([k, lbl]) => `<option value="${k}" ${_VA_STATE.goal === k ? 'selected' : ''}>${esc(lbl)}</option>`)
                .join('')}
            </select>
          </div>
          <div class="hb-grid-2" style="gap:10px">
            <div class="hb-field" style="margin-bottom:0">
              <label>Số khung hình trích xuất</label>
              <select class="hb-select" id="vaMaxFrames">
                <option value="6" ${_VA_STATE.maxFrames === 6 ? 'selected' : ''}>6 khung (Nhanh)</option>
                <option value="10" ${_VA_STATE.maxFrames === 10 ? 'selected' : ''}>10 khung (Khuyên dùng)</option>
                <option value="14" ${_VA_STATE.maxFrames === 14 ? 'selected' : ''}>14 khung (Chi tiết cao)</option>
              </select>
            </div>
            <div class="hb-field" style="margin-bottom:0">
              <label>Ghi chú yêu cầu thêm (tuỳ chọn)</label>
              <input class="hb-input" id="vaNotes" value="${esc(_VA_STATE.notes)}" placeholder="VD: Soi kỹ phong cách hoạt hình 2D & cách đặt chữ...">
            </div>
          </div>
        </div>

        <!-- 2 Cổng nhập: Upload file HOẶC Dán URL -->
        <div class="hb-grid-2" style="gap:12px">
          <div style="border:1.5px dashed var(--border);border-radius:10px;padding:14px;background:var(--bg-subtle, rgba(255,255,255,0.02))" id="vaDropZone">
            <div style="font-size:13px;font-weight:600;margin-bottom:6px">${icon('upload', 14)} Cách 1: Upload file Video trực tiếp</div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">Kéo thả hoặc chọn file <code>.mp4</code>, <code>.mov</code>, <code>.webm</code>, <code>.mkv</code> từ máy tính. File nặng tự xoá sau khi cắt khung hình.</div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input type="file" id="vaFileInput" accept="video/mp4,video/quicktime,video/webm,video/x-matroska,.mp4,.mov,.webm,.mkv,.m4v" class="hb-input" style="flex:1;min-width:180px">
              <button type="button" class="hb-btn primary sm" id="vaUploadGo" ${_VA_STATE.submitting ? 'disabled' : ''}>
                ${icon('sparkles', 13)}<span>${_VA_STATE.submitting ? 'Đang gửi...' : 'Phân tích File'}</span>
              </button>
            </div>
          </div>

          <div style="border:1px solid var(--border);border-radius:10px;padding:14px;background:var(--bg-subtle, rgba(255,255,255,0.02))">
            <div style="font-size:13px;font-weight:600;margin-bottom:6px">${icon('link', 14)} Cách 2: Dán link YouTube / TikTok / Reels</div>
            <div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">Hệ thống tự đọc phụ đề YouTube + tải bản gọn ≤720p để cắt khung hình &amp; bóc lời thoại.</div>
            <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
              <input class="hb-input" id="vaUrlInput" value="${esc(_VA_STATE.urlInput)}" placeholder="https://www.youtube.com/watch?v=... hoặc link TikTok/Reels" style="flex:1;min-width:180px">
              <button type="button" class="hb-btn primary sm" id="vaUrlGo" ${_VA_STATE.submitting ? 'disabled' : ''}>
                ${icon('sparkles', 13)}<span>${_VA_STATE.submitting ? 'Đang gửi...' : 'Phân tích Link'}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- Lịch sử + Chi tiết kết quả -->
      <div style="display:grid;grid-template-columns:minmax(230px,280px) 1fr;gap:14px;align-items:start">
        <div class="hb-card" style="padding:12px">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px">
            <span style="font-size:13px;font-weight:700">Lịch sử phân tích (${jobs.length})</span>
            <button type="button" class="hb-btn sm" id="vaRefreshBtn" title="Làm mới">${icon('refresh', 13)}</button>
          </div>
          ${
            !jobs.length
              ? `<div style="font-size:12.5px;color:var(--text-muted);padding:16px 4px;text-align:center">Chưa có video nào.</div>`
              : `<div style="display:flex;flex-direction:column;gap:6px;max-height:680px;overflow-y:auto">
                  ${jobs
                    .map((j) => {
                      const sm = VA_STATUS_META[j.status] || VA_STATUS_META.queued;
                      const active = curJob && curJob.id === j.id;
                      const thumb = j.frames?.[0]?.file
                        ? `/video-analyzer/media/${encodeURIComponent(j.id)}/${encodeURIComponent(j.frames[0].file)}`
                        : '';
                      return `
                        <button type="button" data-va-sel="${esc(j.id)}" style="text-align:left;padding:8px;border-radius:8px;border:1px solid ${active ? 'var(--accent)' : 'var(--border)'};background:${active ? 'color-mix(in srgb, var(--accent) 12%, transparent)' : 'transparent'};cursor:pointer;display:flex;gap:8px;align-items:center">
                          ${
                            thumb
                              ? `<img src="${thumb}" alt="" style="width:50px;height:36px;object-fit:cover;border-radius:5px;flex:0 0 auto;background:#0a0d14">`
                              : `<div style="width:50px;height:36px;border-radius:5px;background:var(--bg-subtle, rgba(255,255,255,0.05));display:flex;align-items:center;justify-content:center;flex:0 0 auto;color:var(--text-muted)">${icon('video', 15)}</div>`
                          }
                          <div style="min-width:0;flex:1">
                            <div style="font-size:12.5px;font-weight:600;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(j.title || j.source_url || j.id)}</div>
                            <div style="display:flex;gap:5px;align-items:center;margin-top:3px;font-size:11px;color:var(--text-muted)">
                              <span class="hb-pill ${sm.pill}" style="padding:1px 5px;font-size:10px">${esc(sm.label)}</span>
                              <span>${fmtTime(j.created_at)}</span>
                            </div>
                          </div>
                        </button>
                      `;
                    })
                    .join('')}
                </div>`
          }
        </div>

        <div id="vaDetailPane">
          ${renderJobDetail(curJob)}
        </div>
      </div>
    `;

    // Wire inputs
    const goalEl = stage.querySelector('#vaGoal');
    const framesEl = stage.querySelector('#vaMaxFrames');
    const notesEl = stage.querySelector('#vaNotes');
    const urlEl = stage.querySelector('#vaUrlInput');
    if (goalEl) goalEl.onchange = () => { _VA_STATE.goal = goalEl.value; };
    if (framesEl) framesEl.onchange = () => { _VA_STATE.maxFrames = Number(framesEl.value || 10); };
    if (notesEl) notesEl.oninput = () => { _VA_STATE.notes = notesEl.value; };
    if (urlEl) urlEl.oninput = () => { _VA_STATE.urlInput = urlEl.value; };

    const submitUpload = async (fileObj) => {
      if (!fileObj) return toast('Hãy chọn một file video trước.', 'error');
      _VA_STATE.submitting = true;
      draw();
      try {
        const fd = new FormData();
        fd.append('file', fileObj);
        fd.append('goal', _VA_STATE.goal);
        fd.append('notes', _VA_STATE.notes);
        fd.append('max_frames', String(_VA_STATE.maxFrames));
        const res = await api.vaAnalyzeUpload(fd);
        if (res?.ok && res.job) {
          _VA_STATE.selectedId = res.job.id;
          toast('Đã tải video lên — AI đang trích khung hình & phân tích!', 'success');
          await refresh(true);
        }
      } catch (e) {
        toast(`Lỗi upload video: ${e.message}`, 'error');
      } finally {
        _VA_STATE.submitting = false;
        draw();
      }
    };

    stage.querySelector('#vaUploadGo').onclick = () => {
      const f = stage.querySelector('#vaFileInput')?.files?.[0];
      submitUpload(f);
    };

    const dz = stage.querySelector('#vaDropZone');
    if (dz) {
      dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.style.borderColor = 'var(--accent)'; });
      dz.addEventListener('dragleave', () => { dz.style.borderColor = 'var(--border)'; });
      dz.addEventListener('drop', (e) => {
        e.preventDefault();
        dz.style.borderColor = 'var(--border)';
        const f = e.dataTransfer?.files?.[0];
        if (f) submitUpload(f);
      });
    }

    stage.querySelector('#vaUrlGo').onclick = async () => {
      const u = (stage.querySelector('#vaUrlInput')?.value || '').trim();
      if (!u) return toast('Hãy dán đường dẫn video (YouTube, TikTok, Reels...).', 'error');
      _VA_STATE.urlInput = u;
      _VA_STATE.submitting = true;
      draw();
      try {
        const res = await api.vaAnalyzeUrl({
          url: u,
          goal: _VA_STATE.goal,
          notes: _VA_STATE.notes,
          max_frames: _VA_STATE.maxFrames,
        });
        if (res?.ok && res.job) {
          _VA_STATE.selectedId = res.job.id;
          _VA_STATE.urlInput = '';
          toast('Đã bắt đầu phân tích video từ URL!', 'success');
          await refresh(true);
        }
      } catch (e) {
        toast(`Lỗi phân tích link: ${e.message}`, 'error');
      } finally {
        _VA_STATE.submitting = false;
        draw();
      }
    };

    stage.querySelector('#vaRefreshBtn').onclick = () => refresh(false);

    stage.querySelectorAll('[data-va-sel]').forEach((b) => {
      b.onclick = () => {
        _VA_STATE.selectedId = b.dataset.vaSel;
        draw();
      };
    });

    if (curJob) {
      stage.querySelectorAll('[data-va-frame]').forEach((b) => {
        b.onclick = () => {
          const idx = Number(b.dataset.vaFrame);
          const f = (curJob.frames || []).find((x) => x.index === idx);
          if (f) openFrameZoomModal(curJob.id, f, curJob.title);
        };
      });

      const delBtn = stage.querySelector('#vaDelCur');
      if (delBtn) {
        delBtn.onclick = async () => {
          if (!confirm('Xoá bản phân tích video này (và toàn bộ khung hình đã trích)?')) return;
          await api.vaDeleteJob(curJob.id);
          toast('Đã xoá bản phân tích.', 'info');
          await refresh(true);
        };
      }

      const pushTop = stage.querySelector('#vaPushFactory');
      const pushBot = stage.querySelector('#vaPushFactoryBottom');
      if (pushTop) pushTop.onclick = () => sendFormulaToFactory(curJob);
      if (pushBot) pushBot.onclick = () => sendFormulaToFactory(curJob);

      const cpPrompt = stage.querySelector('#vaCopyPrompt');
      if (cpPrompt) cpPrompt.onclick = () => copy(curJob.analysis?.visual_prompt_template || '', 'Prompt hình ảnh');

      const cpTr = stage.querySelector('#vaCopyTranscript');
      if (cpTr) cpTr.onclick = () => copy(curJob.transcript || '', 'Transcript');
    }
  }

  draw();
  if (!_VA_STATE.loadedOnce) refresh(true);
  else syncPoll();
}
