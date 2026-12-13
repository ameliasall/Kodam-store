const state = {
  products: [],
  cart: loadCart(),
  config: null,
  shippingOptions: [],
  selectedShippingId: '',
  quotesPaymentMethod: '',
  currentCheckoutEmail: ''
};

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function loadCart() {
  try { return JSON.parse(localStorage.getItem('kodam-cart') || '[]'); }
  catch { return []; }
}
function saveCart() { localStorage.setItem('kodam-cart', JSON.stringify(state.cart)); }
function formatIDR(value) {
  if (value === null || value === undefined || !Number.isFinite(Number(value))) return 'Dikonfirmasi admin';
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(Number(value));
}
function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => toast.classList.remove('show'), 3000);
}
async function api(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) }
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || 'Permintaan gagal. Silakan coba lagi.');
  return data;
}

async function init() {
  $('#year').textContent = new Date().getFullYear();
  try {
    const [productData, config] = await Promise.all([api('/api/products'), api('/api/config')]);
    state.products = productData.products || [];
    state.config = config;
    renderProducts();
    setupPaymentAvailability();
    updateCartUI();
  } catch (error) {
    $('#product-grid').innerHTML = `<div class="loading-card">Website belum dapat memuat katalog. ${escapeHtml(error.message)}</div>`;
  }
  bindEvents();
  const orderId = new URLSearchParams(location.search).get('order');
  if (orderId) showToast(`Terima kasih. Pesanan ${orderId} sedang diproses.`);
}

function renderProducts() {
  const grid = $('#product-grid');
  if (!state.products.length) {
    grid.innerHTML = '<div class="loading-card">Belum ada produk yang ditampilkan.</div>';
    return;
  }
  grid.innerHTML = state.products.map((product, index) => {
    const soon = product.status === 'coming_soon';
    const variants = (product.variants || []).length
      ? `<label class="variant-label" for="variant-${escapeHtml(product.id)}">PILIH VARIAN</label><select class="variant-select" id="variant-${escapeHtml(product.id)}">${product.variants.map(v => `<option value="${escapeHtml(v)}">${escapeHtml(v)}</option>`).join('')}</select>`
      : '';
    return `
      <article class="product-card" data-product-id="${escapeHtml(product.id)}">
        <div class="product-image-wrap">
          <span class="product-badge ${soon ? 'soon' : ''}">${soon ? 'Coming soon' : escapeHtml(product.category)}</span>
          <img class="product-image" src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" loading="lazy" />
          <span class="product-number">0${index + 1}</span>
        </div>
        <div class="product-content">
          <div class="product-category">${escapeHtml(product.category)}</div>
          <div class="product-title-row"><h3>${escapeHtml(product.name)}</h3><span class="product-price">${soon ? 'Soon' : formatIDR(product.price)}</span></div>
          <p class="product-description">${escapeHtml(product.description)}</p>
          ${variants}
          <div class="product-card-actions">
            <button class="add-button" data-add="${escapeHtml(product.id)}" type="button" ${soon ? 'disabled' : ''}>${soon ? 'Segera hadir' : 'Tambah ke keranjang +'}</button>
            <button class="detail-button" data-detail="${escapeHtml(product.id)}" type="button" aria-label="Detail ${escapeHtml(product.name)}">↗</button>
          </div>
        </div>
      </article>`;
  }).join('');
}

function addToCart(productId) {
  const product = state.products.find(item => item.id === productId);
  if (!product || product.status !== 'available') return;
  const variantSelect = $(`#variant-${CSS.escape(productId)}`);
  const variant = variantSelect ? variantSelect.value : '';
  const key = `${productId}::${variant}`;
  const existing = state.cart.find(item => item.key === key);
  if (existing) existing.quantity = Math.min(50, existing.quantity + 1);
  else state.cart.push({ key, productId, variant, quantity: 1 });
  saveCart();
  updateCartUI();
  showToast(`${product.name} ditambahkan ke keranjang.`);
}

function cartDetails() {
  return state.cart.map(item => {
    const product = state.products.find(p => p.id === item.productId);
    if (!product) return null;
    return { ...item, product, lineTotal: Number(product.price) * item.quantity };
  }).filter(Boolean);
}
function cartSubtotal() { return cartDetails().reduce((sum, item) => sum + item.lineTotal, 0); }
function cartCount() { return state.cart.reduce((sum, item) => sum + item.quantity, 0); }
function updateCartUI() {
  $('#cart-count').textContent = cartCount();
  $('#drawer-count').textContent = `(${cartCount()})`;
  const items = cartDetails();
  const target = $('#cart-items');
  if (!items.length) {
    target.innerHTML = `<div class="empty-cart"><span>🛍️</span><strong>Keranjangmu masih kosong</strong><small>Yuk, pilih snack favoritmu.</small><button class="button button-primary" id="continue-shopping" type="button">Lihat produk</button></div>`;
    $('#cart-summary').hidden = true;
    return;
  }
  target.innerHTML = items.map(item => `
    <div class="cart-line">
      <img src="${escapeHtml(item.product.image)}" alt="" />
      <div><h4>${escapeHtml(item.product.name)}</h4><small>${escapeHtml(item.variant || item.product.category)}</small><div class="cart-line-price">${formatIDR(item.product.price)}</div></div>
      <div class="cart-line-side"><button class="remove-line" data-remove="${escapeHtml(item.key)}" type="button" aria-label="Hapus produk">×</button><div class="qty-control"><button data-qty="${escapeHtml(item.key)}" data-delta="-1" type="button" aria-label="Kurangi">−</button><span>${item.quantity}</span><button data-qty="${escapeHtml(item.key)}" data-delta="1" type="button" aria-label="Tambah">+</button></div></div>
    </div>`).join('');
  $('#cart-subtotal').textContent = formatIDR(cartSubtotal());
  $('#cart-summary').hidden = false;
}

function openCart() {
  $('#cart-drawer').classList.add('open');
  $('#drawer-backdrop').classList.add('open');
  $('#cart-drawer').setAttribute('aria-hidden', 'false');
}
function closeCart() {
  $('#cart-drawer').classList.remove('open');
  $('#drawer-backdrop').classList.remove('open');
  $('#cart-drawer').setAttribute('aria-hidden', 'true');
}
function openModal(modal, backdrop) {
  $(modal).classList.add('open');
  $(backdrop).classList.add('open');
  $(modal).setAttribute('aria-hidden', 'false');
}
function closeModal(modal, backdrop) {
  $(modal).classList.remove('open');
  $(backdrop).classList.remove('open');
  $(modal).setAttribute('aria-hidden', 'true');
}

function openCheckout() {
  if (!state.cart.length) return showToast('Keranjang masih kosong.');
  closeCart();
  $('#checkout-form').reset();
  $('#shipping-options').innerHTML = '<div class="shipping-placeholder">Masukkan kode pos, lalu tekan Cek ongkir.</div>';
  $('#checkout-error').textContent = '';
  state.shippingOptions = [];
  state.selectedShippingId = '';
  state.quotesPaymentMethod = '';
  renderCheckoutSummary();
  openModal('#checkout-modal', '#checkout-backdrop');
}

function setupPaymentAvailability() {
  const option = $('#midtrans-payment-option');
  const radio = $('input[value="midtrans"]', option);
  if (!state.config?.midtransEnabled) {
    radio.disabled = true;
    option.classList.add('disabled');
    option.querySelector('small').textContent = 'Belum aktif. Admin perlu memasukkan kredensial Midtrans.';
  }
}

function renderCheckoutSummary() {
  const items = cartDetails();
  $('#checkout-items').innerHTML = items.map(item => `<div class="checkout-item"><span>${item.quantity} × ${escapeHtml(item.product.name)}${item.variant ? `<br /><small>${escapeHtml(item.variant)}</small>` : ''}</span><strong>${formatIDR(item.lineTotal)}</strong></div>`).join('');
  $('#checkout-subtotal').textContent = formatIDR(cartSubtotal());
  const selected = state.shippingOptions.find(option => option.id === state.selectedShippingId);
  $('#checkout-shipping').textContent = selected ? formatIDR(selected.price) : 'Belum dihitung';
  $('#checkout-total').textContent = selected && selected.price !== null ? formatIDR(cartSubtotal() + selected.price) : 'Menunggu ongkir';
}

function renderShippingOptions(result) {
  const container = $('#shipping-options');
  state.shippingOptions = result.options || [];
  state.selectedShippingId = '';
  if (!state.shippingOptions.length) {
    container.innerHTML = `<div class="shipping-placeholder">${escapeHtml(result.message || 'Tidak ada layanan kurir yang tersedia.')}</div>`;
    renderCheckoutSummary();
    return;
  }
  container.innerHTML = `${result.mode === 'manual' ? `<div class="shipping-placeholder">${escapeHtml(result.message)}</div>` : ''}` + state.shippingOptions.map((option, index) => `
    <label class="shipping-option ${index === 0 ? 'selected' : ''}" data-shipping-option="${escapeHtml(option.id)}">
      <input type="radio" name="shippingOption" value="${escapeHtml(option.id)}" ${index === 0 ? 'checked' : ''} ${$('#checkout-form').elements.paymentMethod.value === 'cod' && result.mode === 'live' && !option.codAvailable ? 'disabled' : ''} />
      <span><strong>${escapeHtml(option.courierName)} · ${escapeHtml(option.serviceName)}</strong><small>${escapeHtml(option.duration)}${option.codAvailable ? ' · COD tersedia' : ''}${option.manual ? ' · perlu konfirmasi admin' : ''}</small></span>
      <span class="shipping-price">${formatIDR(option.price)}</span>
    </label>`).join('');
  const firstAvailable = state.shippingOptions.find(option => !($('#checkout-form').elements.paymentMethod.value === 'cod' && result.mode === 'live' && !option.codAvailable));
  if (firstAvailable) {
    state.selectedShippingId = firstAvailable.id;
    const radio = $(`input[name="shippingOption"][value="${CSS.escape(firstAvailable.id)}"]`, container);
    if (radio) radio.checked = true;
    $$('.shipping-option', container).forEach(el => el.classList.toggle('selected', el.dataset.shippingOption === firstAvailable.id));
  }
  $('#checkout-note').textContent = result.mode === 'manual'
    ? 'Tarif kurir belum terhubung. Pesanan akan dicatat dan admin KODAM mengonfirmasi ongkir melalui WhatsApp sebelum pesanan diproses.'
    : 'Tarif kurir ditampilkan dari Biteship. Ketersediaan layanan dan COD mengikuti hasil pengecekan kurir.';
  renderCheckoutSummary();
}

async function checkShipping() {
  const postalCode = $('#checkout-form').elements.postalCode.value.trim();
  if (!/^\d{5}$/.test(postalCode)) {
    $('#checkout-error').textContent = 'Masukkan kode pos tujuan 5 digit terlebih dahulu.';
    return;
  }
  const paymentMethod = $('#checkout-form').elements.paymentMethod.value;
  const button = $('#check-shipping');
  button.disabled = true;
  button.textContent = 'Memeriksa...';
  $('#checkout-error').textContent = '';
  $('#shipping-options').innerHTML = '<div class="shipping-placeholder">Sedang mencari layanan kurir...</div>';
  try {
    const result = await api('/api/shipping/quotes', {
      method: 'POST',
      body: JSON.stringify({
        destinationPostalCode: postalCode,
        paymentMethod,
        items: state.cart.map(item => ({ productId: item.productId, variant: item.variant, quantity: item.quantity }))
      })
    });
    state.quotesPaymentMethod = paymentMethod;
    renderShippingOptions(result);
  } catch (error) {
    $('#shipping-options').innerHTML = `<div class="shipping-placeholder">${escapeHtml(error.message)}</div>`;
    state.shippingOptions = [];
    state.selectedShippingId = '';
    renderCheckoutSummary();
  } finally {
    button.disabled = false;
    button.innerHTML = 'Cek ongkir <span>↗</span>';
  }
}

function openInfo(productId) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  let nutritionHtml = '';
  if (product.nutrition?.variants) {
    nutritionHtml = `<div class="info-nutrition"><h4>Informasi nilai gizi per sajian (${escapeHtml(product.nutrition.servingSize)})</h4><div class="info-nutrition-grid" id="info-nutrition-grid"></div><div style="margin-top:12px;display:flex;gap:7px;flex-wrap:wrap">${Object.keys(product.nutrition.variants).map((variant, index) => `<button class="nutrition-tab ${index === 0 ? 'active' : ''}" data-info-variant="${escapeHtml(variant)}" type="button">${escapeHtml(variant)}</button>`).join('')}</div></div>`;
  }
  $('#info-modal-content').innerHTML = `
    <div class="info-product"><img src="${escapeHtml(product.image)}" alt="${escapeHtml(product.name)}" /><div><div class="product-category">${escapeHtml(product.category)}</div><h3>${escapeHtml(product.name)}</h3><p>${escapeHtml(product.details)}</p><div style="margin-top:9px;color:var(--brown);font-weight:800;font-size:13px">${product.price ? formatIDR(product.price) : 'Segera hadir'}</div></div></div>
    ${nutritionHtml}`;
  if (product.nutrition?.variants) {
    const first = Object.keys(product.nutrition.variants)[0];
    renderInfoNutrition(product.nutrition.variants[first]);
    $$('[data-info-variant]').forEach(button => button.addEventListener('click', () => {
      $$('[data-info-variant]').forEach(item => item.classList.toggle('active', item === button));
      renderInfoNutrition(product.nutrition.variants[button.dataset.infoVariant]);
    }));
  }
  openModal('#info-modal', '#info-backdrop');
}
function renderInfoNutrition(data) {
  const target = $('#info-nutrition-grid');
  if (!target) return;
  const rows = [
    ['Energi total', `${data.energyKcal} kkal`], ['Lemak total', `${String(data.fatG).replace('.', ',')} g`],
    ['Protein', `${String(data.proteinG).replace('.', ',')} g`], ['Karbohidrat total', `${String(data.carbsG).replace('.', ',')} g`],
    ['Gula', `${String(data.sugarG).replace('.', ',')} g`], ['Garam (Natrium)', `${String(data.sodiumMg).replace('.', ',')} mg`]
  ];
  target.innerHTML = rows.map(([label, value]) => `<div><span>${label}</span><b>${value}</b></div>`).join('');
}

function showOrderConfirmation(order, message) {
  state.cart = [];
  saveCart();
  updateCartUI();
  closeModal('#checkout-modal', '#checkout-backdrop');
  const totalText = order.total === null ? 'Menunggu konfirmasi ongkir' : formatIDR(order.total);
  $('#info-modal-content').innerHTML = `
    <div style="padding:8px 5px 4px;text-align:center">
      <div style="width:58px;height:58px;margin:0 auto 15px;display:grid;place-items:center;border-radius:50%;background:var(--lime);color:var(--green);font-size:26px">✓</div>
      <div class="eyebrow">ORDER RECEIVED</div>
      <h3 style="margin:10px 0;color:var(--green);font-family:Manrope,sans-serif;font-size:25px">Pesananmu tercatat!</h3>
      <p style="margin:0 auto 17px;max-width:350px;color:var(--muted);font-size:11px;line-height:1.7">${escapeHtml(message || 'Terima kasih sudah memilih KODAM.')}</p>
      <div style="padding:15px;border:1px solid #e0e9d3;border-radius:13px;background:#f4f9e8;text-align:left">
        <small style="color:#8b9a7e;font-size:8px;font-weight:800;letter-spacing:.14em">NOMOR PESANAN</small>
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-top:5px"><strong style="color:var(--green);font-size:13px">${escapeHtml(order.id)}</strong><button class="button button-outline button-small" id="copy-order-id" type="button">Salin</button></div>
        <div style="display:flex;justify-content:space-between;gap:12px;margin-top:14px;color:#75836e;font-size:10px"><span>Total sementara</span><strong style="color:var(--green)">${escapeHtml(totalText)}</strong></div>
        <div style="display:flex;justify-content:space-between;gap:12px;margin-top:8px;color:#75836e;font-size:10px"><span>Status</span><strong style="color:var(--green)">${escapeHtml(order.status.replaceAll('_', ' '))}</strong></div>
      </div>
      <a class="button button-primary" style="margin-top:18px" href="https://wa.me/6281910377766?text=${encodeURIComponent(`Halo KODAM, saya ingin konfirmasi pesanan ${order.id}.`)}" target="_blank" rel="noreferrer">Konfirmasi via WhatsApp ↗</a>
    </div>`;
  $('#copy-order-id').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(order.id); showToast('Nomor pesanan disalin.'); }
    catch { showToast(order.id); }
  });
  openModal('#info-modal', '#info-backdrop');
}

async function loadSnapScript() {
  if (window.snap) return;
  const script = document.createElement('script');
  const base = state.config?.midtransEnvironment === 'production' ? 'https://app.midtrans.com' : 'https://app.sandbox.midtrans.com';
  script.src = `${base}/snap/snap.js`;
  script.setAttribute('data-client-key', state.config?.midtransClientKey || '');
  await new Promise((resolve, reject) => {
    script.onload = resolve;
    script.onerror = () => reject(new Error('Tidak dapat memuat halaman pembayaran Midtrans.'));
    document.head.appendChild(script);
  });
}

async function submitCheckout(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const formData = new FormData(form);
  const paymentMethod = formData.get('paymentMethod');
  if (!state.selectedShippingId || !state.shippingOptions.some(option => option.id === state.selectedShippingId)) {
    $('#checkout-error').textContent = 'Silakan cek ongkir dan pilih layanan pengiriman terlebih dahulu.';
    return;
  }
  if (state.quotesPaymentMethod !== paymentMethod) {
    $('#checkout-error').textContent = 'Metode pembayaran berubah. Cek ongkir kembali agar tarif sesuai.';
    return;
  }
  const customer = Object.fromEntries(['name', 'email', 'phone', 'address', 'city', 'province', 'postalCode', 'note'].map(key => [key, formData.get(key)]));
  const button = $('#place-order');
  button.disabled = true;
  button.textContent = 'Memproses pesanan...';
  $('#checkout-error').textContent = '';
  try {
    const result = await api('/api/checkout', {
      method: 'POST',
      body: JSON.stringify({
        customer,
        paymentMethod,
        shippingId: state.selectedShippingId,
        items: state.cart.map(item => ({ productId: item.productId, variant: item.variant, quantity: item.quantity }))
      })
    });
    state.currentCheckoutEmail = customer.email;
    if (result.payment?.token) {
      state.cart = [];
      saveCart();
      updateCartUI();
      await loadSnapScript();
      closeModal('#checkout-modal', '#checkout-backdrop');
      window.snap.pay(result.payment.token, {
        onSuccess: () => {
          showToast('Pembayaran selesai. Status pesanan akan diperbarui.');
          showTrackingForOrder(result.order.id, customer.email);
        },
        onPending: () => {
          showToast('Menunggu pembayaran. Simpan nomor pesananmu.');
          showTrackingForOrder(result.order.id, customer.email);
        },
        onError: () => {
          showToast('Pembayaran belum berhasil. Kamu dapat mencoba lagi.');
          showTrackingForOrder(result.order.id, customer.email);
        },
        onClose: () => {
          showToast('Halaman pembayaran ditutup. Pesanan tetap tercatat.');
          showTrackingForOrder(result.order.id, customer.email);
        }
      });
    } else {
      showOrderConfirmation(result.order, result.message);
    }
  } catch (error) {
    $('#checkout-error').textContent = error.message;
  } finally {
    button.disabled = false;
    button.innerHTML = 'Buat pesanan <span>→</span>';
  }
}

async function showTrackingForOrder(orderId, email) {
  openModal('#tracking-modal', '#tracking-backdrop');
  $('#tracking-form').elements.orderId.value = orderId;
  $('#tracking-form').elements.email.value = email;
  await lookupOrder(orderId, email);
}
async function lookupOrder(orderId, email) {
  $('#tracking-result').innerHTML = '<div class="shipping-placeholder">Memuat status pesanan...</div>';
  try {
    const result = await api(`/api/orders/${encodeURIComponent(orderId)}?email=${encodeURIComponent(email)}`);
    const order = result.order;
    $('#tracking-result').innerHTML = `
      <div class="tracking-card"><h4>${escapeHtml(order.id)}</h4>
        <p>Status pesanan: <strong>${escapeHtml(order.status.replaceAll('_', ' '))}</strong></p>
        <p>Status pembayaran: <strong>${escapeHtml(order.paymentStatus.replaceAll('_', ' '))}</strong></p>
        <p>Kurir: <strong>${escapeHtml(order.shipping.courierName || 'Menunggu konfirmasi')}</strong></p>
        <p>Nomor resi: <strong>${escapeHtml(order.shipping.waybillId || 'Belum tersedia')}</strong></p>
        <p>Total: <strong>${order.total === null ? 'Menunggu konfirmasi ongkir' : formatIDR(order.total)}</strong></p>
        ${order.shipping.trackingUrl ? `<a href="${escapeHtml(order.shipping.trackingUrl)}" target="_blank" rel="noreferrer">Lacak di situs kurir ↗</a>` : ''}
      </div>`;
  } catch (error) {
    $('#tracking-result').innerHTML = `<div class="shipping-placeholder">${escapeHtml(error.message)}</div>`;
  }
}

function bindEvents() {
  $('#open-cart').addEventListener('click', openCart);
  $('#close-cart').addEventListener('click', closeCart);
  $('#drawer-backdrop').addEventListener('click', closeCart);
  $('#continue-shopping')?.addEventListener('click', closeCart);
  $('#cart-items').addEventListener('click', event => {
    if (event.target.closest('#continue-shopping')) { closeCart(); return; }
    const remove = event.target.closest('[data-remove]');
    const qty = event.target.closest('[data-qty]');
    if (remove) state.cart = state.cart.filter(item => item.key !== remove.dataset.remove);
    if (qty) {
      const item = state.cart.find(entry => entry.key === qty.dataset.qty);
      if (item) item.quantity = Math.max(0, Math.min(50, item.quantity + Number(qty.dataset.delta)));
      state.cart = state.cart.filter(entry => entry.quantity > 0);
    }
    saveCart(); updateCartUI();
  });
  $('#go-checkout').addEventListener('click', openCheckout);
  $('#product-grid').addEventListener('click', event => {
    const add = event.target.closest('[data-add]');
    const detail = event.target.closest('[data-detail]');
    if (add) addToCart(add.dataset.add);
    if (detail) openInfo(detail.dataset.detail);
  });
  $('#close-checkout').addEventListener('click', () => closeModal('#checkout-modal', '#checkout-backdrop'));
  $('#checkout-backdrop').addEventListener('click', () => closeModal('#checkout-modal', '#checkout-backdrop'));
  $('#close-info').addEventListener('click', () => closeModal('#info-modal', '#info-backdrop'));
  $('#info-backdrop').addEventListener('click', () => closeModal('#info-modal', '#info-backdrop'));
  $('#check-shipping').addEventListener('click', checkShipping);
  $('#checkout-form').addEventListener('submit', submitCheckout);
  $('#checkout-form').elements.paymentMethod.forEach(radio => radio.addEventListener('change', () => {
    state.shippingOptions = [];
    state.selectedShippingId = '';
    state.quotesPaymentMethod = '';
    $('#shipping-options').innerHTML = '<div class="shipping-placeholder">Metode pembayaran berubah. Cek ongkir kembali.</div>';
    $('#checkout-shipping').textContent = 'Belum dihitung';
    $('#checkout-total').textContent = 'Menunggu ongkir';
    if (radio.value === 'cod') $('#checkout-note').textContent = 'COD hanya dapat digunakan pada layanan yang mendukung COD atau setelah dikonfirmasi admin.';
    else $('#checkout-note').textContent = 'Pembayaran online diproses melalui Midtrans. Pilih layanan kurir dengan tarif real.';
  }));
  $('#shipping-options').addEventListener('change', event => {
    if (event.target.name !== 'shippingOption') return;
    state.selectedShippingId = event.target.value;
    $$('.shipping-option', $('#shipping-options')).forEach(el => el.classList.toggle('selected', el.dataset.shippingOption === state.selectedShippingId));
    renderCheckoutSummary();
  });
  $$('.nutrition-tab[data-nutrition]').forEach(button => button.addEventListener('click', () => {
    $$('.nutrition-tab[data-nutrition]').forEach(tab => {
      tab.classList.toggle('active', tab === button);
      tab.setAttribute('aria-selected', tab === button ? 'true' : 'false');
    });
    const isMilk = button.dataset.nutrition === 'milk';
    $('#nutrition-variant').textContent = isMilk ? 'MILK CHOCOLATE EDAMAME' : 'WHITE CHOCOLATE EDAMAME';
    $('#nutrition-energy').textContent = isMilk ? '96 kkal' : '104 kkal';
    $('#nutrition-fat').textContent = isMilk ? '5,9 g' : '6,7 g';
    $('#nutrition-protein').textContent = isMilk ? '1,7 g' : '1,6 g';
    $('#nutrition-carbs').textContent = isMilk ? '9,4 g' : '9,5 g';
    $('#nutrition-sugar').textContent = isMilk ? '7,1 g' : '6,9 g';
    $('#nutrition-sodium').textContent = isMilk ? '7,9 mg' : '6,3 mg';
  }));
  $$('.track-trigger').forEach(button => button.addEventListener('click', () => {
    $('#tracking-result').innerHTML = '';
    openModal('#tracking-modal', '#tracking-backdrop');
  }));
  $('#close-tracking').addEventListener('click', () => closeModal('#tracking-modal', '#tracking-backdrop'));
  $('#tracking-backdrop').addEventListener('click', () => closeModal('#tracking-modal', '#tracking-backdrop'));
  $('#tracking-form').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    await lookupOrder(String(form.get('orderId')).trim(), String(form.get('email')).trim());
  });
  $('#mobile-menu-toggle').addEventListener('click', () => $('.desktop-nav').classList.toggle('open'));
  $$('.desktop-nav a').forEach(link => link.addEventListener('click', () => $('.desktop-nav').classList.remove('open')));
  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      closeCart();
      closeModal('#checkout-modal', '#checkout-backdrop');
      closeModal('#info-modal', '#info-backdrop');
      closeModal('#tracking-modal', '#tracking-backdrop');
    }
  });
}

init();
