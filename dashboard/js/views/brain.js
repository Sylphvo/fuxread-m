// Harbor Second Brain — Obsidian Markdown Vault Tree + Cosmic Galaxy Knowledge Graph ([[wikilink]]) + Self-Learning Git Commits
import { api } from '../api.js?v=14';
import { icon } from '../icons.js?v=8';
import { store, esc, toast, openModal } from '../store.js';
import { renderDbFlow } from './db_flow.js?v=1';

const CLUSTER_PALETTE = [
  '#f59e0b', // amber
  '#34d399', // emerald
  '#f87171', // coral
  '#60a5fa', // sky
  '#a78bfa', // violet
  '#38bdf8', // cyan
  '#ec4899', // pink
  '#fb923c', // orange
];

function resolveBrainKey() {
  const cur = String(store.activeBrain || '').trim();
  const match = (store.brains || []).find((b) => {
    if (typeof b === 'string') return b === cur;
    return b && (b.name === cur || b.key === cur || b.id === cur);
  });
  if (match && typeof match === 'object') {
    return match.key || match.id || 'brain';
  }
  if (!cur || cur.toLowerCase() === 'default' || cur.toLowerCase() === 'brain default') {
    return 'brain';
  }
  return cur;
}

function formatClusterName(folder, brainLabel) {
  const f = String(folder || '').trim();
  if (!f || f.toLowerCase() === 'root') {
    return (brainLabel || 'BRAIN DEFAULT').toUpperCase();
  }
  return f.replace(/^\d+\s*[-_.]\s*/, '').toUpperCase();
}

// Module-level cache để chuyển qua lại tab Second Brain hiển thị tức thì (0ms, không bị màn hình trắng)
const _BRAIN_CACHE = {
  brainKey: null,
  rootPath: '',
  rootItems: [],
  graphData: { nodes: [], edges: [] },
};

export async function renderBrain(root) {
  const brainKey = resolveBrainKey();
  const brainLabel = String(store.activeBrain || 'Brain Default');

  const sameBrain = _BRAIN_CACHE.brainKey === brainKey && (_BRAIN_CACHE.rootItems.length || _BRAIN_CACHE.graphData.nodes.length);
  let mode = 'graph'; // 'graph' | 'editor' | 'learn'
  let rootPath = sameBrain ? _BRAIN_CACHE.rootPath : '';
  let rootItems = sameBrain ? _BRAIN_CACHE.rootItems : [];
  const dirChildren = new Map(); // fullRelPath -> items[]
  const expandedDirs = new Set(); // fullRelPath

  let searchQuery = '';
  let searchMode = 'name'; // 'name' | 'content'
  let searchResults = null; // null = tree mode, array = search mode
  let searchTimer = null;

  let activeFile = null; // full path for /files/read
  let activeFileName = '';
  let activeContent = '';
  let dirty = false;

  let graphData = sameBrain ? _BRAIN_CACHE.graphData : { nodes: [], edges: [] };
  let showNodeLabels = false; // Eye button toggle (cluster view vs all node names)
  let timelapseOn = false;
  let timelapseProgress = 1; // 0..1

  // Cancel any previous animation loop cleanly when re-rendering or navigating away
  if (window.__fuxBrainStopRaf) {
    window.__fuxBrainStopRaf();
    window.__fuxBrainStopRaf = null;
  }

  const loadDir = async (dirPath = null) => {
    const res = await api.filesList(dirPath, brainKey);
    const items = Array.isArray(res) ? res : res?.items || res?.files || [];
    const base = typeof res?.path === 'string' ? res.path : dirPath || '';
    if (dirPath === null) {
      rootPath = base || res?.home || '';
      rootItems = items;
    } else {
      dirChildren.set(dirPath, items);
    }
    return { base, items };
  };

  const loadGraph = async () => {
    const gr = await api.graph('all');
    if (gr) {
      graphData = {
        nodes: gr.nodes || [],
        edges: gr.edges || gr.links || [],
      };
    }
  };

  const loadAll = async () => {
    await Promise.allSettled([loadDir(null), loadGraph()]);
    _BRAIN_CACHE.brainKey = brainKey;
    _BRAIN_CACHE.rootPath = rootPath;
    _BRAIN_CACHE.rootItems = rootItems;
    _BRAIN_CACHE.graphData = graphData;
  };

  if (!sameBrain) {
    await loadAll();
  }

  const joinPath = (base, name) => {
    if (!base) return name;
    return `${base.replace(/\/+$/, '')}/${name}`;
  };

  const openFile = async (fullPath, displayName = '') => {
    activeFile = fullPath;
    activeFileName = displayName || fullPath.split('/').pop() || fullPath;
    mode = 'editor';
    dirty = false;
    try {
      const data = await api.fileRead(fullPath, brainKey);
      activeContent = typeof data === 'string' ? data : data?.content ?? '';
    } catch (e) {
      activeContent = `# ${activeFileName}\n\n(Không thể đọc file: ${e.message})`;
      toast(`Không đọc được file: ${e.message}`, 'error');
    }
    render();
  };

  const saveActiveFile = async () => {
    if (!activeFile) return;
    const editorEl = root.querySelector('#mdEditor');
    const content = editorEl ? editorEl.value : activeContent;
    // `/files/write` expects path relative to brain root!
    let relPath = activeFile;
    if (rootPath && relPath.startsWith(rootPath + '/')) {
      relPath = relPath.slice(rootPath.length + 1);
    }
    try {
      await api.fileWrite(relPath, content, brainKey);
      activeContent = content;
      dirty = false;
      toast(`Đã lưu ${activeFileName}`, 'success');
      await loadGraph();
      const saveBtn = root.querySelector('#mdSaveBtn');
      if (saveBtn) saveBtn.textContent = 'Đã lưu';
    } catch (e) {
      toast(`Lỗi lưu file: ${e.message}`, 'error');
    }
  };

  const openNewNoteModal = () => {
    openModal({
      title: 'Tạo Note Markdown mới',
      bodyHtml: `
        <div class="hb-field">
          <label>Đường dẫn file trong Vault (tự thêm .md nếu thiếu)</label>
          <input class="hb-input" id="nnPath" placeholder="Ví dụ: wiki/Ghi-chu-moi.md" autofocus>
        </div>
        <div class="hb-field">
          <label>Nội dung ban đầu</label>
          <textarea class="hb-textarea" id="nnBody" rows="5" placeholder="# Tiêu đề\n\nLiên kết tới [[MEMORY]]..."></textarea>
        </div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="nnCreate">Tạo note</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#nnCreate').onclick = async () => {
          let p = body.querySelector('#nnPath').value.trim().replace(/^\/+/, '');
          if (!p) return toast('Nhập tên file note.', 'error');
          if (!p.includes('.')) p += '.md';
          const content = body.querySelector('#nnBody').value || `# ${p.split('/').pop().replace(/\.md$/i, '')}\n`;
          try {
            await api.fileWrite(p, content, brainKey);
            toast(`Đã tạo ${p}`, 'success');
            close();
            await loadAll();
            await openFile(joinPath(rootPath, p), p.split('/').pop());
          } catch (e) {
            toast(`Lỗi tạo note: ${e.message}`, 'error');
          }
        };
      },
    });
  };

  const openNewFolderModal = () => {
    openModal({
      title: 'Tạo thư mục mới trong Vault',
      bodyHtml: `
        <div class="hb-field">
          <label>Tên thư mục</label>
          <input class="hb-input" id="nfName" placeholder="Ví dụ: 05 - Projects" autofocus>
        </div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="nfCreate">Tạo thư mục</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#nfCreate').onclick = async () => {
          const name = body.querySelector('#nfName').value.trim();
          if (!name) return toast('Nhập tên thư mục.', 'error');
          try {
            await api.fileMkdir('', name, brainKey);
            toast(`Đã tạo thư mục "${name}"`, 'success');
            close();
            await loadDir(null);
            render();
          } catch (e) {
            toast(`Lỗi tạo thư mục: ${e.message}`, 'error');
          }
        };
      },
    });
  };

  // ═══════════════════ COSMIC GALAXY KNOWLEDGE GRAPH ═══════════════════

  const mountCosmicGraph = (wrapEl) => {
    const canvas = wrapEl.querySelector('#brainGraphCanvas');
    const tooltip = wrapEl.querySelector('#graphTooltip');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    let rafId = 0;
    let panX = 0;
    let panY = 0;
    let zoom = 1;
    let dragging = false;
    let dragMoved = false;
    let lastX = 0;
    let lastY = 0;
    let hoveredNode = null;

    const rawNodes = (graphData.nodes || []).slice(0, 320);
    const totalNotes = rawNodes.length || 1;

    // Group nodes by folder cluster
    const clusterMap = new Map();
    rawNodes.forEach((n) => {
      const key = formatClusterName(n.folder, brainLabel);
      if (!clusterMap.has(key)) clusterMap.set(key, []);
      clusterMap.get(key).push(n);
    });

    const clusterEntries = Array.from(clusterMap.entries()).sort((a, b) => b[1].length - a[1].length);
    const clusters = clusterEntries.map(([name, members], idx) => {
      const angle = -Math.PI * 0.72 + (idx / Math.max(1, clusterEntries.length)) * Math.PI * 2;
      const color = CLUSTER_PALETTE[idx % CLUSTER_PALETTE.length];
      return {
        name,
        count: members.length,
        pct: Math.max(1, Math.round((members.length / totalNotes) * 100)),
        color,
        angle,
        members,
      };
    });

    // Sort timestamps for timelapse
    const sortedTimes = rawNodes.map((n) => Number(n.t || 0)).filter((t) => t > 0).sort((a, b) => a - b);
    const minT = sortedTimes[0] || 0;
    const maxT = sortedTimes[sortedTimes.length - 1] || 1;

    // Build deterministic starfield
    const stars = Array.from({ length: 120 }, (_, i) => {
      const s1 = Math.sin(i * 12.9898) * 43758.5453;
      const s2 = Math.sin(i * 78.233 + 1.5) * 43758.5453;
      const s3 = Math.sin(i * 39.425 + 3.1) * 43758.5453;
      return {
        rx: s1 - Math.floor(s1),
        ry: (s2 - Math.floor(s2)) * 0.86,
        size: 0.6 + (s3 - Math.floor(s3)) * 1.4,
        phase: i * 0.73,
        alpha: 0.16 + (s3 - Math.floor(s3)) * 0.5,
      };
    });

    // Prepare positioned nodes (relative to center, scaled dynamically on resize)
    const simNodes = [];
    const byId = new Map();
    clusters.forEach((cl, cIdx) => {
      const nCount = cl.members.length;
      cl.members.forEach((n, mIdx) => {
        const spread = nCount === 1 ? 0 : ((mIdx / nCount) * Math.PI * 2 + cIdx * 0.9);
        const localR = nCount === 1 ? 0 : 0.055 + (mIdx % 3) * 0.032;
        const baseR = 0.21 + (cIdx % 2) * 0.055;
        const item = {
          ...n,
          cluster: cl,
          color: cl.color,
          baseCos: Math.cos(cl.angle) * baseR + Math.cos(spread) * localR,
          baseSin: Math.sin(cl.angle) * baseR * 0.82 + Math.sin(spread) * localR * 0.82,
          orbitPhase: cIdx * 1.7 + mIdx * 2.1,
          orbitSpeed: 0.35 + ((cIdx + mIdx) % 4) * 0.12,
          radius: Math.min(9.5, 4.8 + Math.sqrt(Number(n.links || 0)) * 1.6),
          normT: maxT > minT && n.t ? (n.t - minT) / (maxT - minT) : simNodes.length / Math.max(1, rawNodes.length),
          sx: 0,
          sy: 0,
        };
        simNodes.push(item);
        byId.set(item.id, item);
      });
    });

    const edges = (graphData.edges || [])
      .map((e) => ({ a: byId.get(e.source || e.from), b: byId.get(e.target || e.to) }))
      .filter((e) => e.a && e.b);

    let width = 800;
    let height = 560;
    let dpr = Math.min(window.devicePixelRatio || 1, 2);

    const resize = () => {
      const rect = wrapEl.getBoundingClientRect();
      width = Math.max(360, rect.width);
      height = Math.max(420, rect.height);
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrapEl);

    const toScreen = (nx, ny) => {
      const cx = width * 0.5 + panX;
      const cy = height * 0.44 + panY;
      const scale = Math.min(width, height) * zoom;
      return [cx + nx * scale, cy + ny * scale];
    };

    const drawPerspectiveGrid = (isLight, t) => {
      const horizonY = height * 0.72;
      const vx = width * 0.5 + panX * 0.25;
      const floorH = height - horizonY;
      if (floorH <= 10) return;

      ctx.save();
      // Subtle horizon glow
      const hGrad = ctx.createRadialGradient(vx, horizonY, 2, vx, horizonY, width * 0.42);
      hGrad.addColorStop(0, isLight ? 'rgba(99,102,241,0.16)' : 'rgba(139,92,246,0.28)');
      hGrad.addColorStop(0.5, isLight ? 'rgba(99,102,241,0.04)' : 'rgba(99,102,241,0.06)');
      hGrad.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = hGrad;
      ctx.fillRect(0, horizonY - 24, width, floorH + 24);

      const lineColor = isLight ? 'rgba(99,102,241,' : 'rgba(139,92,246,';

      // Horizontal depth lines (exponential perspective)
      const rows = 11;
      for (let i = 0; i <= rows; i++) {
        const frac = i / rows;
        const p = Math.pow(frac, 2.25);
        const y = horizonY + p * floorH;
        const alpha = (isLight ? 0.14 : 0.17) * (0.18 + frac * 0.82);
        ctx.strokeStyle = `${lineColor}${alpha.toFixed(3)})`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Radiating perspective spokes from vanishing point
      const spokes = 18;
      for (let i = -spokes; i <= spokes; i++) {
        const spread = (i / spokes) * width * 1.45;
        const alpha = (isLight ? 0.12 : 0.16) * Math.max(0.15, 1 - Math.abs(i) / (spokes + 2));
        const g = ctx.createLinearGradient(vx, horizonY, vx + spread, height);
        g.addColorStop(0, `${lineColor}0.02)`);
        g.addColorStop(0.45, `${lineColor}${alpha.toFixed(3)})`);
        g.addColorStop(1, `${lineColor}${(alpha * 1.1).toFixed(3)})`);
        ctx.strokeStyle = g;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(vx, horizonY);
        ctx.lineTo(vx + spread, height);
        ctx.stroke();
      }

      // Soft pulsing vanishing star
      const pulse = 0.7 + 0.3 * Math.sin(t * 2.2);
      const vg = ctx.createRadialGradient(vx, horizonY, 0, vx, horizonY, 22);
      vg.addColorStop(0, isLight ? `rgba(99,102,241,${0.55 * pulse})` : `rgba(196,181,253,${0.65 * pulse})`);
      vg.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = vg;
      ctx.beginPath();
      ctx.arc(vx, horizonY, 22, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawFrame = (nowMs) => {
      const t = nowMs * 0.001;
      const isLight = store.theme === 'light';

      if (timelapseOn) {
        timelapseProgress = Math.min(1, timelapseProgress + 0.0045);
        if (timelapseProgress >= 1) {
          timelapseOn = false;
          const stEl = wrapEl.querySelector('#graphHudStatus');
          if (stEl) stEl.textContent = 'SẴN SÀNG';
          const clkBtn = wrapEl.querySelector('#graphTimelapseBtn');
          if (clkBtn) clkBtn.classList.remove('active');
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // 1. Central nebula glow
      const ncx = width * 0.5 + panX * 0.4;
      const ncy = height * 0.44 + panY * 0.4;
      const nebR = Math.min(width, height) * (0.36 + 0.02 * Math.sin(t * 0.9));
      const neb = ctx.createRadialGradient(ncx, ncy, 4, ncx, ncy, nebR);
      if (isLight) {
        neb.addColorStop(0, 'rgba(139, 92, 246, 0.14)');
        neb.addColorStop(0.5, 'rgba(99, 132, 255, 0.06)');
        neb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      } else {
        neb.addColorStop(0, 'rgba(109, 68, 224, 0.28)');
        neb.addColorStop(0.42, 'rgba(79, 55, 168, 0.12)');
        neb.addColorStop(1, 'rgba(0, 0, 0, 0)');
      }
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, width, height);

      // 2. Twinkling starfield (dark mode)
      if (!isLight) {
        stars.forEach((s) => {
          const tw = 0.55 + 0.45 * Math.sin(t * 1.4 + s.phase);
          ctx.fillStyle = `rgba(226, 232, 240, ${(s.alpha * tw).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(s.rx * width, s.ry * height, s.size, 0, Math.PI * 2);
          ctx.fill();
        });
      }

      // 3. Perspective grid floor
      drawPerspectiveGrid(isLight, t);

      // 4. Update node screen coords with subtle cosmic float
      const visibleSet = new Set();
      simNodes.forEach((n) => {
        if (timelapseOn && n.normT > timelapseProgress) return;
        visibleSet.add(n);
        const driftX = Math.cos(t * n.orbitSpeed + n.orbitPhase) * 0.008;
        const driftY = Math.sin(t * n.orbitSpeed * 0.9 + n.orbitPhase) * 0.008;
        const [sx, sy] = toScreen(n.baseCos + driftX, n.baseSin + driftY);
        n.sx = sx;
        n.sy = sy;
      });

      // 5. Wikilink edges
      edges.forEach(({ a, b }) => {
        if (!visibleSet.has(a) || !visibleSet.has(b)) return;
        const hot = hoveredNode && (hoveredNode === a || hoveredNode === b);
        ctx.strokeStyle = hot
          ? 'rgba(196, 181, 253, 0.85)'
          : isLight
          ? 'rgba(99, 102, 241, 0.22)'
          : 'rgba(148, 163, 184, 0.2)';
        ctx.lineWidth = hot ? 1.8 : 1;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      });

      // 6. Glowing neon orbs
      simNodes.forEach((n) => {
        if (!visibleSet.has(n)) return;
        const isHov = hoveredNode === n;
        const r = n.radius * (isHov ? 1.35 : 1);
        const haloR = r * (isHov ? 4.8 : 3.4);

        const g = ctx.createRadialGradient(n.sx, n.sy, 0, n.sx, n.sy, haloR);
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.24, n.color);
        g.addColorStop(0.55, `${n.color}55`);
        g.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp hot center
        ctx.fillStyle = isLight ? n.color : '#ffffff';
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, Math.max(2.2, r * 0.42), 0, Math.PI * 2);
        ctx.fill();

        if (showNodeLabels || isHov) {
          ctx.font = `${isHov ? '600' : '500'} 11.5px Inter, "Be Vietnam Pro", sans-serif`;
          ctx.textAlign = 'center';
          ctx.fillStyle = isLight ? '#0f172a' : '#e2e8f0';
          ctx.fillText(String(n.label || n.id).slice(0, 26), n.sx, n.sy + r + 15);
        }
      });

      // 7. Perimeter Cluster Labels (matching Image 1: UPPERCASE NAME + "X note · Y% Vault")
      const labelScaleX = Math.min(width * 0.39, height * 0.56) * zoom;
      const labelScaleY = Math.min(width, height) * 0.36 * zoom;
      const lcx = width * 0.5 + panX;
      const lcy = height * 0.44 + panY;

      clusters.slice(0, 8).forEach((cl) => {
        const lx = lcx + Math.cos(cl.angle) * labelScaleX;
        const ly = lcy + Math.sin(cl.angle) * labelScaleY;
        const clampedX = Math.max(84, Math.min(width - 84, lx));
        const clampedY = Math.max(36, Math.min(height * 0.72 - 22, ly));

        ctx.textAlign = 'center';
        ctx.font = '600 11.5px Inter, "Be Vietnam Pro", sans-serif';
        ctx.fillStyle = isLight ? 'rgba(15, 23, 42, 0.88)' : 'rgba(226, 232, 240, 0.9)';
        ctx.fillText(cl.name.slice(0, 24), clampedX, clampedY);

        ctx.font = '500 10.5px Inter, "Be Vietnam Pro", sans-serif';
        const noteTxt = `${cl.count} note · `;
        const pctTxt = `${cl.pct}% Vault`;
        const w1 = ctx.measureText(noteTxt).width;
        const w2 = ctx.measureText(pctTxt).width;
        const startX = clampedX - (w1 + w2) / 2;

        ctx.textAlign = 'left';
        ctx.fillStyle = isLight ? 'rgba(71, 85, 105, 0.8)' : 'rgba(148, 163, 184, 0.75)';
        ctx.fillText(noteTxt, startX, clampedY + 15);
        ctx.fillStyle = cl.color;
        ctx.fillText(pctTxt, startX + w1, clampedY + 15);
      });

      rafId = requestAnimationFrame(drawFrame);
    };

    const hitTest = (mx, my) => {
      let best = null;
      let bestD = 20;
      for (const n of simNodes) {
        const d = Math.hypot(mx - n.sx, my - n.sy);
        if (d < bestD) {
          bestD = d;
          best = n;
        }
      }
      return best;
    };

    canvas.onpointerdown = (e) => {
      dragging = true;
      dragMoved = false;
      lastX = e.clientX;
      lastY = e.clientY;
    };
    canvas.onpointermove = (e) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.abs(dx) + Math.abs(dy) > 3) dragMoved = true;
        panX += dx;
        panY += dy;
        lastX = e.clientX;
        lastY = e.clientY;
        return;
      }
      hoveredNode = hitTest(mx, my);
      canvas.style.cursor = hoveredNode ? 'pointer' : 'grab';
      if (tooltip) {
        if (hoveredNode) {
          tooltip.hidden = false;
          tooltip.style.left = `${Math.min(width - 240, mx + 14)}px`;
          tooltip.style.top = `${Math.max(10, my - 12)}px`;
          tooltip.innerHTML = `
            <div style="font-weight:600;color:${esc(hoveredNode.color)}">${esc(hoveredNode.label || hoveredNode.id)}</div>
            <div style="font-size:11px;color:#94a3b8;margin-top:2px">${esc(hoveredNode.cluster.name)} · ${hoveredNode.links || 0} liên kết · Bấm để mở</div>
          `;
        } else {
          tooltip.hidden = true;
        }
      }
    };
    const endDrag = () => { dragging = false; };
    canvas.onpointerup = (e) => {
      const wasMoved = dragMoved;
      dragging = false;
      if (!wasMoved) {
        const rect = canvas.getBoundingClientRect();
        const hit = hitTest(e.clientX - rect.left, e.clientY - rect.top);
        if (hit && hit.path) {
          // hit.path dạng "brain/wiki/index.md" → bỏ tiền tố tên thư mục brain đầu tiên rồi ghép rootPath
          const parts = String(hit.path).split('/');
          const relInBrain = parts.length > 1 ? parts.slice(1).join('/') : hit.path;
          openFile(joinPath(rootPath, relInBrain), `${hit.label}.md`);
        }
      }
    };
    canvas.onpointerleave = () => {
      endDrag();
      hoveredNode = null;
      if (tooltip) tooltip.hidden = true;
    };
    canvas.onwheel = (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      zoom = Math.max(0.55, Math.min(2.4, zoom * factor));
    };

    const eyeBtn = wrapEl.querySelector('#graphEyeBtn');
    if (eyeBtn) {
      eyeBtn.onclick = () => {
        showNodeLabels = !showNodeLabels;
        eyeBtn.classList.toggle('active', showNodeLabels);
      };
    }

    const tlBtn = wrapEl.querySelector('#graphTimelapseBtn');
    if (tlBtn) {
      tlBtn.onclick = () => {
        timelapseOn = !timelapseOn;
        timelapseProgress = timelapseOn ? 0 : 1;
        tlBtn.classList.toggle('active', timelapseOn);
        const stEl = wrapEl.querySelector('#graphHudStatus');
        if (stEl) stEl.textContent = timelapseOn ? 'TIMELAPSE...' : 'SẴN SÀNG';
      };
    }

    rafId = requestAnimationFrame(drawFrame);

    window.__fuxBrainStopRaf = () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  };

  // ═══════════════════ VAULT TREE RENDERING ═══════════════════

  const renderTreeRows = (items, basePath, depth = 0) => {
    const pad = 8 + depth * 14;
    return items
      .map((it) => {
        const name = typeof it === 'string' ? it : it.name;
        const isDir = typeof it === 'object' && it.type === 'dir';
        const fullPath = joinPath(basePath, name);
        if (isDir) {
          const open = expandedDirs.has(fullPath);
          const kids = dirChildren.get(fullPath) || [];
          return `
            <button type="button" class="hb-file-row" data-dir="${esc(fullPath)}" style="padding-left:${pad}px">
              <span style="display:inline-flex;opacity:0.65;flex-shrink:0">${icon(open ? 'chevDown' : 'chevRight', 12)}</span>
              <span style="display:inline-flex;color:var(--text-muted);flex-shrink:0">${icon('folder', 14)}</span>
              <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</span>
            </button>
            ${open ? renderTreeRows(kids, fullPath, depth + 1) : ''}
          `;
        }
        return `
          <button type="button" class="hb-file-row ${activeFile === fullPath ? 'active' : ''}" data-fpath="${esc(fullPath)}" data-fname="${esc(name)}" style="padding-left:${pad + 14}px">
            <span style="display:inline-flex;opacity:0.75;flex-shrink:0">${icon('file', 14)}</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(name)}</span>
          </button>
        `;
      })
      .join('');
  };

  const renderSearchRows = () => {
    if (!searchResults || !searchResults.length) {
      return `<div style="padding:18px 10px;text-align:center;font-size:12px;color:var(--text-dim)">Không tìm thấy note nào khớp "${esc(searchQuery)}".</div>`;
    }
    return searchResults
      .map((it) => {
        const p = it.path || it.name || '';
        const label = it.name || p.split('/').pop() || p;
        return `
          <button type="button" class="hb-file-row ${activeFile === p ? 'active' : ''}" data-fpath="${esc(p)}" data-fname="${esc(label)}" title="${esc(p)}">
            <span style="display:inline-flex;opacity:0.75;flex-shrink:0">${icon('file', 14)}</span>
            <span style="overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(label)}</span>
          </button>
        `;
      })
      .join('');
  };

  // ═══════════════════ MAIN RENDER ═══════════════════

  const render = () => {
    if (window.__fuxBrainStopRaf) {
      window.__fuxBrainStopRaf();
      window.__fuxBrainStopRaf = null;
    }

    const activeEl = document.activeElement;
    const keepFilterFocus = activeEl && activeEl.id === 'vaultFilter';
    const selStart = keepFilterFocus ? activeEl.selectionStart : null;

    const agentCount = (store.agents || []).length;
    const skillCount = (store.skills || []).length;
    const wfCount = (store.workflows || []).length;

    root.innerHTML = `
      <div class="hb-brain-layout">
        <aside class="hb-vault-pane">
          <div class="hb-chat-sessions-top">
            <div style="display:flex;align-items:center;justify-content:space-between;gap:6px">
              <span style="font-weight:700;font-size:11.5px;letter-spacing:0.12em;color:var(--text-muted)">VAULT</span>
              <div style="display:flex;gap:4px">
                <button type="button" class="hb-vault-icon-btn" id="vaultNewNoteBtn" title="Tạo note mới">${icon('plus', 13)}</button>
                <button type="button" class="hb-vault-icon-btn" id="vaultNewDirBtn" title="Tạo thư mục mới">${icon('folderPlus', 13)}</button>
                <button type="button" class="hb-vault-icon-btn" id="vaultReloadBtn" title="Làm mới Vault">${icon('refresh', 13)}</button>
                <button type="button" class="hb-vault-icon-btn" id="syncGithubBtn" title="Đồng bộ 2 chiều GitHub">${icon('globe', 13)}</button>
              </div>
            </div>
            <input class="hb-input" id="vaultFilter" value="${esc(searchQuery)}" placeholder="Tìm note...">
            <div class="hb-vault-mode-row">
              <button type="button" class="hb-vault-mode-btn ${searchMode === 'name' ? 'active' : ''}" data-sm="name">Tên</button>
              <button type="button" class="hb-vault-mode-btn ${searchMode === 'content' ? 'active' : ''}" data-sm="content">Nội dung</button>
            </div>
          </div>

          <div class="hb-vault-tree" id="vaultTree">
            ${
              searchResults !== null
                ? renderSearchRows()
                : rootItems.length
                ? renderTreeRows(rootItems, rootPath, 0)
                : `<div style="padding:18px 10px;text-align:center;font-size:12px;color:var(--text-dim)">Vault trống</div>`
            }
          </div>
        </aside>

        <div style="display:flex;flex-direction:column;min-height:0;overflow:hidden">
          <div class="hb-chat-bar">
            <div class="hb-seg" id="brainModeTabs">
              <button type="button" class="hb-seg-btn ${mode === 'graph' ? 'active' : ''}" data-bm="graph">Đồ thị (${graphData.nodes.length})</button>
              <button type="button" class="hb-seg-btn ${mode === 'dbflow' ? 'active' : ''}" data-bm="dbflow">Database Flow</button>
              <button type="button" class="hb-seg-btn ${mode === 'editor' ? 'active' : ''}" data-bm="editor">Markdown Note${activeFileName ? ` · ${esc(activeFileName)}` : ''}</button>
              <button type="button" class="hb-seg-btn ${mode === 'learn' ? 'active' : ''}" data-bm="learn">Tự học &amp; Git Commits</button>
            </div>
            <div style="display:flex;gap:8px;align-items:center">
              <span style="font-size:12px;color:var(--text-dim)">${graphData.nodes.length} note · ${graphData.edges.length} kết nối</span>
              <button type="button" class="hb-btn sm primary" id="runLearnNowBtn">${icon('sparkles', 13)}<span>Tự học ngay</span></button>
            </div>
          </div>
          <div id="brainStage" style="flex:1;overflow-y:auto;display:flex;flex-direction:column;min-height:0"></div>
        </div>
      </div>
    `;

    const stage = root.querySelector('#brainStage');
    if (mode === 'graph') {
      stage.innerHTML = `
        <div class="hb-graph-canvas-wrap" id="graphWrap">
          <canvas id="brainGraphCanvas"></canvas>
          <div class="hb-graph-tooltip" id="graphTooltip" hidden></div>

          <div class="hb-graph-float-tools">
            <button type="button" class="hb-graph-circle-btn ${showNodeLabels ? 'active' : ''}" id="graphEyeBtn" title="Hiện / ẩn tên từng note">
              ${icon('eye', 16)}
            </button>
            <button type="button" class="hb-graph-circle-btn ${timelapseOn ? 'active' : ''}" id="graphTimelapseBtn" title="Phát Timelapse sự phát triển của Vault">
              ${icon('clock', 16)}
            </button>
          </div>

          <div class="hb-graph-hud">
            <div class="hb-graph-hud-status" id="graphHudStatus">${timelapseOn ? 'TIMELAPSE...' : 'SẴN SÀNG'}</div>
            <div class="hb-graph-hud-pill">
              <div class="hb-graph-hud-cell">
                <div class="hb-graph-hud-num">${agentCount}</div>
                <div class="hb-graph-hud-lbl">AGENTS</div>
              </div>
              <div class="hb-graph-hud-cell">
                <div class="hb-graph-hud-num">${skillCount}</div>
                <div class="hb-graph-hud-lbl">SKILLS</div>
              </div>
              <div class="hb-graph-hud-cell">
                <div class="hb-graph-hud-num">${wfCount}</div>
                <div class="hb-graph-hud-lbl">WORKFLOWS</div>
              </div>
            </div>
          </div>
        </div>
      `;
      requestAnimationFrame(() => mountCosmicGraph(stage.querySelector('#graphWrap')));
    } else if (mode === 'dbflow') {
      renderDbFlow(stage);
    } else if (mode === 'editor') {
      stage.innerHTML = `
        <div style="padding:16px 22px;display:flex;flex-direction:column;gap:10px;height:100%">
          <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap">
            <span style="font-family:var(--font-mono);font-size:12.5px;color:var(--text-muted)">${esc(activeFile || 'Chọn một file .md từ cột Vault bên trái')}</span>
            <div style="display:flex;gap:8px;align-items:center">
              <span class="hb-pill green">Obsidian Compatible</span>
              ${activeFile ? `<button type="button" class="hb-btn sm primary" id="mdSaveBtn">${dirty ? 'Lưu (Ctrl+S)*' : 'Lưu (Ctrl+S)'}</button>` : ''}
            </div>
          </div>
          <textarea class="hb-textarea" id="mdEditor" style="flex:1;font-family:var(--font-mono);font-size:13px;line-height:1.6">${esc(activeContent || '# Second Brain Note\n\nViết ghi chú bằng Markdown với liên kết [[wikilink]].')}</textarea>
        </div>
      `;
      const ed = stage.querySelector('#mdEditor');
      const saveBtn = stage.querySelector('#mdSaveBtn');
      if (ed) {
        ed.oninput = () => {
          activeContent = ed.value;
          if (!dirty) {
            dirty = true;
            if (saveBtn) saveBtn.textContent = 'Lưu (Ctrl+S)*';
          }
        };
        ed.onkeydown = (e) => {
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
            e.preventDefault();
            saveActiveFile();
          }
        };
      }
      if (saveBtn) saveBtn.onclick = saveActiveFile;
    } else {
      const commits = store.learnLog.length
        ? store.learnLog
        : [
            { commit: 'a1b2c3d', message: 'learn: cập nhật ngữ cảnh dự án & ưu tiên công việc', time: 'Hôm nay' },
            { commit: '9f8e7d6', message: 'learn: ghi nhớ quy tắc phân quyền MCP Hub', time: 'Hôm qua' },
          ];
      stage.innerHTML = `
        <div style="padding:20px 24px">
          <div class="hb-sec-head">
            <h2 class="hb-sec-title">Lịch sử tự học (Git Commits — hoàn tác 1 chạm)</h2>
          </div>
          <div style="display:flex;flex-direction:column;gap:10px">
            ${commits
              .map(
                (c) => `
                <div class="hb-card" style="display:flex;align-items:center;justify-content:space-between;gap:12px">
                  <div style="display:flex;align-items:center;gap:10px;min-width:0">
                    <span class="hb-avatar sm purple">${icon('gitCommit', 14)}</span>
                    <div style="min-width:0">
                      <div style="font-weight:500;font-size:13px">${esc(c.message || c.summary || 'Learning pass')}</div>
                      <div style="font-size:11.5px;color:var(--text-dim);font-family:var(--font-mono)">${esc(String(c.commit || '').slice(0, 8))} · ${esc(c.time || '')}</div>
                    </div>
                  </div>
                  <button type="button" class="hb-btn sm" data-undo="${esc(c.commit || '')}">Hoàn tác</button>
                </div>
              `
              )
              .join('')}
          </div>
        </div>
      `;
      stage.querySelectorAll('[data-undo]').forEach((b) => {
        b.onclick = async () => {
          try {
            await api.learnUndo(b.dataset.undo);
            toast('Đã hoàn tác commit tự học', 'success');
          } catch (e) {
            toast(`Hoàn tác: ${e.message}`, 'error');
          }
        };
      });
    }

    // Bind Vault controls
    root.querySelector('#vaultNewNoteBtn').onclick = openNewNoteModal;
    root.querySelector('#vaultNewDirBtn').onclick = openNewFolderModal;
    root.querySelector('#vaultReloadBtn').onclick = async () => {
      dirChildren.clear();
      expandedDirs.clear();
      await loadAll();
      toast('Đã làm mới Vault & Đồ thị', 'success');
      render();
    };
    root.querySelector('#syncGithubBtn').onclick = async () => {
      try {
        await api.backupNow();
        toast('Đã kích hoạt đồng bộ 2 chiều với GitHub', 'success');
      } catch (e) {
        toast(`GitHub Sync: ${e.message}`, 'info');
      }
    };

    const runSearch = async () => {
      const q = searchQuery.trim();
      if (!q) {
        searchResults = null;
        render();
        return;
      }
      try {
        const r = await api.fileSearch(q, searchMode, brainKey);
        searchResults = Array.isArray(r) ? r : r?.items || [];
      } catch {
        searchResults = [];
      }
      render();
    };

    const flt = root.querySelector('#vaultFilter');
    if (flt) {
      flt.oninput = (e) => {
        searchQuery = e.target.value;
        clearTimeout(searchTimer);
        searchTimer = setTimeout(runSearch, 220);
      };
      if (keepFilterFocus) {
        flt.focus();
        if (selStart !== null) {
          try { flt.setSelectionRange(selStart, selStart); } catch {}
        }
      }
    }

    root.querySelectorAll('[data-sm]').forEach((b) => {
      b.onclick = () => {
        searchMode = b.dataset.sm;
        if (searchQuery.trim()) runSearch();
        else render();
      };
    });

    root.querySelectorAll('[data-dir]').forEach((btn) => {
      btn.onclick = async () => {
        const dp = btn.dataset.dir;
        if (expandedDirs.has(dp)) {
          expandedDirs.delete(dp);
          render();
          return;
        }
        expandedDirs.add(dp);
        if (!dirChildren.has(dp)) {
          try {
            await loadDir(dp);
          } catch (e) {
            toast(`Không mở được thư mục: ${e.message}`, 'error');
          }
        }
        render();
      };
    });

    root.querySelectorAll('[data-fpath]').forEach((btn) => {
      btn.onclick = () => openFile(btn.dataset.fpath, btn.dataset.fname || '');
    });

    root.querySelectorAll('#brainModeTabs .hb-seg-btn').forEach((b) => {
      b.onclick = () => {
        mode = b.dataset.bm;
        render();
      };
    });

    root.querySelector('#runLearnNowBtn').onclick = async () => {
      try {
        await api.learnRunNow();
        toast('Đã kích hoạt tiến trình tự học từ hội thoại gần nhất', 'success');
      } catch (e) {
        toast(`Self-learning: ${e.message}`, 'info');
      }
    };
  };

  render();

  // Nếu vừa hiển thị từ cache tức thì, âm thầm đồng bộ nền để cập nhật nếu có file mới
  if (sameBrain) {
    const prevNodeCount = graphData.nodes.length;
    const prevItemCount = rootItems.length;
    loadAll().then(() => {
      if (store.route === 'brain' && (graphData.nodes.length !== prevNodeCount || rootItems.length !== prevItemCount)) {
        render();
      }
    });
  }
}
