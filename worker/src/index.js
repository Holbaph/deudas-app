// index.js — router del Worker. Único backend de la app: valida usuario/clave, emite
// tokens de sesión y es el único que le habla a la API de GitHub (el token de GitHub
// nunca llega al navegador). Ver README.md para desplegar y configurar secretos.

import { hashPassword, verifyPassword, signToken, verifyToken } from './auth.js';
import { getJsonFile, updateJsonFile, getBinaryFile, putBinaryFile, deleteFileBestEffort } from './github.js';
import { jsonResponse, errorResponse, corsHeaders } from './cors.js';

const TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días

export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    const method = request.method;

    if (method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(env) });

    try {
      if (pathname === '/api/auth/login' && method === 'POST') return await handleLogin(request, env);
      if (pathname === '/api/auth/logout' && method === 'POST') return jsonResponse({}, 200, env);
      if (pathname === '/api/auth/me' && method === 'GET') return await withAuth(request, env, (u) => handleMe(u, env));

      if (pathname === '/api/users' && method === 'POST') return await handleCreateUser(request, env);
      if (pathname === '/api/users' && method === 'GET') return await withAuth(request, env, (u) => handleListUsersFull(env, u));
      if (pathname === '/api/users/list' && method === 'GET') return await withAuth(request, env, () => handleListUsers(env));
      {
        const m = pathname.match(/^\/api\/users\/([^/]+)\/estado$/);
        if (m && method === 'PATCH') return await withAuth(request, env, (u) => handleSetUserStatus(request, env, u, decodeURIComponent(m[1])));
      }
      {
        const m = pathname.match(/^\/api\/users\/([^/]+)$/);
        if (m && method === 'PATCH') {
          const targetUsername = decodeURIComponent(m[1]);
          return await withAuth(request, env, (u) => handleUpdateUser(request, env, u, targetUsername));
        }
        if (m && method === 'DELETE') return await withAuth(request, env, (u) => handleDeleteUser(env, u, decodeURIComponent(m[1])));
      }

      if (pathname === '/api/invites' && method === 'POST') return await withAuth(request, env, (u) => handleCreateInvite(env, u));
      {
        const m = pathname.match(/^\/api\/invites\/([^/]+)\/redeem$/);
        if (m && method === 'POST') return await handleRedeemInvite(request, env, m[1]);
      }

      if (pathname === '/api/debts' && method === 'GET') return await withAuth(request, env, (u) => handleListDebts(u, env));
      if (pathname === '/api/debts' && method === 'POST') return await withAuth(request, env, (u) => handleCreateDebt(request, env, u));
      {
        const m = pathname.match(/^\/api\/debts\/([^/]+)$/);
        if (m && method === 'PATCH') return await withAuth(request, env, (u) => handleUpdateDebt(request, env, u, m[1]));
        if (m && method === 'DELETE') return await withAuth(request, env, (u) => handleDeleteDebt(env, u, m[1]));
      }
      {
        const m = pathname.match(/^\/api\/debts\/([^/]+)\/pagar$/);
        if (m && method === 'PATCH') return await withAuth(request, env, (u) => handlePayDebt(request, env, u, m[1]));
      }
      {
        const m = pathname.match(/^\/api\/debts\/([^/]+)\/visto$/);
        if (m && method === 'PATCH') return await withAuth(request, env, (u) => handleMarkSeen(env, u, m[1]));
      }
      {
        const m = pathname.match(/^\/api\/images\/([^/]+)$/);
        if (m && method === 'GET') return await withAuth(request, env, (u) => handleGetImage(env, u, decodeURIComponent(m[1])));
      }

      return errorResponse('No encontrado', 404, env);
    } catch (e) {
      console.error(e);
      const status = e.status && e.status < 500 ? e.status : 500;
      return errorResponse(status < 500 ? e.message : 'Error interno del servidor', status, env);
    }
  },
};

// Chequea el status del usuario en cada request (no solo al firmar el token) para que
// una desactivación del admin surta efecto de inmediato, incluso con una sesión ya
// abierta en el celular de la persona bloqueada.
async function withAuth(request, env, handler) {
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  const payload = token ? await verifyToken(token, env.JWT_SECRET) : null;
  if (!payload || !payload.username) return errorResponse('No autorizado', 401, env);

  const { data: users } = await getJsonFile(env, 'users.json', []);
  const u = users.find((x) => x.username === payload.username);
  if (!u || (u.status || 'active') !== 'active') return errorResponse('Tu cuenta está inactiva. Contacta al administrador.', 401, env);

  return handler({ username: payload.username, isAdmin: !!payload.isAdmin });
}

function bizError(message, status) {
  return Object.assign(new Error(message), { status });
}

// ---------- Auth ----------
async function handleLogin(request, env) {
  const body = await request.json().catch(() => ({}));
  const { username, password } = body;
  if (!username || !password) return errorResponse('Falta usuario o clave', 400, env);

  const { data: users } = await getJsonFile(env, 'users.json', []);
  const user = users.find((u) => u.username === username);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    return errorResponse('Usuario o clave incorrectos', 401, env);
  }
  if ((user.status || 'active') !== 'active') return errorResponse('Tu cuenta está inactiva. Contacta al administrador.', 401, env);

  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const token = await signToken({ username: user.username, isAdmin: user.isAdmin, exp: expiresAt }, env.JWT_SECRET);
  return jsonResponse({
    token, expiresAt,
    user: { username: user.username, displayName: user.displayName, isAdmin: user.isAdmin },
  }, 200, env);
}

async function handleMe(authUser, env) {
  const { data: users } = await getJsonFile(env, 'users.json', []);
  const u = users.find((x) => x.username === authUser.username);
  if (!u) return errorResponse('Usuario no encontrado', 404, env);
  return jsonResponse({ username: u.username, displayName: u.displayName, isAdmin: u.isAdmin }, 200, env);
}

// ---------- Usuarios ----------
// Crear usuario directo: abierto a cualquier usuario logueado (no solo admin) — la única
// excepción es la primerísima cuenta (el admin), que se crea con el secreto de arranque
// porque todavía no puede existir ninguna sesión.
async function handleCreateUser(request, env) {
  const body = await request.json().catch(() => ({}));
  const { username, password, displayName, email } = body;
  if (!username || !password) return errorResponse('Falta usuario o clave', 400, env);
  if (!/^[a-z0-9_.-]{3,30}$/i.test(username)) {
    return errorResponse('El usuario solo puede tener letras, números, puntos, guiones y guion bajo (3 a 30 caracteres)', 400, env);
  }
  if (String(password).length < 4) return errorResponse('La clave debe tener al menos 4 caracteres', 400, env);

  const { data: existingUsers } = await getJsonFile(env, 'users.json', []);
  let createdBy = null;
  if (existingUsers.length === 0) {
    // Arranque: todavía no existe ningún usuario, este será el admin — se autoriza con el
    // secreto de arranque en vez de una sesión (que todavía no puede existir).
    const adminSecret = request.headers.get('X-Admin-Secret');
    if (!adminSecret || adminSecret !== env.BOOTSTRAP_ADMIN_SECRET) {
      return errorResponse('Se requiere el secreto de arranque para crear el primer usuario (admin)', 401, env);
    }
  } else {
    const authHeader = request.headers.get('Authorization') || '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    const payload = token ? await verifyToken(token, env.JWT_SECRET) : null;
    if (!payload || !payload.username) return errorResponse('No autorizado', 401, env);
    const requester = existingUsers.find((u) => u.username === payload.username);
    if (!requester || (requester.status || 'active') !== 'active') return errorResponse('Tu cuenta está inactiva. Contacta al administrador.', 401, env);
    createdBy = payload.username;
  }

  const passwordHash = await hashPassword(password);
  let created;
  await updateJsonFile(env, 'users.json', (users) => {
    if (users.some((u) => u.username === username)) throw bizError('Ese usuario ya existe', 409);
    created = {
      username, passwordHash, displayName: displayName || username, email: email || null,
      isAdmin: users.length === 0, status: 'active', createdBy, createdAt: new Date().toISOString(),
    };
    users.push(created);
  }, `Crear usuario ${username}`);

  return jsonResponse({ user: { username: created.username, displayName: created.displayName, isAdmin: created.isAdmin } }, 201, env);
}

async function handleUpdateUser(request, env, authUser, targetUsername) {
  if (!authUser.isAdmin) return errorResponse('Solo el administrador puede editar usuarios', 403, env);
  const body = await request.json().catch(() => ({}));
  const { newUsername, newPassword, newDisplayName } = body;
  if (!newUsername && !newPassword && !newDisplayName) return errorResponse('No hay cambios para guardar', 400, env);
  if (newUsername && !/^[a-z0-9_.-]{3,30}$/i.test(newUsername)) {
    return errorResponse('El usuario solo puede tener letras, números, puntos, guiones y guion bajo (3 a 30 caracteres)', 400, env);
  }

  const newPasswordHash = newPassword ? await hashPassword(newPassword) : null;
  let oldUsername = null, updatedUser = null;
  await updateJsonFile(env, 'users.json', (users) => {
    const idx = users.findIndex((u) => u.username === targetUsername);
    if (idx < 0) throw bizError('Usuario no encontrado', 404);
    oldUsername = users[idx].username;
    if (newUsername && newUsername !== oldUsername) {
      if (users.some((u) => u.username === newUsername)) throw bizError('Ese usuario ya existe', 409);
      users[idx].username = newUsername;
    }
    if (newPasswordHash) users[idx].passwordHash = newPasswordHash;
    if (newDisplayName) users[idx].displayName = newDisplayName;
    updatedUser = users[idx];
  }, `Editar usuario ${targetUsername}`);

  // Si cambió el nombre de usuario, propagarlo a las deudas existentes (creador/asignado).
  if (newUsername && newUsername !== oldUsername) {
    await updateJsonFile(env, 'debts.json', (debts) => {
      debts.forEach((d) => {
        if (d.creator === oldUsername) d.creator = newUsername;
        if (d.assignee === oldUsername) d.assignee = newUsername;
        if (d.recordedBy === oldUsername) d.recordedBy = newUsername;
      });
    }, `Renombrar ${oldUsername} -> ${newUsername} en deudas`);
  }

  return jsonResponse({ user: { username: updatedUser.username, displayName: updatedUser.displayName, isAdmin: updatedUser.isAdmin } }, 200, env);
}

// Lista liviana para el selector "con quién" al crear una deuda — solo cuentas activas
// (no tiene sentido asignarle una deuda a alguien bloqueado).
async function handleListUsers(env) {
  const { data: users } = await getJsonFile(env, 'users.json', []);
  const activos = users.filter((u) => (u.status || 'active') === 'active');
  return jsonResponse({ users: activos.map((u) => ({ username: u.username, displayName: u.displayName })) }, 200, env);
}

// Lista completa para la pantalla de gestión de usuarios del admin.
async function handleListUsersFull(env, authUser) {
  if (!authUser.isAdmin) return errorResponse('Solo el administrador puede ver la lista completa de usuarios', 403, env);
  const { data: users } = await getJsonFile(env, 'users.json', []);
  return jsonResponse({
    users: users.map((u) => ({
      username: u.username, displayName: u.displayName, email: u.email || null,
      isAdmin: u.isAdmin, status: u.status || 'active', createdBy: u.createdBy || null, createdAt: u.createdAt,
    })),
  }, 200, env);
}

async function handleSetUserStatus(request, env, authUser, targetUsername) {
  if (!authUser.isAdmin) return errorResponse('Solo el administrador puede activar/inactivar usuarios', 403, env);
  const body = await request.json().catch(() => ({}));
  if (typeof body.active !== 'boolean') return errorResponse('Falta indicar el nuevo estado', 400, env);

  let updated;
  await updateJsonFile(env, 'users.json', (users) => {
    const u = users.find((x) => x.username === targetUsername);
    if (!u) throw bizError('Usuario no encontrado', 404);
    if (u.isAdmin) throw bizError('No se puede inactivar la cuenta admin', 400);
    u.status = body.active ? 'active' : 'inactive';
    updated = u;
  }, `${body.active ? 'Activar' : 'Inactivar'} usuario ${targetUsername}`);

  return jsonResponse({ user: { username: updated.username, status: updated.status } }, 200, env);
}

async function handleDeleteUser(env, authUser, targetUsername) {
  if (!authUser.isAdmin) return errorResponse('Solo el administrador puede eliminar usuarios', 403, env);
  if (targetUsername === authUser.username) return errorResponse('No puedes eliminar tu propia cuenta', 400, env);

  await updateJsonFile(env, 'users.json', (users) => {
    const idx = users.findIndex((x) => x.username === targetUsername);
    if (idx < 0) throw bizError('Usuario no encontrado', 404);
    if (users[idx].isAdmin) throw bizError('No se puede eliminar la cuenta admin', 400);
    users.splice(idx, 1);
  }, `Eliminar usuario ${targetUsername}`);

  return jsonResponse({}, 200, env);
}

// ---------- Invitaciones ----------
const INVITE_TTL_MS = 48 * 60 * 60 * 1000; // 48 horas, de un solo uso

async function handleCreateInvite(env, authUser) {
  const token = crypto.randomUUID().replace(/-/g, '');
  const invite = {
    token, createdBy: authUser.username, createdAt: new Date().toISOString(),
    expiresAt: Date.now() + INVITE_TTL_MS, usedAt: null, usedBy: null,
  };
  await updateJsonFile(env, 'invites.json', (invites) => { invites.push(invite); }, `Crear invitación de ${authUser.username}`);

  const base = (env.APP_URL || env.ALLOWED_ORIGIN || '').replace(/\/$/, '');
  return jsonResponse({ token, expiresAt: invite.expiresAt, inviteUrl: `${base}/?invite=${token}` }, 201, env);
}

async function handleRedeemInvite(request, env, token) {
  const body = await request.json().catch(() => ({}));
  const { username, password, displayName, email } = body;
  if (!username || !password) return errorResponse('Falta usuario o clave', 400, env);
  if (!/^[a-z0-9_.-]{3,30}$/i.test(username)) {
    return errorResponse('El usuario solo puede tener letras, números, puntos, guiones y guion bajo (3 a 30 caracteres)', 400, env);
  }
  if (String(password).length < 4) return errorResponse('La clave debe tener al menos 4 caracteres', 400, env);

  const passwordHash = await hashPassword(password);
  let created;
  await updateJsonFile(env, 'invites.json', (invites) => {
    const invite = invites.find((i) => i.token === token);
    if (!invite) throw bizError('Invitación no encontrada', 404);
    if (invite.usedAt) throw bizError('Esta invitación ya fue usada', 400);
    if (invite.expiresAt < Date.now()) throw bizError('Esta invitación venció', 400);
    invite.usedAt = new Date().toISOString();
    invite.usedBy = username;
  }, `Canjear invitación ${token}`);

  try {
    await updateJsonFile(env, 'users.json', (users) => {
      if (users.some((u) => u.username === username)) throw bizError('Ese usuario ya existe', 409);
      created = {
        username, passwordHash, displayName: displayName || username, email: email || null,
        isAdmin: false, status: 'active', createdBy: 'invite', createdAt: new Date().toISOString(),
      };
      users.push(created);
    }, `Crear usuario ${username} (por invitación)`);
  } catch (e) {
    // El usuario ya existía con ese nombre: liberar la invitación para que se pueda reintentar.
    await updateJsonFile(env, 'invites.json', (invites) => {
      const invite = invites.find((i) => i.token === token);
      if (invite) { invite.usedAt = null; invite.usedBy = null; }
    }, `Liberar invitación ${token} tras error`);
    throw e;
  }

  const expiresAt = Date.now() + TOKEN_TTL_MS;
  const sessionToken = await signToken({ username: created.username, isAdmin: false, exp: expiresAt }, env.JWT_SECRET);
  return jsonResponse({
    token: sessionToken, expiresAt,
    user: { username: created.username, displayName: created.displayName, isAdmin: false },
  }, 201, env);
}

// ---------- Deudas ----------
async function handleListDebts(authUser, env) {
  const { data: debts } = await getJsonFile(env, 'debts.json', []);
  const mine = debts.filter((d) => d.creator === authUser.username || d.assignee === authUser.username);
  return jsonResponse({ debts: mine }, 200, env);
}

async function handleCreateDebt(request, env, authUser) {
  const body = await request.json().catch(() => ({}));
  const { description, amount, counterparty, role, installments, proofImage } = body;
  if (!description || typeof description !== 'string' || !description.trim()) return errorResponse('Falta descripción', 400, env);
  const amountNum = Number(amount);
  if (!amountNum || amountNum <= 0) return errorResponse('Monto inválido', 400, env);
  if (!counterparty) return errorResponse('Falta el otro usuario', 400, env);
  if (counterparty === authUser.username) return errorResponse('No puedes elegirte a ti mismo', 400, env);
  if (role !== 'acreedor' && role !== 'deudor') return errorResponse('Falta indicar quién le presta a quién', 400, env);
  let installmentsNum = null;
  if (installments !== undefined && installments !== null) {
    installmentsNum = Number(installments);
    if (!Number.isInteger(installmentsNum) || installmentsNum < 2) return errorResponse('El número de cuotas debe ser un entero de 2 o más', 400, env);
  }

  const { data: users } = await getJsonFile(env, 'users.json', []);
  if (!users.some((u) => u.username === counterparty)) return errorResponse('Ese usuario no existe', 400, env);

  // "acreedor": yo presté, el otro me debe (creator = yo, assignee = el otro).
  // "deudor": yo debo, el otro me prestó (creator = el otro, assignee = yo).
  const creator = role === 'deudor' ? counterparty : authUser.username;
  const assignee = role === 'deudor' ? authUser.username : counterparty;

  const id = crypto.randomUUID();
  let proofImageRef = null;
  if (proofImage && proofImage.dataBase64) {
    await putBinaryFile(env, `images/${id}_proof.jpg`, proofImage.dataBase64, `Comprobante deuda ${id}`);
    proofImageRef = { id: `${id}_proof`, filename: proofImage.filename || 'comprobante.jpg' };
  }

  const debt = {
    id, description: description.trim(), amount: amountNum, installments: installmentsNum,
    creator, assignee, recordedBy: authUser.username,
    createdAt: new Date().toISOString(),
    proofImage: proofImageRef,
    status: 'pending', paidAt: null, voucherImage: null, seenByAssignee: false,
  };

  await updateJsonFile(env, 'debts.json', (debts) => { debts.push(debt); }, `Crear deuda ${id}`);
  return jsonResponse({ debt }, 201, env);
}

async function handleUpdateDebt(request, env, authUser, debtId) {
  const body = await request.json().catch(() => ({}));
  let updated;
  await updateJsonFile(env, 'debts.json', (debts) => {
    const d = debts.find((x) => x.id === debtId);
    if (!d) throw bizError('Deuda no encontrada', 404);
    if (d.recordedBy !== authUser.username) throw bizError('Solo quien registró la deuda puede editarla', 403);
    if (d.status !== 'pending') throw bizError('Ya no se puede editar una deuda saldada', 400);
    if (body.description && String(body.description).trim()) d.description = String(body.description).trim();
    if (body.amount !== undefined) {
      const n = Number(body.amount);
      if (!n || n <= 0) throw bizError('Monto inválido', 400);
      d.amount = n;
    }
    if (body.installments !== undefined) {
      if (body.installments === null) {
        d.installments = null;
      } else {
        const n = Number(body.installments);
        if (!Number.isInteger(n) || n < 2) throw bizError('El número de cuotas debe ser un entero de 2 o más', 400);
        d.installments = n;
      }
    }
    updated = d;
  }, `Editar deuda ${debtId}`);
  return jsonResponse({ debt: updated }, 200, env);
}

async function handleDeleteDebt(env, authUser, debtId) {
  let removed;
  await updateJsonFile(env, 'debts.json', (debts) => {
    const idx = debts.findIndex((x) => x.id === debtId);
    if (idx < 0) throw bizError('Deuda no encontrada', 404);
    const d = debts[idx];
    // El admin puede cancelar cualquier deuda pendiente (ej. limpiar pruebas); el resto
    // de los usuarios solo puede cancelar las que ellos mismos registraron.
    if (d.recordedBy !== authUser.username && !authUser.isAdmin) throw bizError('Solo quien registró la deuda (o el admin) puede cancelarla', 403);
    if (d.status !== 'pending') throw bizError('Ya no se puede cancelar una deuda saldada', 400);
    removed = d;
    debts.splice(idx, 1);
  }, `Cancelar deuda ${debtId}`);

  if (removed && removed.proofImage) await deleteFileBestEffort(env, `images/${removed.proofImage.id}.jpg`);
  return jsonResponse({}, 200, env);
}

async function handlePayDebt(request, env, authUser, debtId) {
  const body = await request.json().catch(() => ({}));
  const paidAt = body.paidAt || new Date().toISOString().slice(0, 10);

  let voucherImageRef = null;
  if (body.voucherImage && body.voucherImage.dataBase64) {
    await putBinaryFile(env, `images/${debtId}_voucher.jpg`, body.voucherImage.dataBase64, `Voucher pago deuda ${debtId}`);
    voucherImageRef = { id: `${debtId}_voucher`, filename: body.voucherImage.filename || 'voucher.jpg' };
  }

  let updated;
  await updateJsonFile(env, 'debts.json', (debts) => {
    const d = debts.find((x) => x.id === debtId);
    if (!d) throw bizError('Deuda no encontrada', 404);
    if (d.assignee !== authUser.username) throw bizError('Solo la persona asignada puede marcarla como pagada', 403);
    if (d.status !== 'pending') throw bizError('Esta deuda ya está saldada', 400);
    d.status = 'paid';
    d.paidAt = paidAt;
    d.voucherImage = voucherImageRef;
    updated = d;
  }, `Pagar deuda ${debtId}`);

  return jsonResponse({ debt: updated }, 200, env);
}

async function handleMarkSeen(env, authUser, debtId) {
  let updated;
  await updateJsonFile(env, 'debts.json', (debts) => {
    const d = debts.find((x) => x.id === debtId);
    if (!d) throw bizError('Deuda no encontrada', 404);
    if (d.assignee !== authUser.username) throw bizError('No autorizado', 403);
    if (!d.seenByAssignee) d.seenByAssignee = true;
    updated = d;
  }, `Marcar vista deuda ${debtId}`);
  return jsonResponse({ debt: updated }, 200, env);
}

// ---------- Imágenes ----------
async function handleGetImage(env, authUser, imageId) {
  const lastUnderscore = imageId.lastIndexOf('_');
  const suffix = lastUnderscore >= 0 ? imageId.slice(lastUnderscore + 1) : '';
  if (!['proof', 'voucher'].includes(suffix)) return errorResponse('Imagen inválida', 400, env);
  const debtId = imageId.slice(0, lastUnderscore);

  const { data: debts } = await getJsonFile(env, 'debts.json', []);
  const d = debts.find((x) => x.id === debtId);
  if (!d || (d.creator !== authUser.username && d.assignee !== authUser.username)) {
    return errorResponse('No autorizado', 403, env);
  }
  const file = await getBinaryFile(env, `images/${imageId}.jpg`);
  if (!file) return errorResponse('Imagen no encontrada', 404, env);
  return jsonResponse({ dataBase64: file.base64, mimeType: 'image/jpeg' }, 200, env);
}
