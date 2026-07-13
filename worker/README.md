# deudas-worker

Backend serverless (Cloudflare Worker) de la app **Deudas**. Es el único componente que
conoce el token de GitHub — valida usuario/clave, emite tokens de sesión propios, y lee/
escribe el repo de datos vía la API de GitHub. El frontend (PWA) nunca habla directo con
GitHub, solo con este Worker.

## 1. Crear el repo de datos en GitHub

Crea un repositorio **privado** aparte (ej. `deudas-data`) en tu cuenta de GitHub. Puede
quedar completamente vacío — el Worker crea `users.json` y `debts.json` solo la primera
vez que hace falta.

Genera un **token de acceso personal** (Settings → Developer settings → Personal access
tokens) con permiso de escritura de contenidos sobre ese repo:
- Fine-grained token: acceso solo a `deudas-data`, permiso "Contents: Read and write".
- O un token clásico con scope `repo` (más amplio, pero más simple).

## 2. Instalar dependencias y autenticarte con Cloudflare

```bash
cd worker
npm install
npx wrangler login
```

## 3. Configurar variables y secretos

Edita `wrangler.toml` con tu usuario/repo de GitHub y el origen real de tu frontend
(la URL de GitHub Pages, para restringir CORS):

```toml
[vars]
GITHUB_OWNER = "tu-usuario-github"
GITHUB_REPO = "deudas-data"
GITHUB_BRANCH = "main"
ALLOWED_ORIGIN = "https://tu-usuario-github.github.io"
```

Configura los 3 secretos (nunca van en `wrangler.toml`):

```bash
npx wrangler secret put GITHUB_TOKEN
# pega el token del paso 1

npx wrangler secret put JWT_SECRET
# pega un string aleatorio largo, ej: openssl rand -hex 32

npx wrangler secret put BOOTSTRAP_ADMIN_SECRET
# pega otro string aleatorio — solo se usa una vez, para crear la primera cuenta (admin)
```

## 4. Desplegar

```bash
npx wrangler deploy
```

Esto entrega una URL tipo `https://deudas-worker.tuusuario.workers.dev` — cópiala, la
necesitas en `js/api.js` del frontend (`API_BASE_URL`).

## 5. Crear la primera cuenta (admin)

Solo puede existir un admin: la primera cuenta que se cree. Se crea con el
`BOOTSTRAP_ADMIN_SECRET` en vez de una sesión (todavía no hay ninguna):

```bash
curl -X POST https://deudas-worker.tuusuario.workers.dev/api/users \
  -H "Content-Type: application/json" \
  -H "X-Admin-Secret: EL_BOOTSTRAP_ADMIN_SECRET_QUE_CONFIGURASTE" \
  -d '{"username":"pablo","password":"unaClaveSegura","displayName":"Pablo"}'
```

De ahí en adelante, solo esa cuenta (admin) puede crear más usuarios — desde la app,
en Ajustes → "Crear usuario nuevo".

## Desarrollo local

```bash
npx wrangler dev
```

Esto sirve el Worker en `http://localhost:8787`. Para probarlo end-to-end necesitas un
repo de datos real (puede ser un repo de prueba separado) y sus secretos en `.dev.vars`:

```
GITHUB_TOKEN=ghp_...
JWT_SECRET=algo-largo-random
BOOTSTRAP_ADMIN_SECRET=otro-random
```

## Notas de diseño

- **Sesión sin estado**: el token de sesión es un payload firmado (HMAC-SHA256), no se
  guarda en ningún lado — por eso `/api/auth/logout` es un no-op (nada que revocar del
  lado servidor). Dura 30 días; si cambias tu nombre de usuario debes volver a iniciar
  sesión.
- **Un solo admin**: solo la primera cuenta creada (bootstrap) queda con `isAdmin: true`;
  no hay forma de promover a otro usuario a admin vía la API, a propósito.
- **Privacidad por deuda**: cada deuda solo es visible para su creador y su asignado —
  `GET /api/debts` filtra en el Worker antes de responder, nunca se manda de más al
  cliente. El admin no tiene una vista especial de todas las deudas.
- **Concurrencia**: `debts.json`/`users.json` se leen-modifican-escriben con reintento
  automático si el `sha` quedó desactualizado (dos escrituras casi simultáneas) — ver
  `updateJsonFile` en `src/github.js`.
