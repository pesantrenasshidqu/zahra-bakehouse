// Pemanggil backend Apps Script, dipakai toko, struk, dan admin.
// text/plain agar browser tidak mengirim preflight yang tidak didukung Apps Script.
window.ZB_API = async function (payload) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), 30000);
  try {
    const res = await fetch(window.ZB_CONFIG.APPS_SCRIPT_URL, {
      method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(payload), signal: ctl.signal
    });
    const data = await res.json();
    if (!data.ok) {
      const err = new Error(data.error || 'Terjadi kesalahan.');
      err.fromServer = true; err.code = data.code;
      throw err;
    }
    return data;
  } finally { clearTimeout(t); }
};
