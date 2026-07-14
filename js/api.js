// api.js — único lugar que le habla al Worker (fetch cross-origin). El Worker es el
// único que conoce el token de GitHub; este archivo nunca habla con GitHub directo.
//
// IMPORTANTE: reemplaza API_BASE_URL por la URL real de tu Worker desplegado
// (ver worker/README.md → "wrangler deploy" te la entrega, algo como
// https://deudas-worker.tuusuario.workers.dev).
const API_BASE_URL = 'https://deudas-worker.pablo-hernandez003.workers.dev';

const Api = {
  // app.js puede engancharse acá para forzar logout/login cuando el Worker
  // responde 401 (token vencido o revocado del lado servidor).
  onUnauthorized: null,
  // app.js engancha acá el overlay de carga — se dispara solo en escrituras (POST/PATCH/
  // DELETE), no en lecturas (GET), para no tapar la pantalla en cada refresco silencioso.
  onRequestStart: null,
  onRequestEnd: null,
  _blocked: false,

  async _request(path, { method = 'GET', body, auth = true, adminSecret, blocking } = {}) {
    const shouldBlock = blocking !== undefined ? blocking : method !== 'GET';

    // Guardia sincrónica: si ya hay una escritura en curso, se rechaza la nueva de
    // inmediato (antes de tocar la red) — así un doble-tap mientras se está guardando
    // una deuda/pago/etc. no termina creando el registro dos veces.
    if (shouldBlock) {
      if (this._blocked) throw new Error('Espera a que termine la acción anterior.');
      this._blocked = true;
      if (typeof this.onRequestStart === 'function') this.onRequestStart();
    }

    try {
      const headers = { 'Content-Type': 'application/json' };
      if (auth) {
        const token = Session.token();
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      if (adminSecret) headers['X-Admin-Secret'] = adminSecret;

      let res;
      try {
        res = await fetch(API_BASE_URL + path, {
          method, headers, body: body !== undefined ? JSON.stringify(body) : undefined,
        });
      } catch (e) {
        throw new Error('Sin conexión con el servidor. Revisa tu internet e intenta de nuevo.');
      }

      if (res.status === 401 && auth) {
        if (typeof this.onUnauthorized === 'function') this.onUnauthorized();
        throw new Error('Tu sesión expiró, inicia sesión de nuevo.');
      }

      let data = null;
      try { data = await res.json(); } catch (e) { /* respuesta vacía */ }

      if (!res.ok) throw new Error((data && data.error) || `Error del servidor (${res.status})`);
      return data;
    } finally {
      if (shouldBlock) {
        this._blocked = false;
        if (typeof this.onRequestEnd === 'function') this.onRequestEnd();
      }
    }
  },

  login(username, password) {
    return this._request('/api/auth/login', { method: 'POST', auth: false, body: { username, password } });
  },
  logout() {
    return this._request('/api/auth/logout', { method: 'POST' });
  },
  me() {
    return this._request('/api/auth/me');
  },

  // Crear cuenta directamente: abierto a cualquier usuario logueado (adminSecret solo
  // se usa una vez, para la primerísima cuenta admin, sin sesión todavía).
  createUser({ username, password, displayName, email }, adminSecret) {
    return this._request('/api/users', { method: 'POST', body: { username, password, displayName, email }, adminSecret });
  },
  updateUser(targetUsername, { newUsername, newPassword, newDisplayName }) {
    return this._request(`/api/users/${encodeURIComponent(targetUsername)}`, { method: 'PATCH', body: { newUsername, newPassword, newDisplayName } });
  },
  listUsers() {
    return this._request('/api/users/list');
  },
  // Solo admin.
  listUsersFull() {
    return this._request('/api/users');
  },
  setUserStatus(targetUsername, active) {
    return this._request(`/api/users/${encodeURIComponent(targetUsername)}/estado`, { method: 'PATCH', body: { active } });
  },
  deleteUser(targetUsername) {
    return this._request(`/api/users/${encodeURIComponent(targetUsername)}`, { method: 'DELETE' });
  },

  // Invitaciones: cualquier usuario logueado puede generar una; canjearla no requiere
  // sesión (es justamente cómo se consigue una).
  createInvite() {
    return this._request('/api/invites', { method: 'POST' });
  },
  redeemInvite(token, { username, password, displayName, email }) {
    return this._request(`/api/invites/${token}/redeem`, { method: 'POST', auth: false, body: { username, password, displayName, email } });
  },

  listDebts() {
    return this._request('/api/debts');
  },
  createDebt({ description, amount, counterparty, role, installments, proofImage }) {
    return this._request('/api/debts', { method: 'POST', body: { description, amount, counterparty, role, installments, proofImage } });
  },
  updateDebt(debtId, { description, amount, installments }) {
    return this._request(`/api/debts/${debtId}`, { method: 'PATCH', body: { description, amount, installments } });
  },
  deleteDebt(debtId) {
    return this._request(`/api/debts/${debtId}`, { method: 'DELETE' });
  },
  payDebt(debtId, { paidAt, voucherImage }) {
    return this._request(`/api/debts/${debtId}/pagar`, { method: 'PATCH', body: { paidAt, voucherImage } });
  },
  markSeen(debtId) {
    return this._request(`/api/debts/${debtId}/visto`, { method: 'PATCH', blocking: false });
  },
  getImage(imageId) {
    return this._request(`/api/images/${imageId}`);
  },
};
