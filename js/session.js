// session.js — token de sesión cacheado localmente. El PIN/Face ID (lock.js) solo
// decide si mostrar lo que ya hay cacheado aquí; la autenticación real la hace el
// Worker en cada request (ver api.js), que puede revocar la sesión en cualquier momento.

const Session = {
  KEY: 'dd_session_v1',

  get() {
    try { return JSON.parse(localStorage.getItem(this.KEY) || 'null'); }
    catch (e) { return null; }
  },
  set({ token, expiresAt, user }) {
    localStorage.setItem(this.KEY, JSON.stringify({ token, expiresAt, user }));
  },
  clear() {
    localStorage.removeItem(this.KEY);
  },
  isValid() {
    const s = this.get();
    return !!(s && s.token && s.expiresAt && s.expiresAt > Date.now());
  },
  token() {
    const s = this.get();
    return s ? s.token : null;
  },
  user() {
    const s = this.get();
    return s ? s.user : null;
  },
  username() {
    const u = this.user();
    return u ? u.username : null;
  },
  isAdmin() {
    const u = this.user();
    return !!u && u.isAdmin === true;
  },
};
