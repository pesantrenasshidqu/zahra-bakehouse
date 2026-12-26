// Uji lokal: Code.gs asli + schema.sql asli (PostgreSQL), Midtrans ditiru.
// Prasyarat: database sudah berisi tests/stub.sql, schema.sql, dan token 'tokenuji'.
const fs = require('fs'), vm = require('vm'), cp = require('child_process'), assert = require('assert');
const PG = (process.env.PGARGS || '').split(' ').filter(Boolean);
const sql = q => cp.execFileSync('psql', [...PG, '-qtAX', '-v', 'ON_ERROR_STOP=1'], { input: q, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const lit = v => v === null ? 'null' : "$q$" + (typeof v === 'object' ? JSON.stringify(v) : v) + "$q$";
const mt = {}; let charges = 0, failCharge = false;
const reply = (code, body) => ({ getResponseCode: () => code, getContentText: () => body });
const props = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_PUBLISHABLE_KEY: 'pk', BACKEND_TOKEN: 'tokenuji', MIDTRANS_SERVER_KEY: 'sk', MIDTRANS_IS_PRODUCTION: 'false', QRIS_MODE: 'DYNAMIC', ADMIN_PIN: '482915' };
const cache = new Map();
const ctx = {
  console: { log() {}, error() {} }, JSON, Date, Object, String, Number, Error,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] }) },
  CacheService: { getScriptCache: () => ({ get: k => cache.get(k) || null, put: (k, v) => cache.set(k, v), remove: k => cache.delete(k) }) },
  ContentService: { MimeType: { JSON: 1 }, createTextOutput: s => ({ setMimeType: () => s }) },
  Utilities: { base64Encode: s => Buffer.from(s).toString('base64'),
    computeHmacSha256Signature: (v, k) => require('crypto').createHmac('sha256', k).update(v).digest() },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  UrlFetchApp: { fetch(url, o) {
    if (url.includes('/rest/v1/rpc/')) {
      const fn = url.split('/rpc/')[1];
      const args = Object.entries(JSON.parse(o.payload)).map(([k, v]) => k + ' => ' + lit(v)).join(', ');
      try { const out = sql(`set role anon; select to_jsonb(public.${fn}(${args}));`); return reply(200, out); }
      catch (e) { return reply(400, String(e.stderr)); }
    }
    if (url.endsWith('/v2/charge')) {
      const b = JSON.parse(o.payload); charges++;
      assert.strictEqual(b.item_details.reduce((s, i) => s + i.price * i.quantity, 0), b.transaction_details.gross_amount);
      if (failCharge) return reply(200, JSON.stringify({ status_code: '500', status_message: 'x' }));
      mt[b.transaction_details.order_id] = { status_code: '201', order_id: b.transaction_details.order_id, gross_amount: b.transaction_details.gross_amount + '.00', transaction_status: 'pending' };
      return reply(200, JSON.stringify({ status_code: '201', qr_string: 'UJI-' + b.transaction_details.order_id, actions: [{ name: 'generate-qr-code', url: 'https://example.test/qr' }] }));
    }
    const code = url.split('/v2/')[1].split('/')[0];
    return reply(200, JSON.stringify(mt[code] || { status_code: '404' }));
  } }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(__dirname + '/../apps-script/Code.gs', 'utf8'), ctx);
const call = body => JSON.parse(ctx.doPost({ postData: { contents: JSON.stringify(body) } }));
module.exports = { call, mt, cache, ctx, props, sql, charges: () => charges };

if (require.main === module) {
  const uuid = () => require('crypto').randomUUID();
  const base = (extra = {}) => ({ action: 'create', request_id: uuid(), customer: { name: 'Uji', phone: '081234567890', method: 'pickup' }, items: [{ sku: 'roti-bakar__keju', qty: 2, price: 1 }, { sku: 'churros-cokelat__reguler', qty: 1 }], ...extra });
  let n = 0; const t = (name, f) => { f(); n++; console.log('LULUS', name); };
  let req = base(), o;
  t('total dihitung server', () => { const r = call(req); assert(r.ok, r.error); o = r.order; assert.strictEqual(o.total, 40000); assert(o.sandbox_qr_url); assert(!('phone' in o)); });
  t('kirim ulang tidak menagih dua kali', () => { const r = call(req); assert.strictEqual(r.order.id, o.id); assert.strictEqual(charges, 1); });
  t('status pending', () => assert.strictEqual(call({ action: 'status', id: o.id }).status, 'pending'));
  t('nominal tidak cocok tidak dianggap lunas', () => { cache.clear(); mt[o.code].transaction_status = 'settlement'; mt[o.code].gross_amount = '1.00'; assert.strictEqual(call({ action: 'status', id: o.id }).status, 'pending'); });
  t('settlement -> paid + sinyal realtime', () => { cache.clear(); mt[o.code].gross_amount = '40000.00'; assert.strictEqual(call({ action: 'status', id: o.id }).status, 'paid'); assert.strictEqual(sql(`select payload->>'status' from realtime.log where topic='order:${o.id}'`), 'paid'); });
  t('paid bersifat final', () => assert.strictEqual(sql(`select public.zb_set_status('tokenuji','${o.id}','expired')`), 'paid'));
  t('pemicu berkala menandai expired', () => { const p = call(base()).order; mt[p.code].transaction_status = 'expire'; ctx.reconcilePending(); assert.strictEqual(sql(`select status from public.orders where id='${p.id}'`), 'expired'); });
  t('charge gagal -> failed', () => { failCharge = true; assert(!call(base()).ok); failCharge = false; assert.strictEqual(sql("select count(*) from public.orders where status='failed'"), '1'); });
  t('input salah ditolak', () => {
    for (const bad of [{ items: [] }, { items: [{ sku: 'tidak-ada', qty: 1 }] }, { items: [{ sku: 'roti-bakar__keju', qty: -1 }] }, { customer: { name: 'A', phone: '0812', method: 'pickup' } }, { customer: { name: 'Uji', phone: '081234567890', method: 'delivery', address: '' } }]) assert(!call(base(bad)).ok, JSON.stringify(bad));
  });
  t('maksimal 3 pesanan menunggu per nomor', () => { const r = [1, 2, 3, 4].map(() => call(base({ customer: { name: 'Spam', phone: '089999999999', method: 'pickup' } })).ok); assert.deepStrictEqual(r, [true, true, true, false]); });
  t('anon tidak bisa membaca/mengubah tabel', () => {
    for (const q of ['select * from public.orders', "update public.menu_items set price=1", 'select * from private.app_config']) assert.throws(() => sql('set role anon; ' + q), q);
    assert.strictEqual(sql('set role anon; select count(*) from public.menu_items'), '49');
  });
  t('token salah ditolak', () => assert.throws(() => sql("set role anon; select public.zb_pending_orders('salah')")));

  // ---------- Mode statis & admin ----------
  props.QRIS_MODE = 'STATIC'; delete props.MIDTRANS_SERVER_KEY; delete props.MIDTRANS_IS_PRODUCTION;
  sql("delete from public.orders");
  const before = charges; let a, token;
  t('statis: kode unik 101-499 tanpa memanggil Midtrans', () => {
    const r = call(base()); assert(r.ok, r.error); a = r.order;
    assert.strictEqual(a.mode, 'static'); assert(a.unique_code >= 101 && a.unique_code <= 499);
    assert.strictEqual(a.pay_amount, 40000 + a.unique_code); assert.strictEqual(charges, before);
  });
  t('statis: nominal tidak kembar', () => {
    const amounts = [a.pay_amount];
    for (let i = 0; i < 25; i++) amounts.push(call(base({ customer: { name: 'Uji', phone: '0813000000' + (10 + i), method: 'pickup' } })).order.pay_amount);
    assert.strictEqual(new Set(amounts).size, amounts.length);
  });
  t('statis: status tetap pending, pemicu tidak mengusik', () => { ctx.reconcilePending(); assert.strictEqual(call({ action: 'status', id: a.id }).status, 'pending'); });
  t('admin: tanpa token ditolak', () => { assert(!call({ action: 'admin_list' }).ok); assert(!call({ action: 'admin_set', token: 'x', id: a.id, status: 'paid' }).ok); });
  t('admin: PIN benar memberi kunci, daftar lengkap', () => {
    assert.strictEqual(call({ action: 'admin_login', pin: '000000' }).code, 'PIN_WRONG');
    token = call({ action: 'admin_login', pin: '482915' }).token; assert(token && !token.includes('482915'));
    const l = call({ action: 'admin_list', token }); assert(l.ok, l.error); assert.strictEqual(l.orders.length, 26);
    const o = l.orders.find(x => x.id === a.id); assert.strictEqual(o.pay_amount, a.pay_amount); assert.strictEqual(o.items.length, 2);
  });
  t('admin: tandai lunas langsung terlihat pembeli', () => { assert.strictEqual(call({ action: 'admin_set', token, id: a.id, status: 'paid' }).status, 'paid'); assert.strictEqual(call({ action: 'status', id: a.id }).status, 'paid'); });
  t('admin: batalkan -> expired, status lain ditolak', () => {
    const id = call({ action: 'admin_list', token }).orders[0].id;
    assert(!call({ action: 'admin_set', token, id, status: 'pending' }).ok);
    assert.strictEqual(call({ action: 'admin_set', token, id, status: 'expired' }).status, 'expired');
  });
  t('struk tanpa nomor HP dan alamat', () => { const r = call({ action: 'receipt', id: a.id }).receipt; assert.strictEqual(r.status, 'paid'); assert.strictEqual(r.pay_amount, a.pay_amount); assert(!('phone' in r) && !('address' in r)); });
  t('minuman bisa dipesan', () => assert.strictEqual(call(base({ items: [{ sku: 'es-teler-durian__reguler', qty: 1 }, { sku: 'milkshake__biscoff', qty: 1 }] })).order.total, 67000));
  t('PIN dikunci setelah 8 kali salah; perangkat lama tetap jalan', () => {
    cache.clear();
    for (let i = 0; i < 8; i++) call({ action: 'admin_login', pin: '111111' });
    assert.strictEqual(call({ action: 'admin_login', pin: '482915' }).code, 'PIN_LOCKED');
    assert(call({ action: 'admin_list', token }).ok);
  });
  t('ganti PIN mencabut kunci lama', () => { props.ADMIN_PIN = '739204'; assert.strictEqual(call({ action: 'admin_list', token }).code, 'ADMIN_DENIED'); });
  t('anon tidak bisa memanggil fungsi admin tanpa token', () => assert.throws(() => sql("set role anon; select public.zb_admin_orders('salah')")));
  console.log(n + ' uji lulus');
}
