'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const PRODUCTS_FILE = path.join(DATA_DIR, 'products.json');
const ORDERS_FILE = path.join(DATA_DIR, 'orders.json');

loadEnv(path.join(ROOT, '.env'));
const PORT = Number(process.env.PORT || 3000);

function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const idx = trimmed.indexOf('=');
    if (idx < 1) continue;
    const key = trimmed.slice(0, idx).trim();
    let value = trimmed.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch { return fallback; }
}

function writeJson(file, value) {
  const temp = `${file}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2));
  fs.renameSync(temp, file);
}

function getProducts() { return readJson(PRODUCTS_FILE, []); }
function getOrders() { return readJson(ORDERS_FILE, []); }
function saveOrders(orders) { writeJson(ORDERS_FILE, orders); }

function sendJson(res, status, data) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin'
  });
  res.end(JSON.stringify(data));
}

function readBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let body = '';
    let size = 0;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('Ukuran permintaan terlalu besar.'));
        req.destroy();
        return;
      }
      body += chunk.toString('utf8');
    });
    req.on('end', () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch { reject(new Error('Format JSON tidak valid.')); }
    });
    req.on('error', reject);
  });
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  if (left.length !== right.length || left.length === 0) return false;
  return crypto.timingSafeEqual(left, right);
}

function cleanText(value, max = 500) {
  return String(value ?? '').trim().replace(/[<>]/g, '').slice(0, max);
}

function rupiah(value) {
  return new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 }).format(value || 0);
}

function makeOrderId() {
  const stamp = new Date().toISOString().slice(0, 10).replaceAll('-', '');
  return `KDM-${stamp}-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
}

function buildCart(itemsInput) {
  if (!Array.isArray(itemsInput) || itemsInput.length === 0) throw new Error('Keranjang masih kosong.');
  if (itemsInput.length > 30) throw new Error('Terlalu banyak jenis produk dalam satu pesanan.');
  const products = getProducts();
  const items = [];
  for (const raw of itemsInput) {
    const product = products.find(p => p.id === raw.productId && p.active && p.status === 'available');
    if (!product) throw new Error('Ada produk yang tidak tersedia. Silakan perbarui keranjang.');
    const quantity = Math.max(1, Math.min(50, Math.floor(Number(raw.quantity) || 1)));
    let variant = '';
    if (Array.isArray(product.variants) && product.variants.length) {
      variant = cleanText(raw.variant, 80);
      if (!product.variants.includes(variant)) throw new Error(`Pilih varian untuk ${product.name}.`);
    }
    const unitPrice = Number(product.price);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new Error(`Harga ${product.name} belum tersedia.`);
    items.push({
      productId: product.id,
      name: product.name,
      variant,
      quantity,
      unitPrice,
      lineTotal: unitPrice * quantity,
      weightGram: Number(product.weightGram || 100) * quantity,
      weightIsEstimate: Boolean(product.weightIsEstimate)
    });
  }
  const subtotal = items.reduce((sum, item) => sum + item.lineTotal, 0);
  return { items, subtotal };
}

function shippingConfigReady() {
  return Boolean(process.env.BITESHIP_API_KEY && /^\d{5}$/.test(String(process.env.BITESHIP_ORIGIN_POSTAL_CODE || '')));
}

async function requestBiteship(endpoint, payload, method = 'POST') {
  const response = await fetch(`https://api.biteship.com/v1/${endpoint}`, {
    method,
    headers: {
      'Authorization': process.env.BITESHIP_API_KEY,
      'Content-Type': 'application/json',
      'Accept': 'application/json'
    },
    body: method === 'GET' ? undefined : JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = data.error || data.message || data.description || `Biteship mengembalikan status ${response.status}.`;
    throw new Error(String(detail).slice(0, 250));
  }
  return data;
}

async function getShippingQuotes({ destinationPostalCode, cart, paymentMethod = 'midtrans' }) {
  if (!shippingConfigReady()) {
    return {
      mode: 'manual',
      message: 'Tarif real belum aktif. Admin perlu mengisi API key Biteship dan kode pos gudang KODAM.',
      options: [{
        id: 'manual-confirmation',
        courierCompany: 'manual',
        courierType: 'manual',
        courierName: 'Konfirmasi Admin KODAM',
        serviceName: 'Ongkir dikonfirmasi setelah checkout',
        price: null,
        duration: 'Dikonfirmasi admin',
        codAvailable: true,
        manual: true
      }]
    };
  }
  const destination = String(destinationPostalCode || '').replace(/\D/g, '');
  if (!/^\d{5}$/.test(destination)) throw new Error('Masukkan kode pos tujuan 5 digit untuk cek ongkir.');
  const payload = {
    origin_postal_code: Number(process.env.BITESHIP_ORIGIN_POSTAL_CODE),
    destination_postal_code: Number(destination),
    couriers: process.env.BITESHIP_COURIERS || 'jne,jnt,sicepat',
    items: cart.items.map(item => ({
      name: item.name,
      description: item.variant || 'Camilan edamame KODAM',
      category: 'food_and_drink',
      value: item.unitPrice,
      weight: Number(item.weightGram / item.quantity) || 100,
      quantity: item.quantity
    }))
  };
  if (paymentMethod === 'cod') {
    payload.destination_cash_on_delivery = cart.subtotal;
    payload.destination_cash_on_delivery_type = '7_days';
  }
  const result = await requestBiteship('rates/couriers', payload);
  const rawRates = Array.isArray(result.pricing) ? result.pricing : Array.isArray(result.data) ? result.data : Array.isArray(result.rates) ? result.rates : [];
  const options = rawRates.map(rate => {
    const company = rate.company || rate.courier_code || rate.courier_company || '';
    const service = rate.courier_service_code || rate.courier_type || rate.service_code || '';
    const basePrice = Number(rate.price || 0);
    const codFee = paymentMethod === 'cod' ? Number(rate.cash_on_delivery_fee || 0) : 0;
    const price = basePrice + codFee;
    return {
      id: `${company}|${service}|${price}`,
      courierCompany: company,
      courierType: service,
      courierName: rate.courier_name || rate.courier_company_name || company.toUpperCase(),
      serviceName: rate.courier_service_name || rate.service_name || service.toUpperCase(),
      description: rate.description || '',
      price,
      basePrice,
      codFee,
      duration: rate.duration || rate.shipment_duration_range || 'Sesuai layanan kurir',
      codAvailable: Boolean(rate.available_for_cash_on_delivery),
      manual: false
    };
  }).filter(rate => rate.price >= 0 && rate.courierCompany && rate.courierType);
  return {
    mode: 'live',
    message: options.length ? 'Tarif diambil dari Biteship.' : 'Belum ada layanan kurir yang tersedia untuk kode pos ini.',
    options
  };
}

function midtransBaseUrl() {
  return process.env.MIDTRANS_ENVIRONMENT === 'production'
    ? 'https://app.midtrans.com'
    : 'https://app.sandbox.midtrans.com';
}

async function createMidtransSnap(order) {
  if (!process.env.MIDTRANS_SERVER_KEY || !process.env.MIDTRANS_CLIENT_KEY) {
    throw new Error('Payment gateway belum dikonfigurasi. Admin perlu mengisi MIDTRANS_SERVER_KEY dan MIDTRANS_CLIENT_KEY.');
  }
  if (!Number.isFinite(order.total)) throw new Error('Total pesanan belum dapat dihitung karena ongkir belum dikonfirmasi.');
  const itemDetails = order.items.map(item => ({
    id: item.productId,
    price: item.unitPrice,
    quantity: item.quantity,
    name: `${item.name}${item.variant ? ` - ${item.variant}` : ''}`.slice(0, 50)
  }));
  if (order.shipping.fee > 0) {
    itemDetails.push({ id: 'shipping', price: order.shipping.fee, quantity: 1, name: `Ongkir ${order.shipping.courierName}`.slice(0, 50) });
  }
  const payload = {
    transaction_details: { order_id: order.id, gross_amount: order.total },
    item_details: itemDetails,
    customer_details: {
      first_name: order.customer.name.slice(0, 50),
      email: order.customer.email,
      phone: order.customer.phone,
      shipping_address: {
        first_name: order.customer.name.slice(0, 50),
        phone: order.customer.phone,
        address: order.customer.address,
        city: order.customer.city,
        postal_code: order.customer.postalCode,
        country_code: 'IDN'
      }
    },
    callbacks: {
      finish: `${process.env.APP_URL || `http://localhost:${PORT}`}/?order=${encodeURIComponent(order.id)}`
    }
  };
  const auth = Buffer.from(`${process.env.MIDTRANS_SERVER_KEY}:`).toString('base64');
  const response = await fetch(`${midtransBaseUrl()}/snap/v1/transactions`, {
    method: 'POST',
    headers: {
      'Accept': 'application/json',
      'Content-Type': 'application/json',
      'Authorization': `Basic ${auth}`
    },
    body: JSON.stringify(payload)
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !data.token) {
    throw new Error(data.error_messages?.join(' ') || data.status_message || 'Gagal membuat transaksi Midtrans.');
  }
  return { token: data.token, redirectUrl: data.redirect_url };
}

function adminAuthorized(req) {
  return Boolean(process.env.ADMIN_PASSWORD) && safeEqual(req.headers['x-admin-password'], process.env.ADMIN_PASSWORD);
}

function publicOrder(order) {
  return {
    id: order.id,
    createdAt: order.createdAt,
    status: order.status,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    items: order.items,
    subtotal: order.subtotal,
    shipping: {
      courierName: order.shipping.courierName,
      serviceName: order.shipping.serviceName,
      fee: order.shipping.fee,
      duration: order.shipping.duration,
      waybillId: order.shipping.waybillId || '',
      trackingUrl: order.shipping.trackingUrl || ''
    },
    total: order.total
  };
}

async function createBiteshipShipment(order) {
  const required = [
    process.env.BITESHIP_API_KEY,
    process.env.BITESHIP_ORIGIN_POSTAL_CODE,
    process.env.BITESHIP_ORIGIN_ADDRESS,
    process.env.BITESHIP_ORIGIN_CONTACT_NAME,
    process.env.BITESHIP_ORIGIN_CONTACT_PHONE
  ];
  if (required.some(value => !value)) throw new Error('Lengkapi API key, kode pos, alamat, nama kontak, dan telepon pickup KODAM di .env.');
  if (!order.shipping || order.shipping.manual || !order.shipping.courierCompany || !order.shipping.courierType) {
    throw new Error('Pesanan ini belum memiliki pilihan kurir Biteship.');
  }
  const payload = {
    shipper_contact_name: process.env.BITESHIP_ORIGIN_CONTACT_NAME,
    shipper_contact_phone: process.env.BITESHIP_ORIGIN_CONTACT_PHONE,
    shipper_contact_email: process.env.BITESHIP_ORIGIN_CONTACT_EMAIL || undefined,
    shipper_organization: 'KODAM',
    origin_contact_name: process.env.BITESHIP_ORIGIN_CONTACT_NAME,
    origin_contact_phone: process.env.BITESHIP_ORIGIN_CONTACT_PHONE,
    origin_address: process.env.BITESHIP_ORIGIN_ADDRESS,
    origin_note: process.env.BITESHIP_ORIGIN_NOTE || undefined,
    origin_postal_code: Number(process.env.BITESHIP_ORIGIN_POSTAL_CODE),
    destination_contact_name: order.customer.name,
    destination_contact_phone: order.customer.phone,
    destination_contact_email: order.customer.email || undefined,
    destination_address: order.customer.address,
    destination_note: order.customer.note || undefined,
    destination_postal_code: Number(order.customer.postalCode),
    courier_company: order.shipping.courierCompany,
    courier_type: order.shipping.courierType,
    delivery_type: 'now',
    order_note: `Pesanan ${order.id}`,
    reference_id: order.id,
    items: order.items.map(item => ({
      name: item.name,
      description: item.variant || 'Camilan edamame KODAM',
      category: 'food_and_drink',
      value: item.unitPrice,
      quantity: item.quantity,
      weight: Number(item.weightGram / item.quantity) || 100
    }))
  };
  if (order.paymentMethod === 'cod') {
    payload.destination_cash_on_delivery = order.total || order.subtotal;
    payload.destination_cash_on_delivery_type = '7_days';
  }
  return requestBiteship('orders', payload);
}

async function handleApi(req, res, url) {
  const method = req.method || 'GET';
  const pathname = url.pathname;

  if (method === 'GET' && pathname === '/api/config') {
    return sendJson(res, 200, {
      brand: 'KODAM',
      whatsapp: '+6281910377766',
      instagram: 'https://instagram.com/kodam.idn',
      tiktok: 'https://tiktok.com/@kodaminaja',
      shopee: 'https://shopee.co.id/',
      midtransEnabled: Boolean(process.env.MIDTRANS_CLIENT_KEY && process.env.MIDTRANS_SERVER_KEY),
      midtransClientKey: process.env.MIDTRANS_CLIENT_KEY || '',
      midtransEnvironment: process.env.MIDTRANS_ENVIRONMENT === 'production' ? 'production' : 'sandbox',
      shippingLive: shippingConfigReady()
    });
  }

  if (method === 'GET' && pathname === '/api/products') {
    const products = getProducts().filter(p => p.active || p.status === 'coming_soon');
    return sendJson(res, 200, { products });
  }

  if (method === 'POST' && pathname === '/api/shipping/quotes') {
    const body = await readBody(req);
    const cart = buildCart(body.items);
    const result = await getShippingQuotes({
      destinationPostalCode: body.destinationPostalCode,
      cart,
      paymentMethod: body.paymentMethod === 'cod' ? 'cod' : 'midtrans'
    });
    return sendJson(res, 200, result);
  }

  if (method === 'POST' && pathname === '/api/checkout') {
    const body = await readBody(req);
    const cart = buildCart(body.items);
    const customer = {
      name: cleanText(body.customer?.name, 100),
      email: cleanText(body.customer?.email, 150).toLowerCase(),
      phone: cleanText(body.customer?.phone, 30),
      address: cleanText(body.customer?.address, 500),
      city: cleanText(body.customer?.city, 100),
      province: cleanText(body.customer?.province, 100),
      postalCode: String(body.customer?.postalCode || '').replace(/\D/g, '').slice(0, 5),
      note: cleanText(body.customer?.note, 250)
    };
    if (!customer.name || !customer.phone || !customer.address || !customer.city || !/^\d{5}$/.test(customer.postalCode)) {
      return sendJson(res, 400, { error: 'Lengkapi nama, nomor WhatsApp, alamat, kota, dan kode pos 5 digit.' });
    }
    if (customer.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email)) {
      return sendJson(res, 400, { error: 'Format email tidak valid.' });
    }
    const paymentMethod = body.paymentMethod === 'cod' ? 'cod' : 'midtrans';
    const shippingId = cleanText(body.shippingId, 200);
    const quotes = await getShippingQuotes({ destinationPostalCode: customer.postalCode, cart, paymentMethod });
    const selected = quotes.options.find(option => option.id === shippingId);
    if (!selected) return sendJson(res, 400, { error: 'Pilihan kurir tidak valid. Silakan cek ongkir kembali.' });
    if (paymentMethod === 'midtrans' && (selected.manual || quotes.mode !== 'live')) {
      return sendJson(res, 400, { error: 'Pembayaran online memerlukan tarif kurir real. Aktifkan Biteship atau pilih COD dengan konfirmasi admin.' });
    }
    if (paymentMethod === 'cod' && quotes.mode === 'live' && !selected.codAvailable) {
      return sendJson(res, 400, { error: 'Layanan kurir ini tidak mendukung COD. Pilih layanan lain atau gunakan pembayaran online.' });
    }
    const shippingFee = selected.price === null ? null : Number(selected.price);
    const order = {
      id: makeOrderId(),
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      customer,
      items: cart.items.map(({ weightGram, weightIsEstimate, ...item }) => ({ ...item, weightGram, weightIsEstimate })),
      subtotal: cart.subtotal,
      shipping: {
        mode: quotes.mode,
        manual: Boolean(selected.manual),
        courierCompany: selected.courierCompany,
        courierType: selected.courierType,
        courierName: selected.courierName,
        serviceName: selected.serviceName,
        fee: shippingFee,
        duration: selected.duration,
        codAvailable: selected.codAvailable,
        waybillId: '',
        trackingId: '',
        trackingUrl: ''
      },
      paymentMethod,
      paymentStatus: paymentMethod === 'cod' ? 'cash_on_delivery' : 'pending',
      status: shippingFee === null ? 'waiting_shipping_confirmation' : paymentMethod === 'cod' ? 'confirmed' : 'waiting_payment',
      total: shippingFee === null ? null : cart.subtotal + shippingFee,
      payment: null,
      adminNote: ''
    };

    if (paymentMethod === 'midtrans') {
      try {
        order.payment = await createMidtransSnap(order);
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'Payment gateway gagal dihubungi.' });
      }
    }

    const orders = getOrders();
    orders.unshift(order);
    saveOrders(orders);
    return sendJson(res, 201, {
      order: publicOrder(order),
      payment: order.payment ? { token: order.payment.token, redirectUrl: order.payment.redirectUrl } : null,
      message: shippingFee === null ? 'Pesanan tercatat. Admin akan mengonfirmasi ongkir sebelum pesanan diproses.' : 'Pesanan berhasil dibuat.'
    });
  }

  if (method === 'GET' && pathname.startsWith('/api/orders/')) {
    const orderId = decodeURIComponent(pathname.split('/').pop() || '');
    const email = String(url.searchParams.get('email') || '').trim().toLowerCase();
    const order = getOrders().find(o => o.id === orderId && o.customer.email && o.customer.email.toLowerCase() === email);
    if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan. Periksa nomor pesanan dan email.' });
    return sendJson(res, 200, { order: publicOrder(order) });
  }

  if (method === 'POST' && pathname === '/api/webhooks/midtrans') {
    const body = await readBody(req);
    const signatureSecret = process.env.MIDTRANS_SIGNATURE_SECRET_KEY || process.env.MIDTRANS_SERVER_KEY || '';
    const expected = crypto.createHash('sha512')
      .update(`${body.order_id || ''}${body.status_code || ''}${body.gross_amount || ''}${signatureSecret}`)
      .digest('hex');
    if (!signatureSecret || !safeEqual(expected, body.signature_key)) {
      return sendJson(res, 401, { error: 'Signature not valid.' });
    }
    const orders = getOrders();
    const order = orders.find(o => o.id === body.order_id);
    if (!order) return sendJson(res, 200, { received: true });
    const transactionStatus = String(body.transaction_status || '').toLowerCase();
    if (transactionStatus === 'settlement' || (transactionStatus === 'capture' && String(body.fraud_status || 'accept').toLowerCase() === 'accept')) {
      order.paymentStatus = 'paid';
      order.status = 'confirmed';
    } else if (transactionStatus === 'pending') {
      order.paymentStatus = 'pending';
      order.status = 'waiting_payment';
    } else if (['deny', 'cancel', 'expire', 'failure'].includes(transactionStatus)) {
      order.paymentStatus = transactionStatus;
      order.status = 'payment_failed';
    }
    order.payment = { ...(order.payment || {}), transactionId: body.transaction_id || '', paymentType: body.payment_type || '' };
    order.updatedAt = new Date().toISOString();
    saveOrders(orders);
    return sendJson(res, 200, { received: true });
  }

  if (pathname.startsWith('/api/admin/')) {
    if (method === 'POST' && pathname === '/api/admin/login') {
      const body = await readBody(req);
      if (!process.env.ADMIN_PASSWORD || !safeEqual(body.password, process.env.ADMIN_PASSWORD)) {
        return sendJson(res, 401, { error: 'Password admin tidak sesuai.' });
      }
      return sendJson(res, 200, { authenticated: true });
    }
    if (!adminAuthorized(req)) return sendJson(res, 401, { error: 'Akses admin ditolak. Silakan login kembali.' });

    if (method === 'GET' && pathname === '/api/admin/orders') {
      return sendJson(res, 200, { orders: getOrders() });
    }
    if (method === 'GET' && pathname === '/api/admin/products') {
      return sendJson(res, 200, { products: getProducts() });
    }
    if (method === 'PATCH' && pathname.startsWith('/api/admin/products/')) {
      const id = decodeURIComponent(pathname.split('/').pop() || '');
      const body = await readBody(req);
      const products = getProducts();
      const product = products.find(p => p.id === id);
      if (!product) return sendJson(res, 404, { error: 'Produk tidak ditemukan.' });
      if (body.price !== undefined) {
        const price = Number(body.price);
        if (!Number.isInteger(price) || price < 1000 || price > 10000000) return sendJson(res, 400, { error: 'Harga harus berupa angka antara Rp1.000 sampai Rp10.000.000.' });
        product.price = price;
      }
      if (body.active !== undefined) product.active = Boolean(body.active);
      product.updatedAt = new Date().toISOString();
      writeJson(PRODUCTS_FILE, products);
      return sendJson(res, 200, { product });
    }
    if (method === 'PATCH' && pathname.startsWith('/api/admin/orders/')) {
      const id = decodeURIComponent(pathname.split('/').pop() || '');
      const body = await readBody(req);
      const orders = getOrders();
      const order = orders.find(o => o.id === id);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
      const allowedStatuses = ['waiting_shipping_confirmation', 'waiting_payment', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'payment_failed'];
      if (body.status !== undefined) {
        if (!allowedStatuses.includes(body.status)) return sendJson(res, 400, { error: 'Status pesanan tidak valid.' });
        order.status = body.status;
      }
      if (body.shippingFee !== undefined && body.shippingFee !== null && body.shippingFee !== '') {
        const fee = Number(body.shippingFee);
        if (!Number.isInteger(fee) || fee < 0 || fee > 10000000) return sendJson(res, 400, { error: 'Ongkir tidak valid.' });
        order.shipping.fee = fee;
        order.total = order.subtotal + fee;
      }
      if (body.trackingNumber !== undefined) order.shipping.waybillId = cleanText(body.trackingNumber, 100);
      if (body.trackingUrl !== undefined) order.shipping.trackingUrl = cleanText(body.trackingUrl, 500);
      if (body.adminNote !== undefined) order.adminNote = cleanText(body.adminNote, 500);
      if (body.paymentStatus !== undefined) order.paymentStatus = cleanText(body.paymentStatus, 50);
      order.updatedAt = new Date().toISOString();
      saveOrders(orders);
      return sendJson(res, 200, { order });
    }
    if (method === 'POST' && pathname.startsWith('/api/admin/orders/') && pathname.endsWith('/shipment')) {
      const parts = pathname.split('/');
      const id = decodeURIComponent(parts[parts.length - 2] || '');
      const orders = getOrders();
      const order = orders.find(o => o.id === id);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
      try {
        const shipment = await createBiteshipShipment(order);
        order.shipping.waybillId = shipment.courier?.waybill_id || '';
        order.shipping.trackingId = shipment.courier?.tracking_id || '';
        order.shipping.trackingUrl = shipment.courier?.link || shipment.courier?.tracking_url || '';
        order.shipping.biteshipOrderId = shipment.id || '';
        order.shipping.biteshipStatus = shipment.status || 'confirmed';
        order.status = 'shipped';
        order.updatedAt = new Date().toISOString();
        saveOrders(orders);
        return sendJson(res, 200, { order, shipment });
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'Gagal membuat pengiriman.' });
      }
    }
    if (method === 'POST' && pathname.startsWith('/api/admin/orders/') && pathname.endsWith('/payment')) {
      const parts = pathname.split('/');
      const id = decodeURIComponent(parts[parts.length - 2] || '');
      const orders = getOrders();
      const order = orders.find(o => o.id === id);
      if (!order) return sendJson(res, 404, { error: 'Pesanan tidak ditemukan.' });
      if (!Number.isFinite(order.total)) return sendJson(res, 400, { error: 'Tetapkan ongkir terlebih dahulu.' });
      try {
        const payment = await createMidtransSnap({ ...order, paymentMethod: 'midtrans' });
        order.paymentMethod = 'midtrans';
        order.paymentStatus = 'pending';
        order.status = 'waiting_payment';
        order.payment = payment;
        order.updatedAt = new Date().toISOString();
        saveOrders(orders);
        return sendJson(res, 200, { payment });
      } catch (error) {
        return sendJson(res, 502, { error: error.message || 'Gagal membuat tagihan.' });
      }
    }
  }

  return sendJson(res, 404, { error: 'Endpoint tidak ditemukan.' });
}

const mimeTypes = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp'
};

function serveStatic(req, res, url) {
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === '/') pathname = '/index.html';
  if (pathname === '/admin') pathname = '/admin.html';
  const resolved = path.resolve(PUBLIC_DIR, `.${pathname}`);
  if (!resolved.startsWith(PUBLIC_DIR + path.sep) && resolved !== path.join(PUBLIC_DIR, 'index.html')) {
    res.writeHead(403); return res.end('Forbidden');
  }
  fs.readFile(resolved, (err, data) => {
    if (err) { res.writeHead(404); return res.end('Not found'); }
    const ext = path.extname(resolved).toLowerCase();
    res.writeHead(200, {
      'Content-Type': mimeTypes[ext] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=3600'
    });
    res.end(data);
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else if (['GET', 'HEAD'].includes(req.method)) {
      serveStatic(req, res, url);
    } else {
      sendJson(res, 405, { error: 'Method tidak diizinkan.' });
    }
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { error: error.message || 'Terjadi kesalahan pada server.' });
    else res.end();
  }
});

server.listen(PORT, () => {
  console.log(`KODAM Store berjalan di http://localhost:${PORT}`);
  if (!process.env.ADMIN_PASSWORD) console.warn('Peringatan: isi ADMIN_PASSWORD di .env sebelum website dipublikasikan.');
});
