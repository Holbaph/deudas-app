# Deudas

App web instalable (PWA) para llevar deudas entre miembros de la familia: creas una
deuda, se la asignas a alguien con una foto de comprobante, y esa persona la ve en su
lista de "Debo". Cuando paga, adjunta un voucher y queda saldada en el historial de
ambos. **Cada deuda es privada**: solo la ven su creador y su asignado — nadie más, ni
siquiera el administrador.

## Cómo funciona (arquitectura en 3 piezas)

1. **Esta app** (frontend): HTML/CSS/JS sin build, se instala desde el navegador como
   ícono de pantalla de inicio. Publicada en GitHub Pages.
2. **Worker** (backend, carpeta [`worker/`](worker/)): un Cloudflare Worker gratuito que
   valida usuario/clave y es el único que le habla a la API de GitHub — así el token de
   GitHub nunca queda expuesto en el navegador. Se despliega aparte (ver
   [`worker/README.md`](worker/README.md)).
3. **Repo de datos** (privado, en tu cuenta de GitHub, ej. `deudas-data`): ahí quedan
   guardados usuarios, deudas y las fotos (comprobante/voucher) como JSON/imágenes — es
   la "base de datos" real.

## Reglas del dominio

- **Un solo administrador**: la primera cuenta creada (ver `worker/README.md` →
  "Crear la primera cuenta"). Solo el admin puede crear cuentas nuevas — no hay forma de
  invitarse solo.
- **Privacidad por deuda, no compartida**: al crear una deuda la asignas a otro usuario;
  esa deuda solo aparece en la lista de ambos (creador y asignado), en nadie más.
- **Ciclo de vida**: pendiente → (el asignado la marca como pagada, con fecha + foto de
  voucher) → saldada, queda en el historial de los dos.
- **Notificación simple**: no hay push real — al abrir la app, la pestaña "Debo" muestra
  un contador de deudas nuevas que aún no has visto.
- **Carga rápida**: overlay de "Guardando…" en toda escritura (crear deuda, pagar, crear
  usuario), con guardia anti doble-tap — no se puede duplicar un registro a punta de
  toques repetidos mientras se está guardando.

## Estructura del proyecto

```
index.html          Estructura de la app (login, tabs, ajustes)
css/styles.css       Estilos (temas claro/oscuro, diseño tipo iOS, responsive)
js/core.js           Caché local (localStorage) y utilidades — sin llamadas de red
js/session.js        Token de sesión cacheado en el dispositivo
js/api.js            Único lugar que le habla al Worker (fetch)
js/photos.js         Compresión de imágenes antes de subir + caché de imágenes vistas (IndexedDB)
js/lock.js           Bloqueo local con PIN / Face ID / Touch ID
js/app.js            Navegación (tabs Debo/Me deben/Historial/Ajustes) y wiring de la interfaz
manifest.json        Metadatos de instalación (PWA)
sw.js                Service Worker (caché offline del shell, no de la API)
icons/               Íconos de la app (placeholders — reemplázalos por los tuyos)
worker/              Backend (Cloudflare Worker) — ver worker/README.md
```

## Puesta en marcha

### 1. Desplegar el Worker primero

Sigue [`worker/README.md`](worker/README.md) — necesitas su URL y haber creado tu
primera cuenta (admin) antes de poder usar esta app.

### 2. Configurar la URL del Worker

Edita [js/api.js](js/api.js) y reemplaza:

```js
const API_BASE_URL = 'https://deudas-worker.TUUSUARIO.workers.dev';
```

por la URL real que te dio `wrangler deploy`.

### 3. Publicar en GitHub Pages

```bash
git init
git add .
git commit -m "Primera versión"
git branch -M main
git remote add origin https://github.com/<tu-usuario>/deudas-app.git
git push -u origin main
```

Luego en GitHub: Settings → Pages → Source: rama `main`, carpeta `/ (root)`.

Importante: una vez que sepas la URL final de GitHub Pages, actualiza `ALLOWED_ORIGIN`
en `worker/wrangler.toml` y vuelve a desplegar el Worker (`wrangler deploy`) — si no
coincide exactamente, el navegador bloqueará las llamadas por CORS.

### 4. Instalar en el teléfono

Abre la URL de GitHub Pages en **Safari** (iPhone) o **Chrome** (Android) → botón
compartir/menú → **"Agregar a pantalla de inicio"**. Abre siempre desde ese ícono, no
desde una pestaña del navegador.

### 5. Iniciar sesión

Usa el usuario/clave de la cuenta admin que creaste en el paso 1. Desde Ajustes →
"Crear usuario nuevo" puedes crear cuentas para el resto de la familia. La primera vez,
la app ofrece activar PIN o Face ID/Touch ID para no escribir la clave cada vez.

## Desarrollo local

```bash
python -m http.server 8767
```

(o usa el preview tool con `.claude/launch.json`, ya configurado con este comando).
Necesitas el Worker corriendo (local con `wrangler dev` o ya desplegado) y `API_BASE_URL`
apuntando a él.

## Nota sobre imágenes

Las fotos (comprobante de compra, voucher de pago) se comprimen automáticamente antes de
subirse (máx. 1280px, calidad ~72%) — es obligatorio, no opcional, porque la API de
GitHub que usamos como base de datos tiene un límite práctico de ~1MB por archivo.
