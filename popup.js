const QUESTION_CLASS = 'problem-header';
const CATALOG_URL = 'https://polyvsp.ru/vibpredmet/';
const POLYVSP_ORIGIN = 'https://polyvsp.ru';
const DEFAULT_SUBJECT_URL = 'https://polyvsp.ru/rgom/';
const FRAME_WAIT_TIMEOUT = 10000;
const FRAME_POLL_INTERVAL = 400;
const statusElement = document.getElementById('status');
const guideToggleButton = document.getElementById('guide-toggle');
const firstUseGuideElement = document.getElementById('first-use-guide');
const guideDismissButton = document.getElementById('guide-dismiss');
const resultsElement = document.getElementById('results');
const emptyElement = document.getElementById('empty');
const retryButton = document.getElementById('retry');
const subjectSelect = document.getElementById('subject-select');
const autoAdvanceDelaySelect = document.getElementById('auto-advance-delay');
const startNextButton = document.getElementById('start-next');
const stopNextButton = document.getElementById('stop-next');
const accountStatusElement = document.getElementById('account-status');
const blockedNoticeElement = document.getElementById('blocked-notice');
const extensionUpdateNoticeElement = document.getElementById('extension-update-notice');
const extensionUpdateLinkElement = document.getElementById('extension-update-link');
const subjectSectionElement = document.querySelector('.subject-card');
const automationSectionElement = document.querySelector('.automation-card');
const answersSectionElement = document.querySelector('.answers-section');
const telegramLoginButton = document.getElementById('telegram-login');
const telegramCheckButton = document.getElementById('telegram-check');
const accountLogoutButton = document.getElementById('account-logout');
const accountRefreshButton = document.getElementById('account-refresh');
const paidCheckoutButton = document.getElementById('paid-checkout');
const subscriptionStatusElement = document.getElementById('subscription-status');
const adminPreviewToggleButton = document.getElementById('admin-preview-toggle');
const automationAccessNoteElement = document.getElementById('automation-access-note');
const API_BASE_URL = String(globalThis.APP_CONFIG?.apiBaseUrl || '').replace(/\/+$/, '');
const BOT_USERNAME = String(globalThis.APP_CONFIG?.telegramBotUsername || 'anti_openedu_bot').replace(/^@/, '');
const ADMIN_TELEGRAM_ID = '7535117543';
const TOKEN_STORAGE_KEY = 'antiOpenEduAccessToken';
const PENDING_LOGIN_STORAGE_KEY = 'antiOpenEduPendingLogin';
const BLOCKED_USER_STORAGE_KEY = 'antiOpenEduBlockedUser';
const BLOCKED_USER_MESSAGE = 'Доступ к расширению закрыт: вы исключены за распространение материалов без разрешения администратора.';
const AUTO_ADVANCE_DELAY_STORAGE_KEY = 'antiOpenEduAutoAdvanceDelaySeconds';
const ADMIN_PREVIEW_STORAGE_KEY = 'antiOpenEduAdminPreviewMode';
const ADMIN_PREVIEW_OWNER_STORAGE_KEY = 'antiOpenEduAdminPreviewOwnerTelegramId';
const FIRST_USE_GUIDE_STORAGE_KEY = 'antiOpenEduFirstUseGuideDismissed';
const DEFAULT_AUTO_ADVANCE_DELAY_SECONDS = 10;
const answerRowsCache = new Map();
let scanSequence = 0;
let selectedSubjectName = 'Россия: государственное основание и мировоззрение';
let nextLoopActive = false;
let nextLoopToken = 0;
let activeAccessToken = '';
let pendingTelegramLogin = null;
let accountBlocked = false;
let lastBlockCheckAt = 0;
let lastEntitlementCheckAt = 0;
let autoAdvanceDelaySeconds = DEFAULT_AUTO_ADVANCE_DELAY_SECONDS;
let accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
let isAdminAccount = false;
let adminPreviewMode = false;
let paymentConfig = { available: false, priceRub: '99.00', periodDays: 30 };

function canShowDiagnostics() {
  return isAdminAccount && !adminPreviewMode && !accountBlocked;
}

function isWhitelistedAdmin(result) {
  return String(result?.telegramId) === ADMIN_TELEGRAM_ID && result?.isAdmin !== false;
}

function setStatus(text, isError = false) {
  statusElement.textContent = text;
  statusElement.classList.toggle('error', isError);
  statusElement.hidden = !canShowDiagnostics();
}

async function loadAutoAdvanceDelay() {
  const stored = await chrome.storage.local.get(AUTO_ADVANCE_DELAY_STORAGE_KEY);
  const savedValue = Number(stored[AUTO_ADVANCE_DELAY_STORAGE_KEY]);
  autoAdvanceDelaySeconds = Number.isInteger(savedValue) && savedValue >= 5 && savedValue <= 20
    ? savedValue
    : DEFAULT_AUTO_ADVANCE_DELAY_SECONDS;
  autoAdvanceDelaySelect.value = String(autoAdvanceDelaySeconds);
  if (stored[AUTO_ADVANCE_DELAY_STORAGE_KEY] === undefined) {
    await chrome.storage.local.set({ [AUTO_ADVANCE_DELAY_STORAGE_KEY]: DEFAULT_AUTO_ADVANCE_DELAY_SECONDS });
  }
}

function setFirstUseGuideVisible(visible) {
  firstUseGuideElement.hidden = !visible;
  guideToggleButton.setAttribute('aria-expanded', String(visible));
}

async function loadFirstUseGuide() {
  try {
    const stored = await chrome.storage.local.get(FIRST_USE_GUIDE_STORAGE_KEY);
    setFirstUseGuideVisible(stored[FIRST_USE_GUIDE_STORAGE_KEY] !== true);
  } catch {
    setFirstUseGuideVisible(true);
  }
}

async function dismissFirstUseGuide() {
  setFirstUseGuideVisible(false);
  try {
    await chrome.storage.local.set({ [FIRST_USE_GUIDE_STORAGE_KEY]: true });
  } catch {
    // Keep the guide dismissed for this popup session even if storage is unavailable.
  }
}

function waitForAutoAdvanceDelay() {
  return new Promise((resolve) => setTimeout(resolve, autoAdvanceDelaySeconds * 1000));
}

function isBackendConfigured() {
  return Boolean(API_BASE_URL && /^https:\/\//i.test(API_BASE_URL));
}

async function backendRequest(path, { method = 'GET', body, token = '' } = {}) {
  if (!isBackendConfigured()) throw new Error('Адрес Cloudflare Worker ещё не настроен.');
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${API_BASE_URL}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(result.error === 'unauthorized'
      ? 'Сессия истекла. Войдите через Telegram ещё раз.'
      : result.message || result.error || `HTTP ${response.status}`);
    error.status = response.status;
    error.code = result.error || '';
    throw error;
  }
  return result;
}

function normalizeGoogleDriveUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:' || url.hostname !== 'drive.google.com' ||
        url.username || url.password || url.port) return '';
    return url.href;
  } catch {
    return '';
  }
}

async function loadExtensionUpdateNotice() {
  extensionUpdateNoticeElement.hidden = true;
  if (!isBackendConfigured()) return;
  try {
    const result = await backendRequest('/api/v1/extension-update');
    const driveUrl = result.active === true ? normalizeGoogleDriveUrl(result.driveUrl) : '';
    if (!driveUrl) return;
    extensionUpdateLinkElement.href = driveUrl;
    extensionUpdateNoticeElement.hidden = false;
  } catch {
    extensionUpdateNoticeElement.hidden = true;
  }
}

function renderAutomationAccess() {
  const hasPaidAutomation = !accountBlocked
    && !adminPreviewMode
    && accountEntitlements.loggedIn
    && accountEntitlements.features?.autoPager === true;
  automationAccessNoteElement.textContent = hasPaidAutomation
    ? 'Автоматическое решение материалов и тестов доступно на вашем тарифе.'
    : 'Автоматическое решение недоступно на бесплатной подписке.';
  automationAccessNoteElement.classList.toggle('unavailable', !hasPaidAutomation);
  startNextButton.disabled = !hasPaidAutomation;
  startNextButton.textContent = hasPaidAutomation ? 'Начать автоматическое решение' : 'Автоматическое решение недоступно';
}

function formatSubscriptionUntil(paidUntilSeconds) {
  const expirationDate = new Date(paidUntilSeconds * 1000);
  return new Intl.DateTimeFormat('ru-RU', {
    dateStyle: 'long',
    timeStyle: 'short',
    timeZone: 'Europe/Moscow'
  }).format(expirationDate);
}

function renderAccountPanel(note = '') {
  const previewing = isAdminAccount && adminPreviewMode;
  if (accountBlocked) {
    accountStatusElement.textContent = note || 'Аккаунт заблокирован администратором.';
  } else if (previewing) {
    accountStatusElement.textContent = 'Бесплатные функции доступны без входа. Войдите через Telegram для учёта тарифа.';
  } else if (accountEntitlements.loggedIn) {
    const planName = accountEntitlements.plan === 'paid' ? 'платный' : 'бесплатный';
    const automationLabel = accountEntitlements.features?.autoPager
      ? 'автоматическое решение материалов и тестов доступно'
      : 'автоматическое решение материалов и тестов требует платного тарифа';
    const adminLabel = isAdminAccount ? ' Роль: администратор.' : '';
    accountStatusElement.textContent = note || `Telegram ID: ${accountEntitlements.telegramId}. Тариф: ${planName}. ${automationLabel}.${adminLabel}`;
  } else if (pendingTelegramLogin) {
    accountStatusElement.textContent = note || 'Откройте бота, нажмите Start, вернитесь сюда и нажмите «Проверить привязку».';
  } else if (!isBackendConfigured()) {
    accountStatusElement.textContent = 'Бесплатные функции доступны. Адрес Worker будет указан после его публикации.';
  } else {
    accountStatusElement.textContent = note || 'Бесплатные функции доступны без входа. Войдите через Telegram для учёта тарифа.';
  }
  telegramLoginButton.hidden = accountBlocked
    ? Boolean(pendingTelegramLogin)
    : previewing ? false : accountEntitlements.loggedIn || Boolean(pendingTelegramLogin);
  telegramLoginButton.textContent = accountBlocked ? 'Проверить доступ через Telegram' : 'Войти через Telegram';
  telegramLoginButton.disabled = !isBackendConfigured() || (!accountBlocked && previewing);
  telegramCheckButton.hidden = previewing || !pendingTelegramLogin;
  accountRefreshButton.hidden = accountBlocked || previewing || !accountEntitlements.loggedIn;
  accountRefreshButton.disabled = accountBlocked || previewing || !accountEntitlements.loggedIn;
  const isPaidPlan = accountEntitlements.loggedIn && accountEntitlements.plan === 'paid';
  const permanentAccess = isPaidPlan && accountEntitlements.paidUntil === null;
  const paidUntilSeconds = Number(accountEntitlements.paidUntil);
  const hasFinitePaidUntil = Number.isFinite(paidUntilSeconds);
  const paidUntilIsActive = hasFinitePaidUntil && paidUntilSeconds > Date.now() / 1000;
  const activePaidPlan = isPaidPlan && (permanentAccess || paidUntilIsActive || !hasFinitePaidUntil);
  subscriptionStatusElement.hidden = accountBlocked || previewing || !activePaidPlan;
  if (!subscriptionStatusElement.hidden) {
    subscriptionStatusElement.textContent = permanentAccess
      ? 'Платная подписка активна бессрочно.'
      : paidUntilIsActive
        ? `Платная подписка активна до ${formatSubscriptionUntil(paidUntilSeconds)} (МСК).`
        : 'Платная подписка активна. Срок окончания пока не получен.';
  } else {
    subscriptionStatusElement.textContent = '';
  }
  paidCheckoutButton.hidden = accountBlocked || previewing || !accountEntitlements.loggedIn || activePaidPlan;
  paidCheckoutButton.disabled = accountBlocked || previewing || !paymentConfig.available;
  const priceLabel = Number.isFinite(Number(paymentConfig.priceRub))
    ? Number(paymentConfig.priceRub).toLocaleString('ru-RU')
    : String(paymentConfig.priceRub || '99');
  paidCheckoutButton.textContent = paymentConfig.available
    ? `Оплатить СБП — ${priceLabel} ₽ / ${paymentConfig.periodDays} дней`
    : `СБП (${priceLabel} ₽) ещё не подключена`;
  accountLogoutButton.hidden = accountBlocked || previewing || !accountEntitlements.loggedIn;
  adminPreviewToggleButton.hidden = accountBlocked || !isAdminAccount;
  adminPreviewToggleButton.textContent = previewing ? 'Вернуться к виду администратора' : 'Показать вид пользователя';
  adminPreviewToggleButton.setAttribute('aria-pressed', String(previewing));
  if (blockedNoticeElement) blockedNoticeElement.hidden = !accountBlocked;
  if (subjectSectionElement) subjectSectionElement.hidden = accountBlocked;
  if (automationSectionElement) automationSectionElement.hidden = accountBlocked;
  if (answersSectionElement) answersSectionElement.hidden = accountBlocked;
  statusElement.hidden = accountBlocked || !canShowDiagnostics();
  renderAutomationAccess();
}

async function applyBlockedState(note = BLOCKED_USER_MESSAGE) {
  accountBlocked = true;
  lastBlockCheckAt = Date.now();
  scanSequence += 1;
  accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
  await chrome.storage.local.set({ [BLOCKED_USER_STORAGE_KEY]: true });
  if (nextLoopActive) stopNextLoop();
  resultsElement.replaceChildren();
  emptyElement.hidden = true;
  retryButton.hidden = true;
  renderAccountPanel(note);
}

async function checkAccountNotBlocked() {
  if (!activeAccessToken) return !accountBlocked;
  if (Date.now() - lastBlockCheckAt < 60_000) return !accountBlocked;
  try {
    const result = await backendRequest('/api/v1/entitlements', { token: activeAccessToken });
    lastBlockCheckAt = Date.now();
    const wasAdminAccount = isAdminAccount;
    isAdminAccount = isWhitelistedAdmin(result);
    if (!isAdminAccount && adminPreviewMode) {
      adminPreviewMode = false;
      await chrome.storage.local.remove([ADMIN_PREVIEW_STORAGE_KEY, ADMIN_PREVIEW_OWNER_STORAGE_KEY]);
    }
    if (accountBlocked) {
      accountBlocked = false;
      await chrome.storage.local.remove(BLOCKED_USER_STORAGE_KEY);
      renderAccountPanel();
    } else if (wasAdminAccount !== isAdminAccount) {
      renderAccountPanel();
    }
    return true;
  } catch (error) {
    lastBlockCheckAt = Date.now();
    if (error.code === 'user_blocked') {
      await applyBlockedState(error.message || BLOCKED_USER_MESSAGE);
      return false;
    }
    return !accountBlocked;
  }
}

async function loadPaymentConfig() {
  try {
    const result = await backendRequest('/api/v1/payments/config');
    paymentConfig = {
      available: result.available === true,
      priceRub: result.priceRub || '99.00',
      periodDays: Number(result.periodDays) || 30
    };
  } catch {
    paymentConfig = { available: false, priceRub: '99.00', periodDays: 30 };
  }
  renderAccountPanel();
}

async function loadAccountState() {
  const stored = await chrome.storage.local.get([
    TOKEN_STORAGE_KEY,
    PENDING_LOGIN_STORAGE_KEY,
    ADMIN_PREVIEW_STORAGE_KEY,
    ADMIN_PREVIEW_OWNER_STORAGE_KEY,
    BLOCKED_USER_STORAGE_KEY
  ]);
  activeAccessToken = stored[TOKEN_STORAGE_KEY] || '';
  pendingTelegramLogin = stored[PENDING_LOGIN_STORAGE_KEY] || null;
  accountBlocked = stored[BLOCKED_USER_STORAGE_KEY] === true;
  if (!activeAccessToken || !isBackendConfigured()) {
    isAdminAccount = false;
    adminPreviewMode = false;
    accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
    await chrome.storage.local.remove([ADMIN_PREVIEW_STORAGE_KEY, ADMIN_PREVIEW_OWNER_STORAGE_KEY]);
    renderAccountPanel();
    return;
  }

  try {
    const result = await backendRequest('/api/v1/entitlements', { token: activeAccessToken });
    accountBlocked = false;
    lastBlockCheckAt = Date.now();
    await chrome.storage.local.remove(BLOCKED_USER_STORAGE_KEY);
    isAdminAccount = isWhitelistedAdmin(result);
    const previewOwner = String(stored[ADMIN_PREVIEW_OWNER_STORAGE_KEY] || '');
    adminPreviewMode = isAdminAccount
      && stored[ADMIN_PREVIEW_STORAGE_KEY] === true
      && previewOwner === String(result.telegramId);
    if (!isAdminAccount || previewOwner !== String(result.telegramId)) {
      await chrome.storage.local.remove([ADMIN_PREVIEW_STORAGE_KEY, ADMIN_PREVIEW_OWNER_STORAGE_KEY]);
    }
    accountEntitlements = { ...result, loggedIn: true };
    renderAccountPanel();
  } catch (error) {
    if (error.code === 'user_blocked') {
      await applyBlockedState(error.message || BLOCKED_USER_MESSAGE);
      return;
    }
    if (error.status === 401 || error.status === 404) {
      activeAccessToken = '';
      accountBlocked = false;
      await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
      await chrome.storage.local.remove(BLOCKED_USER_STORAGE_KEY);
      await chrome.storage.local.remove([ADMIN_PREVIEW_STORAGE_KEY, ADMIN_PREVIEW_OWNER_STORAGE_KEY]);
    }
    isAdminAccount = false;
    adminPreviewMode = false;
    accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
    renderAccountPanel(error.status === 401 ? 'Сессия истекла. Войдите через Telegram ещё раз.' : 'Не удалось связаться с сервером; бесплатные функции остаются доступны.');
  }
}

async function startTelegramLogin() {
  telegramLoginButton.disabled = true;
  try {
    const result = await backendRequest('/api/v1/auth/telegram/start', { method: 'POST', body: {} });
    const expectedPrefix = `https://t.me/${encodeURIComponent(BOT_USERNAME)}?start=`;
    if (!result.deepLink?.startsWith(expectedPrefix)) throw new Error('Сервер вернул неожиданную ссылку Telegram.');
    pendingTelegramLogin = { requestId: result.requestId, pollSecret: result.pollSecret };
    await chrome.storage.local.set({ [PENDING_LOGIN_STORAGE_KEY]: pendingTelegramLogin });
    await chrome.tabs.create({ url: result.deepLink });
    renderAccountPanel();
    setStatus('Откройте бота и нажмите Start. Затем вернитесь в расширение и проверьте привязку.');
  } catch (error) {
    renderAccountPanel();
    setStatus(`Не удалось начать вход через Telegram: ${error.message}`, true);
  } finally {
    telegramLoginButton.disabled = !isBackendConfigured() || (!accountBlocked && isAdminAccount && adminPreviewMode);
  }
}

async function checkTelegramLogin() {
  if (!pendingTelegramLogin) return;
  telegramCheckButton.disabled = true;
  try {
    const result = await backendRequest('/api/v1/auth/telegram/status', {
      method: 'POST',
      body: pendingTelegramLogin
    });
    if (result.status === 'pending') {
      setStatus('Привязка пока не получена. Убедитесь, что нажали Start в боте, затем повторите проверку.');
      return;
    }
    if (result.status === 'blocked') {
      pendingTelegramLogin = null;
      await chrome.storage.local.remove(PENDING_LOGIN_STORAGE_KEY);
      await applyBlockedState(result.message || BLOCKED_USER_MESSAGE);
      return;
    }
    if (result.status !== 'linked' || !result.accessToken) throw new Error('Ссылка истекла. Начните вход заново.');
    activeAccessToken = result.accessToken;
    pendingTelegramLogin = null;
    accountBlocked = false;
    await chrome.storage.local.set({ [TOKEN_STORAGE_KEY]: activeAccessToken });
    await chrome.storage.local.remove(PENDING_LOGIN_STORAGE_KEY);
    await chrome.storage.local.remove(BLOCKED_USER_STORAGE_KEY);
    await loadAccountState();
    if (!accountBlocked) await loadQuestionsAutomatically();
    setStatus('Вход через Telegram выполнен.');
  } catch (error) {
    if (error.status === 410) {
      pendingTelegramLogin = null;
      await chrome.storage.local.remove(PENDING_LOGIN_STORAGE_KEY);
      renderAccountPanel('Ссылка истекла. Нажмите «Войти через Telegram», чтобы создать новую.');
    }
    setStatus(`Не удалось проверить привязку: ${error.message}`, true);
  } finally {
    telegramCheckButton.disabled = false;
  }
}

async function logoutAccount() {
  if (nextLoopActive) stopNextLoop();
  activeAccessToken = '';
  lastEntitlementCheckAt = 0;
  pendingTelegramLogin = null;
  isAdminAccount = false;
  adminPreviewMode = false;
  accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
  await chrome.storage.local.remove([
    TOKEN_STORAGE_KEY,
    PENDING_LOGIN_STORAGE_KEY,
    ADMIN_PREVIEW_STORAGE_KEY,
    ADMIN_PREVIEW_OWNER_STORAGE_KEY
  ]);
  renderAccountPanel();
  setStatus('Вы вышли из аккаунта. Бесплатные функции остаются доступны.');
}

async function refreshAccountStatus() {
  accountRefreshButton.disabled = true;
  try {
    await loadAccountState();
    if (accountEntitlements.loggedIn && accountEntitlements.plan === 'paid') {
      setStatus('Тариф обновлён: платный доступ активен.');
    } else if (accountEntitlements.loggedIn) {
      setStatus('Платёж пока не подтверждён. Если вы только что оплатили, подождите и повторите обновление.');
    }
  } finally {
    accountRefreshButton.disabled = !accountEntitlements.loggedIn;
  }
}

async function startPaidCheckout() {
  if (!activeAccessToken) {
    setStatus('Для оплаты войдите через Telegram.', true);
    return;
  }
  if (!paymentConfig.available) {
    setStatus('Оплата ещё не настроена. Сначала подключите аккаунт продавца YooKassa.', true);
    return;
  }
  paidCheckoutButton.disabled = true;
  try {
    const result = await backendRequest('/api/v1/payments/create', {
      method: 'POST',
      body: {},
      token: activeAccessToken
    });
    const paymentUrl = new URL(result.confirmationUrl);
    const allowedHosts = ['yoomoney.ru', 'yookassa.ru'];
    const allowedHost = allowedHosts.some((host) => paymentUrl.hostname === host || paymentUrl.hostname.endsWith(`.${host}`));
    if (paymentUrl.protocol !== 'https:' || paymentUrl.username || paymentUrl.password || paymentUrl.port || !allowedHost) {
      throw new Error('Получена неподдерживаемая ссылка платёжной страницы.');
    }
    await chrome.tabs.create({ url: paymentUrl.href });
    setStatus(`Открыта страница оплаты СБП: ${result.priceRub} ₽ за ${result.periodDays} дней.`);
  } catch (error) {
    if (error.message === 'payment_not_configured') {
      setStatus('YooKassa ещё не подключена к серверу. Добавьте данные магазина в Cloudflare Worker Secrets.', true);
    } else {
      setStatus(`Не удалось открыть оплату: ${error.message}`, true);
    }
  } finally {
    paidCheckoutButton.disabled = !paymentConfig.available;
  }
}

async function hasAutoPagerEntitlement() {
  if (accountBlocked) return false;
  if (adminPreviewMode) {
    setStatus('Предпросмотр включён: автоматическое решение отключено.');
    return false;
  }
  if (!activeAccessToken) {
    setStatus('Автоматическое решение доступно только на платном тарифе. Войдите через Telegram; остальные функции доступны бесплатно.');
    return false;
  }
  try {
    const result = await backendRequest('/api/v1/entitlements', { token: activeAccessToken });
    lastEntitlementCheckAt = Date.now();
    accountEntitlements = { ...result, loggedIn: true };
    renderAccountPanel();
    if (!result.features?.autoPager) {
      setStatus('На бесплатном тарифе доступны ответы и остальные функции; автоматическое решение требует платного доступа.');
      return false;
    }
    return true;
  } catch (error) {
    if (error.code === 'user_blocked') {
      await applyBlockedState(error.message || BLOCKED_USER_MESSAGE);
      return false;
    }
    if (error.status === 401 || error.status === 404) {
      activeAccessToken = '';
      await chrome.storage.local.remove(TOKEN_STORAGE_KEY);
      accountEntitlements = { loggedIn: false, plan: 'free', features: { autoPager: false } };
      renderAccountPanel('Сессия истекла. Войдите через Telegram ещё раз.');
    }
    setStatus(`Не удалось проверить доступ к автоматическому решению: ${error.message}`, true);
    return false;
  }
}

function renderResults(results) {
  resultsElement.replaceChildren();
  for (const result of results) {
    const item = document.createElement('li');
    const question = document.createElement('div');
    question.className = 'question';
    question.textContent = result.question;
    const answerTitle = document.createElement('div');
    answerTitle.className = result.answers.length ? 'answer' : 'answer not-found';
    answerTitle.textContent = result.answers.length
      ? 'Доступные ответы:'
      : 'Ответ не найден в таблице выбранного предмета';
    item.append(question, answerTitle);
    if (result.answers.length) {
      const answerList = document.createElement('ul');
      answerList.className = 'answer-list';
      for (const answerText of result.answers) {
        const answerItem = document.createElement('li');
        answerItem.textContent = answerText;
        answerList.appendChild(answerItem);
      }
      item.appendChild(answerList);
    }
    resultsElement.appendChild(item);
  }
  emptyElement.hidden = results.length > 0;
}

async function getCurrentTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || typeof tab.id !== 'number') throw new Error('Не удалось определить текущую вкладку.');
  return tab;
}

async function getIframeUrl(tabId) {
  const deadline = Date.now() + FRAME_WAIT_TIMEOUT;
  while (Date.now() < deadline) {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const iframe = document.getElementById('unit-iframe');
        return iframe ? iframe.src || iframe.getAttribute('src') || '' : '';
      }
    });
    const iframeUrl = results[0]?.result || '';
    if (iframeUrl) return iframeUrl;
    await new Promise((resolve) => setTimeout(resolve, FRAME_POLL_INTERVAL));
  }
  throw new Error('iframe#unit-iframe пока не найден. Проверьте страницу курса и повторите загрузку.');
}

function sameDocumentUrl(firstUrl, secondUrl) {
  try {
    const first = new URL(firstUrl);
    const second = new URL(secondUrl);
    first.hash = '';
    second.hash = '';
    return first.href === second.href;
  } catch {
    return firstUrl === secondUrl;
  }
}

async function findIframeFrame(tabId, iframeUrl) {
  const deadline = Date.now() + FRAME_WAIT_TIMEOUT;
  while (Date.now() < deadline) {
    const frames = await chrome.webNavigation.getAllFrames({ tabId });
    const exactFrame = frames.find((frame) => sameDocumentUrl(frame.url, iframeUrl));
    if (exactFrame) return exactFrame;
    try {
      const expectedOrigin = new URL(iframeUrl).origin;
      const redirectedFrame = frames.find((frame) =>
        frame.parentFrameId === 0 && new URL(frame.url).origin === expectedOrigin
      );
      if (redirectedFrame) return redirectedFrame;
    } catch {
      // Продолжаем ожидание загрузки iframe.
    }
    await new Promise((resolve) => setTimeout(resolve, FRAME_POLL_INTERVAL));
  }
  throw new Error('Загруженный frame iframe не найден. Обновите страницу и попробуйте снова.');
}

async function getLoadedIframeFrame() {
  const tab = await getCurrentTab();
  const iframeUrl = await getIframeUrl(tab.id);
  const frame = await findIframeFrame(tab.id, iframeUrl);
  return { tabId: tab.id, frameId: frame.frameId };
}

async function getTestPage(tabId) {
  const iframeResults = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      const iframe = document.getElementById('unit-iframe');
      return iframe ? iframe.src || iframe.getAttribute('src') || '' : '';
    }
  });
  const iframeUrl = iframeResults[0]?.result || '';
  if (!iframeUrl) return { frameInfo: null, frameUrl: '', problems: [] };

  const frame = await findIframeFrame(tabId, iframeUrl);
  const frameInfo = { tabId, frameId: frame.frameId };
  const problemResults = await chrome.scripting.executeScript({
    target: { tabId, frameIds: [frame.frameId] },
    func: () => {
      const isGenericQuestion = (text) => {
        const value = (text || '').replace(/[«»„“”"']/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
        const label = value.replace(/^(?:копия|copy)\s+/, '');
        return label === 'вопрос' || label.startsWith('вопрос ') || label === 'question' || label.startsWith('question ');
      };
      const getChoices = (container) => {
        const inputs = Array.from(container.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
        const labels = Array.from(container.querySelectorAll('label[for]'));
        return inputs.map((input, choiceIndex) => {
          const label = labels.find((item) => item.htmlFor === input.id) || input.closest('label');
          const text = (label?.textContent || '').trim();
          return { index: choiceIndex, text };
        }).filter((choice) => choice.text);
      };
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
      if (wrappers.length) {
        return wrappers.map((wrapper, index) => {
          const problem = wrapper.closest('.problem');
          const textInput = wrapper.querySelector('input[type="text"], textarea');
          const textLabel = textInput?.id
            ? wrapper.querySelector(`label[for="${CSS.escape(textInput.id)}"]`)
            : wrapper.querySelector('.problem-group-label');
          const hiddenQuestion = problem?.querySelector('input[name="problem_id"]')?.value || '';
          const question = (wrapper.querySelector('legend')?.textContent || textLabel?.textContent || hiddenQuestion)
            .replace(/\s+/g, ' ').trim();
          const choices = getChoices(wrapper);
          const wrapperCount = problem ? problem.querySelectorAll('.problem .wrapper-problem-response').length : 1;
          const submitCount = problem ? problem.querySelectorAll('button.submit').length : 0;
          const status = wrapper.querySelector('.status.correct')
            ? 'correct'
            : wrapper.querySelector('.status.incorrect') ? 'incorrect' : '';
          return {
            index,
            container: 'wrapper',
            question,
            type: textInput ? 'text' : (wrapper.querySelector('input')?.type || ''),
            choices,
            status,
            hasSubmit: submitCount > 0,
            submitCount,
            submitMode: wrapperCount > 1 && submitCount <= 1 ? 'shared' : 'individual'
          };
        }).filter((problem) => problem.question && (problem.choices.length || problem.hasSubmit));
      }

      return Array.from(document.querySelectorAll('.problem')).map((problem, index) => {
        const questionInput = problem.querySelector('input[name="problem_id"]');
        const questionHeader = problem.querySelector('.problem-header');
        const hiddenQuestion = (questionInput?.value || '').trim();
        const headerQuestion = (questionHeader?.textContent || '').trim();
        const questionCopy = problem.cloneNode(true);
        questionCopy.querySelectorAll('.choicegroup, .action, .notification, input, button, script, style')
          .forEach((element) => element.remove());
        questionCopy.querySelectorAll('h1, h2, h3, h4, h5, h6, p').forEach((element) => {
          if (isGenericQuestion(element.textContent)) element.remove();
        });
        questionCopy.querySelectorAll('.problem-header').forEach((element) => {
          if (isGenericQuestion(element.textContent)) element.remove();
        });
        const visibleQuestion = (questionCopy.textContent || '').replace(/\s+/g, ' ').trim();
        const question = [hiddenQuestion, headerQuestion, visibleQuestion]
          .find((text) => text && !isGenericQuestion(text)) || '';
        const choices = getChoices(problem);
        const status = problem.querySelector('.status.correct')
          ? 'correct'
          : problem.querySelector('.status.incorrect') ? 'incorrect' : '';
        return {
          index,
          container: 'problem',
          question,
          type: problem.querySelector('input')?.type || '',
          choices,
          status,
          hasSubmit: Boolean(problem.querySelector('button.submit'))
        };
      }).filter((problem) => problem.question && (problem.choices.length || problem.hasSubmit));
    }
  });
  const rawProblems = Array.isArray(problemResults[0]?.result) ? problemResults[0].result : [];
  return {
    frameInfo,
    frameUrl: frame.url,
    problems: rawProblems.map((problem) => ({
      ...problem,
      question: problem.question.trim(),
      choices: problem.choices.map((choice) => ({ ...choice, key: normalizeText(choice.text) }))
    }))
  };
}
async function clickNextInOpenEduFrame(tabId) {
  const frames = await chrome.webNavigation.getAllFrames({ tabId });
  const courseFrames = frames.filter((frame) => {
    try {
      const url = new URL(frame.url);
      return url.origin === 'https://apps.openedu.ru' && url.pathname.startsWith('/learning/course/');
    } catch {
      return false;
    }
  });
  if (!courseFrames.length) {
    return { found: false, message: 'Фрейм курса apps.openedu.ru не найден.' };
  }

  let lastError = null;
  for (const frame of courseFrames) {
    try {
      const results = await chrome.scripting.executeScript({
        target: { tabId, frameIds: [frame.frameId] },
        func: () => {
          const buttons = Array.from(document.querySelectorAll('button.next-btn'));
          const button = buttons.find((item) =>
            (item.textContent || '').trim().toLowerCase().startsWith('далее')
          );
          if (!button) return { found: false };
          if (button.disabled || button.getAttribute('aria-disabled') === 'true' || button.classList.contains('disabled')) {
            return { found: true, clicked: false, message: 'Кнопка «Далее» отключена; цикл завершён.' };
          }
          button.click();
          return { found: true, clicked: true };
        }
      });
      const result = results[0]?.result;
      if (result?.found) return result;
    } catch (error) {
      lastError = error;
    }
  }

  if (lastError) {
    return { found: false, message: `Не удалось проверить фрейм курса: ${lastError.message}` };
  }
  return { found: false, message: 'Кнопка «Далее» не найдена во фреймах курса apps.openedu.ru.' };
}

async function scanLoadedIframe(frameInfo) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: frameInfo.tabId, frameIds: [frameInfo.frameId] },
    func: (questionClass) => {
      const clean = (text) => (text || '').replace(/\s+/g, ' ').trim();
      const isGenericQuestion = (text) => {
        const value = clean(text).replace(/[«»„“”"']/g, '').toLowerCase();
        const label = value.replace(/^(?:копия|copy)\s+/, '');
        return label === 'вопрос' || label.startsWith('вопрос ') || label === 'question' || label.startsWith('question ');
      };
      const questions = [];
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
      for (const wrapper of wrappers) {
        const textInput = wrapper.querySelector('input[type="text"], textarea');
        const textLabel = textInput?.id
          ? wrapper.querySelector(`label[for="${CSS.escape(textInput.id)}"]`)
          : wrapper.querySelector('.problem-group-label');
        const hiddenQuestion = wrapper.closest('.problem')?.querySelector('input[name="problem_id"]')?.value || '';
        const question = clean(wrapper.querySelector('legend')?.textContent || textLabel?.textContent || hiddenQuestion);
        if (question && !isGenericQuestion(question) && /[А-Яа-яЁё]/.test(question)) questions.push(question);
      }
      if (questions.length) return questions;

      const problems = Array.from(document.querySelectorAll('.problem'));
      for (const problem of problems) {
        const hiddenQuestion = problem.querySelector('input[name="problem_id"]')?.value || '';
        const headerQuestion = problem.querySelector('.problem-header')?.textContent || '';
        const questionCopy = problem.cloneNode(true);
        questionCopy.querySelectorAll('.choicegroup, .action, .notification, input, button, script, style')
          .forEach((element) => element.remove());
        questionCopy.querySelectorAll('h1, h2, h3, h4, h5, h6, p').forEach((element) => {
          if (isGenericQuestion(element.textContent)) element.remove();
        });
        questionCopy.querySelectorAll('.problem-header').forEach((element) => {
          if (isGenericQuestion(element.textContent)) element.remove();
        });
        const visibleQuestion = clean(questionCopy.textContent);
        const text = [hiddenQuestion, headerQuestion, visibleQuestion]
          .map(clean)
          .find((candidate) => candidate && !isGenericQuestion(candidate));
        if (text && /[А-Яа-яЁё]/.test(text)) questions.push(text);
      }
      if (!problems.length) {
        for (const element of document.getElementsByClassName(questionClass)) {
          const text = clean(element.textContent);
          if (text && !isGenericQuestion(text) && /[А-Яа-яЁё]/.test(text)) questions.push(text);
        }
      }
      return questions;
    },
    args: [QUESTION_CLASS]
  });
  const questions = results[0]?.result;
  if (!Array.isArray(questions)) throw new Error('Не удалось получить DOM iframe.');
  return questions;
}
function normalizeText(text) {
  return text.toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function getTableRows(table) {
  const rows = Array.from(table.rows);
  if (!rows.length) return null;

  let headerIndex = -1;
  let questionIndex = 0;
  let answerIndex = 1;
  for (let rowIndex = 0; rowIndex < Math.min(rows.length, 3); rowIndex += 1) {
    const cells = Array.from(rows[rowIndex].cells);
    const labels = cells.map((cell) => normalizeText(cell.textContent));
    const questionColumn = labels.findIndex((label) => label === 'вопрос' || label === 'question');
    const answerColumn = labels.findIndex((label) => label === 'ответ' || label === 'answer');
    if (questionColumn >= 0 && answerColumn >= 0) {
      headerIndex = rowIndex;
      questionIndex = questionColumn;
      answerIndex = answerColumn;
      break;
    }
  }

  const dataRows = [];
  rows.forEach((row, rowIndex) => {
    if (rowIndex === headerIndex) return;
    const cells = Array.from(row.cells);
    if (cells.length <= Math.max(questionIndex, answerIndex)) return;
    const question = (cells[questionIndex].textContent || '').replace(/\s+/g, ' ').trim();
    const answer = (cells[answerIndex].textContent || '').replace(/\s+/g, ' ').trim();
    if (question && answer) dataRows.push({ question, answer, key: normalizeText(question) });
  });

  if (!dataRows.length) return null;
  const isTablePress = /tablepress/i.test(`${table.id} ${table.className}`);
  return { dataRows, hasHeader: headerIndex >= 0, isTablePress };
}

function parseAnswerTable(html) {
  const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
  const candidates = Array.from(parsedDocument.querySelectorAll('table'))
    .map((table) => getTableRows(table))
    .filter(Boolean);
  if (!candidates.length) {
    throw new Error('На странице выбранного предмета не найдена таблица с вопросами и ответами.');
  }

  candidates.sort((first, second) => {
    const firstScore = (first.hasHeader ? 10000 : 0) + (first.isTablePress ? 1000 : 0) + first.dataRows.length;
    const secondScore = (second.hasHeader ? 10000 : 0) + (second.isTablePress ? 1000 : 0) + second.dataRows.length;
    return secondScore - firstScore;
  });
  return candidates[0].dataRows;
}

async function loadAnswerTable(subjectUrl) {
  if (answerRowsCache.has(subjectUrl)) return answerRowsCache.get(subjectUrl);
  const response = await fetch(subjectUrl, { credentials: 'include' });
  if (!response.ok) throw new Error(`POLYVSP вернул HTTP ${response.status}`);
  const rows = parseAnswerTable(await response.text());
  answerRowsCache.set(subjectUrl, rows);
  return rows;
}

function findAnswers(question, rows) {
  const key = normalizeText(question);
  if (!key) return [];
  const directMatches = rows.filter((row) =>
    row.key === key || row.key.includes(key) || key.includes(row.key)
  );
  if (directMatches.length) {
    return [...new Set(directMatches.map((row) => row.answer))];
  }

  const queryWords = new Set(key.split(' ').filter((word) => word.length > 2));
  if (!queryWords.size) return [];
  const candidates = [];
  for (const row of rows) {
    const rowWords = new Set(row.key.split(' '));
    const matched = [...queryWords].filter((word) => rowWords.has(word)).length;
    const score = matched / Math.max(queryWords.size, rowWords.size);
    if (score >= 0.45) candidates.push({ row, score });
  }
  candidates.sort((first, second) => second.score - first.score);
  return [...new Set(candidates.slice(0, 8).map(({ row }) => row.answer))];
}

function matchQuestionsWithAnswers(questions, rows) {
  return questions.map((question) => ({ question, answers: findAnswers(question, rows) }));
}

function findDirectTestAnswers(question, rows) {
  const key = normalizeText(question);
  if (!key) return [];
  const exact = rows.filter((row) => row.key === key);
  let matches = exact.length
    ? exact
    : rows.filter((row) => row.key.includes(key) || key.includes(row.key));
  if (!exact.length && matches.length > 1) {
    const closestLength = Math.min(...matches.map((row) => Math.abs(row.key.length - key.length)));
    matches = matches.filter((row) => Math.abs(row.key.length - key.length) === closestLength);
  }
  return [...new Set(matches.map((row) => row.answer).filter(Boolean))];
}

function mapTestAnswersToChoices(problem, answerTexts) {
  const answerKeys = [...new Set(answerTexts.map(normalizeText).filter(Boolean))];
  if (!answerKeys.length) return null;

  if (problem.type === 'text' || problem.type === 'number') {
    const answer = answerTexts.find((value) => String(value || '').trim());
    return answer ? { text: String(answer).trim() } : null;
  }
  if (!problem.choices.length) return null;

  if (problem.type === 'radio') {
    let matches = problem.choices.filter((choice) => answerKeys.includes(choice.key));
    if (!matches.length) {
      matches = problem.choices.filter((choice) => answerKeys.some((answer) => answer.includes(choice.key)));
    }
    return matches.length === 1 ? [matches[0].index] : null;
  }

  if (problem.type === 'checkbox') {
    const combinedAnswer = answerKeys.join(' ');
    const selected = problem.choices.filter((choice) =>
      answerKeys.some((answer) => answer === choice.key || answer.includes(choice.key)) ||
      combinedAnswer.includes(choice.key)
    );
    const everyAnswerMapsToAnOption = answerKeys.every((answer) =>
      problem.choices.some((choice) =>
        answer === choice.key || answer.includes(choice.key) || choice.key.includes(answer)
      )
    );
    return selected.length && everyAnswerMapsToAnOption
      ? selected.map((choice) => choice.index)
      : null;
  }

  return null;
}

async function submitTestProblem(frameInfo, problemInfo, selectedChoiceIndexes, shouldSubmit = true) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: frameInfo.tabId, frameIds: [frameInfo.frameId] },
    func: async (targetInfo, selectedIndexes, shouldSubmit) => {
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
      const problem = targetInfo.container === 'wrapper'
        ? wrappers[targetInfo.index]
        : Array.from(document.querySelectorAll('.problem'))[targetInfo.index];
      if (!problem) return { submitted: false, message: 'Блок вопроса больше не найден.' };
      if (problem.querySelector('.status.correct')) return { alreadySubmitted: true, status: 'correct' };
      if (problem.querySelector('.status.incorrect')) return { alreadySubmitted: true, status: 'incorrect' };

      const textInput = problem.querySelector('input[type="text"], textarea');
      if (targetInfo.type === 'text' || targetInfo.type === 'number') {
        if (!textInput) return { submitted: false, message: 'Не найдено поле письменного ответа.' };
        const textAnswer = selectedIndexes?.text;
        if (!textAnswer) return { submitted: false, message: 'Пустой письменный ответ.' };
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(textInput), 'value')?.set;
        if (setter) setter.call(textInput, textAnswer);
        else textInput.value = textAnswer;
        textInput.dispatchEvent(new Event('input', { bubbles: true }));
        textInput.dispatchEvent(new Event('change', { bubbles: true }));
      } else {
        const inputs = Array.from(problem.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
        if (!inputs.length) return { submitted: false, message: 'Не найдены варианты ответа.' };
        const selected = new Set(selectedIndexes);
        inputs.forEach((input, inputIndex) => {
          const shouldBeChecked = selected.has(inputIndex);
          if (input.checked !== shouldBeChecked) input.click();
        });
        await new Promise((resolve) => setTimeout(resolve, 200));
        if (inputs.some((input, inputIndex) => input.checked !== selected.has(inputIndex))) {
          return { submitted: false, message: 'Не удалось выбрать нужные варианты.' };
        }
      }

      if (targetInfo.type === 'text' || targetInfo.type === 'number') {
        await new Promise((resolve) => setTimeout(resolve, 200));
      }

      if (!shouldSubmit) return { submitted: false, prepared: true };
      const submitButton = (targetInfo.container === 'wrapper' ? problem.closest('.problem') : problem)?.querySelector('button.submit');
      if (!submitButton) return { submitted: false, message: 'Кнопка отправки вопроса не найдена.' };
      if (submitButton.disabled || submitButton.getAttribute('aria-disabled') === 'true') {
        return { submitted: false, message: 'Кнопка отправки осталась отключена после выбора ответа.' };
      }
      submitButton.click();
      return { submitted: true };
    },
    args: [problemInfo, selectedChoiceIndexes, shouldSubmit]
  });
  return results[0]?.result || { submitted: false, message: 'Нет результата выполнения в iframe.' };
}

async function waitForTestProblemResult(frameInfo, problemInfo, runToken) {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (!nextLoopActive || runToken !== nextLoopToken) return { stopped: true };
    const results = await chrome.scripting.executeScript({
      target: { tabId: frameInfo.tabId, frameIds: [frameInfo.frameId] },
      func: (targetInfo) => {
        const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
        const problem = targetInfo.container === 'wrapper'
          ? wrappers[targetInfo.index]
          : Array.from(document.querySelectorAll('.problem'))[targetInfo.index];
        if (!problem) return { status: 'missing' };
        if (problem.querySelector('.status.correct')) return { status: 'correct' };
        if (problem.querySelector('.status.incorrect')) return { status: 'incorrect' };
        return { status: '' };
      },
      args: [problemInfo]
    });
    const result = results[0]?.result;
    if (result?.status) return result;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return { status: 'timeout' };
}

async function processTestPage(testPage, runToken) {
  const pendingProblems = testPage.problems.filter((problem) => !problem.status);
  const answerRows = pendingProblems.length
    ? await loadAnswerTable(subjectSelect.value || DEFAULT_SUBJECT_URL)
    : [];
  let correct = 0;
  let incorrect = 0;
  const plans = [];

  for (const problem of testPage.problems) {
    if (!nextLoopActive || runToken !== nextLoopToken) return { completed: false, stopped: true };
    if (problem.status === 'correct') {
      correct += 1;
      continue;
    }
    if (problem.status === 'incorrect') {
      incorrect += 1;
      continue;
    }

    const answers = findDirectTestAnswers(problem.question, answerRows);
    const selectedChoices = mapTestAnswersToChoices(problem, answers);
    if (!answers.length) {
      return {
        completed: false,
        skipped: true,
        message: `В таблице нет ответа на вопрос «${problem.question}»; пропускаю тест.`,
        correct,
        incorrect
      };
    }
    if (!selectedChoices) {
      return {
        completed: false,
        skipped: true,
        message: `Ответ для вопроса «${problem.question}» не удалось однозначно сопоставить; пропускаю тест.`,
        correct,
        incorrect
      };
    }
    plans.push({ problem, selectedChoices });
  }

  const groupedPlans = plans.filter(({ problem }) =>
    problem.container === 'wrapper' && problem.submitMode === 'shared'
  );
  const groupedProblems = new Set(groupedPlans.map(({ problem }) => problem));
  const individualPlans = plans.filter(({ problem }) => !groupedProblems.has(problem));
  if (groupedPlans.length) {
    for (const { problem, selectedChoices } of groupedPlans) {
      if (!nextLoopActive || runToken !== nextLoopToken) return { completed: false, stopped: true };
      if (Date.now() - lastEntitlementCheckAt >= 60_000 && !await hasAutoPagerEntitlement()) {
        return { completed: false, stopped: true };
      }
      const prepared = await submitTestProblem(testPage.frameInfo, problem, selectedChoices, false);
      if (!prepared.prepared) {
        return { completed: false, message: `${prepared.message || 'Не удалось подготовить ответ'} Вопрос: «${problem.question}». Тест оставлен открытым.`, correct, incorrect };
      }
    }
    const first = groupedPlans[0];
    const submission = await submitTestProblem(testPage.frameInfo, first.problem, first.selectedChoices, true);
    if (!submission.submitted) {
      return { completed: false, message: submission.message || 'Не удалось отправить групповой тест; страница оставлена открытой.', correct, incorrect };
    }
    for (const { problem } of groupedPlans) {
      const outcome = await waitForTestProblemResult(testPage.frameInfo, problem, runToken);
      if (outcome.stopped) return { completed: false, stopped: true };
      if (outcome.status === 'timeout' || outcome.status === 'missing') {
        return { completed: false, message: `Не удалось получить результат вопроса «${problem.question}». Оставляю страницу открытой.`, correct, incorrect };
      }
      if (outcome.status === 'correct') correct += 1;
      else if (outcome.status === 'incorrect') incorrect += 1;
    }
  }

  for (const { problem, selectedChoices } of individualPlans) {
    if (!nextLoopActive || runToken !== nextLoopToken) return { completed: false, stopped: true };
    if (Date.now() - lastEntitlementCheckAt >= 60_000 && !await hasAutoPagerEntitlement()) {
      return { completed: false, stopped: true };
    }
    setStatus(`Тест: отправляю ответ на вопрос «${problem.question}»…`);
    const submission = await submitTestProblem(testPage.frameInfo, problem, selectedChoices);
    if (submission.alreadySubmitted) {
      if (submission.status === 'correct') correct += 1;
      else incorrect += 1;
      continue;
    }
    if (!submission.submitted) {
      return {
        completed: false,
        message: `${submission.message || 'Не удалось отправить ответ'} Вопрос: «${problem.question}». Тест оставлен открытым.`,
        correct,
        incorrect
      };
    }

    const outcome = await waitForTestProblemResult(testPage.frameInfo, problem, runToken);
    if (outcome.stopped) return { completed: false, stopped: true };
    if (outcome.status === 'timeout' || outcome.status === 'missing') {
      return {
        completed: false,
        message: `Не удалось получить результат отправки вопроса «${problem.question}». Оставляю страницу открытой.`
      };
    }
    if (outcome.status === 'correct') correct += 1;
    else if (outcome.status === 'incorrect') incorrect += 1;
  }

  return { completed: true, correct, incorrect, total: testPage.problems.length };
}

function getSubjectCatalog(html) {
  const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
  const content = parsedDocument.querySelector('.post-text') || parsedDocument.querySelector('article');
  if (!content) throw new Error('Не удалось найти список предметов на странице POLYVSP.');

  const subjects = [];
  const seenUrls = new Set();
  for (const link of content.querySelectorAll('a[href]')) {
    const name = (link.textContent || '').replace(/\s+/g, ' ').trim();
    if (!name) continue;
    try {
      const url = new URL(link.getAttribute('href'), CATALOG_URL);
      if (url.origin !== POLYVSP_ORIGIN || url.pathname === '/vibpredmet/') continue;
      url.hash = '';
      const href = url.href;
      if (seenUrls.has(href)) continue;
      seenUrls.add(href);
      subjects.push({ name, url: href });
    } catch {
      // Пропускаем ссылки, которые нельзя корректно разобрать.
    }
  }
  if (!subjects.length) throw new Error('В каталоге не найдено ссылок на страницы предметов POLYVSP.');
  return subjects;
}

async function loadSubjectCatalog() {
  subjectSelect.disabled = true;
  subjectSelect.replaceChildren(new Option('Загружаю список предметов…', ''));
  try {
    const response = await fetch(CATALOG_URL, { credentials: 'include' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const subjects = getSubjectCatalog(await response.text());
    subjectSelect.replaceChildren();
    for (const subject of subjects) {
      subjectSelect.add(new Option(subject.name, subject.url));
    }
    let defaultSubject = subjects.find((subject) => subject.url === DEFAULT_SUBJECT_URL);
    if (!defaultSubject) {
      defaultSubject = {
        name: 'Россия: государственное основание и мировоззрение',
        url: DEFAULT_SUBJECT_URL
      };
      subjectSelect.add(new Option(defaultSubject.name, defaultSubject.url));
    }
    subjectSelect.value = defaultSubject.url;
    selectedSubjectName = defaultSubject.name;
  } catch (error) {
    subjectSelect.replaceChildren(new Option(
      'Россия: государственное основание и мировоззрение',
      DEFAULT_SUBJECT_URL
    ));
    subjectSelect.value = DEFAULT_SUBJECT_URL;
    selectedSubjectName = 'Россия: государственное основание и мировоззрение';
    setStatus(`Не удалось загрузить каталог предметов: ${error.message}. Используется предмет по умолчанию.`, true);
  } finally {
    subjectSelect.disabled = false;
  }
}

async function loadQuestionsAutomatically() {
  const currentRun = ++scanSequence;
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true }).catch(() => []);
  let isOpenEduCourse = false;
  try {
    isOpenEduCourse = new URL(tabs[0]?.url || '').origin === 'https://apps.openedu.ru';
  } catch {
    // URL не доступен или вкладка не является страницей OpenEdu.
  }
  if (!isOpenEduCourse) {
    renderResults([]);
    emptyElement.hidden = false;
    retryButton.hidden = true;
    setStatus('Откройте страницу курса OpenEdu, чтобы искать ответы.');
    return;
  }
  if (accountBlocked) {
    resultsElement.replaceChildren();
    emptyElement.hidden = true;
    retryButton.hidden = true;
    return;
  }
  if (!await checkAccountNotBlocked()) return;
  retryButton.hidden = true;
  retryButton.disabled = true;
  const subjectUrl = subjectSelect.value || DEFAULT_SUBJECT_URL;
  selectedSubjectName = subjectSelect.selectedOptions[0]?.textContent || selectedSubjectName;
  setStatus(`Сканирую вопросы и загружаю ответы: ${selectedSubjectName}…`);
  try {
    const frameInfo = await getLoadedIframeFrame();
    const questions = await scanLoadedIframe(frameInfo);
    if (!questions.length) {
      if (currentRun !== scanSequence) return;
      renderResults([]);
      setStatus('В DOM iframe не найдены блоки problem-header.', true);
      retryButton.hidden = false;
      retryButton.disabled = false;
      return;
    }
    const answerRows = await loadAnswerTable(subjectUrl);
    const results = matchQuestionsWithAnswers(questions, answerRows);
    if (currentRun !== scanSequence) return;
    renderResults(results);
    const foundCount = results.filter((result) => result.answers.length).length;
    const answerCount = results.reduce((total, result) => total + result.answers.length, 0);
    setStatus(`Предмет: ${selectedSubjectName}. Найдены ответы для ${foundCount} из ${results.length} вопросов (${answerCount} вариантов).`);
  } catch (error) {
    if (currentRun !== scanSequence) return;
    renderResults([]);
    setStatus(`Не удалось загрузить вопросы или ответы: ${error.message}`, true);
    retryButton.hidden = false;
    retryButton.disabled = false;
  }
}

async function startNextLoop() {
  if (nextLoopActive || accountBlocked) return;
  if (!await hasAutoPagerEntitlement()) return;
  nextLoopActive = true;
  const runToken = ++nextLoopToken;
  startNextButton.hidden = true;
  stopNextButton.hidden = false;
  let clickCount = 0;

  try {
    const startingTab = await getCurrentTab();
    if (!nextLoopActive || runToken !== nextLoopToken) return;
    setStatus(`Автоматическое решение запущено. Интервал — ${autoAdvanceDelaySeconds} сек.; тест без ответов в таблице будет пропущен.`);
    while (nextLoopActive && runToken === nextLoopToken) {
      if (Date.now() - lastEntitlementCheckAt >= 60_000 && !await hasAutoPagerEntitlement()) break;
      const currentTab = await getCurrentTab();
      if (currentTab.id !== startingTab.id) {
        throw new Error('Активная вкладка изменилась; цикл остановлен.');
      }
      const testPage = await getTestPage(startingTab.id);
      if (!nextLoopActive || runToken !== nextLoopToken) break;
      if (testPage.problems.length) {
        setStatus(`Обнаружен тест: обрабатываю ${testPage.problems.length} вопросов…`);
        const testResult = await processTestPage(testPage, runToken);
        if (testResult.stopped || !nextLoopActive || runToken !== nextLoopToken) break;
        if (!testResult.completed) {
          if (!testResult.skipped) {
            setStatus(testResult.message || 'Тест не обработан полностью; оставляю страницу открытой.', true);
            break;
          }
          setStatus(testResult.message);
          const skipResult = await clickNextInOpenEduFrame(startingTab.id);
          if (!skipResult?.clicked) {
            setStatus(`${testResult.message} Не удалось перейти дальше: ${skipResult?.message || 'кнопка «Далее» не найдена.'}`, true);
            break;
          }
          clickCount += 1;
          setStatus(`Тест пропущен; перехожу дальше (${clickCount} нажатий «Далее»).`);
          await waitForAutoAdvanceDelay();
          if (!nextLoopActive || runToken !== nextLoopToken) break;
          const tabAfterSkip = await getCurrentTab();
          if (tabAfterSkip.id !== startingTab.id) {
            throw new Error('Активная вкладка изменилась; цикл остановлен.');
          }
          continue;
        }
        setStatus(`Тест обработан: верно ${testResult.correct}, неверно ${testResult.incorrect} из ${testResult.total}.`);
      } else {
        setStatus(`В iframe не найдены тестовые вопросы. Жду ${autoAdvanceDelaySeconds} сек. (${clickCount} переходов выполнено).`);
      }

      await waitForAutoAdvanceDelay();
      if (!nextLoopActive || runToken !== nextLoopToken) break;

      const tabAfterWait = await getCurrentTab();
      if (tabAfterWait.id !== startingTab.id) {
        throw new Error('Активная вкладка изменилась; цикл остановлен.');
      }
      if (!nextLoopActive || runToken !== nextLoopToken) break;

      const testPageAfterWait = await getTestPage(startingTab.id);
      if (!nextLoopActive || runToken !== nextLoopToken) break;
      const signatureBeforeWait = testPage.frameUrl + testPage.problems.map((problem) => problem.question).join('|');
      const signatureAfterWait = testPageAfterWait.frameUrl + testPageAfterWait.problems.map((problem) => problem.question).join('|');
      if (testPageAfterWait.problems.length && signatureAfterWait !== signatureBeforeWait) {
        setStatus(`Обнаружен тест: обрабатываю ${testPageAfterWait.problems.length} вопросов…`);
        const testResult = await processTestPage(testPageAfterWait, runToken);
        if (testResult.stopped || !nextLoopActive || runToken !== nextLoopToken) break;
        if (!testResult.completed) {
          if (!testResult.skipped) {
            setStatus(testResult.message || 'Тест не обработан полностью; оставляю страницу открытой.', true);
            break;
          }
          setStatus(testResult.message);
          const skipResult = await clickNextInOpenEduFrame(startingTab.id);
          if (!skipResult?.clicked) {
            setStatus(`${testResult.message} Не удалось перейти дальше: ${skipResult?.message || 'кнопка «Далее» не найдена.'}`, true);
            break;
          }
          clickCount += 1;
          setStatus(`Тест пропущен; перехожу дальше (${clickCount} нажатий «Далее»).`);
          await waitForAutoAdvanceDelay();
          if (!nextLoopActive || runToken !== nextLoopToken) break;
          const tabAfterSkip = await getCurrentTab();
          if (tabAfterSkip.id !== startingTab.id) {
            throw new Error('Активная вкладка изменилась; цикл остановлен.');
          }
          continue;
        }
        setStatus(`Тест обработан: верно ${testResult.correct}, неверно ${testResult.incorrect} из ${testResult.total}. Жду ${autoAdvanceDelaySeconds} сек. перед продолжением…`);
        await waitForAutoAdvanceDelay();
        if (!nextLoopActive || runToken !== nextLoopToken) break;
        const tabAfterTest = await getCurrentTab();
        if (tabAfterTest.id !== startingTab.id) {
          throw new Error('Активная вкладка изменилась; цикл остановлен.');
        }
      }

      const result = await clickNextInOpenEduFrame(startingTab.id);

      if (!nextLoopActive || runToken !== nextLoopToken) break;
      if (!result?.clicked) {
        setStatus(`${result?.message || 'Кнопка «Далее» не найдена.'} Выполнено нажатий: ${clickCount}.`);
        break;
      }
      clickCount += 1;
      setStatus(`Нажато «Далее» ${clickCount} раз. Следующее нажатие через ${autoAdvanceDelaySeconds} сек.…`);
    }
  } catch (error) {
    if (runToken === nextLoopToken) {
      setStatus(`Автоматическое решение остановлено: ${error.message}`, true);
    }
  } finally {
    if (runToken === nextLoopToken) {
      nextLoopActive = false;
      startNextButton.hidden = false;
      stopNextButton.hidden = true;
    }
  }
}

function stopNextLoop() {
  if (!nextLoopActive) return;
  nextLoopActive = false;
  nextLoopToken += 1;
  startNextButton.hidden = false;
  stopNextButton.hidden = true;
  setStatus('Автоматическое решение остановлено.');
}

async function toggleAdminPreview() {
  if (!isAdminAccount) return;
  if (!adminPreviewMode && nextLoopActive) stopNextLoop();
  adminPreviewMode = !adminPreviewMode;
  await chrome.storage.local.set({
    [ADMIN_PREVIEW_STORAGE_KEY]: adminPreviewMode,
    [ADMIN_PREVIEW_OWNER_STORAGE_KEY]: String(accountEntitlements.telegramId || '')
  });
  renderAccountPanel();
  setStatus(adminPreviewMode
    ? 'Предпросмотр интерфейса обычного пользователя включён.'
    : 'Предпросмотр выключен.');
}

retryButton.addEventListener('click', () => {
  loadQuestionsAutomatically();
});
guideToggleButton.addEventListener('click', () => setFirstUseGuideVisible(true));
guideDismissButton.addEventListener('click', dismissFirstUseGuide);
telegramLoginButton.addEventListener('click', startTelegramLogin);
telegramCheckButton.addEventListener('click', checkTelegramLogin);
accountRefreshButton.addEventListener('click', refreshAccountStatus);
paidCheckoutButton.addEventListener('click', startPaidCheckout);
accountLogoutButton.addEventListener('click', logoutAccount);
adminPreviewToggleButton.addEventListener('click', toggleAdminPreview);
subjectSelect.addEventListener('change', () => {
  loadQuestionsAutomatically();
});
autoAdvanceDelaySelect.addEventListener('change', async () => {
  const selectedValue = Number(autoAdvanceDelaySelect.value);
  if (!Number.isInteger(selectedValue) || selectedValue < 5 || selectedValue > 20) return;
  autoAdvanceDelaySeconds = selectedValue;
  try {
    await chrome.storage.local.set({ [AUTO_ADVANCE_DELAY_STORAGE_KEY]: selectedValue });
    setStatus(`Интервал автоматического решения сохранён: ${selectedValue} сек.`);
  } catch (error) {
    setStatus(`Не удалось сохранить интервал: ${error.message}`, true);
  }
});
startNextButton.addEventListener('click', startNextLoop);
stopNextButton.addEventListener('click', stopNextLoop);

async function initialize() {
  await loadAutoAdvanceDelay();
  await loadFirstUseGuide();
  await Promise.all([loadPaymentConfig(), loadExtensionUpdateNotice()]);
  await loadSubjectCatalog();
  await loadAccountState();
  if (!accountBlocked) await loadQuestionsAutomatically();
}

initialize();
chrome.tabs.onActivated.addListener(() => {
  loadQuestionsAutomatically();
});
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (tab.active && changeInfo.status === 'complete') {
    loadQuestionsAutomatically();
  }
});
