import {
  HttpError,
  clearSessionCookie,
  hashPassword,
  json,
  normalizeEmail,
  parseCookies,
  randomToken,
  readJson,
  sessionCookie,
  sha256Hex,
  validateEmail,
  validatePassword,
  verifyPassword,
} from './security.js';
import { sendActionEmail } from './email.js';
import { MARD_CODES } from './mard-codes.js';

const DAY = 86400;
const SESSION_DAYS = 30;
const CODE_PATTERN = /^[A-Z][A-Z0-9]{0,5}$/;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (url.pathname.startsWith('/api/')) {
        if (!env.DB) throw new HttpError(503, 'D1数据库尚未绑定');
        if (request.method !== 'GET') rejectCrossSite(request);
        return await routeApi(request, env, url);
      }
      if (url.pathname === '/auth/verify') return await verifyEmail(env, url);
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('Static assets binding is missing.', { status: 500 });
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message, details: error.details }, error.status);
      console.error(error);
      return json({ error: '服务器暂时无法处理请求，请稍后重试' }, 500);
    }
  },
};

async function routeApi(request, env, url) {
  const key = `${request.method} ${url.pathname}`;
  const publicRoutes = new Map([
    ['POST /api/auth/register', register],
    ['POST /api/auth/login', login],
    ['POST /api/auth/forgot-password', forgotPassword],
    ['POST /api/auth/reset-password', resetPassword],
    ['POST /api/auth/resend-verification', resendVerification],
  ]);
  if (publicRoutes.has(key)) return publicRoutes.get(key)(request, env, url);
  if (key === 'GET /api/auth/me') {
    const user = await currentUser(request, env, false);
    return json({ user: user ? publicUser(user) : null });
  }

  const user = await currentUser(request, env, true);
  if (key === 'POST /api/auth/logout') return logout(request, env);
  if (key === 'GET /api/inventory') return getInventory(env, user);
  if (key === 'POST /api/inventory/batch-add') return batchAdd(request, env, user);
  if (key === 'POST /api/inventory/adjust') return adjustInventory(request, env, user);
  if (key === 'POST /api/projects/commit') return commitProject(request, env, user);
  if (key === 'POST /api/projects/undo') return undoProject(request, env, user);
  if (key === 'GET /api/history') return getHistory(env, user, url);
  throw new HttpError(404, '接口不存在');
}

function rejectCrossSite(request) {
  if (request.headers.get('sec-fetch-site') === 'cross-site') throw new HttpError(403, '已拒绝跨站请求');
}

async function register(request, env, url) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  await rateLimit(env.DB, `register:${ip}`, 8, 3600);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const passwordError = validatePassword(body.password);
  if (!validateEmail(email)) throw new HttpError(400, '请输入有效邮箱');
  if (passwordError) throw new HttpError(400, passwordError);
  if (await env.DB.prepare('SELECT id FROM users WHERE email = ?').bind(email).first()) {
    throw new HttpError(409, '该邮箱已经注册');
  }

  const userId = crypto.randomUUID();
  const password = await hashPassword(body.password);
  const rawToken = randomToken();
  const tokenHash = await sha256Hex(rawToken);
  const now = unixNow();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO users (id,email,password_hash,password_salt,password_iterations,created_at)
      VALUES (?,?,?,?,?,?)`).bind(userId, email, password.hash, password.salt, password.iterations, now),
    env.DB.prepare(`INSERT INTO email_tokens (id,user_id,token_hash,type,expires_at,created_at)
      VALUES (?,?,?,?,?,?)`).bind(crypto.randomUUID(), userId, tokenHash, 'verify', now + DAY, now),
  ]);

  const actionUrl = `${url.origin}/auth/verify?token=${encodeURIComponent(rawToken)}`;
  const sent = await sendActionEmail(env, {
    to: email,
    subject: '验证你的MARD拼豆账号',
    title: '验证邮箱',
    text: '请点击下面的按钮完成邮箱验证，链接24小时内有效。',
    actionUrl,
    actionLabel: '验证邮箱',
  });
  return json({ message: sent.testUrl ? '注册成功，请使用测试验证链接完成验证' : '注册成功，请查收验证邮件', testVerificationUrl: sent.testUrl }, 201);
}

async function resendVerification(request, env, url) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  await rateLimit(env.DB, `resend:${ip}`, 8, 3600);
  const { email: rawEmail } = await readJson(request);
  const email = normalizeEmail(rawEmail);
  const user = await env.DB.prepare('SELECT id,email,verified_at FROM users WHERE email=?').bind(email).first();
  if (!user || user.verified_at) return json({ message: '如果账号存在且尚未验证，验证邮件已经发送' });
  const rawToken = randomToken();
  const now = unixNow();
  await env.DB.prepare(`INSERT INTO email_tokens (id,user_id,token_hash,type,expires_at,created_at)
    VALUES (?,?,?,?,?,?)`).bind(crypto.randomUUID(), user.id, await sha256Hex(rawToken), 'verify', now + DAY, now).run();
  const actionUrl = `${url.origin}/auth/verify?token=${encodeURIComponent(rawToken)}`;
  const sent = await sendActionEmail(env, { to: email, subject: '重新验证MARD拼豆账号', title: '验证邮箱', text: '请点击按钮完成邮箱验证。', actionUrl, actionLabel: '验证邮箱' });
  return json({ message: '验证信息已生成', testVerificationUrl: sent.testUrl });
}

async function verifyEmail(env, url) {
  const token = url.searchParams.get('token') || '';
  const row = await validEmailToken(env.DB, token, 'verify');
  if (!row) return Response.redirect(`${url.origin}/?verified=invalid`, 302);
  const now = unixNow();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET verified_at=? WHERE id=?').bind(now, row.user_id),
    env.DB.prepare('UPDATE email_tokens SET used_at=? WHERE id=?').bind(now, row.id),
  ]);
  return Response.redirect(`${url.origin}/?verified=success`, 302);
}

async function login(request, env) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  await rateLimit(env.DB, `login:${ip}`, 20, 900);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const user = await env.DB.prepare('SELECT * FROM users WHERE email=?').bind(email).first();
  if (!user || !(await verifyPassword(body.password || '', user.password_hash, user.password_salt, user.password_iterations))) {
    throw new HttpError(401, '邮箱或密码不正确');
  }
  if (!user.verified_at) throw new HttpError(403, '请先验证邮箱');
  const rawToken = randomToken();
  const now = unixNow();
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .bind(await sha256Hex(rawToken), user.id, now + SESSION_DAYS * DAY, now).run();
  return json({ user: publicUser(user) }, 200, { 'set-cookie': sessionCookie(rawToken, SESSION_DAYS * DAY) });
}

async function logout(request, env) {
  const raw = parseCookies(request).mard_session;
  if (raw) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256Hex(raw)).run();
  return json({ message: '已退出登录' }, 200, { 'set-cookie': clearSessionCookie() });
}

async function forgotPassword(request, env, url) {
  const ip = request.headers.get('cf-connecting-ip') || 'unknown';
  await rateLimit(env.DB, `forgot:${ip}`, 8, 3600);
  const body = await readJson(request);
  const email = normalizeEmail(body.email);
  const user = await env.DB.prepare('SELECT id,email,verified_at FROM users WHERE email=?').bind(email).first();
  let testResetUrl = null;
  if (user?.verified_at) {
    const rawToken = randomToken();
    const now = unixNow();
    await env.DB.prepare(`INSERT INTO email_tokens (id,user_id,token_hash,type,expires_at,created_at)
      VALUES (?,?,?,?,?,?)`).bind(crypto.randomUUID(), user.id, await sha256Hex(rawToken), 'reset', now + 3600, now).run();
    const actionUrl = `${url.origin}/?reset_token=${encodeURIComponent(rawToken)}`;
    const sent = await sendActionEmail(env, { to: email, subject: '重置MARD拼豆账号密码', title: '重置密码', text: '请点击按钮设置新密码，链接1小时内有效。', actionUrl, actionLabel: '重置密码' });
    testResetUrl = sent.testUrl;
  }
  return json({ message: '如果该邮箱已注册，重置邮件已经发送', testResetUrl });
}

async function resetPassword(request, env) {
  const body = await readJson(request);
  const passwordError = validatePassword(body.password);
  if (passwordError) throw new HttpError(400, passwordError);
  const row = await validEmailToken(env.DB, body.token || '', 'reset');
  if (!row) throw new HttpError(400, '重置链接无效或已过期');
  const password = await hashPassword(body.password);
  const now = unixNow();
  await env.DB.batch([
    env.DB.prepare('UPDATE users SET password_hash=?,password_salt=?,password_iterations=? WHERE id=?')
      .bind(password.hash, password.salt, password.iterations, row.user_id),
    env.DB.prepare('UPDATE email_tokens SET used_at=? WHERE id=?').bind(now, row.id),
    env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(row.user_id),
  ]);
  return json({ message: '密码已更新，请重新登录' });
}

async function validEmailToken(db, rawToken, type) {
  if (!rawToken || rawToken.length > 200) return null;
  return db.prepare(`SELECT id,user_id FROM email_tokens
    WHERE token_hash=? AND type=? AND used_at IS NULL AND expires_at>?`)
    .bind(await sha256Hex(rawToken), type, unixNow()).first();
}

async function currentUser(request, env, required) {
  const raw = parseCookies(request).mard_session;
  if (!raw) {
    if (required) throw new HttpError(401, '请先登录');
    return null;
  }
  const user = await env.DB.prepare(`SELECT u.id,u.email,u.verified_at,u.created_at,s.expires_at
    FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=?`).bind(await sha256Hex(raw)).first();
  if (!user || user.expires_at <= unixNow()) {
    if (required) throw new HttpError(401, '登录已过期，请重新登录');
    return null;
  }
  return user;
}

async function getInventory(env, user) {
  const result = await env.DB.prepare('SELECT color_code,quantity,updated_at FROM inventory WHERE user_id=? ORDER BY color_code').bind(user.id).all();
  return json({ items: result.results || [] });
}

async function batchAdd(request, env, user) {
  const body = await readJson(request);
  const items = normalizeItems(body.items, true, 100);
  if (!items.length) throw new HttpError(400, '请至少填写一种颜色');
  const stock = await inventoryMap(env.DB, user.id);
  const txId = crypto.randomUUID();
  const now = unixNow();
  const statements = [env.DB.prepare(`INSERT INTO inventory_transactions (id,user_id,type,note,created_at)
    VALUES (?,?,?,?,?)`).bind(txId, user.id, 'purchase', cleanText(body.note, 100) || '批量入库', now)];
  for (const chunk of chunks(items, 25)) statements.push(upsertAddStatement(env.DB, user.id, chunk, now));
  for (const chunk of chunks(items, 20)) statements.push(transactionItemsStatement(env.DB, txId, chunk.map(item => {
    const before = stock.get(item.code) || 0;
    return { code: item.code, delta: item.quantity, before, after: before + item.quantity };
  })));
  await env.DB.batch(statements);
  return json({ message: '批量入库成功', transactionId: txId });
}

async function adjustInventory(request, env, user) {
  const body = await readJson(request);
  const code = normalizeCode(body.code);
  const quantity = integer(body.quantity, 0, 100000000, '库存数量');
  const existing = await env.DB.prepare('SELECT quantity FROM inventory WHERE user_id=? AND color_code=?').bind(user.id, code).first();
  const before = existing?.quantity || 0;
  const txId = crypto.randomUUID();
  const now = unixNow();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO inventory_transactions (id,user_id,type,note,created_at) VALUES (?,?,?,?,?)`)
      .bind(txId, user.id, 'adjust', cleanText(body.note, 100) || `盘点修正 ${code}`, now),
    env.DB.prepare(`INSERT INTO inventory (user_id,color_code,quantity,updated_at) VALUES (?,?,?,?)
      ON CONFLICT(user_id,color_code) DO UPDATE SET quantity=excluded.quantity,updated_at=excluded.updated_at`)
      .bind(user.id, code, quantity, now),
    env.DB.prepare(`INSERT INTO inventory_transaction_items (transaction_id,color_code,delta,before_qty,after_qty)
      VALUES (?,?,?,?,?)`).bind(txId, code, quantity - before, before, quantity),
  ]);
  return json({ message: '库存已修正', item: { color_code: code, quantity } });
}

async function commitProject(request, env, user) {
  const body = await readJson(request);
  const items = normalizeItems(body.items, true, 221);
  if (!items.length) throw new HttpError(400, '当前图纸没有可扣除的拼豆');
  const width = integer(body.gridWidth, 1, 200, '图纸宽度');
  const height = integer(body.gridHeight, 1, 200, '图纸高度');
  const stock = await inventoryMap(env.DB, user.id);
  const shortages = items.filter(item => (stock.get(item.code) || 0) < item.quantity).map(item => ({
    code: item.code,
    required: item.quantity,
    available: stock.get(item.code) || 0,
    shortage: item.quantity - (stock.get(item.code) || 0),
  }));
  if (shortages.length) throw new HttpError(409, '库存不足，无法扣除', shortages);

  const now = unixNow();
  const projectId = crypto.randomUUID();
  const txId = crypto.randomUUID();
  const name = cleanText(body.name, 80) || `未命名作品 ${new Date().toISOString().slice(0, 10)}`;
  const statements = [
    env.DB.prepare(`INSERT INTO projects (id,user_id,name,grid_width,grid_height,status,created_at)
      VALUES (?,?,?,?,?,'completed',?)`).bind(projectId, user.id, name, width, height, now),
    env.DB.prepare(`INSERT INTO inventory_transactions (id,user_id,type,note,project_id,created_at)
      VALUES (?,?,?,?,?,?)`).bind(txId, user.id, 'project', `制作：${name}`, projectId, now),
  ];
  for (const chunk of chunks(items, 30)) statements.push(subtractInventoryStatement(env.DB, user.id, chunk, now));
  for (const chunk of chunks(items, 20)) statements.push(transactionItemsStatement(env.DB, txId, chunk.map(item => {
    const before = stock.get(item.code) || 0;
    return { code: item.code, delta: -item.quantity, before, after: before - item.quantity };
  })));
  for (const chunk of chunks(items, 33)) statements.push(projectItemsStatement(env.DB, projectId, chunk));
  await env.DB.batch(statements);
  return json({ message: '库存已扣除，作品记录已保存', projectId, name });
}

async function undoProject(request, env, user) {
  const { projectId } = await readJson(request);
  const project = await env.DB.prepare('SELECT * FROM projects WHERE id=? AND user_id=?').bind(projectId, user.id).first();
  if (!project) throw new HttpError(404, '作品记录不存在');
  if (project.status !== 'completed') throw new HttpError(409, '该记录已经撤销');
  const rows = await env.DB.prepare('SELECT color_code,quantity FROM project_items WHERE project_id=? ORDER BY color_code').bind(project.id).all();
  const items = (rows.results || []).map(row => ({ code: row.color_code, quantity: row.quantity }));
  const stock = await inventoryMap(env.DB, user.id);
  const now = unixNow();
  const txId = crypto.randomUUID();
  const statements = [
    env.DB.prepare(`INSERT INTO inventory_transactions (id,user_id,type,note,project_id,created_at)
      VALUES (?,?,?,?,?,?)`).bind(txId, user.id, 'undo', `撤销：${project.name}`, project.id, now),
    env.DB.prepare(`UPDATE projects SET status='reversed',reversed_at=? WHERE id=? AND user_id=? AND status='completed'`).bind(now, project.id, user.id),
  ];
  for (const chunk of chunks(items, 25)) statements.push(upsertAddStatement(env.DB, user.id, chunk, now));
  for (const chunk of chunks(items, 20)) statements.push(transactionItemsStatement(env.DB, txId, chunk.map(item => {
    const before = stock.get(item.code) || 0;
    return { code: item.code, delta: item.quantity, before, after: before + item.quantity };
  })));
  await env.DB.batch(statements);
  return json({ message: '扣除已撤销，库存已恢复' });
}

async function getHistory(env, user, url) {
  const limit = Math.min(50, Math.max(1, Number(url.searchParams.get('limit')) || 30));
  const rows = await env.DB.prepare(`SELECT id,type,note,project_id,created_at FROM inventory_transactions
    WHERE user_id=? ORDER BY created_at DESC LIMIT ?`).bind(user.id, limit).all();
  const transactions = rows.results || [];
  if (!transactions.length) return json({ transactions: [] });
  const placeholders = transactions.map(() => '?').join(',');
  const items = await env.DB.prepare(`SELECT transaction_id,color_code,delta,before_qty,after_qty
    FROM inventory_transaction_items WHERE transaction_id IN (${placeholders}) ORDER BY color_code`)
    .bind(...transactions.map(row => row.id)).all();
  const projectIds = transactions.map(row => row.project_id).filter(Boolean);
  let projects = [];
  if (projectIds.length) {
    const projectPlaceholders = projectIds.map(() => '?').join(',');
    projects = (await env.DB.prepare(`SELECT id,name,grid_width,grid_height,status FROM projects WHERE user_id=? AND id IN (${projectPlaceholders})`)
      .bind(user.id, ...projectIds).all()).results || [];
  }
  const projectMap = new Map(projects.map(row => [row.id, row]));
  const itemMap = new Map();
  for (const item of items.results || []) {
    if (!itemMap.has(item.transaction_id)) itemMap.set(item.transaction_id, []);
    itemMap.get(item.transaction_id).push(item);
  }
  return json({ transactions: transactions.map(row => ({ ...row, items: itemMap.get(row.id) || [], project: row.project_id ? projectMap.get(row.project_id) || null : null })) });
}

async function inventoryMap(db, userId) {
  const rows = await db.prepare('SELECT color_code,quantity FROM inventory WHERE user_id=?').bind(userId).all();
  return new Map((rows.results || []).map(row => [row.color_code, Number(row.quantity)]));
}

function normalizeItems(rawItems, positiveOnly, maxItems) {
  if (!Array.isArray(rawItems) || rawItems.length > maxItems) throw new HttpError(400, `颜色条目不能超过${maxItems}种`);
  const totals = new Map();
  for (const raw of rawItems) {
    const code = normalizeCode(raw.code);
    const quantity = integer(raw.quantity, positiveOnly ? 1 : 0, 100000000, '数量');
    totals.set(code, (totals.get(code) || 0) + quantity);
  }
  return [...totals].map(([code, quantity]) => ({ code, quantity }));
}

function normalizeCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!CODE_PATTERN.test(code) || !MARD_CODES.has(code)) throw new HttpError(400, `无效MARD色号：${code || '空'}`);
  return code;
}

function integer(value, min, max, label) {
  const number = Number(value);
  if (!Number.isInteger(number) || number < min || number > max) throw new HttpError(400, `${label}必须是${min}～${max}的整数`);
  return number;
}

function cleanText(value, max) {
  return String(value || '').trim().slice(0, max);
}

function chunks(items, size) {
  const result = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}

function upsertAddStatement(db, userId, items, now) {
  const values = items.map(() => '(?,?,?,?)').join(',');
  const bindings = items.flatMap(item => [userId, item.code, item.quantity, now]);
  return db.prepare(`INSERT INTO inventory (user_id,color_code,quantity,updated_at) VALUES ${values}
    ON CONFLICT(user_id,color_code) DO UPDATE SET quantity=quantity+excluded.quantity,updated_at=excluded.updated_at`).bind(...bindings);
}

function subtractInventoryStatement(db, userId, items, now) {
  const cases = items.map(() => 'WHEN ? THEN quantity-?').join(' ');
  const codes = items.map(() => '?').join(',');
  return db.prepare(`UPDATE inventory SET quantity=CASE color_code ${cases} ELSE quantity END,updated_at=?
    WHERE user_id=? AND color_code IN (${codes})`).bind(...items.flatMap(item => [item.code, item.quantity]), now, userId, ...items.map(item => item.code));
}

function transactionItemsStatement(db, txId, items) {
  const values = items.map(() => '(?,?,?,?,?)').join(',');
  return db.prepare(`INSERT INTO inventory_transaction_items (transaction_id,color_code,delta,before_qty,after_qty) VALUES ${values}`)
    .bind(...items.flatMap(item => [txId, item.code, item.delta, item.before, item.after]));
}

function projectItemsStatement(db, projectId, items) {
  const values = items.map(() => '(?,?,?)').join(',');
  return db.prepare(`INSERT INTO project_items (project_id,color_code,quantity) VALUES ${values}`)
    .bind(...items.flatMap(item => [projectId, item.code, item.quantity]));
}

async function rateLimit(db, key, max, windowSeconds) {
  const now = unixNow();
  const windowStart = now - (now % windowSeconds);
  await db.prepare(`INSERT INTO rate_limits (key,window_start,count) VALUES (?,?,1)
    ON CONFLICT(key,window_start) DO UPDATE SET count=count+1`).bind(key, windowStart).run();
  const row = await db.prepare('SELECT count FROM rate_limits WHERE key=? AND window_start=?').bind(key, windowStart).first();
  if (row.count > max) throw new HttpError(429, '操作过于频繁，请稍后再试');
}

function publicUser(user) {
  return { id: user.id, email: user.email, verified: Boolean(user.verified_at), createdAt: user.created_at };
}

function unixNow() {
  return Math.floor(Date.now() / 1000);
}
