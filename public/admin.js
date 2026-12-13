let adminPassword = sessionStorage.getItem('ADMIN_PASSWORD') || '';
let allOrders = [];
let allProducts = [];
const $ = selector => document.querySelector(selector);
const formatIDR = value => new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value || 0));
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword, ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Permintaan gagal.');
  return data;
}
function toast(message) {
  const element = $('#admin-toast');
  element.textContent = message;
  element.classList.add('show');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => element.classList.remove('show'), 2800);
}
function labelStatus(status) {
  const labels = {
    waiting_shipping_confirmation: 'Menunggu ongkir', waiting_payment: 'Menunggu pembayaran', confirmed: 'Dikonfirmasi',
    processing: 'Diproses', shipped: 'Dikirim', delivered: 'Selesai', cancelled: 'Dibatalkan', payment_failed: 'Pembayaran gagal'
  };
  return labels[status] || status || 'Baru';
}
function statusClass(status) {
  if (['waiting_shipping_confirmation', 'waiting_payment'].includes(status)) return 'waiting';
  if (['cancelled', 'payment_failed'].includes(status)) return 'cancelled';
  return '';
}
function statusOptions(current) {
  const statuses = ['waiting_shipping_confirmation', 'waiting_payment', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'payment_failed'];
  return statuses.map(status => `<option value="${status}" ${current === status ? 'selected' : ''}>${labelStatus(status)}</option>`).join('');
}

async function login(event) {
  event.preventDefault();
  const password = new FormData(event.currentTarget).get('password');
  $('#login-error').textContent = '';
  try {
    await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Login gagal.');
      return data;
    });
    adminPassword = String(password);
    sessionStorage.setItem('ADMIN_PASSWORD', adminPassword);
    await loadDashboard();
  } catch (error) {
    $('#login-error').textContent = error.message;
  }
}

async function loadDashboard() {
  try {
    const [ordersData, productsData] = await Promise.all([api('/api/admin/orders'), api('/api/admin/products')]);
    allOrders = ordersData.orders || [];
    allProducts = productsData.products || [];
    $('#login-panel').hidden = true;
    $('#dashboard-content').hidden = false;
    $('#logout-button').hidden = false;
    renderStats();
    renderOrders();
    renderProducts();
  } catch (error) {
    if (error.message.includes('Akses admin')) {
      sessionStorage.removeItem('ADMIN_PASSWORD');
      adminPassword = 'adminkodam';
      $('#login-panel').hidden = false;
      $('#dashboard-content').hidden = true;
      $('#logout-button').hidden = true;
    }
    toast(error.message);
  }
}

function renderStats() {
  const revenue = allOrders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
  const pending = allOrders.filter(order => ['waiting_shipping_confirmation', 'waiting_payment', 'confirmed', 'processing'].includes(order.status)).length;
  $('#stat-orders').textContent = allOrders.length;
  $('#stat-pending').textContent = pending;
  $('#stat-revenue').textContent = formatIDR(revenue);
  $('#stat-products').textContent = allProducts.filter(product => product.active && product.status === 'available').length;
  $('#order-count').textContent = `${allOrders.length} pesanan`;
}

function renderOrders() {
  const search = ($('#order-search').value || '').toLowerCase();
  const filter = $('#order-filter').value;
  const orders = allOrders.filter(order => {
    const haystack = `${order.id} ${order.customer?.name} ${order.customer?.email} ${order.customer?.phone}`.toLowerCase();
    return (!search || haystack.includes(search)) && (filter === 'all' || order.status === filter);
  });
  if (!orders.length) {
    $('#orders-list').innerHTML = '<div class="admin-empty">Belum ada pesanan yang sesuai filter.</div>';
    return;
  }
  $('#orders-list').innerHTML = orders.map(order => {
    const itemList = (order.items || []).map(item => `<li>${item.quantity} × ${escapeHtml(item.name)}${item.variant ? ` (${escapeHtml(item.variant)})` : ''}</li>`).join('');
    const date = order.createdAt ? new Date(order.createdAt).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : '-';
    const manual = order.shipping?.manual || order.shipping?.mode === 'manual';
    const shippingFee = order.shipping?.fee === null || order.shipping?.fee === undefined ? '' : order.shipping.fee;
    const shipmentDisabled = manual || !order.shipping?.courierCompany || order.shipping.courierCompany === 'manual';
    return `
      <article class="order-card" data-order-id="${escapeHtml(order.id)}">
        <div class="order-card-top"><div><div class="order-id">${escapeHtml(order.id)}</div><div class="order-date">${escapeHtml(date)}</div></div><span class="status-pill ${statusClass(order.status)}">${escapeHtml(labelStatus(order.status))}</span></div>
        <div class="order-info-grid">
          <div class="order-info-block"><small>PEMBELI</small><strong>${escapeHtml(order.customer?.name || '-')}</strong><p>${escapeHtml(order.customer?.phone || '')}</p><p>${escapeHtml(order.customer?.email || '')}</p><p>${escapeHtml(order.customer?.address || '')}, ${escapeHtml(order.customer?.city || '')}, ${escapeHtml(order.customer?.postalCode || '')}</p></div>
          <div class="order-info-block"><small>PRODUK</small><ul class="order-items-list">${itemList}</ul><p>Subtotal: <strong>${formatIDR(order.subtotal)}</strong></p><p>Total: <strong>${order.total === null ? 'Menunggu ongkir' : formatIDR(order.total)}</strong></p></div>
          <div class="order-info-block"><small>PEMBAYARAN & PENGIRIMAN</small><strong>${escapeHtml(String(order.paymentMethod || '-').toUpperCase())} · ${escapeHtml(order.paymentStatus || '-')}</strong><p>${escapeHtml(order.shipping?.courierName || 'Kurir belum dipilih')} ${escapeHtml(order.shipping?.serviceName || '')}</p><p>Resi: ${escapeHtml(order.shipping?.waybillId || 'Belum tersedia')}</p><p>Estimasi: ${escapeHtml(order.shipping?.duration || 'Belum tersedia')}</p></div>
        </div>
        <div class="order-admin-controls">
          <label class="admin-field">Status pesanan<select data-field="status">${statusOptions(order.status)}</select></label>
          <label class="admin-field">Ongkir (Rp)<input data-field="shippingFee" type="number" min="0" step="1000" value="${escapeHtml(shippingFee)}" placeholder="Isi ongkir" /></label>
          <label class="admin-field">Nomor resi<input data-field="trackingNumber" value="${escapeHtml(order.shipping?.waybillId || '')}" placeholder="Nomor resi" /></label>
          <div class="order-control-actions"><button class="mini-button" data-save-order type="button">Simpan</button><button class="mini-button secondary" data-create-shipment type="button" ${shipmentDisabled ? 'disabled' : ''}>Buat pengiriman</button><button class="mini-button secondary" data-create-payment type="button" ${order.total === null ? 'disabled' : ''}>Buat tagihan</button></div>
        </div>
        <div class="order-note-admin">${order.adminNote ? `Catatan admin: ${escapeHtml(order.adminNote)}` : (manual ? 'Pengiriman manual. Konfirmasi biaya dan layanan dengan pembeli.' : 'Tarif kurir berasal dari Biteship. Buat pengiriman untuk menerbitkan resi.')}</div>
      </article>`;
  }).join('');
}

function renderProducts() {
  $('#products-admin-list').innerHTML = allProducts.map(product => `
    <article class="product-admin-card" data-product-id="${escapeHtml(product.id)}">
      <img src="${escapeHtml(product.image)}" alt="" />
      <div><h3>${escapeHtml(product.name)}</h3><small>${escapeHtml(product.category)} · ${product.status === 'coming_soon' ? 'Coming soon' : 'Produk aktif'}</small>
        <div class="product-edit-row"><input type="number" min="1000" step="1000" data-product-price value="${product.price ?? ''}" placeholder="Harga" ${product.price === null ? 'disabled' : ''} /><button data-save-product type="button" ${product.price === null ? 'disabled' : ''}>Simpan</button></div>
        <label class="toggle-active"><input type="checkbox" data-product-active ${product.active ? 'checked' : ''} /> Tampilkan di katalog</label>
      </div>
    </article>`).join('');
}

async function saveOrder(card) {
  const id = card.dataset.orderId;
  const status = card.querySelector('[data-field="status"]').value;
  const shippingFee = card.querySelector('[data-field="shippingFee"]').value;
  const trackingNumber = card.querySelector('[data-field="trackingNumber"]').value;
  const button = card.querySelector('[data-save-order]');
  button.disabled = true;
  try {
    const result = await api(`/api/admin/orders/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify({ status, shippingFee: shippingFee === '' ? undefined : Number(shippingFee), trackingNumber })
    });
    const index = allOrders.findIndex(order => order.id === id);
    if (index >= 0) allOrders[index] = result.order;
    renderStats(); renderOrders();
    toast(`Pesanan ${id} diperbarui.`);
  } catch (error) { toast(error.message); button.disabled = false; }
}

async function createShipment(card) {
  const id = card.dataset.orderId;
  const button = card.querySelector('[data-create-shipment]');
  button.disabled = true;
  button.textContent = 'Memproses...';
  try {
    const result = await api(`/api/admin/orders/${encodeURIComponent(id)}/shipment`, { method: 'POST', body: '{}' });
    const index = allOrders.findIndex(order => order.id === id);
    if (index >= 0) allOrders[index] = result.order;
    renderStats(); renderOrders();
    toast(`Pengiriman dibuat. Resi: ${result.order.shipping.waybillId || 'menunggu resi'}`);
  } catch (error) { toast(error.message); button.disabled = false; button.textContent = 'Buat pengiriman'; }
}

async function createPayment(card) {
  const id = card.dataset.orderId;
  const button = card.querySelector('[data-create-payment]');
  button.disabled = true;
  button.textContent = 'Memproses...';
  try {
    const result = await api(`/api/admin/orders/${encodeURIComponent(id)}/payment`, { method: 'POST', body: '{}' });
    const url = result.payment?.redirectUrl;
    if (url) {
      try { await navigator.clipboard.writeText(url); toast('Link pembayaran disalin. Kirim ke pembeli.'); }
      catch { window.prompt('Salin link pembayaran ini:', url); }
    }
    await loadDashboard();
  } catch (error) { toast(error.message); button.disabled = false; button.textContent = 'Buat tagihan'; }
}

async function saveProduct(card) {
  const id = card.dataset.productId;
  const priceInput = card.querySelector('[data-product-price]');
  const activeInput = card.querySelector('[data-product-active]');
  const price = priceInput.value === '' ? undefined : Number(priceInput.value);
  try {
    const result = await api(`/api/admin/products/${encodeURIComponent(id)}`, {
      method: 'PATCH', body: JSON.stringify({ price, active: activeInput.checked })
    });
    const index = allProducts.findIndex(product => product.id === id);
    if (index >= 0) allProducts[index] = result.product;
    renderStats(); renderProducts();
    toast(`Produk ${result.product.name} diperbarui.`);
  } catch (error) { toast(error.message); }
}

function bind() {
  $('#login-form').addEventListener('submit', login);
  $('#logout-button').addEventListener('click', () => {
    adminPassword = '';
    sessionStorage.removeItem('kodam-admin-password');
    $('#login-panel').hidden = false;
    $('#dashboard-content').hidden = true;
    $('#logout-button').hidden = true;
    $('#login-form').reset();
    toast('Anda telah keluar.');
  });
  $('#refresh-dashboard').addEventListener('click', loadDashboard);
  $('#order-search').addEventListener('input', renderOrders);
  $('#order-filter').addEventListener('change', renderOrders);
  $('#orders-list').addEventListener('click', event => {
    const card = event.target.closest('[data-order-id]');
    if (!card) return;
    if (event.target.closest('[data-save-order]')) saveOrder(card);
    if (event.target.closest('[data-create-shipment]')) createShipment(card);
    if (event.target.closest('[data-create-payment]')) createPayment(card);
  });
  $('#products-admin-list').addEventListener('click', event => {
    if (event.target.closest('[data-save-product]')) saveProduct(event.target.closest('[data-product-id]'));
  });
  $('#products-admin-list').addEventListener('change', event => {
    if (event.target.matches('[data-product-active]')) saveProduct(event.target.closest('[data-product-id]'));
  });
}

bind();
if (adminPassword) loadDashboard();
