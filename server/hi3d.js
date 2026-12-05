// Hi3D Open Platform client (docs: https://docs.hi3d.ai/en/api/getting-started/quickstart).
// Photo -> 3D fighter. Keys stay server-side: HI3D_ACCESS_KEY / HI3D_SECRET_KEY in .env.
const BASE = 'https://api.hitem3d.ai/open-api/v1';

let token = null;
let tokenAt = 0;

export function hi3dConfigured() {
  return Boolean(process.env.HI3D_ACCESS_KEY && process.env.HI3D_SECRET_KEY);
}

async function getToken() {
  // Token lifetime is not documented; refresh every 10 minutes to be safe.
  if (token && Date.now() - tokenAt < 10 * 60 * 1000) return token;
  const basic = Buffer.from(`${process.env.HI3D_ACCESS_KEY}:${process.env.HI3D_SECRET_KEY}`).toString('base64');
  const res = await fetch(`${BASE}/auth/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/json' },
  });
  const j = await res.json().catch(() => ({}));
  if (!j?.data?.accessToken) throw new Error(`Hi3D auth failed: ${j?.msg || j?.message || res.status}`);
  token = j.data.accessToken;
  tokenAt = Date.now();
  return token;
}

async function submit(imageBuf, mime, opts) {
  const form = new FormData();
  form.append('images', new Blob([imageBuf], { type: mime }), mime === 'image/png' ? 'photo.png' : 'photo.jpg');
  form.append('request_type', '3');          // geometry + texture
  form.append('model', opts.model);
  form.append('resolution', opts.resolution);
  form.append('face', String(opts.face));
  form.append('format', '2');                // GLB
  form.append('pbr', '0');
  form.append('rmbg', '1');                  // remove the photo background
  const res = await fetch(`${BASE}/submit-task`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await getToken()}` },
    body: form,
  });
  const j = await res.json().catch(() => ({}));
  if (!j?.data?.task_id) throw new Error(`Hi3D submit failed: ${j?.msg || j?.message || res.status}`);
  return j.data.task_id;
}

async function query(taskId) {
  const res = await fetch(`${BASE}/query-task?task_id=${encodeURIComponent(taskId)}`, {
    headers: { Authorization: `Bearer ${await getToken()}` },
  });
  const j = await res.json().catch(() => ({}));
  return j?.data || {};
}

// Resolves with the GLB bytes. onState(state, elapsedSec) is called on every poll.
export async function photoToModel(imageBuf, mime, opts, onState) {
  const taskId = await submit(imageBuf, mime, opts);
  const start = Date.now();
  for (;;) {
    await new Promise((r) => setTimeout(r, 4000));
    const elapsed = Math.round((Date.now() - start) / 1000);
    if (elapsed > opts.timeoutSec) throw new Error('Hi3D generation timed out');
    let d;
    try { d = await query(taskId); } catch { continue; } // transient network error: keep polling
    onState?.(d.state || 'processing', elapsed);
    if (d.state === 'failed') throw new Error('Hi3D generation failed');
    if (d.state === 'success' && d.url) {
      const glb = await fetch(d.url);
      if (!glb.ok) throw new Error(`Hi3D download failed: ${glb.status}`);
      return Buffer.from(await glb.arrayBuffer());
    }
  }
}
