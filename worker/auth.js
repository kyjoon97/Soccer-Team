const sessionCookie = '__Host-touchline-session';
const sessionSeconds = 30 * 24 * 60 * 60;
const nowSeconds = () => Math.floor(Date.now() / 1000);
const randomSecret = size => crypto.getRandomValues(new Uint8Array(size));
const digest = async value => base64(await crypto.subtle.digest('SHA-256', bytes(value)));

async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', bytes(password), 'PBKDF2', false, ['deriveBits']);
  // Parallel PBKDF2 combines three SHA-512 blocks. Each block stays below the Worker iteration limit.
  const params = { name: 'PBKDF2', hash: 'SHA-512', salt: decode(salt), iterations: 80_000 };
  const blocks = new Uint8Array(await crypto.subtle.deriveBits(params, key, 3 * 512));
  const hash = new Uint8Array(64);
  for (let i = 0; i < hash.length; i++) hash[i] = blocks[i] ^ blocks[64 + i] ^ blocks[128 + i];
  return base64(hash);
}

function equalHash(a, b) {
  let diff = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function readToken(request) {
  for (const pair of (request.headers.get('cookie') || '').split(';')) {
    const value = pair.trim();
    if (value.startsWith(sessionCookie + '=')) {
      const token = value.slice(sessionCookie.length + 1);
      return /^[A-Za-z0-9_-]{43}$/.test(token) ? token : null;
    }
  }
  return null;
}

async function localIdentity(request, db) {
  const token = readToken(request);
  if (!token) return null;
  return (await db.prepare(`SELECT a.user_id AS id, a.name, a.username FROM account_sessions s
    JOIN accounts a ON a.user_id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?`)
    .bind(await digest(token), nowSeconds()).first()) || null;
}

function cookie(value = '', maxAge = 0) {
  return `${sessionCookie}=${value}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Lax`;
}

const authResponse = (value, setCookie) => Response.json(value, {
  headers: { ...headers, 'Set-Cookie': setCookie },
});

async function hasLegacyAccount(db, user) {
  if (!user) return false;
  const row = await db.prepare(`SELECT
    (EXISTS(SELECT 1 FROM teams WHERE owner = ?)
    OR EXISTS(SELECT 1 FROM members WHERE user_id = ?)
    OR EXISTS(SELECT 1 FROM subscriptions WHERE user_id = ?))
    AND NOT EXISTS(SELECT 1 FROM accounts WHERE user_id = ?) AS eligible`)
    .bind(user.id, user.id, user.id, user.id).first();
  return Boolean(row?.eligible);
}

async function authLimit(db, bucket, interval, limit) {
  const now = nowSeconds();
  const row = await db.prepare(`INSERT INTO auth_attempts (bucket, since, attempts) VALUES (?, ?, 1)
    ON CONFLICT(bucket) DO UPDATE SET
      attempts = CASE WHEN since <= ? THEN 1 ELSE attempts + 1 END,
      since = CASE WHEN since <= ? THEN excluded.since ELSE since END
    RETURNING attempts`).bind(bucket, now, now - interval, now - interval).first();
  if (row.attempts > limit) fail(429, '시도가 너무 많습니다. 잠시 후 다시 시도해 주세요.');
}

async function accountApi(request, db, ctx, url) {
  if (request.method === 'GET' && url.pathname === '/api/auth/legacy') {
    return json({ available: await hasLegacyAccount(db, platformIdentity(request)) });
  }
  if (request.method !== 'POST') fail(405, '지원하지 않는 요청입니다.');
  verifyWriteOrigin(request, url);
  if (url.pathname === '/api/auth/logout') {
    const token = readToken(request);
    if (token) await db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(await digest(token)).run();
    return authResponse({ ok: true }, cookie());
  }
  const signup = url.pathname === '/api/auth/signup';
  if (!signup && url.pathname !== '/api/auth/login') fail(404, '요청을 찾을 수 없습니다.');
  const input = await readBody(request, 4096);
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  const password = input.password;
  if (!/^[a-z0-9_]{4,24}$/.test(username) || !string(password, 128) || !password.length) {
    fail(400, '아이디는 영문·숫자·밑줄 4~24자로 입력해 주세요.');
  }
  const address = await digest(request.headers.get('cf-connecting-ip') || 'unknown');
  const action = signup ? 'signup' : 'login';
  await authLimit(db, action + ':ip:' + address, 900, signup ? 12 : 50);
  if (!signup) await authLimit(db, action + ':pair:' + address + ':' + username, 900, 8);
  const now = nowSeconds();
  if (Math.random() < 0.05) {
    ctx.waitUntil(db.batch([
      db.prepare('DELETE FROM auth_attempts WHERE since < ?').bind(now - 86400),
      db.prepare('DELETE FROM account_sessions WHERE expires_at <= ?').bind(now),
    ]).catch(error => console.error('Auth cleanup failed', error.message)));
  }

  const token = base64(randomSecret(32));
  const tokenHash = await digest(token);
  let user;
  if (signup) {
    const name = typeof input.name === 'string' ? input.name.trim() : '';
    if (!name || name.length > 28 || password.length < 12) {
      fail(400, '이름은 1~28자, 비밀번호는 12자 이상으로 입력해 주세요.');
    }
    if (await localIdentity(request, db)) fail(409, '새 계정을 만들려면 먼저 로그아웃해 주세요.');
    const legacy = input.linkLegacy === true ? platformIdentity(request) : null;
    if (input.linkLegacy === true && !await hasLegacyAccount(db, legacy)) {
      fail(403, '연결할 기존 계정을 확인할 수 없습니다.');
    }
    user = { id: legacy?.id ?? 'local_' + crypto.randomUUID(), name, username };
    const salt = base64(randomSecret(16));
    const hash = await passwordHash(password, salt);
    try {
      await db.batch([
        db.prepare('INSERT INTO accounts (user_id, username, name, salt, password_hash, kdf_version) VALUES (?, ?, ?, ?, ?, 1)')
          .bind(user.id, username, name, salt, hash),
        db.prepare('INSERT INTO account_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
          .bind(tokenHash, user.id, now + sessionSeconds),
      ]);
    } catch (error) {
      if (/UNIQUE constraint failed/.test(error.message)) fail(409, '이미 사용 중인 아이디이거나 연결된 기존 계정입니다.');
      throw error;
    }
  } else {
    const row = await db.prepare('SELECT * FROM accounts WHERE username = ?').bind(username).first();
    const hash = await passwordHash(password, row?.salt ?? 'AAAAAAAAAAAAAAAAAAAAAA');
    if (!row || row.kdf_version !== 1 || !equalHash(hash, row.password_hash)) {
      fail(401, '아이디 또는 비밀번호를 확인해 주세요.');
    }
    user = { id: row.user_id, name: row.name, username };
    const old = readToken(request);
    const commands = [
      db.prepare('INSERT INTO account_sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)')
        .bind(tokenHash, user.id, now + sessionSeconds),
    ];
    if (old) commands.push(db.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(await digest(old)));
    await db.batch(commands);
  }
  return authResponse({ user }, cookie(token, sessionSeconds));
}
