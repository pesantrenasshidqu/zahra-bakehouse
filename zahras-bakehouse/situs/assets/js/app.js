// Katalog, keranjang, dan koneksi data menu.
(function () {
  const CFG = window.ZB_CONFIG;
  const $ = s => document.querySelector(s);
  const $$ = s => Array.from(document.querySelectorAll(s));
  const REMOTE_IMG = 'https://zahras-bakehouse.netlify.app/';
  const MAX_QTY = 50;

  const store = {
    get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
    set(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  };
  const rupiah = n => 'Rp ' + Number(n).toLocaleString('id-ID');
  const waLink = text => 'https://wa.me/' + CFG.WHATSAPP + '?text=' + encodeURIComponent(text);
  const isLive = Boolean(CFG.SUPABASE_URL && CFG.SUPABASE_PUBLISHABLE_KEY && CFG.APPS_SCRIPT_URL);
  const db = isLive && window.supabase
    ? window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } })
    : null;

  const index = new Map();
  window.ZB_MENU.forEach(m => m.variants.forEach(v => index.set(v.sku, { menu: m, v })));
  const label = sku => { const { menu, v } = index.get(sku); return menu.name + (v.variant ? ' — ' + v.variant : ''); };

  let cart = {};
  const saved = store.get('zb_cart') || {};
  Object.keys(saved).forEach(sku => {
    const q = Math.floor(saved[sku]);
    if (index.has(sku) && q > 0) cart[sku] = Math.min(q, MAX_QTY);
  });

  function el(tag, className, text) {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text != null) n.textContent = text;
    return n;
  }

  function withFallback(img) {
    img.addEventListener('error', function once() {
      img.removeEventListener('error', once);
      if (img.dataset.fallback) img.src = img.dataset.fallback;
    });
    if (img.complete && !img.naturalWidth && img.dataset.fallback) img.src = img.dataset.fallback;
  }

  let category = 'Semua';
  function renderFilter() {
    const box = $('#menu-filter');
    box.textContent = '';
    window.ZB_CATEGORIES.forEach(c => {
      const on = c === category;
      const b = el('button', 'rounded-full border px-4 py-2 text-sm font-semibold ' +
        (on ? 'border-primary bg-primary text-white' : 'border-border bg-card hover:border-primary'), c);
      b.type = 'button'; b.dataset.category = c;
      b.setAttribute('aria-pressed', String(on));
      box.append(b);
    });
  }

  function renderMenu() {
    const grid = $('#menu-grid');
    grid.textContent = '';
    window.ZB_MENU.filter(m => category === 'Semua' || m.category === category).forEach(m => {
      const li = el('li', 'overflow-hidden rounded-2xl border border-border bg-card shadow-sm');
      const img = el('img', 'aspect-[4/3] w-full bg-secondary object-cover');
      img.alt = m.name; img.loading = 'lazy';
      if (m.category === 'Makanan') img.dataset.fallback = REMOTE_IMG + m.image;
      withFallback(img);
      img.src = m.image;
      const body = el('div', 'p-4');
      body.append(el('h3', 'font-display text-xl font-bold', m.name));
      const list = el('ul', 'mt-2 divide-y divide-border');
      m.variants.forEach(v => {
        const row = el('li', 'flex items-center justify-between gap-3 py-2.5');
        const info = el('div');
        if (v.variant) info.append(el('p', 'text-sm font-medium', v.variant));
        info.append(el('p', 'text-sm font-bold text-primary', rupiah(v.price)));
        const btn = el('button', 'shrink-0 rounded-full bg-primary px-4 py-2 text-xs font-semibold text-white hover:bg-primary-dark disabled:bg-border disabled:text-muted-foreground', v.active ? '+ Tambah' : 'Habis');
        btn.type = 'button';
        btn.disabled = !v.active;
        btn.dataset.add = v.sku;
        btn.setAttribute('aria-label', (v.active ? 'Tambah ' : 'Habis: ') + label(v.sku));
        const left = el('div', 'flex items-center gap-3');
        if (v.thumb && m.variants.length > 1) {
          const t = el('img', 'h-12 w-12 rounded-xl bg-secondary object-cover');
          t.src = v.thumb; t.alt = ''; t.loading = 'lazy';
          left.append(t);
        }
        left.append(info);
        row.append(left, btn);
        list.append(row);
      });
      body.append(list);
      li.append(img, body);
      grid.append(li);
    });
  }

  const lines = () => Object.keys(cart).map(sku => ({ sku, qty: cart[sku], name: label(sku), price: index.get(sku).v.price }));
  const total = () => lines().reduce((s, l) => s + l.price * l.qty, 0);

  function renderCart() {
    const items = lines();
    const count = items.reduce((s, l) => s + l.qty, 0);
    $$('[data-cart-count]').forEach(n => { n.textContent = count; });
    const ul = $('#cart-items');
    ul.textContent = '';
    items.forEach(l => {
      const li = el('li', 'rounded-2xl border border-border bg-card p-3');
      li.append(el('p', 'text-sm font-semibold', l.name));
      const row = el('div', 'mt-2 flex items-center justify-between');
      const ctrl = el('div', 'flex items-center gap-3');
      [['−', -1, 'Kurangi '], ['+', 1, 'Tambah ']].forEach(([sym, d, aria], i) => {
        const b = el('button', 'h-8 w-8 rounded-full border border-border font-bold', sym);
        b.type = 'button'; b.dataset.step = d; b.dataset.sku = l.sku;
        b.setAttribute('aria-label', aria + l.name);
        ctrl.append(b);
        if (i === 0) ctrl.append(el('span', 'w-6 text-center text-sm font-semibold', l.qty));
      });
      row.append(ctrl, el('span', 'text-sm font-bold text-primary', rupiah(l.price * l.qty)));
      li.append(row);
      ul.append(li);
    });
    $('#cart-empty').hidden = count > 0;
    $('#checkout-form').hidden = count === 0;
    $('#cart-footer').hidden = count === 0;
    $('#cart-total').textContent = rupiah(total());
  }

  function change(sku, delta) {
    const q = Math.min(MAX_QTY, (cart[sku] || 0) + delta);
    if (q > 0) cart[sku] = q; else delete cart[sku];
    store.set('zb_cart', cart);
    renderCart();
  }

  function clearCart() { cart = {}; store.set('zb_cart', null); renderCart(); }

  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { t.hidden = true; }, 1800);
  }

  // Jam buka mengikuti WIB, tidak tergantung zona waktu perangkat.
  function isOpen(now) {
    const wib = new Date((now || new Date()).getTime() + 7 * 3600e3);
    const day = wib.getUTCDay();
    const h = wib.getUTCHours() + wib.getUTCMinutes() / 60;
    const [a, b] = day === 0 ? [9, 17] : day === 6 ? [8, 21] : [8, 20];
    return h >= a && h < b;
  }

  // Ambil harga & ketersediaan terbaru dari Supabase.
  async function syncMenu() {
    if (!db) return;
    const { data, error } = await db.from('menu_items').select('sku,price,active');
    if (error || !data || !data.length) return;
    data.forEach(r => {
      const hit = index.get(r.sku);
      if (hit) { hit.v.price = r.price; hit.v.active = r.active; }
    });
    Object.keys(cart).forEach(sku => { if (!index.get(sku).v.active) delete cart[sku]; });
    store.set('zb_cart', cart);
    renderMenu(); renderCart();
  }

  document.addEventListener('click', e => {
    const cat = e.target.closest('[data-category]');
    if (cat) { category = cat.dataset.category; renderFilter(); renderMenu(); return; }
    const add = e.target.closest('[data-add]');
    if (add) { change(add.dataset.add, 1); toast('Ditambahkan ke keranjang'); return; }
    const step = e.target.closest('[data-step]');
    if (step) { change(step.dataset.sku, Number(step.dataset.step)); return; }
    if (e.target.closest('[data-open-cart]')) {
      $('#closed-note').hidden = isOpen();
      $('#cart-dialog').showModal();
      return;
    }
    const close = e.target.closest('[data-close]');
    if (close) close.closest('dialog').close();
  });

  $$('[data-wa]').forEach(a => { a.href = waLink("Halo Zahra's Bakehouse, saya mau pesan. Boleh minta info menu dan ketersediaannya?"); });
  $$('img[data-fallback]').forEach(withFallback);
  $('#demo-banner').hidden = isLive;
  const isStatic = CFG.QRIS_MODE !== 'DYNAMIC';
  $('#pay-word').textContent = isStatic ? 'mudah' : 'otomatis';
  renderFilter(); renderMenu(); renderCart(); syncMenu();

  window.ZB = { CFG, $, $$, store, rupiah, waLink, isLive, db, lines, total, clearCart, syncMenu };
})();
