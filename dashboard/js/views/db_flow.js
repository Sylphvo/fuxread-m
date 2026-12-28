// Harbor View — Database Flow & Interactive ERD Diagram
// Hiển thị rõ: bảng nào đang nối với bảng nào, bảng nào nằm riêng, quan hệ (1:N, 1:1, N:M), bảng quan trọng (★ Core).
// 2 chế độ:
//   - Bình thường (compact): chỉ hiện tên bảng -> click vào mở chi tiết đầy đủ tên cột, kiểu dữ liệu & quan hệ.
//   - Hiển thị chi tiết (detailed): hiển thị sẵn toàn bộ tên cột + kiểu dữ liệu ngay dưới tên bảng không cần click.
import { api } from '../api.js?v=14';
import { icon } from '../icons.js?v=8';
import { esc, toast, openModal } from '../store.js';

let _DBF_CACHE = null;

export function renderDbFlow(root, opts = {}) {
  let data = _DBF_CACHE;
  let dbFilter = 'all';
  let statusFilter = 'all'; // all | core | connected | isolated
  let searchQ = '';
  let detailMode = 'compact'; // compact (chỉ tên bảng) | detailed (hiện cột & kiểu ngay dưới tên)
  let selectedId = '';
  let hoveredId = '';
  let customLabel = '';
  let loading = false;

  // Toạ độ node (giữ khi kéo thả hoặc đổi chế độ hiển thị)
  let positions = {};
  let zoneRect = null; // khung vùng "Bảng nằm riêng"
  let cam = { x: 40, y: 40, scale: 0.92 };

  const NODE_W = 236;

  function nodeHeight(t) {
    if (detailMode !== 'detailed') return 62;
    const colRows = Math.min((t.columns || []).length, 13);
    return 44 + Math.max(1, colRows) * 22 + 12;
  }

  function filteredModel() {
    const allTables = data?.tables || [];
    const allEdges = data?.edges || [];
    const q = searchQ.trim().toLowerCase();

    const tables = allTables.filter((t) => {
      if (statusFilter === 'core' && t.importance !== 'core') return false;
      if (statusFilter === 'connected' && !t.connected) return false;
      if (statusFilter === 'isolated' && t.connected) return false;
      if (q) {
        const hitName = t.name.toLowerCase().includes(q) || (t.db_label || '').toLowerCase().includes(q);
        const hitCol = (t.columns || []).some((c) => c.name.toLowerCase().includes(q) || (c.type || '').toLowerCase().includes(q));
        if (!hitName && !hitCol) return false;
      }
      return true;
    });
    const visibleIds = new Set(tables.map((t) => t.id));
    const edges = allEdges.filter((e) => visibleIds.has(e.from) && visibleIds.has(e.to));
    return { tables, edges };
  }

  function computeAutoLayout(tables, edges) {
    const pos = {};
    const connected = tables.filter((t) => t.connected);
    const isolated = tables.filter((t) => !t.connected);

    const gapX = detailMode === 'detailed' ? 92 : 76;
    const gapY = detailMode === 'detailed' ? 46 : 42;

    // 1. Nhóm các bảng đang nối theo từng Database để các đường nối gần nhau & gọn mắt nhất
    const dbGroups = {};
    for (const t of connected) {
      (dbGroups[t.db] = dbGroups[t.db] || []).push(t);
    }

    let cursorY = 40;
    let maxRight = 600;

    Object.entries(dbGroups).forEach(([, group]) => {
      // Đưa bảng Quan trọng (core) lên hàng đầu của cụm
      group.sort((a, b) => (b.importance_score || 0) - (a.importance_score || 0));
      const colsPerRow = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(group.length))));
      let rowY = cursorY;
      let maxRowH = 0;

      group.forEach((t, idx) => {
        const colIdx = idx % colsPerRow;
        if (colIdx === 0 && idx > 0) {
          rowY += maxRowH + gapY;
          maxRowH = 0;
        }
        const x = 40 + colIdx * (NODE_W + gapX);
        const y = rowY;
        const h = nodeHeight(t);
        pos[t.id] = { x, y };
        if (h > maxRowH) maxRowH = h;
        if (x + NODE_W > maxRight) maxRight = x + NODE_W;
      });
      cursorY = rowY + maxRowH + gapY + 34;
    });

    // 2. Khu vực riêng cho các bảng Nằm riêng (Độc lập — không nối với bảng nào)
    zoneRect = null;
    if (isolated.length) {
      const startX = connected.length ? maxRight + 110 : 40;
      const startY = 40;
      const isoCols = Math.min(3, Math.max(1, Math.ceil(Math.sqrt(isolated.length))));
      let rowY = startY + 26;
      let maxRowH = 0;
      let zoneMaxX = startX + NODE_W + 24;

      isolated.forEach((t, idx) => {
        const colIdx = idx % isoCols;
        if (colIdx === 0 && idx > 0) {
          rowY += maxRowH + gapY;
          maxRowH = 0;
        }
        const x = startX + 20 + colIdx * (NODE_W + 46);
        const y = rowY;
        const h = nodeHeight(t);
        pos[t.id] = { x, y };
        if (h > maxRowH) maxRowH = h;
        if (x + NODE_W + 20 > zoneMaxX) zoneMaxX = x + NODE_W + 20;
      });
      zoneRect = {
        x: startX,
        y: startY,
        w: zoneMaxX - startX,
        h: rowY + maxRowH + 24 - startY,
        count: isolated.length,
      };
    }

    positions = pos;
  }

  function fitToViewport(wrapEl, tables) {
    if (!wrapEl || !tables.length) return;
    const rect = wrapEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const t of tables) {
      const p = positions[t.id];
      if (!p) continue;
      const h = nodeHeight(t);
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x + NODE_W);
      maxY = Math.max(maxY, p.y + h);
    }
    if (!Number.isFinite(minX)) return;
    const pad = 48;
    const bw = Math.max(200, maxX - minX + pad * 2);
    const bh = Math.max(200, maxY - minY + pad * 2);
    const s = Math.max(0.28, Math.min(1.05, Math.min(rect.width / bw, rect.height / bh)));
    cam = {
      scale: s,
      x: (rect.width - (maxX - minX) * s) / 2 - minX * s,
      y: Math.max(24, (rect.height - (maxY - minY) * s) / 2 - minY * s),
    };
  }

  function focusTable(tid) {
    selectedId = tid;
    const wrap = root.querySelector('#dbfCanvasWrap');
    const p = positions[tid];
    if (wrap && p) {
      const rect = wrap.getBoundingClientRect();
      cam.scale = Math.max(cam.scale, 0.9);
      cam.x = rect.width / 2 - (p.x + NODE_W / 2) * cam.scale;
      cam.y = rect.height / 2 - (p.y + 50) * cam.scale;
    }
    draw();
  }

  function openSqlImportModal() {
    const sampleSql = `CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  full_name VARCHAR(120) NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  total_amount DECIMAL(12,2) NOT NULL,
  status VARCHAR(32) DEFAULT 'pending',
  created_at TIMESTAMP
);

CREATE TABLE products (
  id INTEGER PRIMARY KEY,
  sku VARCHAR(64) UNIQUE,
  title VARCHAR(200) NOT NULL,
  price DECIMAL(12,2) NOT NULL
);

CREATE TABLE order_items (
  order_id INTEGER REFERENCES orders(id),
  product_id INTEGER REFERENCES products(id),
  qty INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (order_id, product_id)
);

CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY,
  event_type VARCHAR(64),
  payload TEXT,
  created_at TIMESTAMP
);`;

    openModal({
      title: 'Phân tích & vẽ sơ đồ từ mã SQL DDL (PostgreSQL / MySQL / SQLite)',
      bodyHtml: `
        <div class="hb-field">
          <label>Tên sơ đồ</label>
          <input class="hb-input" id="dbfSqlName" value="My Database" placeholder="VD: E-Commerce DB">
        </div>
        <div class="hb-field">
          <label>Dán câu lệnh CREATE TABLE ... (hỗ trợ cả REFERENCES tường minh và suy luận *_id tự động)</label>
          <textarea class="hb-textarea" id="dbfSqlInput" rows="13" style="font-family:var(--font-mono);font-size:12px" placeholder="CREATE TABLE ...">${esc(sampleSql)}</textarea>
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="dbfParseBtn">${icon('sparkles', 14)}<span>Vẽ Database Flow ngay</span></button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#dbfParseBtn').onclick = async () => {
          const sql = body.querySelector('#dbfSqlInput').value;
          const name = body.querySelector('#dbfSqlName').value.trim() || 'Custom SQL';
          try {
            const res = await api.dbFlowParseSql(sql, name);
            data = res;
            _DBF_CACHE = res;
            customLabel = name;
            selectedId = '';
            const m = filteredModel();
            computeAutoLayout(m.tables, m.edges);
            close();
            draw(true);
            toast(`Đã vẽ sơ đồ ${res.stats?.total_tables || 0} bảng & ${res.stats?.total_edges || 0} quan hệ!`, 'success');
          } catch (e) {
            toast(`Lỗi phân tích SQL: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  async function loadSystemSchema(targetDb = dbFilter) {
    loading = true;
    draw();
    try {
      const res = await api.dbFlowSchema(targetDb);
      data = res;
      _DBF_CACHE = res;
      customLabel = '';
      selectedId = '';
      const m = filteredModel();
      computeAutoLayout(m.tables, m.edges);
    } catch (e) {
      toast(`Lỗi tải Database Flow: ${e.message}`, 'error');
    } finally {
      loading = false;
      draw(true);
    }
  }

  function renderSvgEdges(tables, edges, activeId) {
    const tMap = Object.fromEntries(tables.map((t) => [t.id, t]));
    const relatedIds = new Set();
    if (activeId) {
      relatedIds.add(activeId);
      edges.forEach((e) => {
        if (e.from === activeId) relatedIds.add(e.to);
        if (e.to === activeId) relatedIds.add(e.from);
      });
    }

    const parts = [];
    for (const e of edges) {
      const p1 = positions[e.from];
      const p2 = positions[e.to];
      const t1 = tMap[e.from];
      const t2 = tMap[e.to];
      if (!p1 || !p2 || !t1 || !t2) continue;
      const h1 = nodeHeight(t1);
      const h2 = nodeHeight(t2);

      // Chọn mép nối trái/phải tối ưu theo vị trí tương đối giữa 2 bảng
      const c1x = p1.x + NODE_W / 2;
      const c1y = p1.y + h1 / 2;
      const c2x = p2.x + NODE_W / 2;
      const c2y = p2.y + h2 / 2;

      let x1, y1, x2, y2;
      if (Math.abs(c2x - c1x) > 80) {
        x1 = c2x >= c1x ? p1.x + NODE_W : p1.x;
        y1 = c1y;
        x2 = c2x >= c1x ? p2.x : p2.x + NODE_W;
        y2 = c2y;
      } else {
        x1 = c1x;
        y1 = c2y >= c1y ? p1.y + h1 : p1.y;
        x2 = c2x;
        y2 = c2y >= c1y ? p2.y : p2.y + h2;
      }

      const dx = Math.max(45, Math.abs(x2 - x1) * 0.45);
      const cx1 = x1 + (c2x >= c1x ? dx : -dx);
      const cx2 = x2 + (c2x >= c1x ? -dx : dx);
      const dPath = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;

      const mx = (x1 + x2) / 2;
      const my = (y1 + y2) / 2 - 6;

      const isHi = activeId && (e.from === activeId || e.to === activeId);
      const isDim = activeId && !isHi;
      const cls = [
        'dbf-edge-path',
        e.explicit ? 'explicit' : '',
        e.cardinality === 'N:M' ? 'nm' : '',
        isHi ? 'hi' : '',
        isDim ? 'dim' : '',
      ].filter(Boolean).join(' ');

      const lblCls = ['dbf-edge-lbl', isHi ? 'hi' : '', isDim ? 'dim' : ''].filter(Boolean).join(' ');

      parts.push(`
        <path class="${cls}" d="${dPath}" marker-end="url(#${isHi ? 'dbfArrowHi' : 'dbfArrow'})"></path>
        <g class="${lblCls}">
          <rect x="${mx - 20}" y="${my - 11}" width="40" height="16" rx="4" fill="var(--bg)" stroke="var(--border)" stroke-width="0.8"></rect>
          <text x="${mx}" y="${my + 1}" text-anchor="middle">${esc(e.cardinality)}</text>
        </g>
      `);
    }

    return `
      <defs>
        <marker id="dbfArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="rgba(99, 102, 241, 0.85)"></path>
        </marker>
        <marker id="dbfArrowHi" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1 L 10 5 L 0 9 z" fill="#f59e0b"></path>
        </marker>
      </defs>
      ${parts.join('')}
    `;
  }

  function renderDetailDrawer(table, allEdges, allTables) {
    if (!table) return '';
    const tMap = Object.fromEntries(allTables.map((x) => [x.id, x]));
    const outEdges = allEdges.filter((e) => e.from === table.id);
    const inEdges = allEdges.filter((e) => e.to === table.id);

    const impBadge =
      table.importance === 'core'
        ? `<span class="hb-pill amber">★ Bảng quan trọng (Core Hub)</span>`
        : table.connected
        ? `<span class="hb-pill blue">🔗 Bảng đang nối</span>`
        : `<span class="hb-pill">○ Bảng nằm riêng (Độc lập)</span>`;

    return `
      <aside class="dbf-drawer" id="dbfDrawer">
        <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:10px">
          <div>
            <div style="font-family:var(--font-mono);font-size:16px;font-weight:700">${esc(table.name)}</div>
            <div style="font-size:11.5px;color:var(--text-dim);margin-top:2px">DB: ${esc(table.db_label || table.db)}${table.row_count !== null && table.row_count !== undefined ? ` · ${table.row_count.toLocaleString('vi-VN')} dòng` : ''}</div>
          </div>
          <button type="button" class="hb-icon-btn" id="dbfCloseDrawer" title="Đóng">${icon('x', 15)}</button>
        </div>

        <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px">
          ${impBadge}
          <span class="hb-pill">${(table.columns || []).length} cột</span>
          <span class="hb-pill">${outEdges.length + inEdges.length} quan hệ</span>
        </div>
        <div style="font-size:12px;color:var(--text-secondary);margin-bottom:14px">${esc(table.importance_reason || '')}</div>

        <!-- Danh sách cột & kiểu dữ liệu đầy đủ -->
        <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.4px">Cột &amp; Kiểu dữ liệu đầy đủ (${(table.columns || []).length})</div>
        <div class="hb-table-wrap" style="margin-bottom:16px">
          <table class="hb-table" style="font-size:11.5px">
            <thead><tr><th>Tên cột</th><th>Kiểu dữ liệu</th><th>Ràng buộc</th></tr></thead>
            <tbody>
              ${(table.columns || [])
                .map(
                  (c) => `
                  <tr>
                    <td style="font-family:var(--font-mono);font-weight:600">
                      ${c.pk ? `<span class="dbf-kbadge pk">PK</span> ` : ''}
                      ${c.fk ? `<span class="dbf-kbadge fk">FK</span> ` : ''}
                      ${esc(c.name)}
                    </td>
                    <td style="font-family:var(--font-mono);color:var(--accent)">${esc(c.type || 'TEXT')}</td>
                    <td style="font-size:10.5px;color:var(--text-muted)">
                      ${[
                        c.not_null ? 'NOT NULL' : 'NULL',
                        c.unique && !c.pk ? 'UNIQUE' : '',
                        c.default ? `DEF ${c.default}` : '',
                        c.fk_target ? `→ ${c.fk_target}` : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </td>
                  </tr>`
                )
                .join('')}
            </tbody>
          </table>
        </div>

        <!-- Quan hệ vào / ra -->
        <div style="font-size:12px;font-weight:600;margin-bottom:6px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.4px">Quan hệ với các bảng khác</div>
        ${
          !outEdges.length && !inEdges.length
            ? `<div class="hb-card" style="padding:12px;font-size:12px;color:var(--text-muted)">Bảng này đang <b>nằm riêng</b>, chưa có khoá ngoại liên kết với bảng nào khác.</div>`
            : `<div style="display:flex;flex-direction:column;gap:8px">
                ${outEdges
                  .map((e) => {
                    const tgt = tMap[e.to];
                    return `
                      <button type="button" class="hb-card" data-dbf-jump="${esc(e.to)}" style="text-align:left;padding:9px 11px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px">
                        <div>
                          <div style="font-size:12px;font-weight:600">→ Nối tới <span style="font-family:var(--font-mono);color:var(--accent)">${esc(tgt ? tgt.name : e.to_table)}</span></div>
                          <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-dim)">${esc(e.from_column)} → ${esc(e.to_column)}</div>
                        </div>
                        <span class="hb-pill blue">${esc(e.cardinality)}</span>
                      </button>`;
                  })
                  .join('')}
                ${inEdges
                  .map((e) => {
                    const src = tMap[e.from];
                    return `
                      <button type="button" class="hb-card" data-dbf-jump="${esc(e.from)}" style="text-align:left;padding:9px 11px;cursor:pointer;display:flex;justify-content:space-between;align-items:center;gap:8px">
                        <div>
                          <div style="font-size:12px;font-weight:600">← Được nối từ <span style="font-family:var(--font-mono);color:var(--green)">${esc(src ? src.name : e.from_table)}</span></div>
                          <div style="font-family:var(--font-mono);font-size:11px;color:var(--text-dim)">${esc(e.from_column)} → ${esc(e.to_column)}</div>
                        </div>
                        <span class="hb-pill green">${esc(e.cardinality)}</span>
                      </button>`;
                  })
                  .join('')}
              </div>`
        }
      </aside>
    `;
  }

  function draw(autoFit = false) {
    const stats = data?.stats || { total_tables: 0, core_tables: 0, connected_tables: 0, isolated_tables: 0, total_edges: 0 };
    const dbs = data?.databases || [];
    const { tables, edges } = filteredModel();
    const activeId = hoveredId || selectedId;
    const relatedIds = new Set();
    if (activeId) {
      relatedIds.add(activeId);
      edges.forEach((e) => {
        if (e.from === activeId) relatedIds.add(e.to);
        if (e.to === activeId) relatedIds.add(e.from);
      });
    }
    const selTable = (data?.tables || []).find((t) => t.id === selectedId) || null;

    // Bảo đảm mọi bảng đang hiển thị đều có toạ độ
    if (tables.some((t) => !positions[t.id])) {
      computeAutoLayout(tables, edges);
    }

    root.innerHTML = `
      <div class="dbf-shell">
        <!-- Toolbar -->
        <div class="dbf-toolbar">
          <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap">
            <span class="hb-avatar blue" style="width:30px;height:30px">${icon('database', 15)}</span>
            <div>
              <div style="font-weight:700;font-size:14.5px;display:flex;align-items:center;gap:8px">
                <span>Database Flow · Sơ đồ Quan hệ Bảng</span>
                ${customLabel ? `<span class="hb-pill purple">SQL: ${esc(customLabel)}</span>` : ''}
              </div>
              <div style="font-size:11.5px;color:var(--text-dim)">
                ${stats.total_tables} bảng · <b style="color:#f59e0b">★ ${stats.core_tables} quan trọng</b> · <b style="color:#38bdf8">${stats.connected_tables} đang nối</b> · ${stats.isolated_tables} nằm riêng · ${stats.total_edges} quan hệ
              </div>
            </div>
          </div>

          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <!-- Toggle Bình thường (chỉ tên bảng) vs Hiển thị chi tiết (hiện cột & kiểu luôn) -->
            <div class="hb-seg" id="dbfModeSeg" title="Chuyển chế độ hiển thị bảng trên sơ đồ">
              <button type="button" class="hb-seg-btn ${detailMode === 'compact' ? 'active' : ''}" data-dm="compact">Bình thường (chỉ tên bảng)</button>
              <button type="button" class="hb-seg-btn ${detailMode === 'detailed' ? 'active' : ''}" data-dm="detailed">Hiển thị chi tiết (kèm cột)</button>
            </div>

            <select class="hb-select" id="dbfDbSel" style="height:31px;font-size:12px;max-width:210px">
              <option value="all" ${dbFilter === 'all' && !customLabel ? 'selected' : ''}>Tất cả DB (${dbs.length})</option>
              ${dbs.map((d) => `<option value="${esc(d.id)}" ${dbFilter === d.id && !customLabel ? 'selected' : ''}>${esc(d.label)} (${d.table_count})</option>`).join('')}
            </select>

            <select class="hb-select" id="dbfStatusSel" style="height:31px;font-size:12px;width:155px">
              <option value="all" ${statusFilter === 'all' ? 'selected' : ''}>Tất cả bảng</option>
              <option value="core" ${statusFilter === 'core' ? 'selected' : ''}>★ Chỉ bảng quan trọng</option>
              <option value="connected" ${statusFilter === 'connected' ? 'selected' : ''}>🔗 Chỉ bảng đang nối</option>
              <option value="isolated" ${statusFilter === 'isolated' ? 'selected' : ''}>○ Chỉ bảng nằm riêng</option>
            </select>

            <input class="hb-input" id="dbfSearchInp" value="${esc(searchQ)}" placeholder="Tìm bảng / tên cột..." style="height:31px;width:165px;font-size:12px">

            <button type="button" class="hb-btn sm primary" id="dbfSqlBtn">${icon('plus', 13)}<span>Dán SQL DDL</span></button>
            <button type="button" class="hb-btn sm" id="dbfReloadBtn">${icon('refresh', 13)}</button>
          </div>
        </div>

        <!-- Main Canvas + Detail Drawer -->
        <div class="dbf-main">
          <div class="dbf-canvas-wrap" id="dbfCanvasWrap">
            ${
              loading && !tables.length
                ? `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted);font-size:13px">Đang quét cấu trúc cơ sở dữ liệu...</div>`
                : !tables.length
                ? `<div style="display:flex;align-items:center;justify-content:center;height:100%;color:var(--text-muted);font-size:13px">Không tìm thấy bảng nào khớp bộ lọc.</div>`
                : `<div class="dbf-world" id="dbfWorld" style="transform:translate(${cam.x}px,${cam.y}px) scale(${cam.scale})">
                    <svg class="dbf-edges-svg" id="dbfEdgesSvg" width="4000" height="4000">
                      ${renderSvgEdges(tables, edges, activeId)}
                    </svg>

                    ${
                      zoneRect
                        ? `<div class="dbf-zone-box" style="left:${zoneRect.x}px;top:${zoneRect.y}px;width:${zoneRect.w}px;height:${zoneRect.h}px">
                            <span class="dbf-zone-title">○ Bảng nằm riêng / Độc lập (${zoneRect.count})</span>
                          </div>`
                        : ''
                    }

                    ${tables
                      .map((t) => {
                        const p = positions[t.id] || { x: 40, y: 40 };
                        const isSel = t.id === selectedId;
                        const isHi = activeId && relatedIds.has(t.id);
                        const isDim = activeId && !isHi;
                        const cls = [
                          'dbf-node',
                          t.importance,
                          detailMode === 'detailed' ? 'detailed' : 'compact',
                          isSel ? 'selected' : '',
                          isHi ? 'hi' : '',
                          isDim ? 'dim' : '',
                        ]
                          .filter(Boolean)
                          .join(' ');

                        return `
                          <div class="${cls}" data-dbf-node="${esc(t.id)}" style="left:${p.x}px;top:${p.y}px;width:${NODE_W}px">
                            <div class="dbf-node-head">
                              <span class="dbf-node-name" title="${esc(t.name)}">${t.importance === 'core' ? '★ ' : ''}${esc(t.name)}</span>
                              <span style="font-size:10px;color:var(--text-dim);white-space:nowrap">${(t.columns || []).length} cột</span>
                            </div>
                            ${
                              detailMode === 'compact'
                                ? `<div class="dbf-node-sub">
                                    <span>${esc(t.db_label || t.db)}</span>
                                    <span>${t.connected ? `🔗 ${t.degree} nối` : '○ Nằm riêng'}</span>
                                  </div>`
                                : `<div class="dbf-node-cols">
                                    ${(t.columns || [])
                                      .map(
                                        (c) => `
                                        <div class="dbf-col-row">
                                          <span class="dbf-col-left">
                                            ${c.pk ? `<span class="dbf-kbadge pk">PK</span>` : c.fk ? `<span class="dbf-kbadge fk">FK</span>` : `<span style="width:8px;display:inline-block"></span>`}
                                            <span class="dbf-col-name" title="${esc(c.name)}">${esc(c.name)}</span>
                                          </span>
                                          <span class="dbf-col-type">${esc(c.type || 'TEXT')}</span>
                                        </div>`
                                      )
                                      .join('')}
                                  </div>`
                            }
                          </div>
                        `;
                      })
                      .join('')}
                  </div>`
            }

            <!-- Floating Zoom / Layout Controls -->
            <div class="dbf-float-ctrl">
              <button type="button" class="hb-btn sm" id="dbfZoomOut" title="Thu nhỏ">−</button>
              <button type="button" class="hb-btn sm" id="dbfZoomFit" title="Vừa màn hình">Fit (${Math.round(cam.scale * 100)}%)</button>
              <button type="button" class="hb-btn sm" id="dbfZoomIn" title="Phóng to">+</button>
              <button type="button" class="hb-btn sm" id="dbfAutoLayout" title="Sắp xếp lại sơ đồ">Sắp xếp</button>
            </div>

            <!-- Legend -->
            <div class="dbf-legend">
              <span><b style="color:#f59e0b">★</b> Bảng quan trọng</span>
              <span><b style="color:#38bdf8">━━▶</b> Đang nối (1:N / 1:1)</span>
              <span><b style="color:#c084fc">╌╌▶</b> Nối N:M</span>
              <span><b style="color:var(--text-dim)">┄┄</b> Bảng nằm riêng</span>
              <span style="color:var(--text-dim)">· Bấm bảng để xem cột &amp; kiểu dữ liệu</span>
            </div>
          </div>

          ${renderDetailDrawer(selTable, data?.edges || [], data?.tables || [])}
        </div>
      </div>
    `;

    // ── Bind Toolbar Events ──
    root.querySelectorAll('#dbfModeSeg .hb-seg-btn').forEach((b) => {
      b.onclick = () => {
        if (detailMode === b.dataset.dm) return;
        detailMode = b.dataset.dm;
        const m = filteredModel();
        computeAutoLayout(m.tables, m.edges);
        draw(true);
      };
    });

    root.querySelector('#dbfDbSel').onchange = (e) => {
      dbFilter = e.target.value;
      loadSystemSchema(dbFilter);
    };
    root.querySelector('#dbfStatusSel').onchange = (e) => {
      statusFilter = e.target.value;
      const m = filteredModel();
      computeAutoLayout(m.tables, m.edges);
      draw(true);
    };
    root.querySelector('#dbfSearchInp').oninput = (e) => {
      searchQ = e.target.value;
      draw();
    };
    root.querySelector('#dbfSqlBtn').onclick = openSqlImportModal;
    root.querySelector('#dbfReloadBtn').onclick = () => loadSystemSchema(dbFilter);

    const wrap = root.querySelector('#dbfCanvasWrap');
    const world = root.querySelector('#dbfWorld');
    const svgEl = root.querySelector('#dbfEdgesSvg');

    const applyCam = () => {
      if (world) world.style.transform = `translate(${cam.x}px,${cam.y}px) scale(${cam.scale})`;
      const fitBtn = root.querySelector('#dbfZoomFit');
      if (fitBtn) fitBtn.textContent = `Fit (${Math.round(cam.scale * 100)}%)`;
    };

    if (autoFit && wrap && tables.length) {
      requestAnimationFrame(() => {
        fitToViewport(wrap, tables);
        applyCam();
      });
    }

    root.querySelector('#dbfZoomIn').onclick = () => { cam.scale = Math.min(2.0, cam.scale * 1.18); applyCam(); };
    root.querySelector('#dbfZoomOut').onclick = () => { cam.scale = Math.max(0.22, cam.scale / 1.18); applyCam(); };
    root.querySelector('#dbfZoomFit').onclick = () => { fitToViewport(wrap, tables); applyCam(); };
    root.querySelector('#dbfAutoLayout').onclick = () => { computeAutoLayout(tables, edges); draw(true); };

    // ── Canvas Pan & Wheel Zoom ──
    if (wrap) {
      wrap.onwheel = (e) => {
        e.preventDefault();
        const rect = wrap.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const factor = e.deltaY < 0 ? 1.1 : 0.9;
        const nextScale = Math.max(0.22, Math.min(2.0, cam.scale * factor));
        cam.x = mx - ((mx - cam.x) / cam.scale) * nextScale;
        cam.y = my - ((my - cam.y) / cam.scale) * nextScale;
        cam.scale = nextScale;
        applyCam();
      };

      wrap.onpointerdown = (e) => {
        if (e.target.closest('.dbf-node') || e.target.closest('.dbf-float-ctrl') || e.target.closest('.dbf-legend')) return;
        const sx = e.clientX, sy = e.clientY;
        const ox = cam.x, oy = cam.y;
        let moved = false;
        wrap.classList.add('panning');
        const onMove = (ev) => {
          if (Math.abs(ev.clientX - sx) > 3 || Math.abs(ev.clientY - sy) > 3) moved = true;
          cam.x = ox + (ev.clientX - sx);
          cam.y = oy + (ev.clientY - sy);
          applyCam();
        };
        const onUp = () => {
          wrap.classList.remove('panning');
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          if (!moved && selectedId) {
            selectedId = '';
            draw();
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };
    }

    // ── Drag individual Table Nodes + Click to Inspect + Hover Highlight ──
    root.querySelectorAll('[data-dbf-node]').forEach((nodeEl) => {
      const tid = nodeEl.dataset.dbfNode;

      nodeEl.onpointerenter = () => {
        if (hoveredId !== tid) {
          hoveredId = tid;
          if (svgEl) svgEl.innerHTML = renderSvgEdges(tables, edges, hoveredId || selectedId);
        }
      };
      nodeEl.onpointerleave = () => {
        if (hoveredId === tid) {
          hoveredId = '';
          if (svgEl) svgEl.innerHTML = renderSvgEdges(tables, edges, selectedId);
        }
      };

      nodeEl.onpointerdown = (e) => {
        e.stopPropagation();
        const sx = e.clientX, sy = e.clientY;
        const orig = { ...(positions[tid] || { x: 40, y: 40 }) };
        let dragged = false;

        const onMove = (ev) => {
          const dx = (ev.clientX - sx) / cam.scale;
          const dy = (ev.clientY - sy) / cam.scale;
          if (Math.abs(dx) > 4 || Math.abs(dy) > 4) dragged = true;
          if (!dragged) return;
          positions[tid] = { x: Math.round(orig.x + dx), y: Math.round(orig.y + dy) };
          nodeEl.style.left = `${positions[tid].x}px`;
          nodeEl.style.top = `${positions[tid].y}px`;
          if (svgEl) svgEl.innerHTML = renderSvgEdges(tables, edges, tid);
        };
        const onUp = () => {
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          if (!dragged) {
            selectedId = selectedId === tid ? '' : tid;
            draw();
          }
        };
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
      };
    });

    // ── Drawer events ──
    const closeDr = root.querySelector('#dbfCloseDrawer');
    if (closeDr) {
      closeDr.onclick = () => {
        selectedId = '';
        draw();
      };
    }
    root.querySelectorAll('[data-dbf-jump]').forEach((btn) => {
      btn.onclick = () => focusTable(btn.dataset.dbfJump);
    });
  }

  if (data) {
    const m = filteredModel();
    computeAutoLayout(m.tables, m.edges);
    draw(true);
  } else {
    loadSystemSchema('all');
  }
}
