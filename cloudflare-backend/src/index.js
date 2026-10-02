const CHALLENGE_TTL_SECONDS = 5 * 60;
const ACCESS_TTL_SECONDS = 30 * 24 * 60 * 60;
const BLOCKED_USER_MESSAGE = 'Доступ к расширению закрыт: вы исключены за распространение материалов без разрешения администратора.';
const encoder = new TextEncoder();

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Max-Age': '86400',
  'Vary': 'Origin'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...CORS_HEADERS,
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function fromBase64Url(value) {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - normalized.length % 4) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

function randomToken(byteLength = 32) {
  const bytes = crypto.getRandomValues(new Uint8Array(byteLength));
  return base64Url(bytes);
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function safeEqual(first, second) {
  if (typeof first !== 'string' || typeof second !== 'string') return false;
  let difference = first.length ^ second.length;
  const maxLength = Math.max(first.length, second.length);
  for (let index = 0; index < maxLength; index += 1) {
    difference |= (first.charCodeAt(index) || 0) ^ (second.charCodeAt(index) || 0);
  }
  return difference === 0;
}

async function signAccessToken(secret, telegramId, now) {
  const header = base64Url(encoder.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = base64Url(encoder.encode(JSON.stringify({
    iss: 'anti-openedu-worker',
    sub: telegramId,
    iat: now,
    exp: now + ACCESS_TTL_SECONDS
  })));
  const signingInput = `${header}.${payload}`;
  const key = await crypto.subtle.importKey(
    'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(signingInput));
  return `${signingInput}.${base64Url(new Uint8Array(signature))}`;
}

async function verifyAccessToken(secret, token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(fromBase64Url(parts[1])));
    if (header.alg !== 'HS256' || header.typ !== 'JWT') return null;
    if (payload.iss !== 'anti-openedu-worker' || typeof payload.sub !== 'string') return null;
    if (!Number.isInteger(payload.exp) || payload.exp <= Math.floor(Date.now() / 1000)) return null;

    const key = await crypto.subtle.importKey(
      'raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']
    );
    const valid = await crypto.subtle.verify(
      'HMAC', key, fromBase64Url(parts[2]), encoder.encode(`${parts[0]}.${parts[1]}`)
    );
    return valid ? payload : null;
  } catch {
    return null;
  }
}

function getBearerToken(request) {
  const value = request.headers.get('Authorization') || '';
  const match = value.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : '';
}

async function readJson(request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

function normalizeGoogleDriveUrl(value) {
  const candidate = String(value ?? '').trim();
  if (!candidate || candidate.length > 2048) return null;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' ||
        url.username || url.password || url.port) return null;
    return url.href;
  } catch {
    return null;
  }
}

async function ensureUser(db, telegramId, now, username = null) {
  const telegramUsername = typeof username === 'string' && username.trim()
    ? username.trim().replace(/^@/, '').slice(0, 64)
    : null;
  await db.prepare(
    `INSERT INTO users (telegram_id, telegram_username, telegram_username_checked_at, plan, paid_until, created_at, updated_at)
     VALUES (?, ?, ?, 'free', NULL, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       telegram_username = excluded.telegram_username,
       telegram_username_checked_at = excluded.telegram_username_checked_at,
       updated_at = excluded.updated_at`
  ).bind(telegramId, telegramUsername, now, now, now).run();
}

async function isUserBlocked(db, telegramId) {
  const row = await db.prepare(
    'SELECT telegram_id FROM blocked_users WHERE telegram_id = ?'
  ).bind(String(telegramId)).first();
  return Boolean(row);
}

async function handleLoginStart(request, env) {
  if (!env.DB || !env.BOT_USERNAME) return json({ error: 'backend_not_configured' }, 503);
  const requestId = randomToken(18);
  const pollSecret = randomToken(32);
  const pollHash = await sha256Hex(pollSecret);
  const now = Math.floor(Date.now() / 1000);

  await env.DB.prepare(
    'DELETE FROM login_requests WHERE expires_at < ? OR (consumed_at IS NOT NULL AND consumed_at < ?)'
  ).bind(now, now - 3600).run();
  await env.DB.prepare(
    `INSERT INTO login_requests (request_id, poll_hash, expires_at, created_at)
     VALUES (?, ?, ?, ?)`
  ).bind(requestId, pollHash, now + CHALLENGE_TTL_SECONDS, now).run();

  const botUsername = String(env.BOT_USERNAME).replace(/^@/, '');
  const deepLink = `https://t.me/${encodeURIComponent(botUsername)}?start=${encodeURIComponent(requestId)}`;
  return json({ requestId, pollSecret, deepLink, expiresIn: CHALLENGE_TTL_SECONDS });
}

async function handleLoginStatus(request, env) {
  if (!env.DB || !env.JWT_SECRET) return json({ error: 'backend_not_configured' }, 503);
  const body = await readJson(request);
  if (!body || typeof body.requestId !== 'string' || typeof body.pollSecret !== 'string') {
    return json({ error: 'invalid_request' }, 400);
  }
  const now = Math.floor(Date.now() / 1000);
  const record = await env.DB.prepare(
    `SELECT request_id, poll_hash, expires_at, telegram_id, consumed_at
     FROM login_requests WHERE request_id = ?`
  ).bind(body.requestId).first();
  if (!record || record.expires_at <= now || record.consumed_at !== null) {
    return json({ status: 'expired' }, 410);
  }
  const pollHash = await sha256Hex(body.pollSecret);
  if (!safeEqual(pollHash, record.poll_hash)) return json({ error: 'invalid_request' }, 403);
  if (!record.telegram_id) return json({ status: 'pending' });

  const claimed = await env.DB.prepare(
    'UPDATE login_requests SET consumed_at = ? WHERE request_id = ? AND consumed_at IS NULL'
  ).bind(now, body.requestId).run();
  if (!claimed.meta || claimed.meta.changes !== 1) return json({ status: 'expired' }, 410);

  if (await isUserBlocked(env.DB, record.telegram_id)) {
    return json({ status: 'blocked', message: BLOCKED_USER_MESSAGE });
  }

  const accessToken = await signAccessToken(env.JWT_SECRET, String(record.telegram_id), now);
  return json({ status: 'linked', accessToken, expiresIn: ACCESS_TTL_SECONDS });
}

async function handleEntitlements(request, env) {
  if (!env.DB || !env.JWT_SECRET) return json({ error: 'backend_not_configured' }, 503);
  const token = getBearerToken(request);
  if (!token) return json({ error: 'unauthorized' }, 401);
  const claims = await verifyAccessToken(env.JWT_SECRET, token);
  if (!claims) return json({ error: 'unauthorized' }, 401);
  if (await isUserBlocked(env.DB, claims.sub)) {
    return json({ error: 'user_blocked', message: BLOCKED_USER_MESSAGE }, 403);
  }

  const user = await env.DB.prepare(
    'SELECT telegram_id, plan, paid_until FROM users WHERE telegram_id = ?'
  ).bind(claims.sub).first();
  if (!user) return json({ error: 'account_not_found' }, 404);

  const now = Math.floor(Date.now() / 1000);
  const paid = user.plan === 'paid' && (user.paid_until === null || user.paid_until > now);
  const isAdmin = await isAdminUser(env.DB, user.telegram_id);
  return json({
    telegramId: String(user.telegram_id),
    isAdmin,
    plan: paid ? 'paid' : 'free',
    paidUntil: user.paid_until,
    features: { autoPager: paid, testAutomation: paid }
  });
}

async function handleExtensionUpdateNotice(env) {
  if (!env.DB) return json({ error: 'backend_not_configured' }, 503);
  const notice = await env.DB.prepare(
    'SELECT drive_url, published_at FROM extension_update_notice WHERE id = 1 AND is_active = 1'
  ).first();
  if (!notice) return json({ active: false });
  const driveUrl = normalizeGoogleDriveUrl(notice.drive_url);
  if (!driveUrl) return json({ active: false });
  return json({ active: true, driveUrl, publishedAt: notice.published_at });
}

function normalizeRubAmount(value) {
  const match = String(value ?? '').trim().match(/^(\d{1,6})(?:\.(\d{1,2}))?$/);
  if (!match) return null;
  return `${match[1]}.${(match[2] || '').padEnd(2, '0')}`;
}

function getPaidPlanConfig(env) {
  const priceRub = normalizeRubAmount(env.PAID_PLAN_PRICE_RUB || '99.00');
  const periodDays = Number(env.PAID_PLAN_DURATION_DAYS || 30);
  const validPeriod = Number.isInteger(periodDays) && periodDays >= 1 && periodDays <= 3650;
  return {
    priceRub,
    periodDays: validPeriod ? periodDays : 30,
    available: Boolean(env.YOOKASSA_SHOP_ID && env.YOOKASSA_SECRET_KEY && priceRub && validPeriod)
  };
}

async function handlePaymentConfig(request, env) {
  const config = getPaidPlanConfig(env);
  return json({
    available: config.available,
    priceRub: config.priceRub || '99.00',
    periodDays: config.periodDays
  });
}

function yooKassaAuthorization(env) {
  return `Basic ${btoa(`${env.YOOKASSA_SHOP_ID}:${env.YOOKASSA_SECRET_KEY}`)}`;
}

async function handleCreatePayment(request, env) {
  if (!env.DB || !env.JWT_SECRET) return json({ error: 'backend_not_configured' }, 503);
  const config = getPaidPlanConfig(env);
  if (!config.available) return json({ error: 'payment_not_configured' }, 503);

  const token = getBearerToken(request);
  if (!token) return json({ error: 'unauthorized' }, 401);
  const claims = await verifyAccessToken(env.JWT_SECRET, token);
  if (!claims) return json({ error: 'unauthorized' }, 401);
  if (await isUserBlocked(env.DB, claims.sub)) {
    return json({ error: 'user_blocked', message: BLOCKED_USER_MESSAGE }, 403);
  }

  const user = await env.DB.prepare(
    'SELECT telegram_id, plan, paid_until FROM users WHERE telegram_id = ?'
  ).bind(claims.sub).first();
  if (!user) return json({ error: 'account_not_found' }, 404);
  if (user.plan === 'paid' && user.paid_until === null) {
    return json({ error: 'permanent_access_already_active' }, 409);
  }

  const now = Math.floor(Date.now() / 1000);
  const previousOrder = await env.DB.prepare(
    `SELECT order_id, amount_rub, period_days, confirmation_url
     FROM payment_orders
     WHERE telegram_id = ? AND status = 'pending' AND confirmation_url IS NOT NULL AND created_at > ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(claims.sub, now - 45 * 60).first();
  if (previousOrder && previousOrder.amount_rub === config.priceRub && previousOrder.period_days === config.periodDays) {
    return json({
      orderId: previousOrder.order_id,
      confirmationUrl: previousOrder.confirmation_url,
      priceRub: config.priceRub,
      periodDays: config.periodDays
    });
  }

  const orderId = randomToken(24);
  await env.DB.prepare(
    `INSERT INTO payment_orders (order_id, telegram_id, amount_rub, period_days, status, created_at)
     VALUES (?, ?, ?, ?, 'pending', ?)`
  ).bind(orderId, claims.sub, config.priceRub, config.periodDays, now).run();

  const returnUrl = `${new URL(request.url).origin}/billing/return`;
  const providerResponse = await fetch('https://api.yookassa.ru/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: yooKassaAuthorization(env),
      'Idempotence-Key': orderId,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      amount: { value: config.priceRub, currency: 'RUB' },
      payment_method_data: { type: 'sbp' },
      confirmation: { type: 'redirect', return_url: returnUrl },
      capture: true,
      description: `Доступ OpenEdu на ${config.periodDays} дней`,
      metadata: { order_id: orderId }
    })
  });
  const payment = await providerResponse.json().catch(() => ({}));
  const confirmationUrl = payment.confirmation?.confirmation_url;
  if (!providerResponse.ok || !payment.id || !confirmationUrl) {
    await env.DB.prepare(
      "UPDATE payment_orders SET status = 'failed' WHERE order_id = ? AND status = 'pending'"
    ).bind(orderId).run();
    console.error('YooKassa payment creation failed:', providerResponse.status);
    return json({ error: 'payment_provider_error' }, 502);
  }

  await env.DB.prepare(
    'UPDATE payment_orders SET provider_payment_id = ?, confirmation_url = ? WHERE order_id = ?'
  ).bind(String(payment.id), String(confirmationUrl), orderId).run();

  return json({
    orderId,
    confirmationUrl,
    priceRub: config.priceRub,
    periodDays: config.periodDays
  });
}

async function createTelegramPayment(env, telegramId, requestUrl) {
  if (!env.JWT_SECRET) return { status: 503, body: { error: 'backend_not_configured' } };
  const token = await signAccessToken(env.JWT_SECRET, telegramId, Math.floor(Date.now() / 1000));
  const internalRequest = new Request(new URL('/api/v1/payments/create', requestUrl), {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` }
  });
  const response = await handleCreatePayment(internalRequest, env);
  return { status: response.status, body: await response.json() };
}

async function handleYooKassaWebhook(request, env) {
  if (!env.DB || !env.YOOKASSA_SHOP_ID || !env.YOOKASSA_SECRET_KEY) {
    return json({ error: 'payment_not_configured' }, 503);
  }
  const notification = await readJson(request);
  const paymentId = notification?.object?.id;
  const event = notification?.event;
  if (notification?.type !== 'notification' || typeof paymentId !== 'string') {
    return json({ error: 'invalid_notification' }, 400);
  }

  const order = await env.DB.prepare(
    `SELECT order_id, telegram_id, amount_rub, period_days, status, entitlement_applied_at
     FROM payment_orders WHERE provider_payment_id = ?`
  ).bind(paymentId).first();
  if (!order) return json({ ok: true, ignored: true });
  if (order.status === 'succeeded' && order.entitlement_applied_at !== null) return json({ ok: true, duplicate: true });

  const verifyResponse = await fetch(`https://api.yookassa.ru/v3/payments/${encodeURIComponent(paymentId)}`, {
    headers: { Authorization: yooKassaAuthorization(env) }
  });
  const verifiedPayment = await verifyResponse.json().catch(() => ({}));
  if (!verifyResponse.ok) return json({ error: 'payment_verification_unavailable' }, 503);
  if (verifiedPayment.id !== paymentId || verifiedPayment.metadata?.order_id !== order.order_id ||
      normalizeRubAmount(verifiedPayment.amount?.value) !== order.amount_rub ||
      verifiedPayment.amount?.currency !== 'RUB' || verifiedPayment.payment_method?.type !== 'sbp') {
    console.error('YooKassa payment verification mismatch.');
    return json({ error: 'payment_verification_mismatch' }, 400);
  }

  const now = Math.floor(Date.now() / 1000);
  if (event === 'payment.succeeded' && verifiedPayment.status === 'succeeded' && verifiedPayment.paid === true) {
    const seconds = Number(order.period_days) * 86400;
    await env.DB.batch([
      env.DB.prepare(
        `UPDATE payment_orders SET status = 'succeeded', paid_at = ?
         WHERE provider_payment_id = ? AND status = 'pending'`
      ).bind(now, paymentId),
      env.DB.prepare(
        `UPDATE users SET plan = 'paid',
           paid_until = CASE
             WHEN plan = 'paid' AND paid_until IS NULL THEN NULL
             WHEN plan = 'paid' AND paid_until > ? THEN paid_until + ?
             ELSE ? + ?
           END,
           updated_at = ?
         WHERE telegram_id = (
           SELECT telegram_id FROM payment_orders
           WHERE provider_payment_id = ? AND status = 'succeeded' AND entitlement_applied_at IS NULL
         )`
      ).bind(now, seconds, now, seconds, now, paymentId),
      env.DB.prepare(
        `UPDATE payment_orders SET entitlement_applied_at = ?
         WHERE provider_payment_id = ? AND status = 'succeeded' AND entitlement_applied_at IS NULL`
      ).bind(now, paymentId)
    ]);
    return json({ ok: true });
  }

  if (event === 'payment.canceled' && verifiedPayment.status === 'canceled') {
    await env.DB.prepare(
      "UPDATE payment_orders SET status = 'canceled' WHERE provider_payment_id = ? AND status = 'pending'"
    ).bind(paymentId).run();
  }
  return json({ ok: true });
}

function billingReturnPage() {
  const html = `<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Оплата OpenEdu</title><style>body{margin:0;background:#f6f2f8;color:#3e3646;font:16px/1.55 system-ui,sans-serif;min-height:100vh;display:grid;place-items:center}.card{max-width:460px;margin:20px;padding:28px;border:1px solid #e7deea;border-radius:18px;background:#fff;box-shadow:0 8px 24px #4d38530f}h1{font-size:22px;margin:0 0 12px}p{color:#766d7d}</style><main class="card"><h1>Возврат с платёжной страницы</h1><p>После подтверждения платежа откройте расширение и нажмите «Обновить тариф». Если статус ещё не изменился, подождите немного: YooKassa должна прислать подтверждение платежа.</p></main></html>`;
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
}

async function telegramApi(env, method, payload) {
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const result = await response.json();
  if (!response.ok || !result.ok) throw new Error(`Telegram API ${method} failed`);
  return result;
}

async function sendTelegramMessage(env, chatId, text, replyMarkup = undefined) {
  try {
    const payload = { chat_id: chatId, text };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    await telegramApi(env, 'sendMessage', payload);
  } catch (error) {
    console.error('Telegram message delivery failed:', error.message);
  }
}

function formatUtcDate(timestamp) {
  if (timestamp === null || timestamp === undefined || !Number.isFinite(Number(timestamp))) return '';
  return new Date(Number(timestamp) * 1000).toISOString().replace('T', ' ').replace('.000Z', ' UTC');
}

async function getPlanText(db, telegramId) {
  const user = await db.prepare(
    'SELECT plan, paid_until, created_at FROM users WHERE telegram_id = ?'
  ).bind(telegramId).first();
  const now = Math.floor(Date.now() / 1000);
  const paid = user?.plan === 'paid' && (user.paid_until === null || user.paid_until > now);
  const until = paid && user.paid_until ? ` (до ${formatUtcDate(user.paid_until)})` : paid ? ' (бессрочно)' : '';
  const registered = user?.created_at ? formatUtcDate(user.created_at) : 'неизвестна';
  return [
    '📋 Информация об аккаунте AntiOpenEduBot',
    '',
    `🆔 Telegram ID: ${telegramId}`,
    `📅 Регистрация: ${registered}`,
    `📦 Текущий тариф: ${paid ? 'Платный' : 'Бесплатный'}${until}`,
    '',
    '✅ Поиск и просмотр ответов: доступны',
    `${paid ? '✅' : '🔒'} Автопереход и решение тестов: ${paid ? 'доступны' : 'платный тариф'}`,
    '',
    'Платный доступ можно оформить через кнопку «Купить подписку».'
  ].join('\n');
}

async function isAdminUser(db, telegramId) {
  const row = await db.prepare(
    'SELECT telegram_id FROM admins WHERE telegram_id = ?'
  ).bind(telegramId).first();
  return Boolean(row);
}

function mainMenuKeyboard(isAdmin) {
  const keyboard = [
    [{ text: '👤 Мой аккаунт' }],
    [{ text: '🛒 Купить подписку' }]
  ];
  if (isAdmin) keyboard.push([
    { text: '⚙️ Админ-панель' },
    { text: '📥 Выгрузить пользователей' }
  ]);
  return {
    keyboard,
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'Выберите действие'
  };
}

function purchaseActionKeyboard(stage) {
  const keyboard = stage === 'product'
    ? [[{ text: '➡️ К подтверждению' }], [{ text: '❌ Отмена' }]]
    : [[{ text: '✅ Подтвердить и перейти к оплате' }], [{ text: '❌ Отмена' }]];
  return { keyboard, resize_keyboard: true, is_persistent: true };
}

async function sendMainMenu(env, db, chatId, telegramId, prefix = '') {
  const summary = await getPlanText(db, telegramId);
  const isAdmin = await isAdminUser(db, telegramId);
  const text = prefix ? `${prefix}\n\n${summary}` : summary;
  await sendTelegramMessage(env, chatId, text, mainMenuKeyboard(isAdmin));
}

async function grantSubscription(db, telegramId, days, now) {
  const expiresAt = days === null ? null : now + days * 86400;
  const durationSeconds = days === null ? null : days * 86400;
  await db.prepare(
    `INSERT INTO users (telegram_id, plan, paid_until, created_at, updated_at)
     VALUES (?, 'paid', ?, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       plan = 'paid',
       paid_until = CASE
         WHEN excluded.paid_until IS NULL THEN NULL
         WHEN users.plan = 'paid' AND users.paid_until IS NULL THEN NULL
         WHEN users.plan = 'paid' AND users.paid_until > excluded.created_at
           THEN users.paid_until + ?
         ELSE excluded.paid_until
       END,
       updated_at = excluded.updated_at`
  ).bind(telegramId, expiresAt, now, now, durationSeconds).run();
  return db.prepare(
    'SELECT plan, paid_until FROM users WHERE telegram_id = ?'
  ).bind(telegramId).first();
}

async function setSubscriptionPlan(db, telegramId, plan, days, now) {
  const paidUntil = plan === 'paid' && days !== null ? now + days * 86400 : null;
  await db.prepare(
    `INSERT INTO users (telegram_id, plan, paid_until, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(telegram_id) DO UPDATE SET
       plan = excluded.plan,
       paid_until = excluded.paid_until,
       updated_at = excluded.updated_at`
  ).bind(telegramId, plan, paidUntil, now, now).run();
  return { plan, paid_until: paidUntil };
}

async function getAdminStats(db) {
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(
    `SELECT COUNT(*) AS total,
       SUM(CASE WHEN plan = 'paid' AND (paid_until IS NULL OR paid_until > ?) THEN 1 ELSE 0 END) AS active_paid
     FROM users`
  ).bind(now).first();
  const total = Number(row?.total || 0);
  const activePaid = Number(row?.active_paid || 0);
  return { total, activePaid, free: total - activePaid };
}

function csvCell(value) {
  return `"${String(value ?? '').replace(/"/g, '""')}"`;
}

async function refreshTelegramUsernames(db, env) {
  const now = Math.floor(Date.now() / 1000);
  const staleBefore = now - 30 * 86400;
  const batchSize = 40;
  const batch = await db.prepare(
    `SELECT telegram_id FROM users
     WHERE telegram_username_checked_at IS NULL OR telegram_username_checked_at < ?
     ORDER BY COALESCE(telegram_username_checked_at, 0), telegram_id
     LIMIT ?`
  ).bind(staleBefore, batchSize).all();
  const candidates = batch.results || [];
  let nextIndex = 0;
  let usernamesFound = 0;
  let lookupFailures = 0;

  async function refreshOne(user) {
    const telegramId = String(user.telegram_id);
    try {
      const url = new URL(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/getChat`);
      url.searchParams.set('chat_id', telegramId);
      const response = await fetch(url);
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.ok === true && String(result.result?.id) === telegramId) {
        const rawUsername = typeof result.result.username === 'string' ? result.result.username.trim() : '';
        const username = rawUsername ? rawUsername.replace(/^@/, '').slice(0, 64) : null;
        await db.prepare(
          'UPDATE users SET telegram_username = ?, telegram_username_checked_at = ?, updated_at = ? WHERE telegram_id = ?'
        ).bind(username, now, now, telegramId).run();
        if (username) usernamesFound += 1;
        return;
      }
    } catch {
      // Keep the last known username if Telegram is temporarily unreachable.
    }

    lookupFailures += 1;
    await db.prepare(
      'UPDATE users SET telegram_username_checked_at = ?, updated_at = ? WHERE telegram_id = ?'
    ).bind(now, now, telegramId).run();
  }

  const workerCount = Math.min(5, candidates.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < candidates.length) {
      const user = candidates[nextIndex++];
      await refreshOne(user);
    }
  }));

  const pending = await db.prepare(
    'SELECT COUNT(*) AS total FROM users WHERE telegram_username_checked_at IS NULL OR telegram_username_checked_at < ?'
  ).bind(staleBefore).first();
  return {
    checked: candidates.length,
    usernamesFound,
    lookupFailures,
    pending: Number(pending?.total || 0)
  };
}

async function buildUsersCsv(db, env) {
  const usernameRefresh = await refreshTelegramUsernames(db, env);
  const users = [];
  let cursor = '';
  const pageSize = 500;
  while (true) {
    const page = await db.prepare(
      `SELECT u.telegram_id, u.telegram_username, u.plan, u.paid_until, u.created_at,
         CASE WHEN b.telegram_id IS NULL THEN 0 ELSE 1 END AS is_blocked
       FROM users u
       LEFT JOIN blocked_users b ON b.telegram_id = u.telegram_id
       WHERE u.telegram_id > ? ORDER BY u.telegram_id LIMIT ?`
    ).bind(cursor, pageSize).all();
    const batch = page.results || [];
    users.push(...batch);
    if (users.length > 100000) throw new Error('Выгрузка превышает безопасный лимит 100 000 аккаунтов.');
    if (batch.length < pageSize) break;
    cursor = String(batch[batch.length - 1].telegram_id);
  }

  const now = Math.floor(Date.now() / 1000);
  const lines = [
    ['Telegram ID', 'Никнейм Telegram', 'Текущий тариф', 'Забанен', 'Дата регистрации UTC', 'Доступ до UTC'].map(csvCell).join(';')
  ];
  for (const user of users) {
    const paid = user.plan === 'paid' && (user.paid_until === null || user.paid_until > now);
    const planName = paid ? 'Платный' : 'Бесплатный';
    const paidUntil = user.plan === 'paid' && user.paid_until !== null
      ? formatUtcDate(user.paid_until)
      : paid ? 'Бессрочно' : '';
    const telegramUsername = String(user.telegram_username || '').trim();
    lines.push([
      user.telegram_id,
      telegramUsername ? `@${telegramUsername.replace(/^@/, '')}` : '',
      planName,
      Number(user.is_blocked) ? 'Да' : 'Нет',
      formatUtcDate(user.created_at),
      paidUntil
    ].map(csvCell).join(';'));
  }
  return { content: `\uFEFF${lines.join('\r\n')}\r\n`, count: users.length, usernameRefresh };
}

async function sendTelegramDocument(env, chatId, fileName, content, caption) {
  const form = new FormData();
  form.append('chat_id', String(chatId));
  form.append('caption', caption);
  form.append('document', new Blob([content], { type: 'text/csv;charset=utf-8' }), fileName);
  const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
    method: 'POST',
    body: form
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok || !result.ok) throw new Error('Telegram не принял CSV-файл.');
}

const BUG_REPORT_ADMIN_CHAT_ID = '7535117543';
const BUG_REPORT_MAX_HTML_BYTES = 1_800_000;
const BUG_REPORT_MAX_DESCRIPTION_LENGTH = 3500;

function bugReportFileName(value) {
  const candidate = String(value || '').trim();
  if (/^bug_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}\.html$/i.test(candidate)) return candidate;
  const now = new Date();
  const pad = (number) => String(number).padStart(2, '0');
  return `bug_${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}_${pad(now.getUTCHours())}-${pad(now.getUTCMinutes())}-${pad(now.getUTCSeconds())}.html`;
}

function reportPageUrl(value) {
  const candidate = String(value || '').trim();
  if (!candidate || candidate.length > 2048) return '';
  try {
    const url = new URL(candidate);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

async function handleBugReport(request, env) {
  if (!env.TELEGRAM_BOT_TOKEN) return json({ error: 'report_not_configured' }, 503);
  const contentLength = Number(request.headers.get('Content-Length') || 0);
  if (contentLength > BUG_REPORT_MAX_HTML_BYTES + 300_000) {
    return json({ error: 'report_too_large', message: 'HTML-снимок слишком большой.' }, 413);
  }
  const report = await readJson(request);
  if (!report || typeof report !== 'object') return json({ error: 'invalid_report' }, 400);
  const description = typeof report.description === 'string' ? report.description.trim() : '';
  const iframeHtml = typeof report.iframeHtml === 'string' ? report.iframeHtml : '';
  if (!description) return json({ error: 'description_required', message: 'Опишите проблему.' }, 400);
  if (description.length > BUG_REPORT_MAX_DESCRIPTION_LENGTH) {
    return json({ error: 'description_too_long', message: 'Описание слишком длинное.' }, 400);
  }
  if (!iframeHtml || encoder.encode(iframeHtml).byteLength > BUG_REPORT_MAX_HTML_BYTES) {
    return json({ error: 'report_too_large', message: 'HTML-снимок iframe слишком большой или пустой.' }, 413);
  }
  const pageUrl = reportPageUrl(report.pageUrl);
  const extensionVersion = String(report.extensionVersion || '').slice(0, 32) || 'не указана';
  const fileName = bugReportFileName(report.fileName);
  const adminChatId = String(env.BUG_REPORT_ADMIN_CHAT_ID || BUG_REPORT_ADMIN_CHAT_ID);
  const reportText = [
    '🐞 Новый отчёт об ошибке AntiOpenEduBot',
    '',
    `Версия расширения: ${extensionVersion}`,
    `Страница: ${pageUrl || 'не определена'}`,
    `Файл iframe: ${fileName}`,
    '',
    'Описание пользователя:',
    description
  ].join('\n');
  try {
    await telegramApi(env, 'sendMessage', { chat_id: adminChatId, text: reportText });
    const form = new FormData();
    form.append('chat_id', adminChatId);
    form.append('caption', `HTML-снимок iframe к отчёту ${fileName}`);
    form.append('document', new Blob([iframeHtml], { type: 'text/html;charset=utf-8' }), fileName);
    const response = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendDocument`, {
      method: 'POST',
      body: form
    });
    const result = await response.json().catch(() => ({}));
    if (!response.ok || !result.ok) throw new Error('Telegram не принял HTML-снимок.');
  } catch (error) {
    console.error('Bug report delivery failed:', error.message);
    return json({ error: 'report_delivery_failed', message: 'Не удалось передать отчёт администратору. Повторите попытку позже.' }, 502);
  }
  return json({ ok: true, message: 'Отчёт отправлен администратору Telegram. Спасибо за помощь!' });
}

async function handleTelegramWebhook(request, env) {
  if (!env.DB || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_WEBHOOK_SECRET) {
    return json({ error: 'webhook_not_configured' }, 503);
  }
  const providedSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
  if (!safeEqual(providedSecret, env.TELEGRAM_WEBHOOK_SECRET)) return json({ error: 'unauthorized' }, 401);

  const update = await readJson(request);
  if (!update || !Number.isInteger(update.update_id)) return json({ error: 'invalid_update' }, 400);
  const now = Math.floor(Date.now() / 1000);
  const saved = await env.DB.prepare(
    'INSERT OR IGNORE INTO telegram_updates (update_id, processed_at) VALUES (?, ?)'
  ).bind(update.update_id, now).run();
  if (saved.meta && saved.meta.changes === 0) return json({ ok: true, duplicate: true });

  const message = update.message;
  const sender = message?.from;
  const chatId = message?.chat?.id;
  const text = typeof message?.text === 'string' ? message.text.trim() : '';
  if (!sender || sender.is_bot || chatId === undefined || !text) return json({ ok: true });

  const telegramId = String(sender.id);
  await ensureUser(env.DB, telegramId, now, sender.username);
  const [commandToken, payload = ''] = text.split(/\s+/, 2);
  const command = commandToken.split('@')[0].toLowerCase();

  if (command === '/start') {
    const welcomeMessage = [
      '👋 Привет! Я AntiOpenEduBot — помощник для работы с курсами OpenEdu.',
      '',
      'В расширении можно бесплатно выбрать предмет и просматривать найденные ответы. Автоматическое решение тестов и переход по учебным материалам доступны на платном тарифе.',
      '',
      'Чтобы связать аккаунт: в расширении нажмите «Войти через Telegram», откройте ссылку от бота и нажмите Start. Затем вернитесь в расширение и нажмите «Проверить привязку».',
      '',
      'Платная подписка оформляется кнопкой «Купить подписку». Оплата разовая, без автосписаний и автоматического продления.'
    ].join('\n');
    if (payload && /^[A-Za-z0-9_-]{16,64}$/.test(payload)) {
      const claim = await env.DB.prepare(
        `UPDATE login_requests SET telegram_id = ?, linked_at = ?
         WHERE request_id = ? AND expires_at > ? AND telegram_id IS NULL AND consumed_at IS NULL`
      ).bind(telegramId, now, payload, now).run();
      if (claim.meta && claim.meta.changes === 1) {
        await sendMainMenu(env, env.DB, chatId, telegramId,
          `${welcomeMessage}\n\n✅ Аккаунт привязан. Вернитесь в расширение и нажмите «Проверить привязку».`);
      } else {
        await sendMainMenu(env, env.DB, chatId, telegramId,
          `${welcomeMessage}\n\n⚠️ Ссылка для входа истекла или уже использована. Создайте новую ссылку в расширении и нажмите Start ещё раз.`);
      }
    } else {
      await sendMainMenu(env, env.DB, chatId, telegramId, welcomeMessage);
    }
    return json({ ok: true });
  }

  if (command === '/account' || command === '/plan' || command === '/id' || text === '👤 Мой аккаунт') {
    await sendMainMenu(env, env.DB, chatId, telegramId);
    return json({ ok: true });
  }

  if (command === '/buy' || command === '/plans' || command === '/paid' ||
      text === '🛒 Купить подписку' || text === '📋 Выбрать тариф' || text === '⭐ Платный тариф') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Оформление подписки доступно только в личном чате с ботом.');
      return json({ ok: true });
    }
    await env.DB.prepare('DELETE FROM purchase_sessions WHERE expires_at <= ?').bind(now).run();
    await env.DB.prepare(
      `INSERT INTO purchase_sessions (telegram_id, stage, expires_at, updated_at)
       VALUES (?, 'product', ?, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET stage = 'product', expires_at = excluded.expires_at, updated_at = excluded.updated_at`
    ).bind(telegramId, now + 15 * 60, now).run();
    const config = getPaidPlanConfig(env);
    const price = Number(config.priceRub || '99.00').toLocaleString('ru-RU');
    const productText = [
      '⭐ ПЛАТНАЯ ПОДПИСКА OPENEDU',
      '',
      'Что входит:',
      '• Автоматический переход по учебным материалам.',
      '• Автоматическое решение тестов по найденным ответам.',
      '',
      `Цена: ${price} ₽ за ${config.periodDays} дней.`,
      'Оплата разовая, автоматического продления нет.',
      '',
      'Нажмите «К подтверждению», чтобы проверить условия заказа перед оплатой.'
    ].join('\n');
    await sendTelegramMessage(env, chatId, productText, purchaseActionKeyboard('product'));
    return json({ ok: true });
  }

  if (text === '➡️ К подтверждению') {
    if (message.chat?.type !== 'private') return json({ ok: true });
    const purchase = await env.DB.prepare(
      'SELECT stage, expires_at FROM purchase_sessions WHERE telegram_id = ?'
    ).bind(telegramId).first();
    if (!purchase || purchase.stage !== 'product' || purchase.expires_at <= now) {
      await env.DB.prepare('DELETE FROM purchase_sessions WHERE telegram_id = ?').bind(telegramId).run();
      await sendTelegramMessage(env, chatId, 'Срок оформления истёк. Нажмите «Купить подписку», чтобы начать заново.', mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
      return json({ ok: true });
    }
    await env.DB.prepare(
      `UPDATE purchase_sessions SET stage = 'confirm', expires_at = ?, updated_at = ? WHERE telegram_id = ?`
    ).bind(now + 15 * 60, now, telegramId).run();
    const config = getPaidPlanConfig(env);
    const price = Number(config.priceRub || '99.00').toLocaleString('ru-RU');
    const confirmationText = [
      'Подтвердите покупку перед переходом к оплате:',
      '',
      `Платный доступ на ${config.periodDays} дней:`,
      '• автопереход по учебным материалам;',
      '• автоматическое решение тестов.',
      '',
      `К оплате: ${price} ₽.`,
      'Оплата по СБП, одним платежом. Автосписаний и автоматического продления нет.',
      'Доступ включится после подтверждения платежа YooKassa.',
      '',
      'Нажимая «Подтвердить и перейти к оплате», вы просите создать платёжную ссылку на указанную сумму.'
    ].join('\n');
    await sendTelegramMessage(env, chatId, confirmationText, purchaseActionKeyboard('confirm'));
    return json({ ok: true });
  }

  if (text === '✅ Подтвердить и перейти к оплате') {
    if (message.chat?.type !== 'private') return json({ ok: true });
    const purchase = await env.DB.prepare(
      'SELECT stage, expires_at FROM purchase_sessions WHERE telegram_id = ?'
    ).bind(telegramId).first();
    if (!purchase || purchase.stage !== 'confirm' || purchase.expires_at <= now) {
      await env.DB.prepare('DELETE FROM purchase_sessions WHERE telegram_id = ?').bind(telegramId).run();
      await sendTelegramMessage(env, chatId, 'Подтверждение истекло. Нажмите «Купить подписку», чтобы начать заново.', mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
      return json({ ok: true });
    }
    const checkout = await createTelegramPayment(env, telegramId, request.url);
    if (!checkout.body.confirmationUrl) {
      if (checkout.body.error === 'permanent_access_already_active') {
        await env.DB.prepare('DELETE FROM purchase_sessions WHERE telegram_id = ?').bind(telegramId).run();
        await sendTelegramMessage(env, chatId, 'У вашего аккаунта уже есть бессрочный платный доступ. Покупка не требуется.', mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
      } else if (checkout.body.error === 'payment_not_configured') {
        await sendTelegramMessage(env, chatId, 'Приём платежей пока не настроен. Подтверждение сохранено; попробуйте позже.', purchaseActionKeyboard('confirm'));
      } else if (checkout.body.error === 'user_blocked') {
        await sendTelegramMessage(env, chatId, BLOCKED_USER_MESSAGE, mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
      } else {
        await sendTelegramMessage(env, chatId, 'Не удалось создать платёжную ссылку. Попробуйте позже или обратитесь к администратору.', purchaseActionKeyboard('confirm'));
      }
      return json({ ok: true });
    }
    await env.DB.prepare('DELETE FROM purchase_sessions WHERE telegram_id = ?').bind(telegramId).run();
    const price = Number(checkout.body.priceRub).toLocaleString('ru-RU');
    await sendTelegramMessage(env, chatId,
      `Заказ создан: ${price} ₽ за ${checkout.body.periodDays} дней. Откройте платёжную страницу и оплатите через СБП. После подтверждения YooKassa платный доступ включится автоматически.`,
      { inline_keyboard: [[{ text: `💳 Оплатить ${price} ₽ по СБП`, url: checkout.body.confirmationUrl }]] });
    return json({ ok: true });
  }

  if (text === '❌ Отмена' || command === '/cancel_buy') {
    await env.DB.prepare('DELETE FROM purchase_sessions WHERE telegram_id = ?').bind(telegramId).run();
    await sendMainMenu(env, env.DB, chatId, telegramId, 'Оформление отменено.');
    return json({ ok: true });
  }

  if (command === '/plans' || text === '📋 Выбрать тариф') {
    await sendTelegramMessage(env, chatId,
      '📋 Доступные функции\n\n🆓 Бесплатный — поиск и просмотр ответов.\n⭐ Платный — автопереход и автоматическое решение тестов.\n\nОплата цифрового доступа в этом боте не принимается.',
      mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
    return json({ ok: true });
  }

  if (command === '/free' || text === '🆓 Бесплатный тариф') {
    await sendTelegramMessage(env, chatId,
      '🆓 Бесплатный тариф включает поиск и просмотр ответов. Автопереход и решение тестов доступны только на платном тарифе. Просмотр условий не меняет тариф, который уже назначен вашему аккаунту.',
      mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
    return json({ ok: true });
  }

  if (command === '/paid' || text === '⭐ Платный тариф') {
    await sendTelegramMessage(env, chatId,
      '⭐ Платный тариф включает автопереход и автоматическое решение тестов. Оплата цифрового доступа в этом боте не принимается. Просмотр условий не меняет тариф, который уже назначен вашему аккаунту.',
      mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
    return json({ ok: true });
  }

  if (command === '/admin' || text === '⚙️ Админ-панель') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Админ-панель работает только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Раздел доступен только администратору.');
      return json({ ok: true });
    }
    const stats = await getAdminStats(env.DB);
    await sendTelegramMessage(env, chatId,
      `⚙️ Админ-панель\n\nПользователей: ${stats.total}\nПлатный доступ активен: ${stats.activePaid}\nБесплатный/истёкший: ${stats.free}\n\nДля выгрузки: /export. Для обновления: /update <Google Drive URL>; снять объявление: /update_off.`,
      mainMenuKeyboard(true));
    return json({ ok: true });
  }

  if (command === '/update' || command === '/update_off') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Уведомление об обновлении можно публиковать только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Команда доступна только администратору.');
      return json({ ok: true });
    }

    if (command === '/update_off') {
      const result = await env.DB.prepare(
        'UPDATE extension_update_notice SET is_active = 0 WHERE id = 1 AND is_active = 1'
      ).run();
      const changed = Number(result.meta?.changes || 0) > 0;
      await sendTelegramMessage(env, chatId,
        changed ? 'Уведомление об обновлении скрыто в расширении.' : 'Активного уведомления об обновлении нет.');
      return json({ ok: true });
    }

    const driveUrl = normalizeGoogleDriveUrl(payload);
    if (!driveUrl) {
      await sendTelegramMessage(env, chatId,
        'Формат: /update https://drive.google.com/file/d/FILE_ID/view?usp=sharing\nРазрешите доступ к файлу всем, у кого есть ссылка.');
      return json({ ok: true });
    }

    const publishedAt = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO extension_update_notice (id, drive_url, is_active, published_by, published_at)
       VALUES (1, ?, 1, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         drive_url = excluded.drive_url,
         is_active = 1,
         published_by = excluded.published_by,
         published_at = excluded.published_at`
    ).bind(driveUrl, telegramId, publishedAt).run();
    await sendTelegramMessage(env, chatId,
      'Уведомление об обновлении опубликовано. Оно появится в расширении при следующей проверке.\nСсылка: ' + driveUrl);
    return json({ ok: true });
  }

  if (command === '/export' || command === '/export_users' || text === '📥 Выгрузить пользователей') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Выгрузка доступна только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Выгрузка доступна только администратору.');
      return json({ ok: true });
    }
    try {
      const exported = await buildUsersCsv(env.DB, env);
      const fileName = `users-subscriptions-${new Date().toISOString().slice(0, 10)}.csv`;
      const refresh = exported.usernameRefresh;
      const continuation = refresh.pending > 0
        ? ` Осталось проверить ${refresh.pending}; повторите /export для следующей партии.`
        : ' Все доступные аккаунты проверены.';
      await sendTelegramDocument(env, chatId, fileName, exported.content,
        `Экспорт готов: ${exported.count} аккаунтов. Telegram проверен у ${refresh.checked}; username получен у ${refresh.usernamesFound}; ошибок проверки: ${refresh.lookupFailures}.${continuation}`);
    } catch (error) {
      console.error('User export failed:', error.message);
      await sendTelegramMessage(env, chatId, 'Не удалось сформировать или отправить выгрузку. Повторите команду позже.');
    }
    return json({ ok: true });
  }

  if (command === '/grant') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Команда выдачи доступа работает только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Команда доступна только администратору.');
      return json({ ok: true });
    }

    const match = text.match(/^\/grant(?:@[\w]+)?\s+(\d{5,20})\s+(forever|\d{1,4})$/i);
    if (!match) {
      await sendTelegramMessage(env, chatId,
        'Формат: /grant <Telegram_ID> <дней|forever>\nПримеры: /grant 123456789 30 или /grant 123456789 forever.');
      return json({ ok: true });
    }

    const targetId = match[1];
    const duration = match[2].toLowerCase();
    const days = duration === 'forever' ? null : Number(duration);
    if (days !== null && (days < 1 || days > 3650)) {
      await sendTelegramMessage(env, chatId, 'Срок должен быть от 1 до 3650 дней либо `forever`.');
      return json({ ok: true });
    }

    const now = Math.floor(Date.now() / 1000);
    const user = await grantSubscription(env.DB, targetId, days, now);
    const until = user?.paid_until
      ? new Date(user.paid_until * 1000).toLocaleDateString('ru-RU', { timeZone: 'UTC' })
      : null;
    await sendTelegramMessage(env, chatId,
      `Платный тариф выдан ID ${targetId}: ${until ? `до ${until}` : 'бессрочно'}.`);
    return json({ ok: true });
  }

  if (command === '/setplan') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Команда назначения тарифа работает только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Команда доступна только администратору.');
      return json({ ok: true });
    }

    const match = text.match(/^\/setplan(?:@[\w]+)?\s+(\d{5,20})\s+(free|paid)(?:\s+(forever|\d{1,4}))?$/i);
    if (!match) {
      await sendTelegramMessage(env, chatId,
        'Формат: /setplan <Telegram_ID> free или /setplan <Telegram_ID> paid <дней|forever>.\nПримеры: /setplan 123456789 free; /setplan 123456789 paid 30; /setplan 123456789 paid forever.');
      return json({ ok: true });
    }

    const targetId = match[1];
    const plan = match[2].toLowerCase();
    const duration = match[3]?.toLowerCase() || null;
    if (plan === 'free' && duration) {
      await sendTelegramMessage(env, chatId, 'Для тарифа free срок не указывается: он назначается без срока.');
      return json({ ok: true });
    }
    if (plan === 'paid' && !duration) {
      await sendTelegramMessage(env, chatId, 'Для тарифа paid укажите число дней от 1 до 3650 либо forever.');
      return json({ ok: true });
    }

    const days = plan === 'paid' && duration !== 'forever' ? Number(duration) : null;
    if (days !== null && (!Number.isInteger(days) || days < 1 || days > 3650)) {
      await sendTelegramMessage(env, chatId, 'Срок платного тарифа должен быть от 1 до 3650 дней либо forever.');
      return json({ ok: true });
    }

    const now = Math.floor(Date.now() / 1000);
    const user = await setSubscriptionPlan(env.DB, targetId, plan, days, now);
    const until = user.paid_until
      ? new Date(user.paid_until * 1000).toLocaleDateString('ru-RU', { timeZone: 'UTC' })
      : null;
    const planName = plan === 'paid' ? 'Платный' : 'Бесплатный';
    const durationLabel = plan === 'free' ? 'без срока' : until ? `до ${until}` : 'бессрочно';
    await sendTelegramMessage(env, chatId,
      `Тариф изменён для ID ${targetId}: ${planName}, ${durationLabel}.`);
    return json({ ok: true });
  }

  if (command === '/block') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Команда блокировки работает только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Команда доступна только администратору.');
      return json({ ok: true });
    }
    const match = text.match(/^\/block(?:@[\w]+)?\s+(\d{5,20})$/i);
    if (!match) {
      await sendTelegramMessage(env, chatId, 'Формат: /block <Telegram_ID>. Пример: /block 123456789.');
      return json({ ok: true });
    }
    const targetId = match[1];
    if (await isAdminUser(env.DB, targetId)) {
      await sendTelegramMessage(env, chatId, 'Нельзя заблокировать аккаунт администратора.');
      return json({ ok: true });
    }
    const now = Math.floor(Date.now() / 1000);
    await env.DB.prepare(
      `INSERT INTO blocked_users (telegram_id, blocked_by, blocked_at) VALUES (?, ?, ?)
       ON CONFLICT(telegram_id) DO UPDATE SET blocked_by = excluded.blocked_by, blocked_at = excluded.blocked_at`
    ).bind(targetId, String(telegramId), now).run();
    await sendTelegramMessage(env, chatId,
      `Пользователь ${targetId} заблокирован. Доступ в расширении будет закрыт при следующей проверке аккаунта.`);
    return json({ ok: true });
  }

  if (command === '/unblock') {
    if (message.chat?.type !== 'private') {
      await sendTelegramMessage(env, chatId, 'Команда разблокировки работает только в личном чате с ботом.');
      return json({ ok: true });
    }
    if (!(await isAdminUser(env.DB, telegramId))) {
      await sendTelegramMessage(env, chatId, 'Команда доступна только администратору.');
      return json({ ok: true });
    }
    const match = text.match(/^\/unblock(?:@[\w]+)?\s+(\d{5,20})$/i);
    if (!match) {
      await sendTelegramMessage(env, chatId, 'Формат: /unblock <Telegram_ID>. Пример: /unblock 123456789.');
      return json({ ok: true });
    }
    const result = await env.DB.prepare(
      'DELETE FROM blocked_users WHERE telegram_id = ?'
    ).bind(match[1]).run();
    const changed = Number(result.meta?.changes || 0) > 0;
    await sendTelegramMessage(env, chatId,
      changed ? `Пользователь ${match[1]} разблокирован.` : `Пользователь ${match[1]} не был заблокирован.`);
    return json({ ok: true });
  }

  if (command === '/help') {
    let helpText = 'Для входа начните привязку в расширении и откройте созданную им ссылку. /account — сведения об аккаунте. /buy — страница платной подписки с подтверждением и оплатой по СБП.';
    if (await isAdminUser(env.DB, telegramId)) {
      helpText += '\n/setplan <Telegram_ID> free — назначить бесплатный тариф.\n/setplan <Telegram_ID> paid <дней|forever> — установить платный тариф.\n/grant <Telegram_ID> <дней|forever> — выдать или продлить платный тариф.\n/block <Telegram_ID> — заблокировать пользователя.\n/unblock <Telegram_ID> — снять блокировку.\n/update <ссылка Google Drive> — показать пользователям уведомление об обновлении.\n/update_off — скрыть уведомление.\n/admin — статистика. /export — выгрузить ID, текущий тариф и даты регистрации в CSV.';
    }
    await sendTelegramMessage(env, chatId, helpText, mainMenuKeyboard(await isAdminUser(env.DB, telegramId)));
    return json({ ok: true });
  }

  return json({ ok: true });
}

export default {
  async fetch(request, env) {
      if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
      const url = new URL(request.url);
      try {
        if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true });
        if (request.method === 'GET' && url.pathname === '/api/v1/extension-update') {
          return await handleExtensionUpdateNotice(env);
        }
        if (request.method === 'POST' && url.pathname === '/api/v1/report-bug') {
          return await handleBugReport(request, env);
        }
        if (request.method === 'GET' && url.pathname === '/api/v1/payments/config') return await handlePaymentConfig(request, env);
        if (request.method === 'POST' && url.pathname === '/api/v1/payments/create') return await handleCreatePayment(request, env);
        if (request.method === 'POST' && url.pathname === '/api/v1/payments/yookassa/webhook') {
          return await handleYooKassaWebhook(request, env);
        }
        if (request.method === 'GET' && url.pathname === '/billing/return') return billingReturnPage();
        if (request.method === 'POST' && url.pathname === '/telegram/webhook') {
        return await handleTelegramWebhook(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/api/v1/auth/telegram/start') {
        return await handleLoginStart(request, env);
      }
      if (request.method === 'POST' && url.pathname === '/api/v1/auth/telegram/status') {
        return await handleLoginStatus(request, env);
      }
      if (request.method === 'GET' && url.pathname === '/api/v1/entitlements') {
        return await handleEntitlements(request, env);
      }
      return json({ error: 'not_found' }, 404);
    } catch (error) {
      console.error('Request failed:', error.message);
      return json({ error: 'internal_error' }, 500);
    }
  }
};
