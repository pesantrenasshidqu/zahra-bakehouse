// Checkout, tampilan QRIS, dan pemantauan status (Realtime + polling).
(function () {
  const api = window.ZB_API;
  const { CFG, $, $$, store, rupiah, waLink, isLive, db, lines, total, clearCart, syncMenu } = window.ZB;
  // Statis menunggu verifikasi manual, jadi cukup jarang dicek (Realtime tetap memicu).
  const POLL_MS = { dynamic: 8000, static: 30000 };
  const DEFAULT_MODE = CFG.QRIS_MODE === 'DYNAMIC' ? 'dynamic' : 'static';
  const form = $('#checkout-form');
  let order = store.get('zb_order');
  let channel, pollTimer, tickTimer, checking = false;
  const isStatic = () => order.mode === 'static';
  // Pesanan tersimpan yang sudah lewat sehari tidak ditampilkan lagi.
  if (order && order.mode === 'static' && Date.parse(order.expires_at) < Date.now()) { order = null; store.set('zb_order', null); }

  const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
    : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, c => (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16)));

  // request_id yang sama dipakai bila pengiriman diulang, supaya tidak jadi pesanan ganda.
  let attempt = null;
  function requestId(body) {
    const key = JSON.stringify(body);
    if (!attempt || attempt.key !== key) attempt = { key, id: uuid() };
    return attempt.id;
  }

  const fail = msg => { const p = $('#form-error'); p.textContent = msg || ''; p.hidden = !msg; };

  $$('input[name="method"]').forEach(r => r.addEventListener('change', () => {
    const delivery = form.elements.method.value === 'delivery';
    $('#address-field').hidden = !delivery;
    form.elements.address.required = delivery;
  }));

  form.addEventListener('submit', async e => {
    e.preventDefault();
    fail('');
    if (order && order.status === 'pending' && Date.parse(order.expires_at) > Date.now()) {
      // Mode statis: pembeli boleh memilih membuat pesanan baru.
      if (!isStatic() || !window.confirm('Pesanan ' + order.code + ' belum dikonfirmasi. Tetap buat pesanan baru?')) {
        $('#cart-dialog').close();
        showPayment();
        return;
      }
      stopWatch();
    }
    const f = form.elements;
    const body = {
      customer: {
        name: f.name.value.trim(), phone: f.phone.value.trim(), method: f.method.value,
        address: f.method.value === 'delivery' ? f.address.value.trim() : '', note: f.note.value.trim()
      },
      items: lines().map(l => ({ sku: l.sku, qty: l.qty }))
    };
    if (!body.items.length) return;
    const btn = $('#pay-button');
    btn.disabled = true; btn.textContent = 'Membuat QRIS…';
    try {
      const summary = lines();
      if (isLive) {
        order = (await api({ action: 'create', request_id: requestId(body), ...body })).order;
      } else {
        const code = DEFAULT_MODE === 'static' ? 101 + Math.floor(Math.random() * 399) : 0;
        order = {
          id: uuid(), code: 'DEMO-' + Date.now().toString().slice(-6), mode: DEFAULT_MODE, status: 'pending',
          total: total(), unique_code: code, pay_amount: total() + code,
          qr_string: 'DEMO ZAHRA BAKEHOUSE - BUKAN QRIS PEMBAYARAN',
          expires_at: new Date(Date.now() + 15 * 60e3).toISOString()
        };
      }
      order.items = summary;
      order.customer = body.customer;
      store.set('zb_order', order);
      attempt = null;
      clearCart();
      $('#cart-dialog').close();
      showPayment();
    } catch (err) {
      fail(err.fromServer ? err.message : 'Gagal menghubungi server. Periksa koneksi lalu coba lagi.');
      syncMenu();
    } finally {
      btn.disabled = false; btn.textContent = 'Bayar dengan QRIS';
      updateResume();
    }
  });

  function drawQr(text) {
    const qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    $('#qr-box').innerHTML = qr.createSvgTag({ cellSize: 4, margin: 8, scalable: true });
  }

  function confirmText() {
    const c = order.customer;
    return [
      "Halo Zahra's Bakehouse, saya sudah membayar pesanan " + order.code + (isLive ? '' : ' (DEMO)') + '.',
      ...order.items.map(i => '- ' + i.qty + 'x ' + i.name),
      'Subtotal: ' + rupiah(order.total),
      order.unique_code ? 'Kode unik: ' + rupiah(order.unique_code) : '',
      'Total transfer: ' + rupiah(order.pay_amount),
      'Nama: ' + c.name,
      c.method === 'delivery' ? 'Diantar ke: ' + c.address : 'Ambil sendiri',
      c.note ? 'Catatan: ' + c.note : '',
      isLive ? 'Struk: ' + new URL('struk.html?id=' + order.id, location.href).href : '',
      isStatic() ? '(Bukti bayar saya lampirkan di chat ini.)' : ''
    ].filter(Boolean).join('\n');
  }

  function showPayment() {
    $('#pay-code').textContent = order.code;
    $('#pay-amount').textContent = rupiah(order.pay_amount);
    const pending = order.status === 'pending';
    $('#pay-amount').hidden = pending && isStatic();
    $('#pay-static').hidden = !(pending && isStatic());
    $('#pay-pending').hidden = !(pending && !isStatic());
    $('#pay-result').hidden = pending;
    const dlg = $('#pay-dialog');
    if (!dlg.open) dlg.showModal();
    if (!pending) showResult();
    else if (isStatic()) showStatic();
    else showDynamic();
    updateResume();
  }

  // QRIS statis: gambar tetap + nominal berkode unik, diverifikasi penjual.
  function showStatic() {
    const img = $('#static-qr');
    img.hidden = !isLive;
    if (isLive) img.src = 'img/qris.jpg';
    $('#static-demo').hidden = isLive;
    $('#save-qr').hidden = !isLive;
    $('#static-amount').textContent = rupiah(order.pay_amount);
    $('#static-breakdown').textContent = 'Pesanan ' + rupiah(order.total) + ' + kode unik ' + rupiah(order.unique_code) + ' (untuk verifikasi)';
    $('#copy-amount').textContent = 'Salin Nominal';
    $('#paid-wa').href = waLink(confirmText());
    watch();
  }

  // QRIS dinamis (Midtrans): kode dibuat per pesanan, status otomatis.
  function showDynamic() {
    drawQr(order.qr_string);
    const sb = $('#sandbox-box');
    sb.hidden = !order.sandbox_qr_url;
    sb.textContent = order.sandbox_qr_url ? 'SANDBOX — tempel URL ini di simulator QRIS Midtrans: ' + order.sandbox_qr_url : '';
    $('#check-button').textContent = isLive ? 'Cek status pembayaran' : 'Simulasikan pembayaran berhasil (demo)';
    watch();
  }

  async function copyAmount() {
    const text = String(order.pay_amount);
    let ok = true;
    try { await navigator.clipboard.writeText(text); }
    catch (e) {
      const t = document.createElement('textarea');
      t.value = text;
      $('#pay-dialog').append(t);
      t.select();
      ok = document.execCommand('copy');
      t.remove();
    }
    $('#copy-amount').textContent = ok ? 'Tersalin ✓' : 'Gagal, salin manual: ' + text;
  }

  function showResult() {
    const paid = order.status === 'paid';
    $('#result-text').textContent = paid
      ? (isLive ? 'Pembayaran diterima. Terima kasih!' : 'Simulasi berhasil. Tidak ada uang yang berpindah.')
      : 'Pesanan kedaluwarsa atau dibatalkan. Silakan buat pesanan baru. Bila saldo sudah terpotong, hubungi kami.';
    const a = $('#confirm-wa');
    a.href = waLink(paid ? confirmText() : "Halo Zahra's Bakehouse, saya butuh bantuan untuk pesanan " + order.code + '.');
    a.textContent = paid ? 'Konfirmasi via WhatsApp' : 'Hubungi via WhatsApp';
  }

  function setStatus(status) {
    if (!order || order.status === status || status === 'pending') return;
    order.status = status;
    store.set('zb_order', order);
    stopWatch();
    showPayment();
  }

  // Status selalu diambil dari server; sinyal Realtime hanya memicu pengecekan.
  async function check() {
    if (!isLive || !order || checking) return;
    checking = true;
    const id = order.id;
    try {
      const data = await api({ action: 'status', id });
      if (order && order.id === id) setStatus(data.status);
    } catch (e) { /* dicoba lagi pada putaran berikutnya */ }
    finally { checking = false; }
  }

  function tick() {
    const left = Math.max(0, Math.floor((Date.parse(order.expires_at) - Date.now()) / 1000));
    $('#pay-timer').textContent = String(Math.floor(left / 60)).padStart(2, '0') + ':' + String(left % 60).padStart(2, '0');
    if (left === 0) {
      if (!isLive) setStatus('expired');
      else check();
    }
  }

  function watch() {
    stopWatch();
    if (!isStatic()) {
      tick();
      tickTimer = setInterval(tick, 1000);
    }
    if (!isLive) return;
    pollTimer = setInterval(check, POLL_MS[order.mode] || POLL_MS.dynamic);
    if (db) channel = db.channel('order:' + order.id).on('broadcast', { event: 'status' }, check).subscribe();
    check();
  }

  function stopWatch() {
    clearInterval(tickTimer); clearInterval(pollTimer);
    if (channel) { db.removeChannel(channel); channel = null; }
  }

  function updateResume() {
    $('#resume-button').hidden = !order || $('#pay-dialog').open;
    if (order) $('#resume-button').textContent = order.status === 'pending' ? 'Lanjutkan pembayaran' : 'Lihat pesanan terakhir';
  }

  $('#check-button').addEventListener('click', () => (isLive ? check() : setStatus('paid')));
  $('#copy-amount').addEventListener('click', copyAmount);
  $('#resume-button').addEventListener('click', () => { showPayment(); });
  $('#pay-dialog').addEventListener('close', () => {
    // Pesanan selesai tidak perlu disimpan lagi; yang masih menunggu tetap dipantau.
    if (order && order.status !== 'pending') { order = null; store.set('zb_order', null); }
    updateResume();
  });

  updateResume();
  if (order && order.status === 'pending') watch();
})();
