(async function () {
  const $ = id => document.getElementById(id);
  const rupiah = n => 'Rp ' + Number(n).toLocaleString('id-ID');
  const row = (parent, tag, left, right, cls) => {
    const el = document.createElement(tag);
    el.className = 'flex justify-between gap-3 py-1.5 ' + (cls || '');
    [left, right].forEach(t => { const s = document.createElement('span'); s.textContent = t; el.append(s); });
    parent.append(el);
  };
  const id = new URLSearchParams(location.search).get('id');
  if (!id) { $('message').textContent = 'Tautan struk tidak lengkap.'; return; }
  try {
    const r = (await window.ZB_API({ action: 'receipt', id })).receipt;
    $('code').textContent = r.code;
    $('meta').textContent = new Date(r.created_at).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' }) + ' WIB · ' +
      r.name + ' · ' + (r.method === 'delivery' ? 'Diantar' : 'Ambil sendiri');
    $('status').textContent = { paid: 'LUNAS', pending: 'MENUNGGU VERIFIKASI PEMBAYARAN' }[r.status] || 'DIBATALKAN / KEDALUWARSA';
    r.items.forEach(i => row($('items'), 'li', i.qty + '× ' + i.name, rupiah(i.qty * i.price)));
    row($('totals'), 'div', 'Subtotal', rupiah(r.total));
    if (r.unique_code) row($('totals'), 'div', 'Kode unik', rupiah(r.unique_code));
    row($('totals'), 'div', 'Total transfer', rupiah(r.pay_amount), 'font-bold text-primary');
    $('message').hidden = true;
    $('receipt').hidden = false;
  } catch (e) {
    $('message').textContent = 'Struk tidak dapat dimuat. Periksa tautan atau koneksi.';
  }
})();
