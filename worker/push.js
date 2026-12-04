const encoder = new TextEncoder();
const bytes = text => encoder.encode(text);
const base64 = value => btoa(String.fromCharCode(...new Uint8Array(value)))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = value => Uint8Array.from(atob(value.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
function concat(...chunks) {
  const result = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.length;
  }
  return result;
}

function pushEndpoint(value) {
  if (typeof value !== 'string' || value.length > 2048) return null;
  try {
    const url = new URL(value);
    const allowed = ['fcm.googleapis.com', 'updates.push.services.mozilla.com', 'web.push.apple.com'];
    if (url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash &&
        (allowed.includes(url.hostname) || url.hostname.endsWith('.push.apple.com') ||
         url.hostname.endsWith('.notify.windows.com'))) return url;
  } catch {}
  return null;
}

async function pushKeys(db) {
  let row = await db.prepare('SELECT jwk FROM push_keys WHERE id = 1').first();
  if (!row) {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
    const jwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
    await db.prepare('INSERT OR IGNORE INTO push_keys VALUES (1, ?)').bind(JSON.stringify(jwk)).run();
    row = await db.prepare('SELECT jwk FROM push_keys WHERE id = 1').first();
  }
  const jwk = JSON.parse(row.jwk);
  return { jwk, publicKey: base64(concat(Uint8Array.of(4), decode(jwk.x), decode(jwk.y))) };
}

async function hkdf(input, salt, info, length) {
  const key = await crypto.subtle.importKey('raw', input, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8));
}

async function sendPush(db, subscription, keys, origin, payload) {
  const endpoint = pushEndpoint(subscription.endpoint);
  if (!endpoint) return;
  const receiver = decode(subscription.keys.p256dh);
  const receiverKey = await crypto.subtle.importKey('raw', receiver, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sender = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));
  const shared = await crypto.subtle.deriveBits({ name: 'ECDH', public: receiverKey }, pair.privateKey, 256);
  const ikm = await hkdf(shared, decode(subscription.keys.auth), concat(bytes('WebPush: info\0'), receiver, sender), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', await hkdf(ikm, salt, bytes('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt']);
  const iv = await hkdf(ikm, salt, bytes('Content-Encoding: nonce\0'), 12);
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, concat(bytes(JSON.stringify(payload)), Uint8Array.of(2))));
  const body = concat(salt, Uint8Array.of(0, 0, 16, 0, sender.length), sender, ciphertext);

  const jwt = [base64(bytes(JSON.stringify({ typ: 'JWT', alg: 'ES256' }))),
    base64(bytes(JSON.stringify({ aud: endpoint.origin, exp: Math.floor(Date.now() / 1000) + 3600, sub: origin })))].join('.');
  const vapidKey = await crypto.subtle.importKey('jwk', keys.jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const signature = base64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, vapidKey, bytes(jwt)));
  const response = await fetch(endpoint.href, {
    method: 'POST', redirect: 'error', body,
    headers: { Authorization: `vapid t=${jwt}.${signature}, k=${keys.publicKey}`, TTL: '86400',
      'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream' },
    signal: AbortSignal.timeout(7000),
  });
  await response.body?.cancel();
  if ([404, 410].includes(response.status)) {
    await db.prepare('DELETE FROM subscriptions WHERE endpoint = ? AND subscription = ?').bind(subscription.endpoint, JSON.stringify(subscription)).run();
  } else if (!response.ok) {
    throw new Error('Push provider status ' + response.status);
  }
}

async function notify(db, origin, audience, params, payload) {
  const { results } = await db.prepare(`SELECT subscription FROM subscriptions WHERE user_id IN (${audience})`).bind(...params).all();
  if (!results.length) return;
  const keys = await pushKeys(db);
  // Workers limit simultaneous outbound connections.
  for (let i = 0; i < results.length; i += 5) {
    const deliveries = await Promise.allSettled(results.slice(i, i + 5).map(row =>
      sendPush(db, JSON.parse(row.subscription), keys, origin, payload)));
    for (const result of deliveries) if (result.status === 'rejected') console.error('Push delivery failed', result.reason?.message);
  }
}
