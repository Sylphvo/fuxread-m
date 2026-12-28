// Harbor Kanban Board — OpenFactory Multi-Agent Conveyor Board + List, Table & Timeline Gantt
import { api } from '../api.js?v=13';
import { icon } from '../icons.js?v=7';
import { store, esc, toast, renderPriority, openModal } from '../store.js';
import { openCreateTaskModal } from '../app.js';

const COLS = [
  { id: 'backlog', label: 'Backlog', station: 'Ý tưởng', dot: 'var(--text-dim)' },
  { id: 'todo', label: 'To Do', station: 'Trạm 1 · Plan', dot: 'var(--blue)' },
  { id: 'in_progress', label: 'In Progress', station: 'Trạm 2 · Build', dot: 'var(--amber)' },
  { id: 'review', label: 'Review', station: 'Trạm 3 · AI Check', dot: 'var(--purple)' },
  { id: 'done', label: 'Done', station: 'Trạm 4 · Ship', dot: 'var(--green)' },
];

const STATIONS = ['plan', 'build', 'review', 'ship'];
const TAG_TONES = ['purple', 'blue', 'teal', 'amber', 'pink', 'green'];

let _OF_STATE = null;
let _OF_POLL = null;

function fmtShortTime(ts) {
  if (!ts) return '';
  const d = new Date(Number(ts) * 1000);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function normalizeStatus(st) {
  const s = String(st || 'todo').toLowerCase();
  if (s === 'queued' || s === 'pending' || s === 'open' || s === 'ready' || s === 'triage') return 'todo';
  if (s === 'running' || s === 'working' || s === 'active') return 'in_progress';
  if (s === 'completed') return 'done';
  if (COLS.some((c) => c.id === s)) return s;
  return 'backlog';
}

function stepState(station, idx, status) {
  if (status === 'done') return 'done';
  const curIdx = Math.max(0, STATIONS.indexOf(station || 'plan'));
  if (idx < curIdx) return 'done';
  if (idx === curIdx) return 'active';
  return '';
}

export function renderTasks(root, initialTab = null, ctx = {}) {
  let tab = initialTab || store.subtab || 'board';
  if (!['board', 'list', 'table', 'timeline'].includes(tab)) tab = 'board';
  let query = '';
  let prioFilter = 'all';
  let ofState = _OF_STATE || { agents: [], tasks: [], events: [], presets: {}, providers: [], stats: {} };

  const missionForm = {
    goal: '',
    preset: 'content_viral',
    splitCount: 3,
    humanGate: false,
    launching: false,
  };

  if (_OF_POLL) {
    clearInterval(_OF_POLL);
    _OF_POLL = null;
  }

  function syncPoll() {
    const anyRunning = (ofState.tasks || []).some((t) => t.running);
    const intervalMs = anyRunning ? 1800 : 8000;
    if (_OF_POLL && _OF_POLL._ms === intervalMs) return;
    if (_OF_POLL) clearInterval(_OF_POLL);
    _OF_POLL = setInterval(async () => {
      if (!document.body.contains(root) || !['tasks', 'board', 'timeline'].includes(store.route)) {
        clearInterval(_OF_POLL);
        _OF_POLL = null;
        return;
      }
      await loadOfState(true);
    }, intervalMs);
    _OF_POLL._ms = intervalMs;
  }

  async function loadOfState(silent = false) {
    try {
      const r = await api.ofState();
      if (r && r.ok) {
        const prevSig = JSON.stringify({
          t: (ofState.tasks || []).map((x) => [x.id, x.status, x.station, x.running, x.waiting_human, x.review_score, x.revision_count, x.assigned_agent_id]),
          a: (ofState.agents || []).map((x) => [x.id, x.status, x.current_task_id, x.tasks_completed]),
          e: (ofState.events || [])[0]?.id || 0,
        });
        ofState = r;
        _OF_STATE = r;
        const nextSig = JSON.stringify({
          t: (r.tasks || []).map((x) => [x.id, x.status, x.station, x.running, x.waiting_human, x.review_score, x.revision_count, x.assigned_agent_id]),
          a: (r.agents || []).map((x) => [x.id, x.status, x.current_task_id, x.tasks_completed]),
          e: (r.events || [])[0]?.id || 0,
        });
        syncPoll();
        if (!silent || prevSig !== nextSig) draw();
      }
    } catch (_) {}
  }

  function getMergedTasks() {
    const agentById = Object.fromEntries((ofState.agents || []).map((a) => [a.id, a]));
    const ofTasks = (ofState.tasks || []).map((t, i) => {
      const ag = agentById[t.assigned_agent_id];
      return {
        ...t,
        isOf: true,
        status: normalizeStatus(t.status),
        priority: t.priority || 'med',
        tags: Array.isArray(t.tags) && t.tags.length ? t.tags : ['OpenFactory'],
        due: t.running ? 'Đang chạy...' : t.waiting_human ? 'Chờ duyệt' : (t.status === 'done' ? 'Hoàn tất' : fmtShortTime(t.updated_at) || 'Sẵn sàng'),
        owner: ag ? ag.avatar_text : 'AI',
        ownerColor: ag ? ag.avatar_color : 'blue',
        ownerName: ag ? ag.name : 'AI Agent',
        startDay: (i * 2) % 14,
        span: 3 + (i % 4),
      };
    });

    const kbTasks = (store.kanban.tasks || []).map((t, i) => ({
      id: t.id || `FUX-${100 + i}`,
      isOf: false,
      title: t.title || t.goal || 'Untitled task',
      description: t.description || t.spec || '',
      status: normalizeStatus(t.status),
      priority: t.priority || 'med',
      tags: Array.isArray(t.tags) && t.tags.length ? t.tags : [t.worker || 'AI Work'],
      due: t.due || t.created_at?.slice(0, 10) || 'Queued',
      owner: (t.worker || 'AI').slice(0, 2).toUpperCase(),
      ownerColor: 'blue',
      ownerName: t.worker || 'Kanban Worker',
      startDay: (i * 2) % 14,
      span: 3 + (i % 4),
    }));

    return [...ofTasks, ...kbTasks];
  }

  // ── Modal Cấu hình / Thêm AI Agent trên dây chuyền OpenFactory ──
  function openAgentModal(ag = null) {
    const isNew = !ag;
    const cur = ag || {
      id: '',
      name: '',
      role: 'builder',
      provider: 'auto',
      model: '',
      avatar_color: 'blue',
      avatar_text: 'AI',
      system_prompt: '',
    };
    const provs = ofState.providers || [{ id: 'auto', label: 'Tự động chọn AI sẵn sàng', configured: true }];

    openModal({
      title: isNew ? 'Thêm AI Agent mới vào nhà máy' : `Cấu hình ${cur.name}`,
      bodyHtml: `
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Tên Agent</label>
            <input class="hb-input" id="ofAgName" value="${esc(cur.name)}" placeholder="VD: Scriptwriter AI, QA Reviewer...">
          </div>
          <div class="hb-field">
            <label>Vai trò (Trạm xử lý)</label>
            <select class="hb-select" id="ofAgRole">
              <option value="planner" ${cur.role === 'planner' ? 'selected' : ''}>Trạm 1: Planner (Phân tích & Lập kế hoạch)</option>
              <option value="builder" ${cur.role === 'builder' ? 'selected' : ''}>Trạm 2: Builder (Thực thi & Sửa lỗi)</option>
              <option value="reviewer" ${cur.role === 'reviewer' ? 'selected' : ''}>Trạm 3: Reviewer (Kiểm duyệt độc lập 1-10)</option>
              <option value="shipper" ${cur.role === 'shipper' ? 'selected' : ''}>Trạm 4: Shipper (Đóng gói & Hoàn tất)</option>
            </select>
          </div>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Não AI phụ trách (gắn AI khác nhau giữa Builder &amp; Reviewer!)</label>
            <select class="hb-select" id="ofAgProv">
              ${provs
                .map(
                  (p) =>
                    `<option value="${esc(p.id)}" ${cur.provider === p.id ? 'selected' : ''}>${esc(p.label)} ${p.id !== 'auto' ? (p.configured ? '✓' : '(chưa có key)') : ''}</option>`
                )
                .join('')}
            </select>
          </div>
          <div class="hb-field">
            <label>Tên Model cụ thể (để trống dùng mặc định)</label>
            <input class="hb-input" id="ofAgModel" value="${esc(cur.model || '')}" placeholder="VD: gemini-2.0-flash, gpt-4o-mini...">
          </div>
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Ký hiệu Avatar (2 chữ)</label>
            <input class="hb-input" id="ofAgAv" value="${esc(cur.avatar_text || 'AI')}" maxlength="3">
          </div>
          <div class="hb-field">
            <label>Màu thẻ</label>
            <select class="hb-select" id="ofAgColor">
              ${['blue', 'amber', 'purple', 'green', 'pink', 'teal'].map((c) => `<option value="${c}" ${cur.avatar_color === c ? 'selected' : ''}>${c}</option>`).join('')}
            </select>
          </div>
        </div>
        <div class="hb-field">
          <label>Chỉ dẫn vai trò (System Prompt)</label>
          <textarea class="hb-textarea" id="ofAgPrompt" rows="4">${esc(cur.system_prompt || '')}</textarea>
        </div>
      `,
      footHtml: `
        ${!isNew && !['agent_planner', 'agent_builder', 'agent_reviewer', 'agent_shipper'].includes(cur.id) ? `<button type="button" class="hb-btn danger" id="ofAgDel">Xoá Agent</button>` : ''}
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="ofAgSave">Lưu cấu hình AI</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        const del = foot.querySelector('#ofAgDel');
        if (del) {
          del.onclick = async () => {
            await api.ofDeleteAgent(cur.id);
            toast('Đã xoá Agent', 'info');
            close();
            await loadOfState();
          };
        }
        foot.querySelector('#ofAgSave').onclick = async () => {
          try {
            await api.ofSaveAgent({
              id: cur.id,
              name: body.querySelector('#ofAgName').value.trim() || 'AI Worker',
              role: body.querySelector('#ofAgRole').value,
              provider: body.querySelector('#ofAgProv').value,
              model: body.querySelector('#ofAgModel').value.trim(),
              avatar_text: body.querySelector('#ofAgAv').value.trim() || 'AI',
              avatar_color: body.querySelector('#ofAgColor').value,
              system_prompt: body.querySelector('#ofAgPrompt').value.trim(),
            });
            toast('Đã lưu cấu hình AI Agent!', 'success');
            close();
            await loadOfState();
          } catch (e) {
            toast(e.message, 'error');
          }
        };
      },
    });
  }

  // ── Modal Xem chi tiết thẻ OpenFactory (Outputs 4 trạm + Handoff Timeline + Duyệt/Trả sửa/Hand Over) ──
  function openOfTaskModal(t) {
    const agents = ofState.agents || [];
    const evs = (ofState.events || []).filter((e) => e.task_id === t.id);

    openModal({
      title: `${t.id} · ${t.title}`,
      bodyHtml: `
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-bottom:12px;align-items:center">
          <span class="hb-pill blue">Cột: ${esc(t.status)}</span>
          <span class="hb-pill">AI hiện tại: <b>${esc(t.ownerName)}</b></span>
          ${t.review_score ? `<span class="hb-pill ${t.review_score >= 8 ? 'green' : 'amber'}">Điểm Review: ★ ${t.review_score}/10</span>` : ''}
          ${t.revision_count ? `<span class="hb-pill amber">Đã sửa ${t.revision_count} vòng</span>` : ''}
          ${t.waiting_human ? `<span class="hb-pill amber">⏸ Đang chờ bạn duyệt cuối</span>` : ''}
        </div>

        ${
          t.plan_output
            ? `<details ${!t.build_output ? 'open' : ''} style="margin-bottom:8px">
                <summary style="cursor:pointer;font-weight:600;font-size:13px;padding:6px 0">1️⃣ Trạm Plan (Planner AI)</summary>
                <div class="hb-card" style="padding:10px 12px;font-size:12.5px;white-space:pre-wrap;color:var(--text-secondary)">${esc(t.plan_output)}</div>
              </details>`
            : ''
        }
        ${
          t.build_output
            ? `<details ${!t.ship_output ? 'open' : ''} style="margin-bottom:8px">
                <summary style="cursor:pointer;font-weight:600;font-size:13px;padding:6px 0">2️⃣ Trạm Build (Builder AI)</summary>
                <div class="hb-card" style="padding:10px 12px;font-size:12.5px;white-space:pre-wrap;color:var(--text-secondary)">${esc(t.build_output)}</div>
              </details>`
            : ''
        }
        ${
          t.review_notes
            ? `<details open style="margin-bottom:8px">
                <summary style="cursor:pointer;font-weight:600;font-size:13px;padding:6px 0">3️⃣ Trạm Check &amp; Review (Reviewer AI độc lập)</summary>
                <div class="hb-card" style="padding:10px 12px;font-size:12.5px;white-space:pre-wrap;color:var(--text-secondary);border-color:${t.review_score >= 8 ? 'rgba(34,197,94,0.4)' : 'rgba(245,158,11,0.4)'}">${esc(t.review_notes)}</div>
              </details>`
            : ''
        }
        ${
          t.ship_output
            ? `<details open style="margin-bottom:10px">
                <summary style="cursor:pointer;font-weight:600;font-size:13px;padding:6px 0;color:var(--green)">4️⃣ Trạm Ship — Bản hoàn chỉnh bàn giao</summary>
                <div class="hb-card" style="padding:10px 12px;font-size:12.5px;white-space:pre-wrap;border-color:rgba(34,197,94,0.45)">${esc(t.ship_output)}</div>
              </details>`
            : ''
        }

        <div class="hb-grid-2" style="margin-top:10px">
          <div class="hb-field" style="margin-bottom:0">
            <label>Bàn giao cho AI khác (Hand Over)</label>
            <div style="display:flex;gap:6px">
              <select class="hb-select" id="ofHoSel" style="flex:1">
                ${agents.map((a) => `<option value="${esc(a.id)}" ${a.id === t.assigned_agent_id ? 'selected' : ''}>${esc(a.name)} (${esc(a.role)})</option>`).join('')}
              </select>
              <button type="button" class="hb-btn sm" id="ofHoBtn">Bàn giao →</button>
            </div>
          </div>
          <div class="hb-field" style="margin-bottom:0">
            <label>Trả về Builder AI sửa (nhập góp ý của bạn)</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" id="ofRejectInp" placeholder="VD: Viết hook mạnh hơn..." style="flex:1">
              <button type="button" class="hb-btn sm" id="ofRejectBtn">↩ Trả sửa</button>
            </div>
          </div>
        </div>

        ${
          evs.length
            ? `<div style="margin-top:12px">
                <div style="font-size:12px;font-weight:600;color:var(--text-muted);margin-bottom:4px">Lịch sử bàn giao giữa các AI (${evs.length})</div>
                <div class="hb-card" style="padding:8px 10px;max-height:130px;overflow-y:auto;font-size:11.5px">
                  ${evs.map((e) => `<div style="padding:3px 0;color:var(--text-secondary)"><span style="color:var(--text-dim);font-family:var(--font-mono)">${fmtShortTime(e.created_at)}</span> · ${esc(e.message)}</div>`).join('')}
                </div>
              </div>`
            : ''
        }
      `,
      footHtml: `
        <button type="button" class="hb-btn danger" id="ofDelBtn">${icon('trash', 13)}<span>Xoá</span></button>
        ${
          t.ship_output || t.build_output
            ? `<button type="button" class="hb-btn" id="ofSendVideoBtn">${icon('video', 13)}<span>Đẩy sang Xưởng Video AI</span></button>`
            : ''
        }
        ${
          t.waiting_human || t.status === 'review'
            ? `<button type="button" class="hb-btn primary" id="ofApproveBtn">${icon('checkCircle', 14)}<span>Duyệt &amp; Ship → Done</span></button>`
            : `<button type="button" class="hb-btn primary" id="ofRunBtn">${icon('play', 14)}<span>Chạy dây chuyền AI</span></button>`
        }
      `,
      onMount(body, foot, close) {
        foot.querySelector('#ofDelBtn').onclick = async () => {
          await api.ofDeleteTask(t.id);
          toast(`Đã xoá thẻ ${t.id}`, 'info');
          close();
          await loadOfState();
        };

        body.querySelector('#ofHoBtn').onclick = async () => {
          const aid = body.querySelector('#ofHoSel').value;
          await api.ofHandoverTask(t.id, aid, true);
          toast('Đã bàn giao thẻ sang AI mới và tự chạy!', 'success');
          close();
          await loadOfState();
        };

        body.querySelector('#ofRejectBtn').onclick = async () => {
          const fb = body.querySelector('#ofRejectInp').value.trim() || 'Cần trau chuốt và tối ưu nội dung sắc nét hơn.';
          await api.ofRejectTask(t.id, fb);
          toast('Đã trả thẻ về Builder AI sửa lại!', 'info');
          close();
          await loadOfState();
        };

        const appBtn = foot.querySelector('#ofApproveBtn');
        if (appBtn) {
          appBtn.onclick = async () => {
            await api.ofApproveTask(t.id);
            toast('Đã duyệt — Shipper AI đang đóng gói chuyển sang Done!', 'success');
            close();
            await loadOfState();
          };
        }

        const runBtn = foot.querySelector('#ofRunBtn');
        if (runBtn) {
          runBtn.onclick = async () => {
            await api.ofRunTask(t.id, t.status === 'done' ? 'plan' : '');
            toast(`Đội AI đang chạy lại dây chuyền cho ${t.id}!`, 'success');
            close();
            await loadOfState();
          };
        }

        const svBtn = foot.querySelector('#ofSendVideoBtn');
        if (svBtn) {
          svBtn.onclick = async () => {
            try {
              await api.factoryCreate({
                idea: `${t.title}\n\n${(t.ship_output || t.build_output || '').slice(0, 1800)}`,
                format: 'reel_9x16',
                video_mode: 'ffmpeg_fast',
                auto_publish: false,
              });
              toast('Đã chuyển sang Xưởng Video AI dựng Reels 9:16!', 'success');
              close();
              if (ctx.navigate) ctx.navigate('fanpage');
            } catch (e) {
              toast(e.message, 'error');
            }
          };
        }
      },
    });
  }

  const draw = () => {
    const allTasks = getMergedTasks();
    const tasks = allTasks.filter((t) => {
      const matchQ = !query || t.title.toLowerCase().includes(query) || t.id.toLowerCase().includes(query);
      const matchP = prioFilter === 'all' || t.priority === prioFilter;
      return matchQ && matchP;
    });

    const agents = ofState.agents || [];
    const events = ofState.events || [];
    const presets = ofState.presets || {};
    const runningCount = (ofState.tasks || []).filter((t) => t.running).length;
    const waitingCount = (ofState.tasks || []).filter((t) => t.waiting_human).length;

    root.innerHTML = `
      <div class="hb-page-head" style="margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:12px;flex-wrap:wrap">
          <span class="hb-avatar blue" style="width:34px;height:34px">${icon('board', 17)}</span>
          <div>
            <h1 class="hb-page-title">OpenFactory · Multi-Agent Kanban Board</h1>
            <p class="hb-page-sub" style="margin-top:2px">Nhiều AI chia vai chạy dây chuyền (Planner → Builder ↔ Reviewer độc lập → Shipper), tự bàn giao và tự chuyển trạng thái trực tiếp trên bảng.</p>
          </div>
          ${
            runningCount
              ? `<span class="hb-pill green"><span class="of-pulse-dot" style="background:currentColor"></span>${runningCount} thẻ đang chạy</span>`
              : ''
          }
          ${waitingCount ? `<span class="hb-pill amber">⏸ ${waitingCount} thẻ chờ bạn duyệt</span>` : ''}
        </div>
        <div class="hb-page-actions">
          <button type="button" class="hb-btn" id="ofAddAgentBtn">${icon('bot', 14)}<span>Thêm AI Agent</span></button>
          <button type="button" class="hb-btn" id="toggleDispatcherBtn">
            ${icon(store.kanban.running ? 'stop' : 'play', 14)}
            <span>${store.kanban.running ? 'Dừng Dispatcher' : 'Kanban Dispatcher'}</span>
          </button>
          <button type="button" class="hb-btn primary" id="boardNewTaskBtn">${icon('plus', 14)}<span>New task</span></button>
        </div>
      </div>

      <!-- 1. Live AI Team Strip ("Who is doing what" — OpenFactory) -->
      <div class="of-agents-strip">
        ${agents
          .map((ag) => {
            const isWork = ag.status === 'working';
            const isWait = ag.status === 'waiting_human';
            return `
              <div class="of-agent-card ${isWork ? 'working' : isWait ? 'waiting' : ''}" data-of-agent="${esc(ag.id)}" title="Bấm để đổi AI Provider / Model / Prompt">
                <div style="display:flex;align-items:center;gap:9px;margin-bottom:6px">
                  <span class="hb-avatar sm ${esc(ag.avatar_color || 'blue')}">${esc(ag.avatar_text || 'AI')}</span>
                  <div style="flex:1;min-width:0">
                    <div style="font-weight:600;font-size:13px;display:flex;align-items:center;gap:6px">
                      <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(ag.name)}</span>
                      ${isWork ? `<span class="of-pulse-dot" style="background:var(--green)"></span>` : ''}
                    </div>
                    <div style="font-size:11px;color:var(--text-dim)">${esc(ag.role.toUpperCase())} · ${esc(ag.provider === 'auto' ? 'Auto AI' : ag.provider)}</div>
                  </div>
                  <span class="hb-pill ${isWork ? 'green' : isWait ? 'amber' : ''}" style="font-size:10.5px">${isWork ? 'Đang chạy' : isWait ? 'Chờ bạn' : `✓ ${ag.tasks_completed || 0}`}</span>
                </div>
                <div style="font-size:11.5px;color:var(--text-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">
                  ${esc(ag.current_action || 'Sẵn sàng nhận bàn giao từ trạm trước')}
                </div>
              </div>
            `;
          })
          .join('')}
      </div>

      <!-- 2. OpenFactory Mission Launcher (Giao 1 mục tiêu -> tự tách nhiều thẻ cho các AI chạy song song) -->
      <div class="hb-card" style="margin-bottom:14px;padding:12px 14px">
        <div style="display:flex;gap:8px;flex-wrap:wrap;align-items:center">
          <input class="hb-input" id="ofMissionGoal" value="${esc(missionForm.goal)}" placeholder="Nhập mục tiêu lớn để đội AI tự chia thẻ, bàn giao cho nhau và chạy dây chuyền... (VD: Chiến dịch 3 nội dung viral AI kiếm tiền Facebook & TikTok)" style="flex:2;min-width:260px">
          <select class="hb-select" id="ofMissionPreset" style="width:220px">
            ${Object.entries(presets)
              .map(([k, p]) => `<option value="${esc(k)}" ${missionForm.preset === k ? 'selected' : ''}>${esc(p.label)}</option>`)
              .join('')}
          </select>
          <select class="hb-select" id="ofMissionSplit" style="width:130px">
            <option value="1" ${missionForm.splitCount === 1 ? 'selected' : ''}>1 thẻ đơn</option>
            <option value="3" ${missionForm.splitCount === 3 ? 'selected' : ''}>3 thẻ song song</option>
            <option value="4" ${missionForm.splitCount === 4 ? 'selected' : ''}>4 thẻ song song</option>
          </select>
          <label style="display:flex;align-items:center;gap:5px;font-size:12px;cursor:pointer;white-space:nowrap">
            <input type="checkbox" id="ofMissionGate" ${missionForm.humanGate ? 'checked' : ''}> Chờ duyệt ở Review
          </label>
          <button type="button" class="hb-btn primary" id="ofLaunchBtn" ${missionForm.launching ? 'disabled' : ''}>
            ${icon('sparkles', 14)}<span>${missionForm.launching ? 'Đang chia việc...' : 'Giao đội AI chạy ngay'}</span>
          </button>
        </div>
      </div>

      <div class="hb-subtabs" id="taskSubtabs">
        ${[
          ['board', 'Board'],
          ['list', 'List'],
          ['table', 'Table'],
          ['timeline', 'Timeline'],
        ]
          .map(([id, lbl]) => `<button type="button" class="hb-subtab ${tab === id ? 'active' : ''}" data-st="${id}">${lbl}</button>`)
          .join('')}
      </div>

      <div class="hb-toolbar">
        <div class="hb-toolbar-left">
          <input class="hb-input" id="taskSearch" value="${esc(query)}" placeholder="Tìm thẻ task..." style="width:220px">
          <select class="hb-select" id="taskPrio">
            <option value="all" ${prioFilter === 'all' ? 'selected' : ''}>Mọi độ ưu tiên</option>
            <option value="urgent" ${prioFilter === 'urgent' ? 'selected' : ''}>Urgent</option>
            <option value="high" ${prioFilter === 'high' ? 'selected' : ''}>High</option>
            <option value="med" ${prioFilter === 'med' ? 'selected' : ''}>Medium</option>
            <option value="low" ${prioFilter === 'low' ? 'selected' : ''}>Low</option>
          </select>
        </div>
        <div style="font-size:12px;color:var(--text-muted)">${tasks.length} thẻ trên bảng</div>
      </div>

      <div id="taskStage"></div>

      <!-- 3. Live Handoff Activity Feed -->
      ${
        events.length
          ? `<div class="of-handoff-feed">
              <div style="font-size:12px;font-weight:600;margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">
                <span>⚡ Nhật ký bàn giao giữa các AI (Live Handoff Feed)</span>
                <span style="color:var(--text-dim);font-weight:400">${events.length} sự kiện gần nhất</span>
              </div>
              ${events
                .slice(0, 12)
                .map(
                  (e) => `
                  <div class="of-feed-row">
                    <span style="font-family:var(--font-mono);font-size:11px;color:var(--text-dim);white-space:nowrap">${fmtShortTime(e.created_at)}</span>
                    <span class="hb-pill ${e.event_type === 'bounce_back' ? 'amber' : e.event_type === 'done' ? 'green' : 'blue'}" style="font-size:10px;padding:1px 6px">${esc(e.task_id)}</span>
                    <span style="color:var(--text-secondary)">${esc(e.message)}</span>
                  </div>`
                )
                .join('')}
            </div>`
          : ''
      }
    `;

    const stage = root.querySelector('#taskStage');

    if (tab === 'board') {
      stage.innerHTML = `
        <div class="hb-board">
          ${COLS.map((col) => {
            const items = tasks.filter((t) => t.status === col.id);
            return `
              <div class="hb-col">
                <div class="hb-col-head">
                  <div class="hb-col-title">
                    <span class="hb-status-dot" style="background:${col.dot}"></span>
                    <span>${col.label}</span>
                    <span style="font-size:10.5px;color:var(--text-dim);font-weight:400">· ${col.station}</span>
                    <span class="hb-col-cnt">${items.length}</span>
                  </div>
                  <button type="button" class="hb-icon-btn" data-add-col="${col.id}" title="Thêm task">${icon('plus', 14)}</button>
                </div>
                ${items
                  .map((t, idx) => {
                    return `
                      <div class="hb-kcard ${t.running ? 'of-running' : t.waiting_human ? 'of-waiting' : ''}" data-tid="${esc(t.id)}">
                        <div class="hb-kcard-tags">
                          ${t.tags
                            .map((tg, j) => `<span class="hb-tag ${TAG_TONES[(idx + j) % TAG_TONES.length]}">${esc(tg)}</span>`)
                            .join('')}
                          ${t.review_score ? `<span class="hb-tag ${t.review_score >= 8 ? 'green' : 'amber'}">★ ${t.review_score}/10</span>` : ''}
                          ${t.revision_count ? `<span class="hb-tag pink">Sửa #${t.revision_count}</span>` : ''}
                        </div>
                        <div class="hb-kcard-title">${esc(t.title)}</div>
                        ${
                          t.isOf
                            ? `<div class="of-stepper" title="Plan → Build → Review → Ship">
                                ${STATIONS.map((s, si) => `<div class="of-step ${stepState(t.station, si, t.status)}"></div>`).join('')}
                              </div>
                              <div style="font-size:11px;color:var(--text-muted);margin-bottom:6px;display:flex;align-items:center;gap:5px">
                                ${t.running ? `<span class="of-pulse-dot" style="background:var(--accent)"></span>` : ''}
                                <span>${t.handoff_from_agent ? `${esc(t.handoff_from_agent)} → ` : ''}<b>${esc(t.ownerName)}</b></span>
                              </div>`
                            : ''
                        }
                        ${
                          t.isOf && t.waiting_human
                            ? `<div style="display:flex;gap:6px;margin-bottom:8px">
                                <button type="button" class="hb-btn sm primary" data-quick-approve="${esc(t.id)}" style="flex:1;padding:3px 6px;font-size:11px">✓ Duyệt &amp; Ship</button>
                                <button type="button" class="hb-btn sm" data-quick-reject="${esc(t.id)}" style="padding:3px 8px;font-size:11px">↩ Sửa</button>
                              </div>`
                            : ''
                        }
                        <div class="hb-kcard-foot">
                          <div class="hb-kcard-meta">
                            <span class="hb-kcard-id">${esc(t.id)}</span>
                            ${renderPriority(t.priority)}
                            <span>${esc(t.due)}</span>
                          </div>
                          <span class="hb-avatar sm ${esc(t.ownerColor || 'blue')}" title="${esc(t.ownerName)}">${esc(t.owner)}</span>
                        </div>
                      </div>
                    `;
                  })
                  .join('')}
                <button type="button" class="hb-add-col-btn" data-add-col="${col.id}">${icon('plus', 14)}<span>Add task</span></button>
              </div>
            `;
          }).join('')}
        </div>
      `;
    } else if (tab === 'list') {
      stage.innerHTML = `
        <div class="hb-task-list">
          ${tasks
            .map(
              (t) => `
              <div class="hb-task-row" data-tid="${esc(t.id)}">
                <span class="hb-check ${t.status === 'done' ? 'done' : ''}"></span>
                <span class="hb-kcard-id" style="width:72px">${esc(t.id)}</span>
                <span class="hb-task-title ${t.status === 'done' ? 'done' : ''}">${esc(t.title)}</span>
                <span class="hb-pill ${t.running ? 'green' : ''}">${esc(t.ownerName)}</span>
                <span class="hb-pill">${esc(t.status)}</span>
                ${renderPriority(t.priority)}
                <span class="hb-task-due">${esc(t.due)}</span>
                <span class="hb-avatar sm ${esc(t.ownerColor || 'blue')}">${esc(t.owner)}</span>
              </div>
            `
            )
            .join('')}
        </div>
      `;
    } else if (tab === 'table') {
      stage.innerHTML = `
        <div class="hb-table-wrap">
          <table class="hb-table">
            <thead><tr><th>ID</th><th>Task</th><th>Status</th><th>AI Phụ Trách</th><th>Review</th><th>Priority</th><th>Updated</th></tr></thead>
            <tbody>
              ${tasks
                .map(
                  (t) => `
                  <tr style="cursor:pointer" data-tid="${esc(t.id)}">
                    <td style="font-family:var(--font-mono);color:var(--text-dim)">${esc(t.id)}</td>
                    <td style="font-weight:500">${esc(t.title)}</td>
                    <td><span class="hb-pill blue">${esc(t.status)}</span></td>
                    <td>${esc(t.ownerName)}</td>
                    <td>${t.review_score ? `★ ${t.review_score}/10` : '—'}</td>
                    <td>${renderPriority(t.priority)}</td>
                    <td style="color:var(--text-muted)">${esc(t.due)}</td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `;
    } else if (tab === 'timeline') {
      const days = Array.from({ length: 21 }, (_, i) => i + 11);
      const todayIdx = 5;
      const todayLeft = ((todayIdx + 0.5) / 21) * 100;
      stage.innerHTML = `
        <div class="hb-gantt">
          <div class="hb-gantt-inner">
            <div class="hb-gantt-head">
              <div style="padding:8px 14px;font-weight:600">Task / Pipeline</div>
              <div class="hb-gantt-days">
                ${days.map((d, i) => `<div class="hb-gantt-day ${i === todayIdx ? 'today' : ''}">${d > 31 ? d - 31 : d}</div>`).join('')}
              </div>
            </div>
            <div style="position:relative">
              <div class="hb-gantt-today-line" style="left:calc(260px + (100% - 260px) * ${todayLeft / 100})"></div>
              ${tasks
                .map((t) => {
                  const leftPct = (t.startDay / 21) * 100;
                  const widthPct = Math.min(100 - leftPct, (t.span / 21) * 100);
                  const tone = t.status === 'done' ? 'green' : t.status === 'in_progress' ? 'amber' : t.status === 'review' ? 'purple' : '';
                  return `
                    <div class="hb-gantt-row" data-tid="${esc(t.id)}">
                      <div class="hb-gantt-label">
                        <span class="hb-status-dot" style="background:var(--blue)"></span>
                        <span style="overflow:hidden;text-overflow:ellipsis">${esc(t.title)}</span>
                      </div>
                      <div class="hb-gantt-track">
                        <div class="hb-gantt-bar ${tone}" style="left:${leftPct}%;width:${widthPct}%">
                          <span class="hb-avatar sm" style="width:16px;height:16px;font-size:8.5px">${esc(t.owner)}</span>
                          <span>${esc(t.title)}</span>
                        </div>
                      </div>
                    </div>
                  `;
                })
                .join('')}
            </div>
          </div>
        </div>
      `;
    }

    // ── Event bindings ──
    root.querySelector('#ofAddAgentBtn').onclick = () => openAgentModal(null);
    root.querySelectorAll('[data-of-agent]').forEach((el) => {
      el.onclick = () => {
        const ag = agents.find((a) => a.id === el.dataset.ofAgent);
        if (ag) openAgentModal(ag);
      };
    });

    const goalInp = root.querySelector('#ofMissionGoal');
    const preSel = root.querySelector('#ofMissionPreset');
    const splSel = root.querySelector('#ofMissionSplit');
    const gateChk = root.querySelector('#ofMissionGate');
    goalInp.oninput = (e) => { missionForm.goal = e.target.value; };
    preSel.onchange = (e) => { missionForm.preset = e.target.value; };
    splSel.onchange = (e) => { missionForm.splitCount = Number(e.target.value); };
    gateChk.onchange = (e) => { missionForm.humanGate = e.target.checked; };

    const doLaunch = async () => {
      const g = goalInp.value.trim();
      if (!g) return toast('Hãy nhập mục tiêu muốn giao cho đội AI!', 'error');
      missionForm.goal = g;
      missionForm.launching = true;
      draw();
      try {
        const r = await api.ofLaunchMission({
          goal: g,
          factory_preset: missionForm.preset,
          split_count: missionForm.splitCount,
          require_human_approval: missionForm.humanGate,
          auto_start: true,
        });
        missionForm.goal = '';
        toast(`Đội AI đã nhận ${(r.tasks || []).length} thẻ và bắt đầu chạy dây chuyền!`, 'success');
        await loadOfState();
      } catch (e) {
        toast(`Lỗi giao việc: ${e.message}`, 'error');
      } finally {
        missionForm.launching = false;
        draw();
      }
    };
    root.querySelector('#ofLaunchBtn').onclick = doLaunch;
    goalInp.onkeydown = (e) => { if (e.key === 'Enter') doLaunch(); };

    root.querySelector('#boardNewTaskBtn').onclick = openCreateTaskModal;
    root.querySelectorAll('[data-add-col]').forEach((b) => (b.onclick = openCreateTaskModal));
    root.querySelectorAll('#taskSubtabs .hb-subtab').forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.st;
        store.subtab = tab;
        draw();
      };
    });
    root.querySelector('#taskSearch').oninput = (e) => {
      query = e.target.value.trim().toLowerCase();
      draw();
    };
    root.querySelector('#taskPrio').onchange = (e) => {
      prioFilter = e.target.value;
      draw();
    };

    root.querySelector('#toggleDispatcherBtn').onclick = async () => {
      try {
        if (store.kanban.running) {
          await api.kanbanStop();
          store.kanban.running = false;
          toast('Đã dừng Kanban Dispatcher', 'info');
        } else {
          await api.kanbanRun();
          store.kanban.running = true;
          toast('Đã bật Kanban Dispatcher chạy ngầm', 'success');
        }
        draw();
      } catch (e) {
        toast(`Dispatcher: ${e.message}`, 'error');
      }
    };

    root.querySelectorAll('[data-quick-approve]').forEach((btn) => {
      btn.onclick = async (ev) => {
        ev.stopPropagation();
        await api.ofApproveTask(btn.dataset.quickApprove);
        toast('Đã duyệt — Shipper AI đang chuyển sang Done!', 'success');
        await loadOfState();
      };
    });
    root.querySelectorAll('[data-quick-reject]').forEach((btn) => {
      btn.onclick = async (ev) => {
        ev.stopPropagation();
        await api.ofRejectTask(btn.dataset.quickReject, 'Cần tối ưu lại nội dung hấp dẫn và sắc nét hơn.');
        toast('Đã trả thẻ về Builder AI sửa lại!', 'info');
        await loadOfState();
      };
    });

    root.querySelectorAll('[data-tid]').forEach((card) => {
      card.onclick = () => {
        const t = tasks.find((x) => x.id === card.dataset.tid);
        if (!t) return;
        if (t.isOf) {
          openOfTaskModal(t);
          return;
        }
        openModal({
          title: `${t.id} · ${t.title}`,
          bodyHtml: `
            <div class="hb-field">
              <label>Mô tả / Kế hoạch thực thi</label>
              <div class="hb-card" style="padding:12px;font-size:13px;color:var(--text-secondary)">${esc(t.description || 'AI sẽ tự phân tích mục tiêu, gọi các công cụ MCP Hub và báo cáo kết quả vào Hộp thư.')}</div>
            </div>
            <div class="hb-field">
              <label>Chuyển trạng thái cột</label>
              <select class="hb-select" id="moveTaskSel">
                ${COLS.map((c) => `<option value="${c.id}" ${c.id === t.status ? 'selected' : ''}>${c.label}</option>`).join('')}
              </select>
            </div>
          `,
          footHtml: `
            <button type="button" class="hb-btn danger" id="delTaskBtn">${icon('trash', 14)}<span>Xoá</span></button>
            <button type="button" class="hb-btn primary" id="saveMoveBtn">Cập nhật trạng thái</button>
          `,
          onMount(body, foot, close) {
            foot.querySelector('#saveMoveBtn').onclick = async () => {
              const nextStatus = body.querySelector('#moveTaskSel').value;
              try { await api.kanbanMoveTask(t.id, nextStatus); } catch {}
              const raw = store.kanban.tasks.find((x) => x.id === t.id);
              if (raw) raw.status = nextStatus;
              toast(`Đã chuyển ${t.id} → ${nextStatus}`, 'success');
              close();
              if (ctx.refreshData) await ctx.refreshData();
              draw();
            };
            foot.querySelector('#delTaskBtn').onclick = async () => {
              try { await api.kanbanDeleteTask(t.id); } catch {}
              store.kanban.tasks = store.kanban.tasks.filter((x) => x.id !== t.id);
              toast(`Đã xoá task ${t.id}`, 'info');
              close();
              draw();
            };
          },
        });
      };
    });
  };

  draw();
  loadOfState();
}
