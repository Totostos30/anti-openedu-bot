const QUESTION_CLASS = 'problem-header';
const CATALOG_URL = 'https://polyvsp.ru/vibpredmet/';
const POLYVSP_ORIGIN = 'https://polyvsp.ru';
const DEFAULT_SUBJECT_URL = 'https://polyvsp.ru/rgom/';
const FRAME_WAIT_TIMEOUT = 5 * 60 * 1000;
const FRAME_POLL_INTERVAL = 400;
const statusElement = document.getElementById('status');
const guideToggleButton = document.getElementById('guide-toggle');
const firstUseGuideElement = document.getElementById('first-use-guide');
const guideDismissButton = document.getElementById('guide-dismiss');
const bugReportOpenButton = document.getElementById('bug-report-open');
const bugReportPanel = document.getElementById('bug-report-panel');
const bugReportDescription = document.getElementById('bug-report-description');
const bugReportPageUrl = document.getElementById('bug-report-page-url');
const bugReportPage = document.getElementById('bug-report-page');
const bugReportConsent = document.getElementById('bug-report-consent');
const bugReportSubmit = document.getElementById('bug-report-submit');
const bugReportCancel = document.getElementById('bug-report-cancel');
const bugReportStatus = document.getElementById('bug-report-status');
const resultsElement = document.getElementById('results');
const emptyElement = document.getElementById('empty');
const retryButton = document.getElementById('retry');
const termsGateElement = document.getElementById('terms-gate');
const termsConsentCheckbox = document.getElementById('terms-consent');
const privacyConsentCheckbox = document.getElementById('privacy-consent');
const termsAcceptButton = document.getElementById('terms-accept');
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
const TERMS_ACCEPTANCE_STORAGE_KEY = 'antiOpenEduTermsAcceptance';
const TERMS_VERSION = '1.0-2026-10-02';
const DEFAULT_AUTO_ADVANCE_DELAY_SECONDS = 10;
const TEST_RESULT_WAIT_TIMEOUT = 5 * 60 * 1000;
const SKIP_DEBUG_DELAY_SECONDS = 5;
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
let termsAccepted = false;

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

function setTermsGateVisible(visible) {
  termsGateElement.hidden = !visible;
  if (visible) {
    termsConsentCheckbox.checked = false;
    privacyConsentCheckbox.checked = false;
    termsAcceptButton.disabled = true;
    window.setTimeout(() => termsConsentCheckbox.focus(), 0);
  }
}

function updateTermsAcceptButton() {
  termsAcceptButton.disabled = !termsConsentCheckbox.checked || !privacyConsentCheckbox.checked;
}

async function loadTermsAcceptance() {
  try {
    const stored = await chrome.storage.local.get(TERMS_ACCEPTANCE_STORAGE_KEY);
    const acceptance = stored[TERMS_ACCEPTANCE_STORAGE_KEY];
    termsAccepted = acceptance?.termsVersion === TERMS_VERSION
      && acceptance?.termsAccepted === true
      && acceptance?.privacyConsent === true;
  } catch {
    // Fail closed: without a readable acceptance record the application stays blocked.
    termsAccepted = false;
  }
  setTermsGateVisible(!termsAccepted);
  return termsAccepted;
}

async function acceptTerms() {
  if (!termsConsentCheckbox.checked || !privacyConsentCheckbox.checked) return;
  const acceptance = {
    termsVersion: TERMS_VERSION,
    termsAccepted: true,
    privacyConsent: true,
    acceptedAt: new Date().toISOString()
  };
  try {
    await chrome.storage.local.set({ [TERMS_ACCEPTANCE_STORAGE_KEY]: acceptance });
  } catch (error) {
    termsAccepted = false;
    setStatus(`Не удалось сохранить согласие. Работа расширения заблокирована: ${error.message}`, true);
    return;
  }
  termsAccepted = true;
  setTermsGateVisible(false);
  try {
    await initializeApplication();
  } catch (error) {
    setStatus(`Не удалось загрузить расширение после принятия соглашения: ${error.message}`, true);
  }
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

async function waitBeforeSkipDebug(reason, runToken) {
  for (let remaining = SKIP_DEBUG_DELAY_SECONDS; remaining > 0; remaining -= 1) {
    if (!nextLoopActive || runToken !== nextLoopToken) return false;
    setStatus(`Тест будет пропущен через ${remaining} сек. Причина: ${reason}`, true);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return nextLoopActive && runToken === nextLoopToken;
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

function setBugReportStatus(text, isError = false) {
  bugReportStatus.textContent = text;
  bugReportStatus.classList.toggle('error', isError);
  bugReportStatus.hidden = !text;
}

function normalizeBugReportPageUrl(value) {
  try {
    const url = new URL(String(value || '').trim());
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return '';
    return url.href;
  } catch {
    return '';
  }
}

function updateBugReportSubmitState() {
  bugReportSubmit.disabled = !termsAccepted
    || !bugReportConsent.checked
    || !bugReportDescription.value.trim()
    || !normalizeBugReportPageUrl(bugReportPageUrl.value);
}

function formatBugReportFileName(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0');
  return `bug_${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(date.getHours())}-${pad(date.getMinutes())}-${pad(date.getSeconds())}.html`;
}

async function getBugReportPageSnapshot() {
  const frame = await getLoadedIframeFrame();
  const htmlResult = await chrome.scripting.executeScript({
    target: { tabId: frame.tabId, frameIds: [frame.frameId] },
    func: () => document.documentElement?.outerHTML || ''
  });
  const iframeHtml = htmlResult[0]?.result || '';
  if (!iframeHtml) throw new Error('Не удалось получить HTML-код iframe. Откройте страницу с тестом и повторите попытку.');
  if (new TextEncoder().encode(iframeHtml).byteLength > 1_800_000) {
    throw new Error('HTML-снимок iframe слишком большой (лимит 1,8 МБ).');
  }
  return { iframeHtml };
}

async function openBugReportForm() {
  if (!termsAccepted) return;
  bugReportPanel.hidden = false;
  bugReportOpenButton.setAttribute('aria-expanded', 'true');
  setBugReportStatus('Вставьте ссылку на страницу и опишите проблему. HTML-снимок iframe будет создан при отправке.');
  bugReportPageUrl.focus();
  updateBugReportSubmitState();
}

async function submitBugReport() {
  if (!termsAccepted || !bugReportConsent.checked) return;
  const description = bugReportDescription.value.trim();
  const pageUrl = normalizeBugReportPageUrl(bugReportPageUrl.value);
  if (!description || !pageUrl) {
    setBugReportStatus('Укажите корректную ссылку страницы с протоколом http:// или https://.', true);
    updateBugReportSubmitState();
    return;
  }
  bugReportSubmit.disabled = true;
  bugReportCancel.disabled = true;
  setBugReportStatus('Формирую HTML-файл и отправляю отчёт администратору…');
  try {
    const snapshot = await getBugReportPageSnapshot();
    const result = await backendRequest('/api/v1/report-bug', {
      method: 'POST',
      body: {
        description,
        pageUrl,
        iframeHtml: snapshot.iframeHtml,
        fileName: formatBugReportFileName(),
        extensionVersion: chrome.runtime.getManifest().version
      }
    });
    setBugReportStatus(result.message || 'Отчёт отправлен администратору Telegram. Спасибо за помощь!');
    bugReportDescription.value = '';
    bugReportPageUrl.value = '';
    bugReportConsent.checked = false;
    updateBugReportSubmitState();
  } catch (error) {
    setBugReportStatus(`Не удалось отправить отчёт: ${error.message}`, true);
    updateBugReportSubmitState();
  } finally {
    bugReportCancel.disabled = false;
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
      const isPlaceholderQuestion = (text) => isGenericQuestion(text) || /^[a-zа-я]\d+$/i.test((text || '').trim());
      const isQuestionHint = (text) => {
        const value = (text || '').replace(/\s+/g, ' ').trim().toLowerCase();
        return value === 'нет ответа'
          || /^возможно\s+несколько(?:\s|$).*(?:вариант|ответ)/i.test(value)
          || /^выберите\s+(?:один|несколько)(?:\s|$).*(?:вариант|ответ)/i.test(value);
      };
      const isUsableQuestion = (text) => {
        const value = (text || '').replace(/\s+/g, ' ').trim();
        return Boolean(value) && !isPlaceholderQuestion(value) && !isQuestionHint(value);
      };
      const getChoices = (container) => {
        const inputs = Array.from(container.querySelectorAll('input[type="radio"], input[type="checkbox"]'));
        const labels = Array.from(container.querySelectorAll('label[for]'));
        const inputChoices = inputs.map((input, choiceIndex) => {
          const label = labels.find((item) => item.htmlFor === input.id) || input.closest('label');
          const text = (label?.textContent || '').trim();
          return { index: choiceIndex, text };
        }).filter((choice) => choice.text);
        const select = container.querySelector('select');
        if (!select) return inputChoices;
        return Array.from(select.options)
          .filter((option) => !option.disabled && !/dummy_default|выберите опцию/i.test(option.value || option.textContent || ''))
          .map((option, choiceIndex) => ({ index: choiceIndex, text: (option.textContent || '').trim() }))
          .filter((choice) => choice.text);
      };
      const getInlineQuestion = (problem) => {
        const inlineLabels = new Set(Array.from(problem.querySelectorAll('.inline[aria-label]'))
          .map((element) => (element.previousElementSibling?.textContent || '').replace(/\s+/g, ' ').trim())
          .filter(Boolean));
        const copy = problem.cloneNode(true);
        copy.querySelectorAll('.action, .notification, input, button, script, style, select, .inline, .wrapper-problem-response, .problem-progress')
          .forEach((element) => element.remove());
        copy.querySelectorAll('p').forEach((element) => {
          const text = element.textContent.replace(/\s+/g, ' ').trim();
          if (!text || /^\d+\s*:\s*$/.test(text) || inlineLabels.has(text)) element.remove();
        });
        return (copy.textContent || '').replace(/\s+/g, ' ').trim();
      };
      const getWrapperQuestion = (wrapper, problem, fallback) => {
        const preceding = [];
        let sibling = wrapper.previousElementSibling;
        while (sibling) {
          if (sibling.tagName === 'P') {
            const text = sibling.textContent.replace(/\s+/g, ' ').trim();
            if (text && !/^\d+\s*:\s*$/.test(text) && !/открыть рисунок|доступные ответы/i.test(text) && !isQuestionHint(text)) {
              preceding.unshift(text);
            }
          }
          sibling = sibling.previousElementSibling;
        }
        const longPrompt = preceding.find((text) => text.length >= 100);
        const localLabel = preceding.length ? preceding[preceding.length - 1] : '';
        if (longPrompt && localLabel && localLabel !== longPrompt) return `${longPrompt} ${localLabel}`;
        if (longPrompt) return longPrompt;
        return fallback;
      };
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response, .problem .inline[aria-label]'));
      if (wrappers.length) {
        return wrappers.map((wrapper, index) => {
          const problem = wrapper.closest('.problem');
          const isInline = wrapper.matches('.inline[aria-label]');
          const textInput = wrapper.querySelector('input[type="text"], textarea');
          const select = wrapper.querySelector('select');
          const inlineQuestionNumber = isInline
            ? Number((wrapper.getAttribute('aria-label') || '').match(/\d+/)?.[0])
            : NaN;
          const wrapperIndex = problem
            ? Array.from(problem.querySelectorAll('.wrapper-problem-response, .inline[aria-label]')).indexOf(wrapper)
            : 0;
          const selectIndex = isInline && problem
            ? (Number.isInteger(inlineQuestionNumber) && inlineQuestionNumber > 0
              ? inlineQuestionNumber - 1
              : Array.from(problem.querySelectorAll('.inline[aria-label] select')).indexOf(select))
            : wrapperIndex;
          const textLabel = textInput?.id
            ? wrapper.querySelector(`label[for="${CSS.escape(textInput.id)}"]`)
            : wrapper.querySelector('.problem-group-label');
          const hiddenQuestion = problem?.querySelector('input[name="problem_id"]')?.value || '';
          const context = hiddenQuestion.endsWith(':')
            ? wrapper.previousElementSibling?.textContent || ''
            : '';
          const embeddedQuestion = wrapper.querySelector('p')?.textContent || '';
          const previousQuestion = wrapper.previousElementSibling?.textContent || '';
          const fallbackQuestion = [
            embeddedQuestion,
            wrapper.querySelector('legend')?.textContent || '',
            textLabel?.textContent || '',
            previousQuestion,
            hiddenQuestion.endsWith(':') ? `${hiddenQuestion} ${context}` : hiddenQuestion
          ].map((value) => value.replace(/\s+/g, ' ').trim()).find(isUsableQuestion) || '';
          const question = isInline ? getInlineQuestion(problem) : getWrapperQuestion(wrapper, problem, fallbackQuestion);
          const choices = isInline && select
            ? Array.from(select.options)
              .filter((option) => !option.disabled && !/dummy_default|выберите опцию/i.test(option.value || option.textContent || ''))
              .map((option, choiceIndex) => ({ index: choiceIndex, text: (option.textContent || '').trim() }))
              .filter((choice) => choice.text)
            : getChoices(wrapper);
          const wrapperCount = problem
            ? (isInline ? problem.querySelectorAll('.inline[aria-label] select').length : problem.querySelectorAll('.wrapper-problem-response').length)
            : 1;
          const submitCount = problem ? problem.querySelectorAll('button.submit').length : 0;
          const status = wrapper.querySelector('.status.correct')
            ? 'correct'
            : wrapper.querySelector('.status.incorrect') ? 'incorrect' : '';
          return {
            index,
            wrapperIndex: !isInline ? Array.from(document.querySelectorAll('.problem .wrapper-problem-response')).indexOf(wrapper) : undefined,
            container: isInline ? 'inline' : 'wrapper',
            problemIndex: problem ? Array.from(document.querySelectorAll('.problem')).indexOf(problem) : index,
            question,
            type: textInput ? 'text' : select ? 'select' : (wrapper.querySelector('input')?.type || ''),
            selectIndex,
            selectNumber: isInline && Number.isInteger(inlineQuestionNumber) ? inlineQuestionNumber : undefined,
            choices,
            status,
            hasSubmit: submitCount > 0,
            submitCount,
            groupSize: wrapperCount,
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
        const question = [visibleQuestion, hiddenQuestion, headerQuestion]
          .map((text) => text.replace(/\s+/g, ' ').trim())
          .find(isUsableQuestion) || '';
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
      const isPlaceholderQuestion = (text) => isGenericQuestion(text) || /^[a-zа-я]\d+$/i.test(clean(text));
      const isQuestionHint = (text) => {
        const value = clean(text).toLowerCase();
        return value === 'нет ответа'
          || /^возможно\s+несколько(?:\s|$).*(?:вариант|ответ)/i.test(value)
          || /^выберите\s+(?:один|несколько)(?:\s|$).*(?:вариант|ответ)/i.test(value);
      };
      const isUsableQuestion = (text) => {
        const value = clean(text);
        return Boolean(value) && !isPlaceholderQuestion(value) && !isQuestionHint(value);
      };
      const getInlineQuestion = (problem) => {
        const inlineLabels = new Set(Array.from(problem.querySelectorAll('.inline[aria-label]'))
          .map((element) => clean(element.previousElementSibling?.textContent || ''))
          .filter(Boolean));
        const copy = problem.cloneNode(true);
        copy.querySelectorAll('.action, .notification, input, button, script, style, select, .inline, .wrapper-problem-response, .problem-progress')
          .forEach((element) => element.remove());
        copy.querySelectorAll('p').forEach((element) => {
          const text = clean(element.textContent);
          if (!text || /^\d+\s*:\s*$/.test(text) || inlineLabels.has(text)) element.remove();
        });
        return clean(copy.textContent);
      };
      const getWrapperQuestion = (wrapper, problem, fallback) => {
        const preceding = [];
        let sibling = wrapper.previousElementSibling;
        while (sibling) {
          if (sibling.tagName === 'P') {
            const text = clean(sibling.textContent);
            if (text && !/^\d+\s*:\s*$/.test(text) && !/открыть рисунок|доступные ответы/i.test(text) && !isQuestionHint(text)) preceding.unshift(text);
          }
          sibling = sibling.previousElementSibling;
        }
        const longPrompt = preceding.find((text) => text.length >= 100);
        const localLabel = preceding.length ? preceding[preceding.length - 1] : '';
        if (longPrompt && localLabel && localLabel !== longPrompt) return `${longPrompt} ${localLabel}`;
        if (longPrompt) return longPrompt;
        return fallback;
      };
      const questions = [];
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response, .problem .inline[aria-label]'));
      for (const wrapper of wrappers) {
        const isInline = wrapper.matches('.inline[aria-label]');
        const textInput = wrapper.querySelector('input[type="text"], textarea');
        const textLabel = textInput?.id
          ? wrapper.querySelector(`label[for="${CSS.escape(textInput.id)}"]`)
          : wrapper.querySelector('.problem-group-label');
        const hiddenQuestion = wrapper.closest('.problem')?.querySelector('input[name="problem_id"]')?.value || '';
        const embeddedQuestion = wrapper.querySelector('p')?.textContent || '';
        const previousQuestion = wrapper.previousElementSibling?.textContent || '';
        const fallbackQuestion = [
          embeddedQuestion,
          wrapper.querySelector('legend')?.textContent || '',
          textLabel?.textContent || '',
          previousQuestion,
          hiddenQuestion
        ].find(isUsableQuestion) || '';
        const question = isInline
          ? getInlineQuestion(wrapper.closest('.problem'))
          : getWrapperQuestion(wrapper, wrapper.closest('.problem'), fallbackQuestion);
        if (question && /[А-Яа-яЁё]/.test(question)) questions.push(question);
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
        const text = [visibleQuestion, hiddenQuestion, headerQuestion]
          .map(clean)
          .find(isUsableQuestion);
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

function containsNormalizedPhrase(text, phrase) {
  const haystack = ` ${text} `;
  const needle = ` ${phrase} `;
  return haystack.includes(needle);
}

function tokenOverlapScore(first, second) {
  const firstWords = new Set(first.split(' ').filter(Boolean));
  const secondWords = new Set(second.split(' ').filter(Boolean));
  if (!firstWords.size || !secondWords.size) return 0;
  const common = [...firstWords].filter((word) => secondWords.has(word)).length;
  return common / Math.max(firstWords.size, secondWords.size);
}

function levenshteinDistance(first, second) {
  if (first === second) return 0;
  if (!first.length) return second.length;
  if (!second.length) return first.length;
  let previous = Array.from({ length: second.length + 1 }, (_, index) => index);
  for (let row = 1; row <= first.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= second.length; column += 1) {
      const substitution = previous[column - 1] + (first[row - 1] === second[column - 1] ? 0 : 1);
      current[column] = Math.min(current[column - 1] + 1, previous[column] + 1, substitution);
    }
    previous = current;
  }
  return previous[second.length];
}

function fuzzyTokenSimilarity(first, second) {
  if (first === second) return 1;
  if (first.length < 4 || second.length < 4) return 0;
  const distance = levenshteinDistance(first, second);
  const allowedDistance = Math.max(1, Math.floor(Math.max(first.length, second.length) * 0.25));
  return distance <= allowedDistance
    ? 1 - distance / Math.max(first.length, second.length)
    : 0;
}

function fuzzyTokenOverlapScore(first, second) {
  const firstWords = first.split(' ').filter((word) => word.length >= 4);
  const secondWords = second.split(' ').filter((word) => word.length >= 4);
  if (!firstWords.length || !secondWords.length) return 0;
  const sourceWords = firstWords.length <= secondWords.length ? firstWords : secondWords;
  const targetWords = firstWords.length <= secondWords.length ? secondWords : firstWords;
  const scores = sourceWords.map((word) => Math.max(...targetWords.map((candidate) => fuzzyTokenSimilarity(word, candidate))));
  return scores.reduce((total, score) => total + score, 0) / scores.length;
}

function choiceMatchScore(answerKey, choiceKey) {
  if (answerKey === choiceKey) return 3;
  if (containsNormalizedPhrase(answerKey, choiceKey) || containsNormalizedPhrase(choiceKey, answerKey)) return 2;
  const overlap = tokenOverlapScore(answerKey, choiceKey);
  if (overlap >= 0.6) return 1 + overlap;
  const fuzzyOverlap = fuzzyTokenOverlapScore(answerKey, choiceKey);
  return fuzzyOverlap >= 0.75 ? 1 + fuzzyOverlap : 0;
}

function splitCheckboxAnswerByAnd(answer, choices) {
  const text = String(answer || '').trim();
  const key = normalizeText(text);
  if (!key) return [];

  // Если вся фраза является одним option, «и» — часть ответа, а не разделитель.
  if (choices.some((choice) => choice.key === key)) return [text];

  const parts = text.split(/\s+и\s+/i).map((part) => part.trim()).filter(Boolean);
  if (parts.length < 2) return [text];

  const allPartsMatchChoices = parts.every((part) => choices.some((choice) =>
    choiceMatchScore(normalizeText(part), choice.key) > 0
  ));
  return allPartsMatchChoices ? parts : [text];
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
  const html = await response.text();
  let rows;
  try {
    rows = parseAnswerTable(html);
  } catch (error) {
    const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
    const childUrls = Array.from(parsedDocument.querySelectorAll('a[href]'))
      .map((link) => ({
        text: normalizeText(link.textContent || ''),
        url: new URL(link.href, subjectUrl).href
      }))
      .filter(({ text, url }) =>
        new URL(url).origin === POLYVSP_ORIGIN &&
        /(таблиц|тест|ответ)/i.test(text) &&
        url !== subjectUrl
      )
      .map(({ url }) => url);

    let childError = error;
    for (const childUrl of [...new Set(childUrls)]) {
      try {
        const childResponse = await fetch(childUrl, { credentials: 'include' });
        if (!childResponse.ok) continue;
        rows = parseAnswerTable(await childResponse.text());
        break;
      } catch (childParseError) {
        childError = childParseError;
      }
    }
    if (!rows) throw childError;
  }
  answerRowsCache.set(subjectUrl, rows);
  return rows;
}

function getQuestionPrefix(key) {
  const words = key.split(' ').filter(Boolean);
  if (words.length < 4) return key;
  return words.slice(0, Math.max(4, Math.ceil(words.length / 2))).join(' ');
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

  const prefix = getQuestionPrefix(key);
  if (prefix !== key) {
    const prefixMatches = rows.filter((row) =>
      row.key.startsWith(prefix) || row.key.includes(prefix)
    );
    if (prefixMatches.length) {
      return [...new Set(prefixMatches.map((row) => row.answer))];
    }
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
  if (!matches.length) {
    const prefix = getQuestionPrefix(key);
    if (prefix !== key) {
      matches = rows.filter((row) => row.key.startsWith(prefix) || row.key.includes(prefix));
    }
  }
  if (!exact.length && matches.length > 1) {
    const closestLength = Math.min(...matches.map((row) => Math.abs(row.key.length - key.length)));
    matches = matches.filter((row) => Math.abs(row.key.length - key.length) === closestLength);
  }
  return matches.map((row) => row.answer).filter(Boolean);
}

function mapTestAnswersToChoices(problem, answerTexts) {
  const answerKeys = [...new Set(answerTexts.map(normalizeText).filter(Boolean))];
  if (!answerKeys.length) return null;

  if (problem.type === 'text' || problem.type === 'number') {
    const answer = answerTexts.find((value) => String(value || '').trim());
    return answer ? { text: String(answer).trim() } : null;
  }
  if (!problem.choices.length) return null;

  if (problem.type === 'select') {
    const optionIndex = Number.isInteger(problem.selectIndex) ? problem.selectIndex : 0;
    const groupSize = Number.isInteger(problem.groupSize) ? problem.groupSize : 1;
    const candidates = [];
    for (const answer of answerTexts) {
      const text = String(answer || '').trim();
      if (!text) continue;

      // Формат базы: «1: ответ 1 2: ответ 2 ...». Номера имеют приоритет
      // над любыми знаками препинания внутри самих вариантов.
      const numbered = [...text.matchAll(/(?:^|\s)(\d+)\s*[:.)-]\s*/g)];
      if (numbered.length >= 2) {
        const numberedParts = new Map();
        numbered.forEach((match, index) => {
          const start = match.index + match[0].length;
          const end = numbered[index + 1]?.index ?? text.length;
          const part = text.slice(start, end).trim();
          if (part) numberedParts.set(Number(match[1]) - 1, part);
        });
        if (numberedParts.has(optionIndex)) candidates.push(numberedParts.get(optionIndex));
        continue;
      }

      // Для групповых select допускаем запятую, точку с запятой и переносы,
      // но используем разделение только если части похожи на реальные option.
      const separators = groupSize > 1 ? /[,;\n|]/ : /[;\n|]/;
      const parts = text.split(separators).map((part) => part.trim()).filter(Boolean);
      if (parts.length > 1) {
        const matchingParts = parts.filter((part) => problem.choices.some((choice) =>
          choiceMatchScore(normalizeText(part), choice.key) > 0
        ));
        if (matchingParts.length === parts.length || parts.length >= groupSize) {
          candidates.push(parts[optionIndex] || parts[parts.length - 1]);
          continue;
        }
      }

      // Ответы без разделителей: выделяем варианты по их фактическому
      // присутствию среди option текущего задания.
      const answerKey = normalizeText(text);
      const embeddedOptions = problem.choices
        .map((choice) => ({ choice, position: answerKey.indexOf(choice.key) }))
        .filter(({ position }) => position >= 0)
        .sort((first, second) => first.position - second.position);
      candidates.push(embeddedOptions[optionIndex]?.choice.text || text);
    }
    for (const candidate of candidates) {
      const key = normalizeText(candidate);
      const matches = problem.choices
        .map((choice) => ({ choice, score: choiceMatchScore(key, choice.key) }))
        .filter(({ score }) => score > 0);
      if (matches.length) {
        matches.sort((first, second) =>
          second.score - first.score || second.choice.key.length - first.choice.key.length
        );
        return [matches[0].choice.index];
      }
    }
    return null;
  }

  if (problem.type === 'radio') {
    const votes = new Map();
    for (const answer of answerTexts) {
      const answerKey = normalizeText(answer);
      const matches = problem.choices
        .map((choice) => ({ choice, score: choiceMatchScore(answerKey, choice.key) }))
        .filter(({ score }) => score > 0);
      if (!matches.length) continue;
      matches.sort((first, second) =>
        second.score - first.score || second.choice.key.length - first.choice.key.length
      );
      const choice = matches[0].choice;
      const current = votes.get(choice.index) || { count: 0, answerLength: 0 };
      current.count += 1;
      current.answerLength = Math.max(current.answerLength, answerKey.length);
      votes.set(choice.index, current);
    }
    if (!votes.size) return null;
    const best = [...votes.entries()].sort((first, second) =>
      second[1].count - first[1].count || second[1].answerLength - first[1].answerLength
    );
    return [best[0][0]];
  }

  if (problem.type === 'checkbox') {
    const candidates = answerTexts.map((answerText) => {
      const rawAnswer = String(answerText || '').trim();
      let rawParts = rawAnswer.split(/[;\n|]/).map((part) => part.trim()).filter(Boolean);
      if (rawParts.length <= 1 && problem.choices.length > 1 && rawAnswer.includes(',')) {
        const commaParts = rawAnswer.split(',').map((part) => part.trim()).filter(Boolean);
        const matchingCommaParts = commaParts.filter((part) => problem.choices.some((choice) =>
          choiceMatchScore(normalizeText(part), choice.key) > 0
        ));
        // Запятую считаем разделителем только когда каждая часть похожа
        // на отдельный вариант. Иначе запятая остаётся частью ответа.
        if (commaParts.length > 1 && matchingCommaParts.length === commaParts.length) {
          rawParts = commaParts;
        }
      }
      if (rawParts.length === 1) {
        rawParts = splitCheckboxAnswerByAnd(rawParts[0], problem.choices);
      }
      const parts = rawParts.map(normalizeText).filter(Boolean);
      const selected = parts.flatMap((answer) => {
        const matches = problem.choices
          .map((choice) => ({ choice, score: choiceMatchScore(answer, choice.key) }))
          .filter(({ score }) => score > 0)
          .sort((first, second) =>
            second.score - first.score || second.choice.key.length - first.choice.key.length
          );
        return matches.length ? [matches[0].choice] : [];
      });
      return { answer: parts.join(' '), selected: [...new Map(selected.map((choice) => [choice.index, choice])).values()] };
    }).filter((candidate) => candidate.selected.length);
    if (!candidates.length) return null;

    // Дубликаты вопроса в базе могут содержать разные версии ответа.
    // Не объединяем несколько составных строк: это могло выбрать все checkbox.
    const largestSetSize = Math.max(...candidates.map((candidate) => candidate.selected.length));
    if (largestSetSize > 1) {
      const best = candidates.find((candidate) => candidate.selected.length === largestSetSize);
      return best.selected.map((choice) => choice.index);
    }

    // Если строки содержат по одному варианту, объединяем их как набор ответа.
    return [...new Set(candidates.flatMap((candidate) => candidate.selected.map((choice) => choice.index)))];
  }

  return null;
}

async function submitTestProblem(frameInfo, problemInfo, selectedChoiceIndexes, shouldSubmit = true) {
  const results = await chrome.scripting.executeScript({
    target: { tabId: frameInfo.tabId, frameIds: [frameInfo.frameId] },
    func: async (targetInfo, selectedIndexes, shouldSubmit) => {
      const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
      const problems = Array.from(document.querySelectorAll('.problem'));
      const problem = targetInfo.container === 'wrapper'
        ? wrappers[targetInfo.wrapperIndex ?? targetInfo.index]
        : problems[targetInfo.problemIndex ?? targetInfo.index];
      if (!problem) return { submitted: false, message: 'Блок вопроса больше не найден.' };
      const scope = problem.closest('.problem') || problem;
      if (scope.querySelector('.status.correct, .choicegroup_correct')) {
        return { alreadySubmitted: true, status: 'correct' };
      }
      if (scope.querySelector('.status.incorrect, .choicegroup_incorrect')) {
        return { alreadySubmitted: true, status: 'incorrect' };
      }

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
      } else if (targetInfo.type === 'select') {
        const inlineGroups = targetInfo.container === 'inline'
          ? Array.from(problem.querySelectorAll('.inline[aria-label]'))
          : [];
        const numberedGroup = Number.isInteger(targetInfo.selectNumber)
          ? inlineGroups.find((group) => Number((group.getAttribute('aria-label') || '').match(/\d+/)?.[0]) === targetInfo.selectNumber)
          : null;
        const inlineSelects = inlineGroups.map((group) => group.querySelector('select')).filter(Boolean);
        const select = numberedGroup?.querySelector('select')
          || inlineSelects[targetInfo.selectIndex]
          || problem.querySelector('select');
        const options = select
          ? Array.from(select.options).filter((option) => !option.disabled && !/dummy_default|выберите опцию/i.test(option.value || option.textContent || ''))
          : [];
        const selectedOption = options[selectedIndexes?.[0]];
        if (!select || !selectedOption) return { submitted: false, message: 'Не найден нужный вариант выпадающего списка.' };
        const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(select), 'value')?.set;
        if (setter) setter.call(select, selectedOption.value);
        else select.value = selectedOption.value;
        select.dispatchEvent(new Event('input', { bubbles: true }));
        select.dispatchEvent(new Event('change', { bubbles: true }));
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
  const deadline = Date.now() + TEST_RESULT_WAIT_TIMEOUT;
  while (Date.now() < deadline) {
    if (!nextLoopActive || runToken !== nextLoopToken) return { stopped: true };
    const results = await chrome.scripting.executeScript({
      target: { tabId: frameInfo.tabId, frameIds: [frameInfo.frameId] },
      func: (targetInfo) => {
        const wrappers = Array.from(document.querySelectorAll('.problem .wrapper-problem-response'));
        const problems = Array.from(document.querySelectorAll('.problem'));
        const problem = targetInfo.container === 'wrapper'
          ? wrappers[targetInfo.wrapperIndex ?? targetInfo.index]
          : problems[targetInfo.problemIndex ?? targetInfo.index];
        if (!problem) return { status: 'missing' };
        const scope = problem.closest('.problem') || problem;
        if (scope.querySelector('.status.correct')) return { status: 'correct' };
        if (scope.querySelector('.status.incorrect')) return { status: 'incorrect' };
        if (scope.querySelector('.choicegroup_correct')) return { status: 'correct' };
        if (scope.querySelector('.choicegroup_incorrect')) return { status: 'incorrect' };
        const statusText = Array.from(scope.querySelectorAll('.status, .notification-message'))
          .map((element) => (element.textContent || '').replace(/\s+/g, ' ').trim().toLowerCase())
          .join(' ');
        if (/\bверно\b|правильн(?:ый|ого|ому|ым|ые|ых) ответ/.test(statusText)) {
          return { status: 'correct' };
        }
        if (/\bневерно\b|неправильн(?:ый|ого|ому|ым|ые|ых) ответ/.test(statusText)) {
          return { status: 'incorrect' };
        }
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
  const skipped = [];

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
      skipped.push(`В таблице нет ответа на вопрос «${problem.question}»`);
      continue;
    }
    if (!selectedChoices) {
      skipped.push(`Ответ для вопроса «${problem.question}» не удалось однозначно сопоставить`);
      continue;
    }
    plans.push({ problem, selectedChoices });
  }

  const groupedPlans = plans.filter(({ problem }) =>
    (problem.container === 'wrapper' || problem.container === 'inline') && problem.submitMode === 'shared'
  );
  const groupedProblems = new Set(groupedPlans.map(({ problem }) => problem));
  const individualPlans = plans.filter(({ problem }) => !groupedProblems.has(problem));
  if (groupedPlans.length) {
    const preparedPlans = [];
    for (const plan of groupedPlans) {
      const { problem, selectedChoices } = plan;
      if (!nextLoopActive || runToken !== nextLoopToken) return { completed: false, stopped: true };
      if (Date.now() - lastEntitlementCheckAt >= 60_000 && !await hasAutoPagerEntitlement()) {
        return { completed: false, stopped: true };
      }
      const prepared = await submitTestProblem(testPage.frameInfo, problem, selectedChoices, false);
      if (!prepared.prepared) {
        skipped.push(`${prepared.message || 'Не удалось подготовить ответ'} Вопрос: «${problem.question}»`);
        continue;
      }
      preparedPlans.push(plan);
    }
    if (preparedPlans.length) {
      const first = preparedPlans[0];
      const submission = await submitTestProblem(testPage.frameInfo, first.problem, first.selectedChoices, true);
      if (!submission.submitted) {
        preparedPlans.forEach(({ problem }) => skipped.push(`${submission.message || 'Не удалось отправить групповой тест'} Вопрос: «${problem.question}»`));
      } else {
        for (const { problem } of preparedPlans) {
          const outcome = await waitForTestProblemResult(testPage.frameInfo, problem, runToken);
          if (outcome.stopped) return { completed: false, stopped: true };
          if (outcome.status === 'timeout' || outcome.status === 'missing') {
            skipped.push(`Не удалось получить результат вопроса «${problem.question}»`);
            continue;
          }
          if (outcome.status === 'correct') correct += 1;
          else if (outcome.status === 'incorrect') incorrect += 1;
        }
      }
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
      skipped.push(`${submission.message || 'Не удалось отправить ответ'} Вопрос: «${problem.question}»`);
      continue;
    }

    const outcome = await waitForTestProblemResult(testPage.frameInfo, problem, runToken);
    if (outcome.stopped) return { completed: false, stopped: true };
    if (outcome.status === 'timeout' || outcome.status === 'missing') {
      skipped.push(`Не удалось получить результат отправки вопроса «${problem.question}»`);
      continue;
    }
    if (outcome.status === 'correct') correct += 1;
    else if (outcome.status === 'incorrect') incorrect += 1;
  }

  return {
    completed: true,
    correct,
    incorrect,
    total: testPage.problems.length,
    skipped,
    message: skipped.length ? `Пропущено вопросов: ${skipped.length}. ${skipped.join('; ')}` : ''
  };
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
  if (!termsAccepted) return;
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
  if (!termsAccepted) return;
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
            if (!await waitBeforeSkipDebug(testResult.message, runToken)) break;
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
        const skippedSuffix = testResult.skipped?.length
          ? ` Пропущено вопросов: ${testResult.skipped.length}. Остальные обработаны.`
          : '';
        setStatus(`Тест обработан: верно ${testResult.correct}, неверно ${testResult.incorrect} из ${testResult.total}.${skippedSuffix}`);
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
          if (!await waitBeforeSkipDebug(testResult.message, runToken)) break;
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
        const skippedSuffix = testResult.skipped?.length
          ? ` Пропущено вопросов: ${testResult.skipped.length}. Остальные обработаны.`
          : '';
        setStatus(`Тест обработан: верно ${testResult.correct}, неверно ${testResult.incorrect} из ${testResult.total}.${skippedSuffix} Жду ${autoAdvanceDelaySeconds} сек. перед продолжением…`);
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
termsConsentCheckbox.addEventListener('change', updateTermsAcceptButton);
privacyConsentCheckbox.addEventListener('change', updateTermsAcceptButton);
termsAcceptButton.addEventListener('click', acceptTerms);
guideToggleButton.addEventListener('click', () => setFirstUseGuideVisible(true));
guideDismissButton.addEventListener('click', dismissFirstUseGuide);
bugReportOpenButton.addEventListener('click', openBugReportForm);
bugReportCancel.addEventListener('click', () => {
  bugReportPanel.hidden = true;
  bugReportOpenButton.setAttribute('aria-expanded', 'false');
  setBugReportStatus('');
});
bugReportDescription.addEventListener('input', updateBugReportSubmitState);
bugReportPageUrl.addEventListener('input', updateBugReportSubmitState);
bugReportConsent.addEventListener('change', updateBugReportSubmitState);
bugReportSubmit.addEventListener('click', submitBugReport);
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

async function initializeApplication() {
  await loadAutoAdvanceDelay();
  await loadFirstUseGuide();
  await Promise.all([loadPaymentConfig(), loadExtensionUpdateNotice()]);
  await loadSubjectCatalog();
  await loadAccountState();
  if (!accountBlocked) await loadQuestionsAutomatically();
}

async function initialize() {
  if (!await loadTermsAcceptance()) return;
  await initializeApplication();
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
