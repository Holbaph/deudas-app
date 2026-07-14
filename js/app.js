// app.js — vistas, navegación y wiring. Sin dependencias externas.
// Dominio plano (no hay jerarquía como en Notas de Reuniones): 3 tabs — Debo / Me deben /
// Historial — más Ajustes. El detalle de cada deuda se abre en un sheet, no en una
// pantalla nueva.

let activeTab = 'debo';
let appStarted = false;
let debtDetailId = null; // deuda mostrada en el sheet de detalle (para poder recargar tras pagar/editar)

// ---------- Boot / sesión ----------
function protegida() {
  return Lock.isEnabled() || Biometric.isEnabled();
}

function boot() {
  applyTheme(Cache.getMeta().tema || 'auto');
  applyAccent(Cache.getMeta().acento || 'azul');
  applyBgTone(Cache.getMeta().tono || 'neutro');
  applyFont(Cache.getMeta().fuente || 'sistema');
  wireLock();
  wireLogin();
  wireInviteScreen();
  addPasswordToggles(document.getElementById('loginScreen'));
  addPasswordToggles(document.getElementById('inviteScreen'));
  Api.onUnauthorized = forceLogout;
  Api.onRequestStart = showLoadingOverlay;
  Api.onRequestEnd = hideLoadingOverlay;

  // Si el link trae ?invite=TOKEN, siempre se prioriza el registro por invitación —
  // incluso si ya había una sesión abierta en este dispositivo (podría ser otro
  // integrante de la familia usando el mismo celular para sumarse).
  const inviteToken = new URLSearchParams(location.search).get('invite');
  if (inviteToken) { showInviteScreen(inviteToken); return; }

  if (!Session.isValid()) { showLogin(); return; }
  if (protegida()) mostrarPantallaBloqueo();
  else { document.documentElement.classList.remove('locked-boot'); startApp(); }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && Session.isValid() && protegida()) mostrarPantallaBloqueo();
  });
}

function mostrarPantallaBloqueo() {
  Lock.showOverlay();
  document.getElementById('lockPinSection').style.display = Lock.isEnabled() ? '' : 'none';
  document.getElementById('btnUsarFaceId').style.display = Biometric.isEnabled() ? '' : 'none';
  document.getElementById('lockSubtitle').textContent = Lock.isEnabled() && Biometric.isEnabled()
    ? 'Usa Face ID / Touch ID o tu PIN para continuar'
    : Biometric.isEnabled() ? 'Usa Face ID / Touch ID para continuar' : 'Ingresa tu PIN para continuar';
  if (Biometric.isEnabled()) intentarBiometrico();
}

async function intentarBiometrico() {
  try {
    const ok = await Biometric.verificar();
    if (ok) { Lock.hideOverlay(); startApp(); }
  } catch (e) { /* el usuario canceló o falló, se queda en la pantalla de bloqueo */ }
}

function showLogin() {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.add('visible');
  Lock.hideOverlay();
}
function hideLogin() {
  document.getElementById('loginScreen').classList.remove('visible');
}

function forceLogout() {
  Session.clear();
  Cache.clearDataOnly();
  showLogin();
}

// ---------- Registro por invitación (?invite=TOKEN) ----------
function showInviteScreen(token) {
  document.getElementById('app').classList.add('hidden');
  document.getElementById('loginScreen').classList.remove('visible');
  document.getElementById('inviteScreen').classList.add('visible');
  document.getElementById('inviteScreen').dataset.token = token;
}
function hideInviteScreen() {
  document.getElementById('inviteScreen').classList.remove('visible');
  // Limpia el ?invite= de la URL para que un refresh no vuelva a mostrar esta pantalla.
  const url = new URL(location.href);
  url.searchParams.delete('invite');
  history.replaceState(null, '', url.toString());
}
function wireInviteScreen() {
  document.getElementById('btnInviteCrear').addEventListener('click', doRedeemInvite);
}
async function doRedeemInvite() {
  const token = document.getElementById('inviteScreen').dataset.token;
  const displayName = document.getElementById('inviteNombre').value.trim();
  const username = document.getElementById('inviteUsuario').value.trim();
  const email = document.getElementById('inviteCorreo').value.trim();
  const password = document.getElementById('inviteClave').value;
  const password2 = document.getElementById('inviteClave2').value;
  const errEl = document.getElementById('inviteError');
  errEl.classList.add('hidden');

  if (!username || !password) { errEl.textContent = 'Completa usuario y clave.'; errEl.classList.remove('hidden'); return; }
  if (password !== password2) { errEl.textContent = 'Las claves no coinciden.'; errEl.classList.remove('hidden'); return; }

  try {
    const res = await Api.redeemInvite(token, { username, password, displayName, email: email || undefined });
    Session.set(res);
    hideInviteScreen();
    ['inviteNombre', 'inviteUsuario', 'inviteCorreo', 'inviteClave', 'inviteClave2'].forEach((id) => { document.getElementById(id).value = ''; });
    await maybeOfferLockSetup();
    startApp();
  } catch (e) {
    errEl.textContent = e.message || 'No se pudo crear la cuenta.';
    errEl.classList.remove('hidden');
  }
}

function wireLogin() {
  document.getElementById('btnLogin').addEventListener('click', doLogin);
  document.getElementById('loginPassword').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doLogin();
  });
}

async function doLogin() {
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  errEl.classList.add('hidden');
  if (!username || !password) { errEl.textContent = 'Completa usuario y clave.'; errEl.classList.remove('hidden'); return; }
  const btn = document.getElementById('btnLogin');
  btn.disabled = true;
  try {
    const res = await Api.login(username, password);
    Session.set(res);
    hideLogin();
    document.getElementById('loginUsername').value = '';
    document.getElementById('loginPassword').value = '';
    await maybeOfferLockSetup();
    startApp();
  } catch (e) {
    errEl.textContent = e.message || 'No se pudo iniciar sesión.';
    errEl.classList.remove('hidden');
  } finally {
    btn.disabled = false;
  }
}

async function maybeOfferLockSetup() {
  if (Lock.isEnabled() || Biometric.isEnabled()) return;
  const bioDisponible = await Biometric.isAvailable();
  openSheet(`
    <h2>Acceso rápido</h2>
    <p class="muted">¿Activar ${bioDisponible ? 'PIN o Face ID / Touch ID' : 'un PIN'} para no tener que escribir tu clave cada vez que abras la app en este dispositivo? Puedes cambiarlo luego en Ajustes → Seguridad.</p>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fLockAhora">Activar ahora</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Ahora no</button>
    </div>
  `);
  document.getElementById('fLockAhora').addEventListener('click', () => {
    closeSheet();
    abrirFormPin(false);
  });
}

async function startApp() {
  document.getElementById('app').classList.remove('hidden');
  if (!appStarted) {
    appStarted = true;
    wireNav();
    wireSheetOverlay();
    wireImageViewer();
    wireAjustesEstaticos();
    startAutoRefresh();
  }
  switchTab('debo');
  try {
    const me = await Api.me();
    document.getElementById('cuentaInfo').textContent = `Conectado como ${me.displayName || me.username} (@${me.username})${me.isAdmin ? ' · Admin' : ''}`;
    const s = Session.get();
    if (s) Session.set({ ...s, user: { ...s.user, isAdmin: me.isAdmin, displayName: me.displayName } });
  } catch (e) { /* onUnauthorized ya maneja 401 */ }
  await refreshDebts();
  await refreshUsers();
}

// ---------- Navegación por tabs ----------
function wireNav() {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
  document.getElementById('btnRefresh').addEventListener('click', doRefresh);
  document.getElementById('fab').addEventListener('click', openCrearDeudaSheet);
  document.getElementById('btnNotificaciones').addEventListener('click', openNotificacionesSheet);
}

// ---------- Panel de notificaciones (esquina superior derecha) ----------
async function openNotificacionesSheet() {
  await refreshDebts(); // pide lo último antes de mostrar el panel, no confía solo en la caché
  const me = Session.username();
  const usuarios = Cache.getUsers();
  const nombreDe = (u) => (usuarios.find((x) => x.username === u) || {}).displayName || u;
  const nuevas = misDeudas()
    .filter((d) => d.assignee === me && d.status === 'pending' && !d.seenByAssignee)
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

  if (!nuevas.length) {
    openSheet(`
      <h2>Notificaciones</h2>
      <div class="empty-state">No tienes deudas nuevas pendientes. 🎉</div>
      <div class="sheet-actions"><button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button></div>
    `);
    return;
  }

  openSheet(`
    <h2>Notificaciones</h2>
    <div class="deuda-list">
      ${nuevas.map((d) => `
        <button class="deuda-card deuda-nueva" data-id="${d.id}">
          <span class="deuda-card-icon">💸</span>
          <span class="card-main">
            <span class="card-title">${Utils.escapeHtml(d.description)}</span>
            <span class="card-sub">Le debes a ${Utils.escapeHtml(nombreDe(d.creator))} · ${Utils.timeAgo(d.createdAt)}</span>
          </span>
          <span class="deuda-monto">${Utils.formatMonto(d.amount)}</span>
        </button>
      `).join('')}
    </div>
    <div class="sheet-actions" style="margin-top:14px">
      <button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button>
    </div>
  `);
  document.querySelectorAll('#sheetContent .deuda-card').forEach((btn) => {
    btn.addEventListener('click', () => { closeSheet(); switchTab('debo'); abrirDetalleDeuda(btn.dataset.id); });
  });
}

// ---------- Auto-actualización en segundo plano ----------
// No hay push real (base = GitHub + Worker sin websockets), así que "tiempo real" acá
// significa: refrescar solo mientras la pestaña/app está visible, cada cierto intervalo,
// más un refresco inmediato al volver a primer plano (desbloquear el celular, volver de
// otra app). Nunca corre con la app cerrada o el celular bloqueado.
//
// En el celular, un setInterval "de fondo" es poco confiable: el navegador lo pausa o
// lo espacia mucho para ahorrar batería apenas la pantalla se atenúa o el usuario deja
// de tocar la pantalla, aunque la app siga técnicamente abierta. Por eso NO dependemos
// solo del timer: también se refresca cada vez que la app vuelve a primer plano
// (visibilitychange/focus/pageshow) y cada vez que se cambia de pestaña (switchTab).
const AUTO_REFRESH_MS = 15000;

function puedeAutoRefrescar() {
  return Session.isValid() && !document.getElementById('lockOverlay').classList.contains('visible');
}

function startAutoRefresh() {
  setInterval(() => {
    if (document.visibilityState === 'visible' && puedeAutoRefrescar()) silentRefreshIfStale();
  }, AUTO_REFRESH_MS);

  ['visibilitychange', 'focus', 'pageshow'].forEach((evento) => {
    (evento === 'visibilitychange' ? document : window).addEventListener(evento, () => {
      if (document.visibilityState === 'visible' && puedeAutoRefrescar()) silentRefreshIfStale();
    });
  });
}

function switchTab(tab) {
  activeTab = tab;
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.view').forEach((v) => v.classList.add('hidden'));
  document.getElementById('view-' + tab).classList.remove('hidden');

  const titles = { debo: 'Debo', medeben: 'Me deben', historial: 'Historial', ajustes: 'Ajustes' };
  document.getElementById('topTitle').textContent = titles[tab] || 'Deudas';
  document.getElementById('btnRefresh').classList.toggle('hidden', tab === 'ajustes');
  document.getElementById('fab').classList.toggle('hidden', tab === 'ajustes');

  if (tab === 'ajustes') renderAjustes();
  else { renderTabs(); silentRefreshIfStale(); }
  updateSyncStatus();
}

// Refresca en segundo plano (sin overlay ni toast) al cambiar de pestaña, pero sin
// pasarse pidiéndole datos al servidor si el usuario está tocando las pestañas seguido.
let lastSilentRefresh = 0;
function silentRefreshIfStale() {
  const now = Date.now();
  if (now - lastSilentRefresh < 5000) return;
  lastSilentRefresh = now;
  refreshDebts();
  refreshUsers();
}

function updateSyncStatus() {
  const el = document.getElementById('syncStatus');
  if (activeTab === 'ajustes') { el.textContent = ''; return; }
  const last = Cache.getLastSync();
  el.textContent = last ? `Actualizado ${Utils.timeAgo(last)}` : 'Sin sincronizar aún — toca ↻';
}

async function doRefresh() {
  showToast('Actualizando…');
  try {
    await refreshDebts();
    await refreshUsers();
    showToast('Actualizado');
  } catch (e) { showToast(e.message || 'No se pudo actualizar'); }
}

// ---------- Deudas: fetch + derivación de listas ----------
async function refreshDebts() {
  try {
    const res = await Api.listDebts();
    Cache.setDebts(res.debts);
    Cache.setLastSync(new Date().toISOString());
    renderTabs();
    updateSyncStatus();
  } catch (e) { renderTabs(); }
}

async function refreshUsers() {
  try {
    const res = await Api.listUsers();
    Cache.setUsers(res.users);
  } catch (e) { /* se queda con lo cacheado */ }
}

function misDeudas() {
  const me = Session.username();
  return Cache.getDebts().filter((d) => d.creator === me || d.assignee === me);
}

function renderTabs() {
  const me = Session.username();
  const all = misDeudas();
  const debo = all.filter((d) => d.assignee === me && d.status === 'pending')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const meDeben = all.filter((d) => d.creator === me && d.status === 'pending')
    .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  const historial = all.filter((d) => d.status === 'paid')
    .sort((a, b) => new Date(b.paidAt) - new Date(a.paidAt));

  const nuevas = debo.filter((d) => !d.seenByAssignee).length;
  const badge = document.getElementById('badgeDebo');
  if (nuevas > 0) { badge.textContent = nuevas; badge.classList.remove('hidden'); }
  else badge.classList.add('hidden');

  const badgeNotif = document.getElementById('badgeNotificaciones');
  if (nuevas > 0) { badgeNotif.textContent = nuevas > 9 ? '9+' : nuevas; badgeNotif.classList.remove('hidden'); }
  else badgeNotif.classList.add('hidden');

  renderDebtList('deboList', debo, 'debo');
  renderDebtList('medebenList', meDeben, 'medeben');
  renderDebtList('historialList', historial, 'historial');
}

function renderDebtList(containerId, list, kind) {
  const el = document.getElementById(containerId);
  if (!list.length) {
    const msgs = {
      debo: 'No tienes deudas pendientes. 🎉',
      medeben: 'Nadie te debe nada pendiente por ahora.',
      historial: 'Aún no hay deudas saldadas.',
    };
    el.innerHTML = `<div class="empty-state">${msgs[kind]}</div>`;
    return;
  }
  const usuarios = Cache.getUsers();
  const nombreDe = (u) => (usuarios.find((x) => x.username === u) || {}).displayName || u;

  el.innerHTML = list.map((d) => {
    const contraparte = kind === 'medeben' ? nombreDe(d.assignee) : nombreDe(d.creator);
    const label = kind === 'medeben' ? `Le prestaste a ${Utils.escapeHtml(contraparte)}` :
      kind === 'debo' ? `Le debes a ${Utils.escapeHtml(contraparte)}` :
      `${d.creator === Session.username() ? 'Le prestaste a' : 'Le debías a'} ${Utils.escapeHtml(contraparte)}`;
    const fecha = kind === 'historial' ? `Pagada el ${Utils.formatDate((d.paidAt || '').slice(0, 10))}` : Utils.timeAgo(d.createdAt);
    const esNueva = kind === 'debo' && !d.seenByAssignee;
    const cuotasTxt = d.installments ? ` · En ${d.installments} cuotas` : '';
    return `
      <button class="deuda-card ${esNueva ? 'deuda-nueva' : ''}" data-id="${d.id}">
        <span class="deuda-card-icon">${kind === 'historial' ? '✅' : '💸'}</span>
        <span class="card-main">
          <span class="card-title">${Utils.escapeHtml(d.description)}</span>
          <span class="card-sub">${label} · ${fecha}${cuotasTxt}</span>
        </span>
        <span class="deuda-monto">${Utils.formatMonto(d.amount)}</span>
      </button>
    `;
  }).join('');

  el.querySelectorAll('.deuda-card').forEach((btn) => {
    btn.addEventListener('click', () => abrirDetalleDeuda(btn.dataset.id));
  });
}

// ---------- Detalle de deuda (sheet) ----------
async function abrirDetalleDeuda(debtId) {
  const d = misDeudas().find((x) => x.id === debtId);
  if (!d) return;
  debtDetailId = debtId;
  const me = Session.username();
  const usuarios = Cache.getUsers();
  const nombreDe = (u) => (usuarios.find((x) => x.username === u) || {}).displayName || u;
  const soyAsignado = d.assignee === me;
  const soyQuienRegistro = d.recordedBy === me;
  const puedoEditar = soyQuienRegistro;
  const puedoCancelar = soyQuienRegistro || Session.isAdmin();

  openSheet(`
    <h2>${Utils.escapeHtml(d.description)}</h2>
    <p class="muted">${Utils.formatMonto(d.amount)} · ${d.status === 'paid' ? 'Saldada' : 'Pendiente'}${d.installments ? ` · En ${d.installments} cuotas` : ' · Pago único'}</p>
    <p class="muted">De <b>${Utils.escapeHtml(nombreDe(d.creator))}</b> a <b>${Utils.escapeHtml(nombreDe(d.assignee))}</b> · creada ${Utils.timeAgo(d.createdAt)}</p>
    ${d.proofImage ? `<p class="muted" style="margin-top:10px">Comprobante de compra</p><div class="imagen-grid imagen-grid-mini" id="detalleFotoComprobante"></div>` : ''}
    ${d.status === 'paid' ? `
      <p class="muted" style="margin-top:14px">Pagada el ${Utils.formatDate((d.paidAt || '').slice(0, 10))}</p>
      ${d.voucherImage ? `<p class="muted">Voucher de pago</p><div class="imagen-grid imagen-grid-mini" id="detalleFotoVoucher"></div>` : ''}
    ` : ''}
    <div class="sheet-actions" style="margin-top:16px">
      ${d.status === 'pending' && soyAsignado ? '<button class="btn btn-primary full" id="fMarcarPagada">Marcar como pagada</button>' : ''}
      ${d.status === 'pending' && puedoEditar ? '<button class="btn btn-secondary full" id="fEditarDeuda">Editar</button>' : ''}
      ${d.status === 'pending' && puedoCancelar ? '<button class="btn btn-danger full" id="fCancelarDeuda">Cancelar deuda</button>' : ''}
      <button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button>
    </div>
  `);

  if (d.proofImage) fillDetailImage('detalleFotoComprobante', d.proofImage.id);
  if (d.status === 'paid' && d.voucherImage) fillDetailImage('detalleFotoVoucher', d.voucherImage.id);

  const btnPagar = document.getElementById('fMarcarPagada');
  if (btnPagar) btnPagar.addEventListener('click', () => { closeSheet(); abrirFormPagar(d); });
  const btnEditar = document.getElementById('fEditarDeuda');
  if (btnEditar) btnEditar.addEventListener('click', () => { closeSheet(); abrirEditarDeudaSheet(d); });
  const btnCancelar = document.getElementById('fCancelarDeuda');
  if (btnCancelar) btnCancelar.addEventListener('click', () => {
    closeSheet();
    confirmarBorrar(`¿Cancelar la deuda "${d.description}"? No se puede deshacer.`, async () => {
      try {
        await Api.deleteDebt(d.id);
        showToast('Deuda cancelada');
        await refreshDebts();
      } catch (e) { showToast(e.message || 'No se pudo cancelar la deuda'); }
    });
  });

  // El asignado marca la deuda como "vista" al abrir su detalle (badge de nuevas).
  if (soyAsignado && d.status === 'pending' && !d.seenByAssignee) {
    try {
      await Api.markSeen(d.id);
      const list = Cache.getDebts();
      const idx = list.findIndex((x) => x.id === d.id);
      if (idx >= 0) { list[idx].seenByAssignee = true; Cache.setDebts(list); renderTabs(); }
    } catch (e) { /* no crítico */ }
  }
}

async function fillDetailImage(containerId, imageId) {
  const el = document.getElementById(containerId);
  if (!el) return;
  el.innerHTML = `<div class="imagen-thumb-wrap"><div class="imagen-thumb-loading">⏳</div></div>`;
  const wrap = el.querySelector('.imagen-thumb-wrap');
  let url = await Photos.getCachedURL(imageId);
  if (!url) {
    try {
      const res = await Api.getImage(imageId);
      const blob = Photos.base64ToBlob(res.dataBase64, res.mimeType);
      await Photos.cacheBlob(imageId, blob);
      url = URL.createObjectURL(blob);
    } catch (e) { return; }
  }
  if (!wrap.isConnected) return;
  wrap.innerHTML = `<img class="imagen-thumb" src="${url}" alt="">`;
  wrap.querySelector('img').addEventListener('click', () => openImageViewer(url));
}

function confirmarBorrar(mensaje, onConfirm) {
  openSheet(`
    <h2>Confirmar</h2>
    <p class="muted">${mensaje}</p>
    <div class="sheet-actions">
      <button class="btn btn-danger full" id="fConfirmarBorrar">Sí, confirmar</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fConfirmarBorrar').addEventListener('click', async () => {
    closeSheet();
    await onConfirm();
  });
}

// ---------- Crear deuda ----------
let nuevaDeudaFoto = null; // { file } pendiente de subir, elegido antes de guardar
let nuevaDeudaRol = 'acreedor'; // 'acreedor' = le presté (me deben) · 'deudor' = le debo

function openCrearDeudaSheet() {
  nuevaDeudaFoto = null;
  nuevaDeudaRol = 'acreedor';
  const usuarios = Cache.getUsers().filter((u) => u.username !== Session.username());
  if (!usuarios.length) {
    openSheet(`
      <h2>Nueva deuda</h2>
      <p class="muted">Todavía no hay otro usuario en la app con quien registrar una deuda. Pídele al administrador que cree una cuenta en Ajustes.</p>
      <div class="sheet-actions"><button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button></div>
    `);
    return;
  }
  openSheet(`
    <h2>Nueva deuda</h2>
    <div class="form-group">
      <label>Tipo de registro</label>
      <div class="segmented" id="fDRolGroup">
        <button type="button" class="segmented-btn active" data-rol="acreedor">Le presté (me deben)</button>
        <button type="button" class="segmented-btn" data-rol="deudor">Le debo</button>
      </div>
    </div>
    <div class="form-group"><label>Descripción</label><input type="text" id="fDDesc" placeholder="Ej: Compra supermercado"></div>
    <div class="form-group"><label>Monto</label><input type="number" id="fDMonto" inputmode="numeric" placeholder="0"></div>
    <div class="form-group">
      <label>Con quién</label>
      <select id="fDContraparte">${usuarios.map((u) => `<option value="${Utils.escapeHtml(u.username)}">${Utils.escapeHtml(u.displayName || u.username)}</option>`).join('')}</select>
    </div>
    <div class="form-group">
      <label>Tipo de pago</label>
      <div class="segmented" id="fDCuotasGroup">
        <button type="button" class="segmented-btn active" data-tipo="unico">Pago único</button>
        <button type="button" class="segmented-btn" data-tipo="cuotas">En cuotas</button>
      </div>
    </div>
    <div class="form-group hidden" id="fDCuotasCantidadGroup">
      <label>¿Cuántas cuotas?</label>
      <input type="number" id="fDCuotasCantidad" inputmode="numeric" min="2" step="1" value="2">
    </div>
    <div class="form-group">
      <label>Foto de comprobante (opcional)</label>
      <button type="button" class="btn btn-secondary full" id="fDFotoBtn">📷 Elegir foto</button>
      <p class="muted" id="fDFotoNombre"></p>
      <input type="file" id="fDFotoInput" accept="image/*" capture="environment" hidden>
    </div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fDGuardar">Crear deuda</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fDRolGroup').querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      nuevaDeudaRol = btn.dataset.rol;
      document.getElementById('fDRolGroup').querySelectorAll('.segmented-btn').forEach((b) => b.classList.toggle('active', b === btn));
    });
  });
  document.getElementById('fDCuotasGroup').querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('fDCuotasGroup').querySelectorAll('.segmented-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('fDCuotasCantidadGroup').classList.toggle('hidden', btn.dataset.tipo !== 'cuotas');
    });
  });
  document.getElementById('fDFotoBtn').addEventListener('click', () => document.getElementById('fDFotoInput').click());
  document.getElementById('fDFotoInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) { nuevaDeudaFoto = file; document.getElementById('fDFotoNombre').textContent = file.name; }
  });
  document.getElementById('fDGuardar').addEventListener('click', crearDeuda);
}

async function crearDeuda() {
  const description = document.getElementById('fDDesc').value.trim();
  const amount = Number(document.getElementById('fDMonto').value);
  const counterparty = document.getElementById('fDContraparte').value;
  const esCuotas = document.querySelector('#fDCuotasGroup .segmented-btn.active').dataset.tipo === 'cuotas';
  const installments = esCuotas ? Number(document.getElementById('fDCuotasCantidad').value) : null;
  if (!description) return showToast('Escribe una descripción');
  if (!amount || amount <= 0) return showToast('Ingresa un monto válido');
  if (!counterparty) return showToast('Elige con quién es la deuda');
  if (esCuotas && (!Number.isInteger(installments) || installments < 2)) return showToast('El número de cuotas debe ser 2 o más');

  let proofImage;
  try {
    if (nuevaDeudaFoto) {
      const compressed = await Photos.compress(nuevaDeudaFoto);
      const dataBase64 = await Photos.blobToBase64(compressed);
      proofImage = { filename: nuevaDeudaFoto.name || 'comprobante.jpg', mimeType: 'image/jpeg', dataBase64 };
    }
    const res = await Api.createDebt({ description, amount, counterparty, role: nuevaDeudaRol, installments, proofImage });
    if (nuevaDeudaFoto && res.debt.proofImage) {
      const compressed = await Photos.compress(nuevaDeudaFoto);
      await Photos.cacheBlob(res.debt.proofImage.id, compressed);
    }
    closeSheet();
    showToast('Deuda creada');
    await refreshDebts();
  } catch (e) { showToast(e.message || 'No se pudo crear la deuda'); }
}

// ---------- Editar deuda ----------
function abrirEditarDeudaSheet(d) {
  const esCuotasInicial = !!d.installments;
  openSheet(`
    <h2>Editar deuda</h2>
    <div class="form-group"><label>Descripción</label><input type="text" id="fEdDesc" value="${Utils.escapeHtml(d.description)}"></div>
    <div class="form-group"><label>Monto</label><input type="number" id="fEdMonto" inputmode="numeric" value="${d.amount}"></div>
    <div class="form-group">
      <label>Tipo de pago</label>
      <div class="segmented" id="fEdCuotasGroup">
        <button type="button" class="segmented-btn ${esCuotasInicial ? '' : 'active'}" data-tipo="unico">Pago único</button>
        <button type="button" class="segmented-btn ${esCuotasInicial ? 'active' : ''}" data-tipo="cuotas">En cuotas</button>
      </div>
    </div>
    <div class="form-group ${esCuotasInicial ? '' : 'hidden'}" id="fEdCuotasCantidadGroup">
      <label>¿Cuántas cuotas?</label>
      <input type="number" id="fEdCuotasCantidad" inputmode="numeric" min="2" step="1" value="${d.installments || 2}">
    </div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fEdGuardar">Guardar cambios</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fEdCuotasGroup').querySelectorAll('.segmented-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.getElementById('fEdCuotasGroup').querySelectorAll('.segmented-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('fEdCuotasCantidadGroup').classList.toggle('hidden', btn.dataset.tipo !== 'cuotas');
    });
  });
  document.getElementById('fEdGuardar').addEventListener('click', async () => {
    const description = document.getElementById('fEdDesc').value.trim();
    const amount = Number(document.getElementById('fEdMonto').value);
    const esCuotas = document.querySelector('#fEdCuotasGroup .segmented-btn.active').dataset.tipo === 'cuotas';
    const installments = esCuotas ? Number(document.getElementById('fEdCuotasCantidad').value) : null;
    if (!description) return showToast('Escribe una descripción');
    if (!amount || amount <= 0) return showToast('Ingresa un monto válido');
    if (esCuotas && (!Number.isInteger(installments) || installments < 2)) return showToast('El número de cuotas debe ser 2 o más');
    try {
      await Api.updateDebt(d.id, { description, amount, installments });
      closeSheet();
      showToast('Deuda actualizada');
      await refreshDebts();
    } catch (e) { showToast(e.message || 'No se pudo actualizar la deuda'); }
  });
}

// ---------- Marcar como pagada ----------
let pagoFoto = null;

function abrirFormPagar(d) {
  pagoFoto = null;
  openSheet(`
    <h2>Marcar como pagada</h2>
    <p class="muted">${Utils.escapeHtml(d.description)} · ${Utils.formatMonto(d.amount)}</p>
    <div class="form-group"><label>Fecha de pago</label><input type="date" id="fPgFecha" value="${Utils.todayIso()}"></div>
    <div class="form-group">
      <label>Foto de voucher (opcional)</label>
      <button type="button" class="btn btn-secondary full" id="fPgFotoBtn">📷 Elegir foto</button>
      <p class="muted" id="fPgFotoNombre"></p>
      <input type="file" id="fPgFotoInput" accept="image/*" capture="environment" hidden>
    </div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fPgGuardar">Confirmar pago</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fPgFotoBtn').addEventListener('click', () => document.getElementById('fPgFotoInput').click());
  document.getElementById('fPgFotoInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) { pagoFoto = file; document.getElementById('fPgFotoNombre').textContent = file.name; }
  });
  document.getElementById('fPgGuardar').addEventListener('click', () => confirmarPago(d));
}

async function confirmarPago(d) {
  const paidAt = document.getElementById('fPgFecha').value || Utils.todayIso();
  try {
    let voucherImage;
    if (pagoFoto) {
      const compressed = await Photos.compress(pagoFoto);
      const dataBase64 = await Photos.blobToBase64(compressed);
      voucherImage = { filename: pagoFoto.name || 'voucher.jpg', mimeType: 'image/jpeg', dataBase64 };
    }
    const res = await Api.payDebt(d.id, { paidAt, voucherImage });
    if (pagoFoto && res.debt.voucherImage) {
      const compressed = await Photos.compress(pagoFoto);
      await Photos.cacheBlob(res.debt.voucherImage.id, compressed);
    }
    closeSheet();
    showToast('Deuda marcada como pagada');
    await refreshDebts();
  } catch (e) { showToast(e.message || 'No se pudo registrar el pago'); }
}

// ---------- Visor de imagen ----------
function wireImageViewer() {
  document.getElementById('btnCloseViewer').addEventListener('click', closeImageViewer);
  document.getElementById('imageViewer').addEventListener('click', (e) => {
    if (e.target.id === 'imageViewer') closeImageViewer();
  });
}
function openImageViewer(url) {
  document.getElementById('viewerImg').src = url;
  document.getElementById('imageViewer').classList.remove('hidden');
}
function closeImageViewer() {
  document.getElementById('imageViewer').classList.add('hidden');
  document.getElementById('viewerImg').src = '';
}

// ---------- Overlay de carga (evita doble-tap mientras se guarda algo) ----------
function showLoadingOverlay() {
  document.getElementById('loadingOverlay').classList.remove('hidden');
}
function hideLoadingOverlay() {
  document.getElementById('loadingOverlay').classList.add('hidden');
}

// ---------- Sheets genéricos ----------
function wireSheetOverlay() {
  document.getElementById('sheetOverlay').addEventListener('click', (e) => {
    if (e.target.id === 'sheetOverlay') closeSheet();
  });
}
function openSheet(html) {
  document.getElementById('sheetContent').innerHTML = html;
  document.getElementById('sheetOverlay').classList.remove('hidden');
  addPasswordToggles(document.getElementById('sheetContent'));
}

// ---------- Ojito de "mostrar clave" en cualquier input de contraseña ----------
function addPasswordToggles(root) {
  (root || document).querySelectorAll('input[type="password"]').forEach((input) => {
    if (input.dataset.toggleWired) return;
    input.dataset.toggleWired = '1';
    const wrap = document.createElement('div');
    wrap.className = 'password-wrap';
    input.parentNode.insertBefore(wrap, input);
    wrap.appendChild(input);
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'password-toggle';
    btn.setAttribute('aria-label', 'Mostrar clave');
    btn.textContent = '👁';
    btn.addEventListener('click', () => {
      const showing = input.type === 'text';
      input.type = showing ? 'password' : 'text';
      btn.textContent = showing ? '👁' : '🙈';
      btn.setAttribute('aria-label', showing ? 'Mostrar clave' : 'Ocultar clave');
    });
    wrap.appendChild(btn);
  });
}
function closeSheet() {
  document.getElementById('sheetOverlay').classList.add('hidden');
  document.getElementById('sheetContent').innerHTML = '';
}
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(t._timer);
  t._timer = setTimeout(() => t.classList.add('hidden'), 2400);
}

// ---------- Ajustes ----------
function wireAjustesEstaticos() {
  document.getElementById('btnLogout').addEventListener('click', doLogout);
  document.getElementById('btnCrearUsuario').addEventListener('click', openCrearUsuarioSheet);
  document.getElementById('btnInvitarQr').addEventListener('click', openInvitarQrSheet);
  wireThemeGrid();
  wireAccentGrid();
  wireBgToneGrid();
  wireFontGrid();
  wireLockButtons();
}

async function doLogout() {
  try { await Api.logout(); } catch (e) { /* aunque falle la red, se cierra sesión local */ }
  forceLogout();
}

function renderAjustes() {
  const esAdmin = Session.isAdmin();
  document.getElementById('gestionUsuariosBlock').classList.toggle('hidden', !esAdmin);
  if (esAdmin) renderGestionUsuarios();
  refreshLockUI();
}

async function renderGestionUsuarios() {
  const el = document.getElementById('gestionUsuariosList');
  el.innerHTML = '<div class="empty-state">Cargando…</div>';
  let usuarios;
  try { usuarios = (await Api.listUsersFull()).users; }
  catch (e) { el.innerHTML = '<div class="empty-state">No se pudo cargar la lista de usuarios</div>'; return; }

  el.innerHTML = usuarios.map((u) => `
    <div class="maestro-row">
      <span>
        ${Utils.escapeHtml(u.displayName || u.username)} <span class="muted">@${Utils.escapeHtml(u.username)}</span>
        ${u.isAdmin ? ' · <b>Admin</b>' : ''}
        ${u.status === 'inactive' ? ' · <span style="color:var(--red)">Inactivo</span>' : ''}
      </span>
      <span class="maestro-actions" style="display:flex;gap:6px">
        <button class="icon-action" data-editar-usuario="${Utils.escapeHtml(u.username)}">✏️</button>
        ${!u.isAdmin ? `<button class="icon-action" data-toggle-usuario="${Utils.escapeHtml(u.username)}" data-activo="${u.status !== 'inactive'}">${u.status === 'inactive' ? '✅' : '🚫'}</button>` : ''}
        ${!u.isAdmin ? `<button class="icon-action" data-eliminar-usuario="${Utils.escapeHtml(u.username)}" style="color:var(--red)">🗑️</button>` : ''}
      </span>
    </div>
  `).join('') || '<div class="empty-state">Sin usuarios</div>';

  el.querySelectorAll('[data-editar-usuario]').forEach((btn) => {
    btn.addEventListener('click', () => openEditarUsuarioSheet(btn.dataset.editarUsuario));
  });
  el.querySelectorAll('[data-toggle-usuario]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const username = btn.dataset.toggleUsuario;
      const estaActivo = btn.dataset.activo === 'true';
      try {
        await Api.setUserStatus(username, !estaActivo);
        showToast(estaActivo ? 'Usuario inactivado' : 'Usuario activado');
        await refreshUsers();
        renderGestionUsuarios();
      } catch (e) { showToast(e.message || 'No se pudo cambiar el estado'); }
    });
  });
  el.querySelectorAll('[data-eliminar-usuario]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const username = btn.dataset.eliminarUsuario;
      confirmarBorrar(`¿Eliminar la cuenta de "${username}"? No se puede deshacer.`, async () => {
        try {
          await Api.deleteUser(username);
          showToast('Usuario eliminado');
          await refreshUsers();
          renderGestionUsuarios();
        } catch (e) { showToast(e.message || 'No se pudo eliminar el usuario'); }
      });
    });
  });
}

function openCrearUsuarioSheet() {
  openSheet(`
    <h2>Crear cuenta directamente</h2>
    <div class="form-group"><label>Nombre para mostrar</label><input type="text" id="fNuNombre"></div>
    <div class="form-group"><label>Usuario</label><input type="text" id="fNuUsuario" autocapitalize="none" autocorrect="off"></div>
    <div class="form-group"><label>Correo (opcional)</label><input type="email" id="fNuCorreo" autocapitalize="none" autocorrect="off"></div>
    <div class="form-group"><label>Clave</label><input type="password" id="fNuClave"></div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fNuGuardar">Crear usuario</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fNuGuardar').addEventListener('click', async () => {
    const displayName = document.getElementById('fNuNombre').value.trim();
    const username = document.getElementById('fNuUsuario').value.trim();
    const email = document.getElementById('fNuCorreo').value.trim();
    const password = document.getElementById('fNuClave').value;
    if (!username || !password) return showToast('Completa usuario y clave');
    try {
      await Api.createUser({ username, password, displayName, email: email || undefined });
      closeSheet();
      showToast('Usuario creado');
      await refreshUsers();
      renderAjustes();
    } catch (e) { showToast(e.message || 'No se pudo crear el usuario'); }
  });
}

function openInvitarQrSheet() {
  openSheet(`
    <h2>Invitar por QR</h2>
    <p class="muted">Generando invitación…</p>
  `);
  Api.createInvite().then((res) => {
    const qr = qrcode(0, 'M');
    qr.addData(res.inviteUrl);
    qr.make();
    const horas = Math.round((res.expiresAt - Date.now()) / 3600000);
    openSheet(`
      <h2>Invitar por QR</h2>
      <p class="muted">Que la otra persona escanee este código con la cámara de su celular, o comparte el link. Vence en ${horas}h o al usarse una vez.</p>
      <div id="inviteQrBox" style="background:#fff;border-radius:12px;padding:16px;margin:14px 0">${qr.createSvgTag({ scalable: true, margin: 2 })}</div>
      <div class="form-group"><input type="text" id="fInviteLink" value="${Utils.escapeHtml(res.inviteUrl)}" readonly></div>
      <div class="sheet-actions">
        <button class="btn btn-secondary full" id="fInviteCopiar">Copiar link</button>
        <button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button>
      </div>
    `);
    document.getElementById('inviteQrBox').querySelector('svg').style.cssText = 'width:100%;height:auto;display:block';
    document.getElementById('fInviteCopiar').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(res.inviteUrl); showToast('Link copiado'); }
      catch (e) { document.getElementById('fInviteLink').select(); showToast('Selecciona y copia el link'); }
    });
  }).catch((e) => {
    openSheet(`
      <h2>Invitar por QR</h2>
      <p class="muted">${Utils.escapeHtml(e.message || 'No se pudo generar la invitación')}</p>
      <div class="sheet-actions"><button class="btn btn-secondary full" onclick="closeSheet()">Cerrar</button></div>
    `);
  });
}

function openEditarUsuarioSheet(username) {
  openSheet(`
    <h2>Editar ${Utils.escapeHtml(username)}</h2>
    <div class="form-group"><label>Nombre para mostrar (opcional)</label><input type="text" id="fEuNombre"></div>
    <div class="form-group"><label>Nuevo nombre de usuario (opcional)</label><input type="text" id="fEuUsuario" autocapitalize="none" autocorrect="off" placeholder="${Utils.escapeHtml(username)}"></div>
    <div class="form-group"><label>Nueva clave (opcional)</label><input type="password" id="fEuClave"></div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fEuGuardar">Guardar cambios</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fEuGuardar').addEventListener('click', async () => {
    const newDisplayName = document.getElementById('fEuNombre').value.trim();
    const newUsername = document.getElementById('fEuUsuario').value.trim();
    const newPassword = document.getElementById('fEuClave').value;
    if (!newUsername && !newPassword && !newDisplayName) return showToast('No hay nada para cambiar');
    try {
      await Api.updateUser(username, {
        newUsername: newUsername || undefined,
        newPassword: newPassword || undefined,
        newDisplayName: newDisplayName || undefined,
      });
      closeSheet();
      showToast('Usuario actualizado');
      await refreshUsers();
      await refreshDebts();
      renderAjustes();
    } catch (e) { showToast(e.message || 'No se pudo actualizar el usuario'); }
  });
}

// ---------- Tema ----------
function applyTheme(tema) {
  if (tema === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', tema);
  Cache.setMeta({ tema });
}
function wireThemeGrid() {
  const grid = document.getElementById('themeGrid');
  const marcarActivo = () => {
    const actual = Cache.getMeta().tema || 'auto';
    grid.querySelectorAll('.theme-swatch').forEach((b) => b.classList.toggle('active', b.dataset.tema === actual));
  };
  grid.querySelectorAll('.theme-swatch').forEach((b) => {
    b.addEventListener('click', () => { applyTheme(b.dataset.tema); marcarActivo(); });
  });
  marcarActivo();
}

function applyAccent(acento) {
  document.documentElement.setAttribute('data-accent', acento);
  Cache.setMeta({ acento });
}
function wireAccentGrid() {
  const grid = document.getElementById('accentGrid');
  const marcarActivo = () => {
    const actual = Cache.getMeta().acento || 'azul';
    grid.querySelectorAll('.theme-swatch').forEach((b) => b.classList.toggle('active', b.dataset.acento === actual));
  };
  grid.querySelectorAll('.theme-swatch').forEach((b) => {
    b.addEventListener('click', () => { applyAccent(b.dataset.acento); marcarActivo(); });
  });
  marcarActivo();
}

function applyBgTone(tono) {
  if (tono === 'neutro') document.documentElement.removeAttribute('data-bgtone');
  else document.documentElement.setAttribute('data-bgtone', tono);
  Cache.setMeta({ tono });
}
function wireBgToneGrid() {
  const grid = document.getElementById('bgtoneGrid');
  const marcarActivo = () => {
    const actual = Cache.getMeta().tono || 'neutro';
    grid.querySelectorAll('.theme-swatch').forEach((b) => b.classList.toggle('active', b.dataset.tono === actual));
  };
  grid.querySelectorAll('.theme-swatch').forEach((b) => {
    b.addEventListener('click', () => { applyBgTone(b.dataset.tono); marcarActivo(); });
  });
  marcarActivo();
}

function applyFont(fuente) {
  if (fuente === 'sistema') document.documentElement.removeAttribute('data-font');
  else document.documentElement.setAttribute('data-font', fuente);
  Cache.setMeta({ fuente });
}
function wireFontGrid() {
  const grid = document.getElementById('fontGrid');
  const marcarActivo = () => {
    const actual = Cache.getMeta().fuente || 'sistema';
    grid.querySelectorAll('.theme-swatch').forEach((b) => b.classList.toggle('active', b.dataset.fuente === actual));
  };
  grid.querySelectorAll('.theme-swatch').forEach((b) => {
    b.addEventListener('click', () => { applyFont(b.dataset.fuente); marcarActivo(); });
  });
  marcarActivo();
}

// ---------- PIN / Face ID (Ajustes → Seguridad) ----------
function wireLockButtons() {
  document.getElementById('btnConfigurarPin').addEventListener('click', () => abrirFormPin(false));
  document.getElementById('btnCambiarPin').addEventListener('click', () => abrirFormPin(true));
  document.getElementById('btnDesactivarPin').addEventListener('click', () => {
    Lock.disable();
    refreshLockUI();
    showToast('PIN desactivado');
  });
  document.getElementById('btnActivarBio').addEventListener('click', async () => {
    try { await Biometric.registrar(); refreshLockUI(); showToast('Face ID / Touch ID activado'); }
    catch (e) { showToast('No se pudo activar Face ID / Touch ID'); }
  });
  document.getElementById('btnDesactivarBio').addEventListener('click', () => {
    Biometric.disable();
    refreshLockUI();
    showToast('Face ID / Touch ID desactivado');
  });
}

function abrirFormPin(cambiando) {
  openSheet(`
    <h2>${cambiando ? 'Cambiar PIN' : 'Activar PIN'}</h2>
    <div class="form-group">
      <label>PIN de 4 dígitos</label>
      <input type="password" id="fPin1" inputmode="numeric" pattern="[0-9]*" maxlength="4">
    </div>
    <div class="form-group">
      <label>Confirma el PIN</label>
      <input type="password" id="fPin2" inputmode="numeric" pattern="[0-9]*" maxlength="4">
    </div>
    <div class="sheet-actions">
      <button class="btn btn-primary full" id="fPinGuardar">Guardar</button>
      <button class="btn btn-secondary full" onclick="closeSheet()">Cancelar</button>
    </div>
  `);
  document.getElementById('fPinGuardar').addEventListener('click', async () => {
    const p1 = document.getElementById('fPin1').value;
    const p2 = document.getElementById('fPin2').value;
    if (!/^\d{4}$/.test(p1)) return showToast('El PIN debe tener 4 dígitos');
    if (p1 !== p2) return showToast('Los PIN no coinciden');
    await Lock.setPin(p1);
    closeSheet();
    refreshLockUI();
    showToast('PIN guardado');
  });
}

async function refreshLockUI() {
  const pinOn = Lock.isEnabled();
  document.getElementById('btnConfigurarPin').classList.toggle('hidden', pinOn);
  document.getElementById('btnCambiarPin').classList.toggle('hidden', !pinOn);
  document.getElementById('btnDesactivarPin').classList.toggle('hidden', !pinOn);
  document.getElementById('lockStatusText').textContent = pinOn ? 'Bloqueo con PIN activado.' : 'Bloqueo con PIN desactivado.';

  const bioDisponible = await Biometric.isAvailable();
  const bioOn = Biometric.isEnabled();
  const bioBtn = document.getElementById('btnActivarBio');
  const bioOffBtn = document.getElementById('btnDesactivarBio');
  const bioText = document.getElementById('bioStatusText');
  if (!bioDisponible) {
    bioBtn.classList.add('hidden'); bioOffBtn.classList.add('hidden');
    bioText.textContent = 'Face ID / Touch ID no disponible en este dispositivo/navegador.';
  } else {
    bioBtn.classList.toggle('hidden', bioOn);
    bioOffBtn.classList.toggle('hidden', !bioOn);
    bioText.textContent = bioOn ? 'Face ID / Touch ID activado.' : 'Face ID / Touch ID disponible.';
  }
}

// ---------- Bloqueo: wiring del overlay ----------
function wireLock() {
  document.getElementById('btnLockUnlock').addEventListener('click', intentarPin);
  document.getElementById('lockPinInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') intentarPin();
  });
  document.getElementById('lockPinInput').addEventListener('input', (e) => {
    if (e.target.value.length === Lock.PIN_LARGO) intentarPin();
  });
  document.getElementById('btnUsarFaceId').addEventListener('click', intentarBiometrico);
  document.getElementById('btnLockForgot').addEventListener('click', () => {
    Lock.hideOverlay();
    doLogout();
  });
}

async function intentarPin() {
  const input = document.getElementById('lockPinInput');
  const ok = await Lock.verify(input.value);
  const err = document.getElementById('lockError');
  if (ok) {
    err.classList.add('hidden');
    Lock.hideOverlay();
    startApp();
  } else {
    err.classList.remove('hidden');
    input.value = '';
  }
}

document.addEventListener('DOMContentLoaded', boot);
