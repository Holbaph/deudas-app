// core.js — caché local (localStorage) y utilidades. Sin llamadas de red: es la
// "última foto conocida" de los datos, para poder mostrar algo incluso sin conexión.
// La fuente de verdad real vive en el Worker/GitHub (ver api.js).

const Utils = {
  escapeHtml(str) {
    return String(str ?? '').replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[c]));
  },
  formatDateTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return d.toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  },
  formatDate(isoDate) {
    if (!isoDate) return '';
    const d = new Date(isoDate + 'T00:00:00');
    if (isNaN(d)) return isoDate;
    return d.toLocaleDateString('es-CL', { day: '2-digit', month: 'long', year: 'numeric' });
  },
  timeAgo(iso) {
    if (!iso) return 'nunca';
    const ms = Date.now() - new Date(iso).getTime();
    if (ms < 0 || isNaN(ms)) return '';
    const min = Math.floor(ms / 60000);
    if (min < 1) return 'hace un momento';
    if (min < 60) return `hace ${min} min`;
    const hrs = Math.floor(min / 60);
    if (hrs < 24) return `hace ${hrs} h`;
    const days = Math.floor(hrs / 24);
    return `hace ${days} d`;
  },
  todayIso() {
    return new Date().toISOString().slice(0, 10);
  },
  formatMonto(amount) {
    const n = Number(amount) || 0;
    return '$' + n.toLocaleString('es-CL');
  },
};

const Cache = {
  META_KEY: 'dd_meta_v1',

  getMeta() {
    try { return JSON.parse(localStorage.getItem(this.META_KEY) || '{}'); }
    catch (e) { return {}; }
  },
  setMeta(patch) {
    localStorage.setItem(this.META_KEY, JSON.stringify({ ...this.getMeta(), ...patch }));
  },

  getDebts() {
    try { return JSON.parse(localStorage.getItem('dd_debts_v1') || '[]'); }
    catch (e) { return []; }
  },
  setDebts(list) {
    localStorage.setItem('dd_debts_v1', JSON.stringify(list));
  },

  getUsers() {
    try { return JSON.parse(localStorage.getItem('dd_users_v1') || '[]'); }
    catch (e) { return []; }
  },
  setUsers(list) {
    localStorage.setItem('dd_users_v1', JSON.stringify(list));
  },

  getLastSync() {
    return this.getMeta().lastSync || null;
  },
  setLastSync(iso) {
    this.setMeta({ lastSync: iso });
  },

  // Limpia todo lo cacheado (deudas/usuarios), pero no borra la config de PIN/Face ID
  // ni el tema — eso es del dispositivo, no de la cuenta.
  clearDataOnly() {
    const keep = new Set(['dd_pin_v1', 'dd_biometric_v1']);
    const themeKeep = this.getMeta().tema;
    Object.keys(localStorage)
      .filter((k) => k.startsWith('dd_') && !keep.has(k))
      .forEach((k) => localStorage.removeItem(k));
    if (themeKeep) this.setMeta({ tema: themeKeep });
  },
};
