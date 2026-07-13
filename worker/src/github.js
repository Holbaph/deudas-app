// github.js — único lugar que le habla a la API de GitHub (Contents API). El repo de
// datos (privado, GITHUB_OWNER/GITHUB_REPO) es la "base de datos" real de la app: acá
// viven users.json, debts.json y las imágenes (comprobantes/vouchers).

function ghFetch(env, path, { method = 'GET', body } = {}) {
  const base = `https://api.github.com/repos/${env.GITHUB_OWNER}/${env.GITHUB_REPO}/contents/${path}`;
  const url = method === 'GET' ? `${base}?ref=${env.GITHUB_BRANCH || 'main'}` : base;
  return fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'deudas-worker',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body,
  });
}

function apiError(message, status) {
  const err = new Error(message);
  err.status = status;
  return err;
}

// Decodifica base64 a texto UTF-8 (los nombres/descripciones pueden traer tildes/emoji).
function b64ToUtf8(b64) {
  return decodeURIComponent(escape(atob(b64.replace(/\n/g, ''))));
}
// Codifica texto UTF-8 a base64 (mismo truco a la inversa).
function utf8ToB64(str) {
  return btoa(unescape(encodeURIComponent(str)));
}

export async function getJsonFile(env, path, defaultValue) {
  const res = await ghFetch(env, path);
  if (res.status === 404) return { data: defaultValue, sha: null };
  if (!res.ok) throw apiError(`GitHub API error al leer ${path}: ${res.status}`, res.status);
  const json = await res.json();
  return { data: JSON.parse(b64ToUtf8(json.content)), sha: json.sha };
}

export async function putJsonFile(env, path, data, sha, message) {
  const content = utf8ToB64(JSON.stringify(data, null, 2));
  const res = await ghFetch(env, path, {
    method: 'PUT',
    body: JSON.stringify({ message, content, sha: sha || undefined, branch: env.GITHUB_BRANCH || 'main' }),
  });
  if (!res.ok) throw apiError(`GitHub API error al guardar ${path}: ${res.status}`, res.status);
  const json = await res.json();
  return json.content.sha;
}

// Lee-modifica-escribe con reintento: si otro request escribió primero (sha desactualizado,
// 409/422 de GitHub), vuelve a leer y reaplica la mutación. mutateFn puede lanzar errores de
// negocio (403/404/400) — esos se propagan de inmediato, sin reintentar.
export async function updateJsonFile(env, path, mutateFn, message, attempts = 3) {
  for (let i = 0; i < attempts; i++) {
    const { data, sha } = await getJsonFile(env, path, []);
    const result = mutateFn(data);
    try {
      await putJsonFile(env, path, data, sha, message);
      return result;
    } catch (e) {
      const isConflict = e.status === 409 || e.status === 422;
      if (isConflict && i < attempts - 1) continue;
      throw e;
    }
  }
}

export async function getBinaryFile(env, path) {
  const res = await ghFetch(env, path);
  if (res.status === 404) return null;
  if (!res.ok) throw apiError(`GitHub API error al leer ${path}: ${res.status}`, res.status);
  const json = await res.json();
  return { base64: json.content.replace(/\n/g, ''), sha: json.sha };
}

export async function putBinaryFile(env, path, base64Content, message) {
  let res = await ghFetch(env, path, {
    method: 'PUT',
    body: JSON.stringify({ message, content: base64Content, branch: env.GITHUB_BRANCH || 'main' }),
  });
  if (res.status === 422) {
    // El archivo ya existía (reintento de un mismo id) — hay que mandar su sha para poder pisarlo.
    const existing = await getBinaryFile(env, path);
    res = await ghFetch(env, path, {
      method: 'PUT',
      body: JSON.stringify({ message, content: base64Content, sha: existing ? existing.sha : undefined, branch: env.GITHUB_BRANCH || 'main' }),
    });
  }
  if (!res.ok) throw apiError(`GitHub API error al subir ${path}: ${res.status}`, res.status);
}

export async function deleteFileBestEffort(env, path) {
  try {
    const existing = await getBinaryFile(env, path);
    if (!existing) return;
    await ghFetch(env, path, {
      method: 'DELETE',
      body: JSON.stringify({ message: `Borrar ${path}`, sha: existing.sha, branch: env.GITHUB_BRANCH || 'main' }),
    });
  } catch (e) { /* no crítico: si falla, queda un archivo huérfano en el repo de datos */ }
}
