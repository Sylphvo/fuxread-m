// Harbor View — Shopee (Quản lý Gian hàng Seller Open API v2 & Shopee Affiliate Kiếm tiền)
import { api } from '../api.js?v=5';
import { icon } from '../icons.js?v=6';
import { esc, toast, openModal } from '../store.js';

function fmtVnd(val) {
  const n = Number(val);
  if (val === null || val === undefined || val === '' || Number.isNaN(n)) return '—';
  return n.toLocaleString('vi-VN') + 'đ';
}

function fmtDate(val) {
  if (!val) return '—';
  const d = typeof val === 'number' ? new Date(val * 1000) : new Date(val);
  if (Number.isNaN(d.getTime())) return String(val);
  return d.toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

let _SHOPEE_CACHE_STATUS = null;
let _SHOPEE_CACHE_LINKS = null;

export function renderShopee(root) {
  let tab = 'seller'; // seller | orders | affiliate | guide
  let status = _SHOPEE_CACHE_STATUS;

  // Seller state
  let prodStatus = 'NORMAL';
  let products = [];
  let prodTotal = 0;
  let prodLoading = false;
  let uploadedImageIds = [];

  // Orders state
  let orderStatus = 'ALL';
  let orderDays = 7;
  let orders = [];
  let ordersLoading = false;

  // Shopee Affiliate state
  let affProducts = [];
  let affSearching = false;
  let affSortType = 5;
  let affConversions = [];
  let affLinks = _SHOPEE_CACHE_LINKS || [];
  let affLinkQuery = '';

  const copyText = (txt, label) => {
    if (!txt) return;
    navigator.clipboard?.writeText(txt);
    toast(`Đã sao chép ${label}`, 'success');
  };

  if (window.__fuxShopeeOauthListener) {
    window.removeEventListener('message', window.__fuxShopeeOauthListener);
  }
  window.__fuxShopeeOauthListener = async (ev) => {
    if (ev.origin !== location.origin) return;
    const msg = ev.data;
    if (!msg || msg.type !== 'fux_creator_oauth' || msg.slot !== 'shopee') return;
    if (msg.ok) {
      toast('Đã kết nối gian hàng Shopee thành công!', 'success');
      await loadAll();
    } else {
      toast(`Kết nối Shopee thất bại: ${msg.error || 'Không rõ lỗi'}`, 'error');
    }
  };
  window.addEventListener('message', window.__fuxShopeeOauthListener);

  function openOauthPopup(url) {
    const w = 560, h = 680;
    const left = Math.max(0, (screen.width - w) / 2);
    const top = Math.max(0, (screen.height - h) / 2);
    const pop = window.open(url, 'shopee_oauth', `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`);
    if (!pop) toast('Trình duyệt đang chặn popup. Hãy cho phép popup.', 'error');
  }

  async function loadStatus() {
    try {
      status = await api.creatorStatus();
      _SHOPEE_CACHE_STATUS = status;
    } catch (e) {
      toast(`Lỗi tải trạng thái Shopee: ${e.message}`, 'error');
    }
  }

  async function loadProducts() {
    if (!status?.shopee?.connected) return;
    prodLoading = true;
    draw();
    try {
      const [info, r] = await Promise.all([
        api.shopeeInfo().catch(() => null),
        api.shopeeProducts(prodStatus, 30, 0),
      ]);
      if (info?.ok && info.shop_info) status.shopee.shop_info = info.shop_info;
      products = r.items || [];
      prodTotal = r.total || products.length;
    } catch (e) {
      toast(`Shopee sản phẩm: ${e.message}`, 'error');
    } finally {
      prodLoading = false;
      draw();
    }
  }

  async function loadOrders() {
    if (!status?.shopee?.connected) return;
    ordersLoading = true;
    draw();
    try {
      const r = await api.shopeeOrders(orderStatus === 'ALL' ? '' : orderStatus, orderDays, 30);
      orders = r.orders || [];
    } catch (e) {
      toast(`Shopee đơn hàng: ${e.message}`, 'error');
    } finally {
      ordersLoading = false;
      draw();
    }
  }

  async function loadAffLinks() {
    try {
      const r = await api.affLinks(affLinkQuery, 'shopee');
      affLinks = r.links || [];
      if (!affLinkQuery) _SHOPEE_CACHE_LINKS = affLinks;
    } catch {}
  }

  async function loadAll() {
    await Promise.all([loadStatus(), loadAffLinks()]);
    draw();
    if (status?.shopee?.connected) {
      if (tab === 'seller') await loadProducts();
      else if (tab === 'orders') await loadOrders();
    }
  }

  function openEditProductModal(p) {
    openModal({
      title: `Cập nhật sản phẩm Shopee #${p.item_id}`,
      bodyHtml: `
        <div class="hb-field">
          <label>Tên sản phẩm</label>
          <input class="hb-input" id="speName" value="${esc(p.item_name)}">
        </div>
        <div class="hb-grid-2">
          <div class="hb-field">
            <label>Giá bán mới (VNĐ)</label>
            <input type="number" class="hb-input" id="spePrice" value="${esc(String(p.price ?? p.original_price ?? ''))}">
          </div>
          <div class="hb-field">
            <label>Tồn kho mới</label>
            <input type="number" class="hb-input" id="speStock" value="${esc(String(p.stock ?? ''))}">
          </div>
        </div>
        <div class="hb-field">
          <label>Trạng thái hiển thị</label>
          <select class="hb-select" id="speStatus">
            <option value="NORMAL" ${p.item_status === 'NORMAL' ? 'selected' : ''}>Đang bán (NORMAL)</option>
            <option value="UNLIST" ${p.item_status === 'UNLIST' ? 'selected' : ''}>Ẩn / Nháp (UNLIST)</option>
          </select>
        </div>
      `,
      footHtml: `
        <button type="button" class="hb-btn" data-close>Huỷ</button>
        <button type="button" class="hb-btn primary" id="speSave">Cập nhật lên Shopee</button>
      `,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#speSave').onclick = async () => {
          const patch = {
            item_name: body.querySelector('#speName').value.trim(),
            item_status: body.querySelector('#speStatus').value,
          };
          const pr = body.querySelector('#spePrice').value.trim();
          const st = body.querySelector('#speStock').value.trim();
          if (pr !== '') patch.original_price = Number(pr);
          if (st !== '') patch.normal_stock = Number(st);
          try {
            await api.shopeeUpdateProduct(p.item_id, patch);
            toast('Đã cập nhật sản phẩm Shopee!', 'success');
            close();
            await loadProducts();
          } catch (e) {
            toast(`Lỗi cập nhật: ${e.message}`, 'error');
          }
        };
      },
    });
  }

  function openAddShopeeAffLinkModal() {
    openModal({
      title: 'Lưu Link Shopee Affiliate vào Kho',
      bodyHtml: `
        <div class="hb-field"><label>Tên sản phẩm / Deal</label><input class="hb-input" id="salTitle" placeholder="Ví dụ: Bàn phím cơ giá rẻ Shopee Mall" autofocus></div>
        <div class="hb-field"><label>Link Shopee Affiliate (https://s.shopee.vn/...)</label><input class="hb-input" id="salUrl" placeholder="https://s.shopee.vn/..."></div>
        <div class="hb-grid-2">
          <div class="hb-field"><label>Giá bán</label><input class="hb-input" id="salPrice" placeholder="390.000đ"></div>
          <div class="hb-field"><label>Hoa hồng (% hoặc tiền)</label><input class="hb-input" id="salComm" placeholder="10% (~39.000đ)"></div>
        </div>
        <div class="hb-field"><label>Tag chiến dịch / SubID</label><input class="hb-input" id="salCamp" placeholder="sale-1212, youtube"></div>
        <div class="hb-field"><label>Ghi chú</label><textarea class="hb-textarea" id="salNote" rows="2"></textarea></div>
      `,
      footHtml: `<button type="button" class="hb-btn" data-close>Huỷ</button><button type="button" class="hb-btn primary" id="salSave">Lưu Link</button>`,
      onMount(body, foot, close) {
        foot.querySelector('[data-close]').onclick = close;
        foot.querySelector('#salSave').onclick = async () => {
          const url = body.querySelector('#salUrl').value.trim();
          if (!url) return toast('Cần nhập link Shopee Affiliate.', 'error');
          try {
            await api.affSaveLink({
              platform: 'shopee',
              title: body.querySelector('#salTitle').value.trim() || url,
              promo_url: url,
              price: body.querySelector('#salPrice').value.trim(),
              commission_rate: body.querySelector('#salComm').value.trim(),
              campaign: body.querySelector('#salCamp').value.trim(),
              note: body.querySelector('#salNote').value.trim(),
            });
            toast('Đã lưu link Shopee Affiliate!', 'success');
            close();
            await loadAffLinks();
            draw();
          } catch (e) {
            toast(e.message, 'error');
          }
        };
      },
    });
  }

  // ═══════════════════ TAB 1: SHOPEE SELLER & PRODUCTS ═══════════════════

  function renderSellerTab(stage) {
    const sp = status?.shopee || {};
    const info = sp.shop_info;
    const redir = status?.redirects?.shopee || `${location.origin}/creator/shopee/oauth/callback`;

    stage.innerHTML = `
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div style="display:flex;align-items:center;gap:12px">
            <span class="hb-avatar amber">${icon('shoppingBag', 18)}</span>
            <div>
              <h3 class="hb-card-title">${sp.connected ? esc(info?.shop_name || `Shopee Shop #${sp.shop_id}`) : 'Kết nối Gian hàng Shopee (Open Platform API v2)'}</h3>
              <p class="hb-card-desc">${
                sp.connected
                  ? `Shop ID: ${esc(sp.shop_id)} · Khu vực: ${esc(info?.region || 'VN')} · Trạng thái: ${esc(info?.status || 'NORMAL')}${sp.sandbox ? ' · [SANDBOX]' : ''}`
                  : 'Uỷ quyền OAuth 1 chạm (hoặc dán Access Token). Tự động đồng bộ với 8 AI tools shopee_* trong khung Chat.'
              }</p>
            </div>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <span class="hb-pill ${sp.connected ? 'green' : 'amber'}">${sp.connected ? 'Đã kết nối' : 'Chưa kết nối'}</span>
            ${
              sp.connected
                ? `<button type="button" class="hb-btn sm" id="spReloadBtn">${icon('refresh', 13)}<span>Làm mới</span></button>
                   <button type="button" class="hb-btn sm danger" id="spDiscBtn">Ngắt kết nối</button>`
                : ''
            }
          </div>
        </div>

        <details ${sp.connected ? '' : 'open'} style="margin-top:10px">
          <summary style="cursor:pointer;font-size:12.5px;color:var(--text-secondary);font-weight:500">Cấu hình Shopee Open Platform (Partner ID / Key / Token)</summary>
          <div class="hb-grid-2" style="margin-top:10px">
            <div class="hb-field">
              <label>Partner ID</label>
              <input class="hb-input" id="spPid" value="${esc(sp.partner_id || '')}" placeholder="Ví dụ: 2001234">
            </div>
            <div class="hb-field">
              <label>Partner Key (Secret) ${sp.partner_key_masked ? `(${esc(sp.partner_key_masked)})` : ''}</label>
              <input class="hb-input" id="spPkey" type="password" placeholder="Dán Partner Key...">
            </div>
            <div class="hb-field">
              <label>Shop ID (tự điền khi Uỷ quyền OAuth)</label>
              <input class="hb-input" id="spSid" value="${esc(sp.shop_id || '')}" placeholder="123456789">
            </div>
            <div class="hb-field">
              <label>Access Token (tự điền khi Uỷ quyền OAuth)</label>
              <input class="hb-input" id="spAtok" type="password" placeholder="Dán nếu đã lấy thủ công...">
            </div>
          </div>
          <div class="hb-field">
            <label>Redirect URL khai báo trên open.shopee.com</label>
            <div style="display:flex;gap:6px">
              <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:12px">
              <button type="button" class="hb-btn sm" id="spCopyRedir">${icon('copy', 13)}<span>Sao chép</span></button>
            </div>
          </div>
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin-top:8px">
            <label style="display:flex;align-items:center;gap:6px;font-size:12.5px;cursor:pointer;margin:0">
              <input type="checkbox" id="spSandbox" ${sp.sandbox ? 'checked' : ''}> Dùng môi trường Sandbox (test-stable)
            </label>
            <div style="display:flex;gap:8px;margin-left:auto;flex-wrap:wrap">
              <button type="button" class="hb-btn primary" id="spOauthBtn">${icon('globe', 14)}<span>Uỷ quyền Gian hàng Shopee (OAuth) →</span></button>
              <button type="button" class="hb-btn" id="spSaveBtn">Lưu Token thủ công</button>
            </div>
          </div>
        </details>
      </div>

      ${
        sp.connected
          ? `
        <!-- Quick Create Product -->
        <div class="hb-card" style="margin-bottom:16px">
          <details>
            <summary style="cursor:pointer;font-weight:600;font-size:13.5px">+ Đăng sản phẩm mới lên Shopee (mặc định UNLIST/Nháp cho an toàn)</summary>
            <div style="margin-top:12px">
              <div class="hb-grid-2">
                <div class="hb-field"><label>Tên sản phẩm</label><input class="hb-input" id="spcName" placeholder="Áo thun cotton 100% form rộng..."></div>
                <div class="hb-field"><label>Mã danh mục (Category ID)</label><input type="number" class="hb-input" id="spcCat" placeholder="Ví dụ: 100630"></div>
              </div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(140px, 1fr));gap:8px">
                <div class="hb-field"><label>Giá bán (VNĐ)</label><input type="number" class="hb-input" id="spcPrice" placeholder="199000"></div>
                <div class="hb-field"><label>Tồn kho</label><input type="number" class="hb-input" id="spcStock" value="10"></div>
                <div class="hb-field"><label>Khối lượng (kg)</label><input type="number" step="0.1" class="hb-input" id="spcWeight" value="0.5"></div>
                <div class="hb-field"><label>SKU (tuỳ chọn)</label><input class="hb-input" id="spcSku" placeholder="SP-001"></div>
                <div class="hb-field">
                  <label>Trạng thái</label>
                  <select class="hb-select" id="spcStatus">
                    <option value="UNLIST" selected>Nháp / Ẩn (UNLIST)</option>
                    <option value="NORMAL">Mở bán ngay (NORMAL)</option>
                  </select>
                </div>
              </div>
              <div class="hb-field"><label>Mô tả sản phẩm</label><textarea class="hb-textarea" id="spcDesc" rows="3" placeholder="Mô tả chi tiết chất liệu, kích cỡ, chính sách bảo hành..."></textarea></div>
              <div class="hb-field">
                <label>Tải ảnh lên Shopee Media Space (${uploadedImageIds.length} ảnh đã tải)</label>
                <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
                  <input type="file" id="spcImgFile" accept="image/jpeg,image/png" class="hb-input" style="max-width:280px">
                  <button type="button" class="hb-btn sm" id="spcUploadImgBtn">${icon('upload', 13)}<span>Tải ảnh lên Shopee</span></button>
                  ${uploadedImageIds.length ? `<span style="font-size:12px;color:var(--green)">IDs: <code>${esc(uploadedImageIds.join(', '))}</code></span>` : ''}
                </div>
              </div>
              <button type="button" class="hb-btn primary" id="spcSubmitBtn">Đăng sản phẩm lên Shopee</button>
            </div>
          </details>
        </div>

        <!-- Product List -->
        <div class="hb-sec-head" style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px">
          <h2 class="hb-sec-title">Sản phẩm trong Shop (${prodTotal})</h2>
          <div style="display:flex;gap:6px">
            ${['NORMAL', 'UNLIST', 'BANNED']
              .map((st) => `<button type="button" class="hb-btn sm ${prodStatus === st ? 'primary' : ''}" data-pst="${st}">${st}</button>`)
              .join('')}
          </div>
        </div>

        ${
          prodLoading && !products.length
            ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Đang tải danh sách sản phẩm Shopee...</div>`
            : !products.length
            ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Không có sản phẩm nào ở trạng thái <b>${esc(prodStatus)}</b>.</div>`
            : `<div class="hb-table-wrap">
                <table class="hb-table">
                  <thead><tr><th>Sản phẩm</th><th>Giá bán</th><th>Tồn kho</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
                  <tbody>
                    ${products
                      .map(
                        (p) => `
                        <tr>
                          <td>
                            <div style="display:flex;align-items:center;gap:10px;max-width:360px">
                              ${p.image ? `<img src="${esc(p.image)}" alt="" style="width:44px;height:44px;border-radius:6px;object-fit:cover;flex-shrink:0">` : ''}
                              <div style="min-width:0">
                                <div style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.item_name)}</div>
                                <div style="font-size:11px;color:var(--text-dim);font-family:var(--font-mono)">#${esc(String(p.item_id))}${p.item_sku ? ` · SKU: ${esc(p.item_sku)}` : ''}</div>
                              </div>
                            </div>
                          </td>
                          <td style="font-weight:600;color:var(--amber)">${fmtVnd(p.price ?? p.original_price)}</td>
                          <td>${p.stock ?? '—'}</td>
                          <td><span class="hb-pill ${p.item_status === 'NORMAL' ? 'green' : 'amber'}">${esc(p.item_status)}</span></td>
                          <td>
                            <button type="button" class="hb-btn sm" data-sp-edit="${esc(String(p.item_id))}">${icon('edit', 13)}<span>Sửa giá / kho</span></button>
                          </td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      `
          : ''
      }
    `;

    stage.querySelector('#spCopyRedir').onclick = () => copyText(redir, 'Shopee Redirect URL');
    stage.querySelector('#spOauthBtn').onclick = async () => {
      try {
        const r = await api.shopeeOauthStart({
          partner_id: stage.querySelector('#spPid').value.trim(),
          partner_key: stage.querySelector('#spPkey').value.trim(),
          sandbox: stage.querySelector('#spSandbox').checked,
        });
        openOauthPopup(r.auth_url);
      } catch (e) {
        toast(e.message, 'error');
      }
    };
    stage.querySelector('#spSaveBtn').onclick = async () => {
      try {
        await api.shopeeSaveConfig({
          partner_id: stage.querySelector('#spPid').value.trim(),
          partner_key: stage.querySelector('#spPkey').value.trim(),
          shop_id: stage.querySelector('#spSid').value.trim(),
          access_token: stage.querySelector('#spAtok').value.trim(),
          sandbox: stage.querySelector('#spSandbox').checked,
        });
        toast('Đã lưu thông tin Shopee!', 'success');
        await loadAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    };

    const rel = stage.querySelector('#spReloadBtn');
    if (rel) rel.onclick = loadProducts;
    const disc = stage.querySelector('#spDiscBtn');
    if (disc) {
      disc.onclick = async () => {
        if (!confirm('Ngắt kết nối gian hàng Shopee?')) return;
        await api.shopeeDisconnect();
        products = [];
        orders = [];
        toast('Đã ngắt kết nối Shopee', 'success');
        await loadAll();
      };
    }

    stage.querySelectorAll('[data-pst]').forEach((b) => {
      b.onclick = () => { prodStatus = b.dataset.pst; loadProducts(); };
    });

    stage.querySelectorAll('[data-sp-edit]').forEach((b) => {
      b.onclick = () => {
        const p = products.find((x) => String(x.item_id) === b.dataset.spEdit);
        if (p) openEditProductModal(p);
      };
    });

    const upImgBtn = stage.querySelector('#spcUploadImgBtn');
    if (upImgBtn) {
      upImgBtn.onclick = async () => {
        const f = stage.querySelector('#spcImgFile').files?.[0];
        if (!f) return toast('Chọn file ảnh sản phẩm.', 'error');
        const fd = new FormData();
        fd.append('image', f);
        try {
          const r = await api.shopeeUploadImage(fd);
          if (r.image_id) {
            uploadedImageIds.push(r.image_id);
            toast(`Đã tải ảnh lên Media Space (${r.image_id})`, 'success');
            draw();
          }
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const subProdBtn = stage.querySelector('#spcSubmitBtn');
    if (subProdBtn) {
      subProdBtn.onclick = async () => {
        try {
          await api.shopeeCreateProduct({
            item_name: stage.querySelector('#spcName').value.trim(),
            category_id: Number(stage.querySelector('#spcCat').value),
            original_price: Number(stage.querySelector('#spcPrice').value),
            normal_stock: Number(stage.querySelector('#spcStock').value || 1),
            weight: Number(stage.querySelector('#spcWeight').value || 0.5),
            item_sku: stage.querySelector('#spcSku').value.trim(),
            item_status: stage.querySelector('#spcStatus').value,
            description: stage.querySelector('#spcDesc').value.trim(),
            image_id_list: uploadedImageIds,
          });
          uploadedImageIds = [];
          toast('Đã đăng sản phẩm mới lên Shopee!', 'success');
          await loadProducts();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }
  }

  // ═══════════════════ TAB 2: SHOPEE ORDERS ═══════════════════

  function renderOrdersTab(stage) {
    const sp = status?.shopee || {};
    if (!sp.connected) {
      stage.innerHTML = `<div class="hb-card" style="text-align:center;padding:36px;color:var(--text-muted)">Hãy kết nối Gian hàng Shopee ở tab <b>Gian hàng &amp; Sản phẩm</b> để xem và xác nhận giao đơn hàng.</div>`;
      return;
    }

    stage.innerHTML = `
      <div class="hb-card" style="margin-bottom:14px;display:flex;gap:8px;align-items:center;flex-wrap:wrap">
        <select class="hb-select" id="spoStatus" style="width:200px">
          ${['ALL', 'READY_TO_SHIP', 'PROCESSED', 'SHIPPED', 'COMPLETED', 'UNPAID', 'CANCELLED']
            .map((s) => `<option value="${s}" ${orderStatus === s ? 'selected' : ''}>${s === 'ALL' ? 'Tất cả trạng thái' : s}</option>`)
            .join('')}
        </select>
        <select class="hb-select" id="spoDays" style="width:140px">
          <option value="3" ${orderDays === 3 ? 'selected' : ''}>3 ngày qua</option>
          <option value="7" ${orderDays === 7 ? 'selected' : ''}>7 ngày qua</option>
          <option value="15" ${orderDays === 15 ? 'selected' : ''}>15 ngày qua</option>
        </select>
        <button type="button" class="hb-btn primary" id="spoLoadBtn">${icon('refresh', 14)}<span>Tải đơn hàng</span></button>
      </div>

      ${
        ordersLoading
          ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Đang tải đơn hàng Shopee...</div>`
          : !orders.length
          ? `<div class="hb-card" style="text-align:center;padding:30px;color:var(--text-muted)">Không có đơn hàng nào trong khoảng thời gian đã chọn.</div>`
          : `<div class="hb-table-wrap">
              <table class="hb-table">
                <thead><tr><th>Mã đơn</th><th>Khách hàng</th><th>Tổng tiền</th><th>Vận chuyển</th><th>Trạng thái</th><th>Ngày đặt</th><th>Thao tác</th></tr></thead>
                <tbody>
                  ${orders
                    .map(
                      (o) => `
                      <tr>
                        <td style="font-family:var(--font-mono);font-size:12px;font-weight:600">${esc(o.order_sn)}</td>
                        <td>${esc(o.buyer_username || '—')}</td>
                        <td style="font-weight:600;color:var(--amber)">${fmtVnd(o.total_amount)}</td>
                        <td style="font-size:12px;color:var(--text-secondary)">${esc(o.shipping_carrier || '—')}</td>
                        <td><span class="hb-pill ${o.order_status === 'COMPLETED' ? 'green' : o.order_status === 'READY_TO_SHIP' ? 'amber' : 'blue'}">${esc(o.order_status)}</span></td>
                        <td style="font-size:12px;color:var(--text-muted)">${fmtDate(o.create_time)}</td>
                        <td>
                          ${
                            o.order_status === 'READY_TO_SHIP'
                              ? `<button type="button" class="hb-btn sm primary" data-ship-sn="${esc(o.order_sn)}">Xác nhận giao</button>`
                              : `<span style="font-size:11.5px;color:var(--text-dim)">—</span>`
                          }
                        </td>
                      </tr>
                    `
                    )
                    .join('')}
                </tbody>
              </table>
            </div>`
      }
    `;

    stage.querySelector('#spoStatus').onchange = (e) => { orderStatus = e.target.value; loadOrders(); };
    stage.querySelector('#spoDays').onchange = (e) => { orderDays = Number(e.target.value) || 7; loadOrders(); };
    stage.querySelector('#spoLoadBtn').onclick = loadOrders;

    stage.querySelectorAll('[data-ship-sn]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm(`Xác nhận chuẩn bị giao đơn ${b.dataset.shipSn} trên Shopee?`)) return;
        try {
          await api.shopeeShipOrder(b.dataset.shipSn);
          toast(`Đã xác nhận giao đơn ${b.dataset.shipSn}!`, 'success');
          await loadOrders();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    });
  }

  // ═══════════════════ TAB 3: SHOPEE AFFILIATE (KIẾM TIỀN) ═══════════════════

  function renderAffiliateTab(stage) {
    const sa = status?.shopee_affiliate || {};

    stage.innerHTML = `
      <!-- Shopee Affiliate API Config -->
      <div class="hb-card" style="margin-bottom:16px">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Shopee Affiliate Open API (affiliate.shopee.vn)</h3>
            <p class="hb-card-desc">Tìm sản phẩm Shopee hoa hồng cao, rút gọn link tiếp thị liên kết (gắn SubID theo dõi nguồn YouTube/TikTok/Facebook) và xem báo cáo chuyển đổi.</p>
          </div>
          <div style="display:flex;gap:6px;align-items:center">
            <span class="hb-pill ${sa.connected ? 'green' : 'amber'}">${sa.connected ? 'API Sẵn sàng' : 'Chưa cấu hình API'}</span>
            ${sa.connected ? `<button type="button" class="hb-btn sm danger" id="saDiscBtn">Xoá cấu hình</button>` : ''}
          </div>
        </div>

        <details ${sa.connected ? '' : 'open'} style="margin-top:10px">
          <summary style="cursor:pointer;font-size:12.5px;color:var(--text-secondary);font-weight:500">Nhập App ID &amp; Secret từ cổng Shopee Affiliate Open API</summary>
          <div class="hb-grid-2" style="margin-top:10px">
            <div class="hb-field">
              <label>Affiliate App ID</label>
              <input class="hb-input" id="saAppId" value="${esc(sa.app_id || '')}" placeholder="Ví dụ: 173xxxxxxxx">
            </div>
            <div class="hb-field">
              <label>Affiliate Secret ${sa.secret_masked ? `(${esc(sa.secret_masked)})` : ''}</label>
              <input class="hb-input" id="saSecret" type="password" placeholder="Dán Secret key từ Shopee Affiliate...">
            </div>
          </div>
          <button type="button" class="hb-btn primary" id="saSaveBtn">Lưu cấu hình Shopee Affiliate</button>
        </details>
      </div>

      ${
        sa.connected
          ? `
        <!-- Quick Short Link Converter -->
        <div class="hb-card" style="margin-bottom:16px">
          <div class="hb-card-head">
            <h3 class="hb-card-title">Chuyển link Shopee bất kỳ thành Link Affiliate (Short Link)</h3>
          </div>
          <div style="display:grid;grid-template-columns:2fr 1fr auto;gap:8px;margin-top:8px">
            <input class="hb-input" id="saOrigUrl" placeholder="Dán link sản phẩm Shopee (https://shopee.vn/...)">
            <input class="hb-input" id="saSubIds" placeholder="SubID (vd: youtube,tiktok)">
            <button type="button" class="hb-btn primary" id="saGenShortBtn">${icon('link', 14)}<span>Tạo Short Link</span></button>
          </div>
        </div>

        <!-- Product Offer Search & Conversions -->
        <div class="hb-grid-2" style="margin-bottom:16px">
          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">Tìm sản phẩm Shopee hoa hồng cao</h3>
            </div>
            <div style="display:flex;gap:6px;margin-top:8px">
              <input class="hb-input" id="saKw" placeholder="Từ khoá (vd: sạc dự phòng, mỹ phẩm)..." style="flex:1">
              <select class="hb-select" id="saSort" style="width:130px">
                <option value="5" ${affSortType === 5 ? 'selected' : ''}>Hoa hồng cao</option>
                <option value="2" ${affSortType === 2 ? 'selected' : ''}>Bán chạy nhất</option>
                <option value="1" ${affSortType === 1 ? 'selected' : ''}>Liên quan</option>
              </select>
              <button type="button" class="hb-btn primary" id="saSearchBtn" ${affSearching ? 'disabled' : ''}>${affSearching ? 'Đang tìm...' : 'Tìm'}</button>
            </div>
            <div style="margin-top:12px;max-height:360px;overflow-y:auto;display:flex;flex-direction:column;gap:8px">
              ${
                !affProducts.length
                  ? `<div style="font-size:12.5px;color:var(--text-muted);padding:12px 0">Nhập từ khoá để săn sản phẩm có tỷ lệ hoa hồng cao nhất trên Shopee.</div>`
                  : affProducts
                      .map((p) => {
                        const ratePct = p.commissionRate ? `${(Number(p.commissionRate) * 100).toFixed(1)}%` : '';
                        return `
                          <div style="padding:10px;border:1px solid var(--border);border-radius:8px;display:flex;gap:10px;align-items:center">
                            ${p.imageUrl ? `<img src="${esc(p.imageUrl)}" alt="" style="width:48px;height:48px;border-radius:6px;object-fit:cover;flex-shrink:0">` : ''}
                            <div style="flex:1;min-width:0">
                              <div style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(p.productName || '')}</div>
                              <div style="font-size:12px;color:var(--text-muted)">
                                Giá: <b>${fmtVnd(p.priceMin)}</b> · Hoa hồng: <b style="color:var(--green)">${esc(ratePct)} (${fmtVnd(p.commission)})</b> · Đã bán: ${p.sales || 0}
                              </div>
                            </div>
                            <button type="button" class="hb-btn sm primary" data-sa-save-offer="${esc(p.offerLink || p.productLink || '')}" data-sa-title="${esc(p.productName || '')}" data-sa-price="${esc(fmtVnd(p.priceMin))}" data-sa-comm="${esc(ratePct)}">Lưu &amp; Copy</button>
                          </div>
                        `;
                      })
                      .join('')
              }
            </div>
          </div>

          <div class="hb-card">
            <div class="hb-card-head">
              <h3 class="hb-card-title">Báo cáo Hoa hồng Shopee (14 ngày)</h3>
              <button type="button" class="hb-btn sm" id="saLoadConvBtn">${icon('refresh', 13)}<span>Tải báo cáo</span></button>
            </div>
            <div style="margin-top:10px;max-height:360px;overflow-y:auto">
              ${
                !affConversions.length
                  ? `<div style="font-size:12.5px;color:var(--text-muted);padding:12px 0">Bấm <b>Tải báo cáo</b> để xem đơn chuyển đổi &amp; hoa hồng phát sinh.</div>`
                  : `<table class="hb-table">
                      <thead><tr><th>Ngày</th><th>Trạng thái</th><th>SubID</th><th>Hoa hồng</th></tr></thead>
                      <tbody>
                        ${affConversions
                          .map((c) => `
                            <tr>
                              <td style="font-size:12px;color:var(--text-muted)">${fmtDate(c.purchaseTime)}</td>
                              <td><span class="hb-pill blue">${esc(c.conversionStatus || '—')}</span></td>
                              <td style="font-size:12px">${esc(c.utmContent || '—')}</td>
                              <td style="color:var(--green);font-weight:600">${fmtVnd(c.totalCommission || c.netCommission)}</td>
                            </tr>
                          `)
                          .join('')}
                      </tbody>
                    </table>`
              }
            </div>
          </div>
        </div>
      `
          : ''
      }

      <!-- Kho Link Shopee Affiliate -->
      <div class="hb-card">
        <div class="hb-card-head">
          <div>
            <h3 class="hb-card-title">Kho Link Shopee Affiliate (${affLinks.length})</h3>
            <p class="hb-card-desc">Luôn hoạt động kể cả khi chưa nối Open API. Các link lưu tại đây dùng chung được ngay bên tab YouTube Studio để chèn vào mô tả video.</p>
          </div>
          <div style="display:flex;gap:6px;flex-wrap:wrap">
            <input class="hb-input" id="saLinkFilter" value="${esc(affLinkQuery)}" placeholder="Tìm link Shopee..." style="width:190px;height:30px">
            <button type="button" class="hb-btn sm primary" id="saAddLinkBtn">${icon('plus', 13)}<span>Thêm link Shopee</span></button>
          </div>
        </div>

        ${
          !affLinks.length
            ? `<div style="text-align:center;padding:26px;color:var(--text-muted);font-size:13px">Chưa có link Shopee Affiliate nào trong kho. Bấm <b>Thêm link Shopee</b> để lưu link kiếm tiền đầu tiên.</div>`
            : `<div class="hb-table-wrap" style="margin-top:10px">
                <table class="hb-table">
                  <thead><tr><th>Sản phẩm / Deal</th><th>Giá</th><th>Hoa hồng</th><th>Link Shopee Affiliate</th><th>Thao tác</th></tr></thead>
                  <tbody>
                    ${affLinks
                      .map(
                        (l) => `
                        <tr>
                          <td>
                            <div style="font-weight:500">${esc(l.title)}</div>
                            ${l.campaign ? `<span class="hb-tag amber">#${esc(l.campaign)}</span>` : ''}
                          </td>
                          <td style="font-size:12.5px">${esc(l.price || '—')}</td>
                          <td style="color:var(--green);font-weight:600;font-size:12.5px">${esc(l.commission_rate || '—')}</td>
                          <td style="max-width:240px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">
                            <a href="${esc(l.promo_url)}" target="_blank" rel="noopener" style="color:var(--accent);font-size:12px">${esc(l.promo_url)}</a>
                          </td>
                          <td>
                            <div style="display:flex;gap:4px">
                              <button type="button" class="hb-btn sm ghost" data-sal-copy="${esc(l.promo_url)}" title="Sao chép">${icon('copy', 13)}</button>
                              <button type="button" class="hb-btn sm ghost" data-sal-del="${esc(l.id)}" title="Xoá" style="color:var(--red)">${icon('trash', 13)}</button>
                            </div>
                          </td>
                        </tr>
                      `
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    stage.querySelector('#saSaveBtn').onclick = async () => {
      try {
        await api.shopeeAffSaveConfig({
          app_id: stage.querySelector('#saAppId').value.trim(),
          secret: stage.querySelector('#saSecret').value.trim(),
        });
        toast('Đã lưu cấu hình Shopee Affiliate API!', 'success');
        await loadAll();
      } catch (e) {
        toast(e.message, 'error');
      }
    };

    const saDisc = stage.querySelector('#saDiscBtn');
    if (saDisc) {
      saDisc.onclick = async () => {
        if (!confirm('Xoá cấu hình Shopee Affiliate Open API?')) return;
        await api.shopeeAffDisconnect();
        toast('Đã xoá cấu hình Shopee Affiliate', 'success');
        await loadAll();
      };
    }

    const genBtn = stage.querySelector('#saGenShortBtn');
    if (genBtn) {
      genBtn.onclick = async () => {
        const url = stage.querySelector('#saOrigUrl').value.trim();
        if (!url) return toast('Dán link sản phẩm Shopee trước.', 'error');
        try {
          const r = await api.shopeeAffShortLink({
            origin_url: url,
            sub_ids: stage.querySelector('#saSubIds').value.trim(),
          });
          if (r.short_link) copyText(r.short_link, 'Shopee Short Link mới tạo');
          await loadAffLinks();
          draw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    const sBtn = stage.querySelector('#saSearchBtn');
    if (sBtn) {
      sBtn.onclick = async () => {
        affSortType = Number(stage.querySelector('#saSort').value) || 5;
        affSearching = true;
        draw();
        try {
          const r = await api.shopeeAffSearch({
            keyword: stage.querySelector('#saKw').value.trim(),
            sort_type: affSortType,
            limit: 20,
          });
          affProducts = r.products || [];
          if (!affProducts.length) toast('Không tìm thấy sản phẩm phù hợp.', 'info');
        } catch (e) {
          toast(e.message, 'error');
        } finally {
          affSearching = false;
          draw();
        }
      };
    }

    stage.querySelectorAll('[data-sa-save-offer]').forEach((b) => {
      b.onclick = async () => {
        const url = b.dataset.saSaveOffer;
        if (!url) return;
        try {
          await api.affSaveLink({
            platform: 'shopee',
            title: b.dataset.saTitle,
            promo_url: url,
            price: b.dataset.saPrice,
            commission_rate: b.dataset.saComm,
          });
          copyText(url, 'link Shopee Affiliate');
          await loadAffLinks();
          draw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    });

    const convBtn = stage.querySelector('#saLoadConvBtn');
    if (convBtn) {
      convBtn.onclick = async () => {
        try {
          const r = await api.shopeeAffConversions(14);
          affConversions = r.conversions || [];
          toast(`Đã tải ${affConversions.length} lượt chuyển đổi`, 'success');
          draw();
        } catch (e) {
          toast(e.message, 'error');
        }
      };
    }

    stage.querySelector('#saAddLinkBtn').onclick = openAddShopeeAffLinkModal;
    const flt = stage.querySelector('#saLinkFilter');
    let tmr;
    flt.oninput = (e) => {
      affLinkQuery = e.target.value;
      clearTimeout(tmr);
      tmr = setTimeout(async () => { await loadAffLinks(); draw(); }, 220);
    };
    stage.querySelectorAll('[data-sal-copy]').forEach((b) => {
      b.onclick = () => copyText(b.dataset.salCopy, 'link Shopee Affiliate');
    });
    stage.querySelectorAll('[data-sal-del]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('Xoá link Shopee Affiliate này khỏi kho?')) return;
        await api.affDeleteLink(b.dataset.salDel);
        await loadAffLinks();
        draw();
      };
    });
  }

  // ═══════════════════ TAB 4: GUIDE ═══════════════════

  function renderGuideTab(stage) {
    const redir = status?.redirects?.shopee || `${location.origin}/creator/shopee/oauth/callback`;
    stage.innerHTML = `
      <div class="hb-grid-2">
        <div class="hb-card">
          <div class="hb-card-head">
            <h3 class="hb-card-title">1. Shopee Bán Hàng (Open Platform v2)</h3>
            <a class="hb-btn sm" href="https://open.shopee.com/" target="_blank" rel="noopener">Open Platform ↗</a>
          </div>
          <ol style="margin:8px 0 0;padding-left:18px;font-size:13px;color:var(--text-secondary);line-height:1.75">
            <li>Đăng ký tài khoản tại <b>open.shopee.com</b> → tạo App loại <b>Seller In-house App</b>.</li>
            <li>Lấy <b>Partner ID</b> và <b>Partner Key</b> (có cả bản Sandbox để test không đụng shop thật).</li>
            <li>Khai báo <b>Redirect URL</b> trong App:
              <div style="display:flex;gap:6px;margin:6px 0">
                <input class="hb-input" value="${esc(redir)}" readonly style="flex:1;font-family:var(--font-mono);font-size:11.5px">
                <button type="button" class="hb-btn sm" id="spGuideCopy">Sao chép</button>
              </div>
            </li>
            <li>Dán Partner ID &amp; Partner Key vào tab <b>Gian hàng &amp; Sản phẩm</b> → bấm <b>Uỷ quyền Gian hàng Shopee</b>.</li>
          </ol>
        </div>

        <div class="hb-card">
          <div class="hb-card-head">
            <h3 class="hb-card-title">2. Shopee Affiliate Open API (Kiếm tiền)</h3>
            <a class="hb-btn sm" href="https://affiliate.shopee.vn/" target="_blank" rel="noopener">Shopee Affiliate ↗</a>
          </div>
          <ol style="margin:8px 0 0;padding-left:18px;font-size:13px;color:var(--text-secondary);line-height:1.75">
            <li>Đăng nhập cổng <b>affiliate.shopee.vn</b> bằng tài khoản tiếp thị liên kết của bạn.</li>
            <li>Vào mục <b>Open API</b> để lấy <b>App ID</b> và <b>Secret</b> (GraphQL endpoint <code>open-api.affiliate.shopee.vn/graphql</code>).</li>
            <li>Dán vào tab <b>Shopee Affiliate</b> để tìm sản phẩm hoa hồng cao, tạo Short Link tự động và theo dõi báo cáo chuyển đổi.</li>
            <li><i>Nếu chưa bật Open API:</i> bạn vẫn có thể dùng ngay <b>Kho Link Shopee Affiliate</b> để lưu link rút gọn thủ công và chèn tự động sang YouTube Studio.</li>
          </ol>
        </div>
      </div>
    `;
    stage.querySelector('#spGuideCopy').onclick = () => copyText(redir, 'Shopee Redirect URL');
  }

  function draw() {
    const spOk = Boolean(status?.shopee?.connected);
    const saOk = Boolean(status?.shopee_affiliate?.connected);

    root.innerHTML = `
      <div class="hb-page-head" style="margin-bottom:14px">
        <div>
          <h1 class="hb-page-title">Shopee — Bán Hàng &amp; Affiliate</h1>
          <p class="hb-page-sub">Quản lý gian hàng Shopee (sản phẩm, giá, tồn kho, đơn hàng) qua Open Platform API v2 và kiếm tiền Shopee Affiliate.</p>
        </div>
        <div class="hb-page-actions">
          <button type="button" class="hb-btn" id="spQuickAffBtn">${icon('dollar', 14)}<span>Lưu Link Shopee Aff</span></button>
          <button type="button" class="hb-btn primary" id="spRefreshAll">${icon('refresh', 14)}<span>Làm mới</span></button>
        </div>
      </div>

      <div class="hb-subtabs" id="spTabs">
        <button type="button" class="hb-subtab ${tab === 'seller' ? 'active' : ''}" data-st="seller">
          ${icon('shoppingBag', 14)}<span>Gian hàng &amp; Sản phẩm ${spOk ? '●' : ''}</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'orders' ? 'active' : ''}" data-st="orders">
          ${icon('inbox', 14)}<span>Đơn hàng (${orders.length})</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'affiliate' ? 'active' : ''}" data-st="affiliate">
          ${icon('dollar', 14)}<span>Shopee Affiliate (${affLinks.length}) ${saOk ? '●' : ''}</span>
        </button>
        <button type="button" class="hb-subtab ${tab === 'guide' ? 'active' : ''}" data-st="guide">
          ${icon('bookOpen', 14)}<span>Hướng dẫn cài đặt</span>
        </button>
      </div>

      <div id="spStage"></div>
    `;

    root.querySelector('#spQuickAffBtn').onclick = openAddShopeeAffLinkModal;
    root.querySelector('#spRefreshAll').onclick = async () => {
      await loadAll();
      toast('Đã làm mới Shopee', 'success');
    };
    root.querySelectorAll('#spTabs .hb-subtab').forEach((b) => {
      b.onclick = async () => {
        tab = b.dataset.st;
        draw();
        if (tab === 'seller' && status?.shopee?.connected && !products.length) await loadProducts();
        if (tab === 'orders' && status?.shopee?.connected && !orders.length) await loadOrders();
      };
    });

    const stage = root.querySelector('#spStage');
    if (tab === 'seller') renderSellerTab(stage);
    else if (tab === 'orders') renderOrdersTab(stage);
    else if (tab === 'affiliate') renderAffiliateTab(stage);
    else renderGuideTab(stage);
  }

  draw();
  loadAll();
}
