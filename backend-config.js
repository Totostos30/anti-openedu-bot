// Публичная конфигурация клиента. Здесь не должно быть секретов.
// После публикации Worker укажите его URL, например:
// apiBaseUrl: 'https://anti-openedu-api.<account>.workers.dev'
globalThis.APP_CONFIG = Object.freeze({
  apiBaseUrl: 'https://anti-openedu-api.anti-openedu-bot.workers.dev',
  telegramBotUsername: 'anti_openedu_bot'
});
