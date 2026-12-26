// Isi tiga nilai pertama setelah setup (lihat README.md).
// Ketiganya MEMANG publik. Jangan pernah menaruh Server Key Midtrans,
// secret key Supabase, atau BACKEND_TOKEN di file ini.
window.ZB_CONFIG = {
  SUPABASE_URL: 'https://rjfkkeznythqcgkznvus.supabase.co',
  SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_cK6aWOYthWBpnkJ_XBIHoA_QTCn88qJ',
  APPS_SCRIPT_URL: 'https://script.google.com/macros/s/AKfycbxcCdwxP52QU06sTkbeGl_KaYDhMnBD0VHK_RPN9aheiLUdXIq9yF2KnVNz1q0kxNLQGw/exec',
  WHATSAPP: '6285188434499',
  // 'STATIC'  = gambar img/qris.jpg + kode unik, diverifikasi manual di admin.html
  // 'DYNAMIC' = QRIS Midtrans otomatis (Script Property QRIS_MODE juga harus 'DYNAMIC')
  QRIS_MODE: 'STATIC'
};