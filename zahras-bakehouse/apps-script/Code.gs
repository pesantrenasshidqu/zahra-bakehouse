/**
 * Zahra's Bakehouse — backend (Google Apps Script): QRIS statis atau Midtrans dinamis.
 *
 * Project Settings > Script Properties:
 *   SUPABASE_URL              https://xxxx.supabase.co
 *   SUPABASE_PUBLISHABLE_KEY  sb_publishable_...
 *   BACKEND_TOKEN             token acak yang sama dengan di schema.sql
 *   QRIS_MODE                 STATIC (default) atau DYNAMIC
 *   ADMIN_PIN                 PIN halaman admin, 6-12 angka
 *   MIDTRANS_SERVER_KEY       (hanya DYNAMIC) Server Key Midtrans, RAHASIA
 *   MIDTRANS_IS_PRODUCTION    (hanya DYNAMIC) false (ubah ke true hanya setelah lolos uji)
 *
 * Status bayar dicek AKTIF ke Midtrans (saat halaman bertanya + pemicu berkala),
 * karena Web App Apps Script membalas dengan redirect 302 yang tidak didukung
 * webhook Midtrans. Jangan mengandalkan Notification URL ke script ini.
 */

function prop_(name) {
  var v = PropertiesService.getScriptProperties().getProperty(name);
  if (!v) throw new Error('Script Property belum diisi: ' + name);
  return v.trim();
}

function qrisMode_() {
  var v = PropertiesService.getScriptProperties().getProperty('QRIS_MODE');
  return String(v || 'STATIC').trim().toUpperCase() === 'DYNAMIC' ? 'dynamic' : 'static';
}

function isProd_() { return prop_('MIDTRANS_IS_PRODUCTION') === 'true'; }

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function doGet() { return json_({ ok: true, service: 'zahras-bakehouse' }); }

var MESSAGES = {
  INVALID_NAME: 'Nama harus 2–60 karakter.',
  INVALID_PHONE: 'Nomor WhatsApp tidak valid. Contoh: 081234567890.',
  INVALID_METHOD: 'Pilih metode pengambilan.',
  INVALID_ADDRESS: 'Alamat pengantaran belum lengkap.',
  TEXT_TOO_LONG: 'Alamat atau catatan terlalu panjang.',
  INVALID_ITEMS: 'Isi keranjang tidak valid.',
  ITEM_UNAVAILABLE: 'Ada menu yang sedang habis atau jumlahnya tidak valid.',
  TOTAL_TOO_LARGE: 'Untuk pesanan besar, silakan hubungi kami via WhatsApp.',
  RATE_LIMITED: 'Terlalu banyak pesanan belum dibayar. Coba lagi beberapa menit lagi.',
  PIN_WRONG: 'PIN salah.',
  PIN_LOCKED: 'Terlalu banyak percobaan. Coba lagi 15 menit lagi.',
  PIN_NOT_SET: 'ADMIN_PIN belum diisi dengan benar di Apps Script (6-12 angka).',
  ADMIN_DENIED: 'Sesi admin tidak berlaku. Masukkan PIN lagi.'
};

function doPost(e) {
  try {
    var body = JSON.parse(e.postData.contents);
    if (body.action === 'create') return json_({ ok: true, order: createOrder_(body) });
    if (body.action === 'status') return json_({ ok: true, status: orderStatus_(body.id) });
    if (body.action === 'receipt') return json_({ ok: true, receipt: receipt_(body.id) });
    if (body.action === 'admin_login') return json_({ ok: true, token: adminLogin_(body.pin) });
    if (body.action === 'admin_list') { requireAdmin_(body.token); return json_({ ok: true, orders: rpc_('zb_admin_orders', {}) }); }
    if (body.action === 'admin_set') { requireAdmin_(body.token); return json_({ ok: true, status: adminSet_(body.id, body.status) }); }
    return json_({ ok: false, error: 'Permintaan tidak dikenal.' });
  } catch (err) {
    console.error(err && err.stack || err);
    var msg = String(err && err.message || err);
    var code = Object.keys(MESSAGES).filter(function (k) { return msg.indexOf(k) > -1; })[0];
    return json_({ ok: false, code: code || null, error: code ? MESSAGES[code] : 'Server sedang bermasalah. Coba lagi atau pesan via WhatsApp.' });
  }
}

/** Memanggil fungsi database Supabase. */
function rpc_(fn, args) {
  args.p_token = prop_('BACKEND_TOKEN');
  var key = prop_('SUPABASE_PUBLISHABLE_KEY');
  var res = UrlFetchApp.fetch(prop_('SUPABASE_URL').replace(/\/$/, '') + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', headers: { apikey: key },
    payload: JSON.stringify(args), muteHttpExceptions: true
  });
  var text = res.getContentText();
  if (res.getResponseCode() >= 300) throw new Error('Supabase ' + res.getResponseCode() + ': ' + text);
  return text ? JSON.parse(text) : null;
}

function midtrans_(method, path, payload) {
  var base = isProd_() ? 'https://api.midtrans.com' : 'https://api.sandbox.midtrans.com';
  var options = {
    method: method, muteHttpExceptions: true,
    headers: {
      Accept: 'application/json',
      Authorization: 'Basic ' + Utilities.base64Encode(prop_('MIDTRANS_SERVER_KEY') + ':')
    }
  };
  if (payload) { options.contentType = 'application/json'; options.payload = JSON.stringify(payload); }
  return JSON.parse(UrlFetchApp.fetch(base + path, options).getContentText());
}

function createOrder_(body) {
  var order = rpc_('zb_create_order', {
    p_order: { request_id: body.request_id, customer: body.customer, items: body.items, mode: qrisMode_() }
  });

  if (order.reused) {
    // Pengiriman ulang: jangan menagih dua kali.
    if (order.status === 'pending' && (order.mode === 'static' || order.qr_string)) return publicOrder_(order);
    throw new Error('Pesanan sebelumnya belum selesai diproses: ' + order.code);
  }

  // Sakelar QRIS_MODE: mode statis tidak memanggil penyedia pembayaran.
  if (order.mode === 'static') return publicOrder_(order);
  return chargeMidtrans_(order);
}

/** QRIS dinamis lewat Midtrans Core API (aktif bila QRIS_MODE = DYNAMIC). */
function chargeMidtrans_(order) {
  var charge = midtrans_('post', '/v2/charge', {
    payment_type: 'qris',
    transaction_details: { order_id: order.code, gross_amount: order.total },
    item_details: order.items.map(function (i) {
      return { id: i.id.slice(0, 50), name: i.name.slice(0, 50), price: i.price, quantity: i.quantity };
    }),
    customer_details: { first_name: order.name, phone: order.phone },
    qris: { acquirer: 'gopay' },
    custom_expiry: { expiry_duration: 15, unit: 'minute' }
  });

  if (String(charge.status_code) !== '201' || !charge.qr_string) {
    rpc_('zb_set_status', { p_id: order.id, p_status: 'failed' });
    throw new Error('Midtrans: ' + charge.status_code + ' ' + charge.status_message);
  }

  var action = (charge.actions || []).filter(function (a) { return a.name === 'generate-qr-code'; })[0];
  return publicOrder_(rpc_('zb_set_qr', {
    p_id: order.id, p_qr: charge.qr_string, p_url: action ? action.url : null
  }));
}

/** Hanya kolom yang aman dikirim ke browser. */
function publicOrder_(o) {
  var out = { id: o.id, code: o.code, mode: o.mode, total: o.total, unique_code: o.unique_code, pay_amount: o.pay_amount,
    status: o.status, qr_string: o.qr_string, expires_at: o.expires_at };
  if (o.mode === 'dynamic' && o.qr_url && !isProd_()) out.sandbox_qr_url = o.qr_url;
  return out;
}

/** Menanyakan Midtrans lalu menyimpan hasilnya. */
function syncStatus_(order) {
  var res = midtrans_('get', '/v2/' + encodeURIComponent(order.code) + '/status');
  var next = null;
  var s = res.transaction_status;
  if (String(res.status_code) === '404') {
    if (Date.parse(order.expires_at) < Date.now()) next = 'expired';
  } else if (res.order_id === order.code) {
    if ((s === 'settlement' || s === 'capture') && Number(res.gross_amount) === order.total) next = 'paid';
    else if (s === 'expire') next = 'expired';
    else if (s === 'cancel' || s === 'deny' || s === 'failure') next = 'failed';
  }
  return next ? rpc_('zb_set_status', { p_id: order.id, p_status: next }) : order.status;
}

function orderStatus_(id) {
  checkId_(id);
  // Cache singkat agar polling tidak menghabiskan kuota.
  var cache = CacheService.getScriptCache();
  var hit = cache.get('st:' + id);
  if (hit) return hit;
  var order = rpc_('zb_get_order', { p_id: id });
  if (!order) throw new Error('INVALID_REQUEST');
  // Statis: status hanya diubah penjual lewat admin.html.
  var status = order.mode === 'static' || order.status === 'paid' ? order.status : syncStatus_(order);
  cache.put('st:' + id, status, status === 'pending' ? 5 : 60);
  return status;
}

function checkId_(id) {
  if (!/^[0-9a-f-]{36}$/i.test(String(id))) throw new Error('INVALID_REQUEST');
}

function receipt_(id) {
  checkId_(id);
  var r = rpc_('zb_receipt', { p_id: id });
  if (!r) throw new Error('INVALID_REQUEST');
  return r;
}

/* ---------- Admin ---------- */

function adminPin_() {
  var pin = String(PropertiesService.getScriptProperties().getProperty('ADMIN_PIN') || '').trim();
  if (!/^[0-9]{6,12}$/.test(pin)) throw new Error('PIN_NOT_SET');
  return pin;
}

/** Kunci perangkat turunan PIN. Mengganti ADMIN_PIN otomatis mencabut semua perangkat. */
function adminToken_() {
  return Utilities.base64Encode(Utilities.computeHmacSha256Signature('admin:' + adminPin_(), prop_('BACKEND_TOKEN')));
}

function adminLogin_(pin) {
  var lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    var cache = CacheService.getScriptCache();
    var fails = Number(cache.get('pinfail') || 0);
    if (fails >= 8) throw new Error('PIN_LOCKED');
    if (String(pin) !== adminPin_()) {
      cache.put('pinfail', String(fails + 1), 900);
      throw new Error('PIN_WRONG');
    }
    return adminToken_();
  } finally {
    lock.releaseLock();
  }
}

function requireAdmin_(token) {
  if (token !== adminToken_()) throw new Error('ADMIN_DENIED');
}

function adminSet_(id, status) {
  checkId_(id);
  if (status !== 'paid' && status !== 'expired') throw new Error('INVALID_REQUEST');
  var result = rpc_('zb_set_status', { p_id: id, p_status: status });
  CacheService.getScriptCache().remove('st:' + id);
  return result;
}

/** Dijalankan pemicu berkala: menangkap pembayaran walau pembeli sudah menutup halaman. */
function reconcilePending() {
  rpc_('zb_pending_orders', {}).forEach(function (o) {
    try { syncStatus_(o); } catch (err) { console.error(o.code + ': ' + err); }
  });
}

/** Hanya untuk mode DYNAMIC: jalankan SEKALI dari editor. */
function installTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'reconcilePending') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('reconcilePending').timeBased().everyMinutes(5).create();
}

/** Jalankan dari editor untuk memberi izin dan menguji koneksi Supabase. */
function testSetup() {
  console.log('Pesanan menunggu: ' + rpc_('zb_pending_orders', {}).length);
  adminPin_();
  console.log('Mode QRIS: ' + qrisMode_());
  if (qrisMode_() === 'dynamic') console.log('Midtrans produksi: ' + isProd_());
}
