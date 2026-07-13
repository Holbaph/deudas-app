// cors.js — respuestas JSON con encabezados CORS. Se restringe a ALLOWED_ORIGIN (la URL
// de GitHub Pages de esta app) en vez de "*", porque acá se mueven datos privados de
// deudas entre miembros de la familia.

export function corsHeaders(env) {
  return {
    'Access-Control-Allow-Origin': env.ALLOWED_ORIGIN || '*',
    'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type,Authorization,X-Admin-Secret',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

export function jsonResponse(data, status, env) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json', ...corsHeaders(env) },
  });
}

export function errorResponse(message, status, env) {
  return jsonResponse({ error: message }, status, env);
}
