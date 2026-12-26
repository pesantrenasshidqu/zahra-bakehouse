window.ZB_CONFIG = {
  SUPABASE_URL: 'https://rjfkkeznythqcgkznvus.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_cK6aWOYthWBpnkJ_XBIHoA_QTCn88qJ', // jangan pakai secret/service_role
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbxcCdwxP52QU06sTkbeGl_KaYDhMnBD0VHK_RPN9aheiLUdXIq9yF2KnVNz1q0kxNLQGw/exec' // opsional: notifikasi order baru
};
const $ = s => document.querySelector(s);
const rp = n => 'Rp' + Number(n).toLocaleString('id-ID');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
async function rpc(fn, args = {}) {
  const c = window.ZB_CONFIG;
  const r = await fetch(`${c.SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: c.SUPABASE_PUBLISHABLE_KEY, 'Content-Type': 'application/json' },
    body: JSON.stringify(args)
  });
  const t = await r.text(), d = t ? JSON.parse(t) : null;
  if (!r.ok) throw new Error(d?.message || 'Gagal terhubung ke server');
  return d;
}
