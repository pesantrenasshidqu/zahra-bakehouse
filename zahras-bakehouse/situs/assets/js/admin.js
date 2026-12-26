// Panel penjual. PIN dikirim sekali; yang disimpan di perangkat adalah kunci turunannya.
(function () {
  const CFG = window.ZB_CONFIG;
  const $ = id => document.getElementById(id);
  const KEY = 'zb_admin';
  const POLL_MS = 20000;
  const rupiah = n => 'Rp ' + Number(n).toLocaleString('id-ID');
  const read = () => { try { return localStorage.getItem(KEY); } catch (e) { return null; } };
  const write = v => { try { v ? localStorage.setItem(KEY, v) : localStorage.removeItem(KEY); } catch (e) {} };

  let token = read(), seen = null, timer, channel, db, audio, loading = false, again = false;

  const notice = msg => { $('notice').textContent = msg || ''; $('notice').hidden = !msg; };

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  // Browser hanya mengizinkan suara setelah layar disentuh.
  function enableSound() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    audio = audio || new Ctx();
    audio.resume().then(() => { $('sound').textContent = 'Suara aktif ✓'; });
  }

  function beep() {
    if (navigator.vibrate) navigator.vibrate([200, 100, 200]);
    if (!audio || audio.state !== 'running') return;
    [0, 0.25].forEach(at => {
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880;
      g.gain.setValueAtTime(0.3, audio.currentTime + at);
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + at + 0.2);
      o.connect(g).connect(audio.destination);
      o.start(audio.currentTime + at);
      o.stop(audio.currentTime + at + 0.2);
    });
  }

  async function keepAwake() {
    try { if (navigator.wakeLock) await navigator.wakeLock.request('screen'); } catch (e) {}
  }

  function card(o) {
    const li = el('li', 'rounded-2xl border border-border bg-card p-4');
    const top = el('div', 'flex justify-between text-xs text-muted-foreground');
    top.append(el('span', 'font-semibold', o.code),
      el('span', '', new Date(o.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })));
    li.append(top, el('p', 'mt-2 text-3xl font-bold text-primary', rupiah(o.pay_amount)));
    if (o.unique_code) li.append(el('p', 'text-xs text-muted-foreground', 'Pesanan ' + rupiah(o.total) + ' + kode unik ' + o.unique_code));
    if (o.mode === 'dynamic') li.append(el('p', 'text-xs text-muted-foreground', 'QRIS dinamis: lunas otomatis'));
    const who = el('p', 'mt-2 text-sm font-semibold', o.name + ' · ');
    const wa = el('a', 'text-primary underline', o.phone);
    wa.href = 'https://wa.me/' + o.phone; wa.target = '_blank'; wa.rel = 'noopener';
    who.append(wa);
    li.append(who);
    const items = el('ul', 'mt-1 text-sm');
    (o.items || []).forEach(i => items.append(el('li', '', i.qty + '× ' + i.name)));
    li.append(items, el('p', 'mt-1 text-sm text-muted-foreground', o.method === 'delivery' ? 'Diantar: ' + o.address : 'Ambil sendiri'));
    if (o.note) li.append(el('p', 'text-sm text-muted-foreground', 'Catatan: ' + o.note));
    const actions = el('div', 'mt-3 flex gap-2');
    const paid = el('button', 'flex-[2] rounded-full bg-wa py-3 font-bold text-[#06351A] disabled:opacity-50', 'Tandai Lunas');
    const cancel = el('button', 'flex-1 rounded-full border border-border py-3 text-sm font-semibold disabled:opacity-50', 'Batalkan');
    const act = async status => {
      paid.disabled = cancel.disabled = true;
      try {
        await window.ZB_API({ action: 'admin_set', token, id: o.id, status });
        notice('');
        await load();
      } catch (e) {
        handle(e);
        paid.disabled = cancel.disabled = false;
      }
    };
    paid.type = cancel.type = 'button';
    paid.onclick = () => act('paid');
    cancel.onclick = () => { if (window.confirm('Batalkan pesanan ' + o.code + ' (' + rupiah(o.pay_amount) + ')?')) act('expired'); };
    actions.append(paid, cancel);
    li.append(actions);
    return li;
  }

  function handle(e) {
    if (e.code === 'ADMIN_DENIED') { logout(); }
    notice(e.fromServer ? e.message : 'Koneksi bermasalah. Dicoba lagi otomatis.');
  }

  async function load() {
    if (!token) return;
    if (loading) { again = true; return; }
    loading = true;
    try {
      const { orders } = await window.ZB_API({ action: 'admin_list', token });
      if (seen && orders.some(o => !seen.has(o.id))) beep();
      seen = new Set([...(seen || []), ...orders.map(o => o.id)]);
      $('orders').replaceChildren(...orders.map(card));
      $('empty').hidden = orders.length > 0;
      document.title = (orders.length ? '(' + orders.length + ') ' : '') + "Admin Pesanan — Zahra's Bakehouse";
      $('updated').textContent = orders.length + ' menunggu · diperbarui ' + new Date().toLocaleTimeString('id-ID');
      notice('');
    } catch (e) { handle(e); }
    finally {
      loading = false;
      if (again) { again = false; load(); }
    }
  }

  function start() {
    $('login').hidden = true;
    $('panel').hidden = false;
    seen = null;
    load();
    timer = setInterval(load, POLL_MS);
    if (window.supabase && CFG.SUPABASE_URL) {
      db = db || window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_PUBLISHABLE_KEY, { auth: { persistSession: false } });
      channel = db.channel('admin-orders').on('broadcast', { event: 'changed' }, load).subscribe();
    }
    keepAwake();
  }

  function logout() {
    token = null;
    write(null);
    clearInterval(timer);
    if (channel) { db.removeChannel(channel); channel = null; }
    $('panel').hidden = true;
    $('login').hidden = false;
  }

  $('login').addEventListener('submit', async e => {
    e.preventDefault();
    enableSound();
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      token = (await window.ZB_API({ action: 'admin_login', pin: $('pin').value.trim() })).token;
      write(token);
      $('pin').value = '';
      notice('');
      start();
    } catch (err) {
      notice(err.fromServer ? err.message : 'Gagal menghubungi server.');
    } finally { btn.disabled = false; }
  });

  $('sound').addEventListener('click', () => { enableSound(); setTimeout(beep, 100); keepAwake(); });
  document.addEventListener('click', () => { if (token) enableSound(); }, { once: true });
  $('logout').addEventListener('click', logout);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && token) { load(); keepAwake(); } });

  if (!CFG.APPS_SCRIPT_URL) notice('Server belum dihubungkan: isi assets/js/config.js terlebih dahulu.');
  else if (token) start();
  else $('login').hidden = false;
})();
