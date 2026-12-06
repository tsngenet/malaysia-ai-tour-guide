export function onRequestGet() {
  return Response.json({ ok: true, timestamp: new Date().toISOString() }, {
    headers: { 'Cache-Control': 'no-store' }
  });
}
