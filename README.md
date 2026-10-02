# AntiOpenEduBot

Chromium Manifest V3 расширение с боковой панелью для OpenEdu и Cloudflare backend с Telegram-аккаунтами, тарифами и платежами YooKassa через СБП.

**Текущая версия расширения:** 2.0.6. Подробный handoff и правила безопасной разработки для следующих Manus-агентов — [AGENTS.md](AGENTS.md). Общий security review — [docs/SECURITY_AUDIT_2026-10-01.md](docs/SECURITY_AUDIT_2026-10-01.md); отдельная проверка JWT/D1 — [docs/SECURITY_REVIEW_JWT_D1_2026-10-01.md](docs/SECURITY_REVIEW_JWT_D1_2026-10-01.md).

## Возможности

- Находит вопросы в динамическом `iframe#unit-iframe` курса OpenEdu, читая его живой DOM.
- Загружает список предметов с `https://polyvsp.ru/vibpredmet/`; предмет выбирается из выпадающего списка. Предмет по умолчанию — «Россия: государственное основание и мировоззрение» (`https://polyvsp.ru/rgom/`).
- Ищет ответы в таблице выбранного предмета POLYVSP; таблицы определяются по заголовкам «ВОПРОС»/«ОТВЕТ». Показывает совпавшие варианты, не делает сетевой поиск по интернету.
- На теории умеет автоматически нажимать «Далее» с интервалом 5–20 секунд (по умолчанию 10); при тестах использует отдельный solver. Автоматическое решение доступно на платном тарифе.
- Имеет Telegram-вход, отображение тарифа, пастельный адаптивный интерфейс, инструкцию первого запуска и административную диагностику/предпросмотр.
- Telegram-бот управляет тарифами и аккаунтами, формирует CSV и предоставляет ручную покупку платного доступа через СБП.
- Администратор может отправить новую версию CRX командой `/update` с прикреплённым файлом; бот сразу рассылает обновление пользователям.

## Установка расширения

1. Скачайте или клонируйте приватный репозиторий.
2. Откройте Chromium и перейдите на `chrome://extensions`.
3. Включите «Режим разработчика» и нажмите **«Загрузить распакованное расширение»**.
4. Выберите корневую папку `chromium-question-extractor`.
5. Откройте курс OpenEdu и панель расширения через значок AntiOpenEduBot.

После изменений кода нажмите **Reload/Обновить** на `chrome://extensions`, затем обновите страницу курса. Расширения на мобильных устройствах зависят от поддержки конкретным браузером; стандартный мобильный Chrome обычно не поддерживает установку сторонних расширений.

Подписанный CRX 1.9.6 размещён в [private GitHub release](https://github.com/Totostos30/anti-openedu-bot/releases/tag/v1.9.6). Пакет содержит только runtime-файлы расширения. Файл приватного ключа `.pem` намеренно не хранится в репозитории или Release; сохраните его отдельно с ограниченными правами. Локальная установка CRX может блокироваться настройками браузера/ОС; при отказе используйте распакованную папку через Developer mode. Изменение host permissions может вызвать новое подтверждение доступа к сайтам.

## Тарифы и бот

Бот: [`@anti_openedu_bot`](https://t.me/anti_openedu_bot).

- **Бесплатно:** поиск и просмотр ответов.
- **Платно:** автоматическое решение материала/тестов; 99 ₽ за 30 дней.
- **Продление вручную:** автосписаний нет.

Последняя публичная проверка `GET /api/v1/payments/config` (2026-09-30) вернула `available: true`, цену 99 ₽ и период 30 дней. Это не заменяет проверку полного платежного цикла.

Текущий admin Telegram ID — `7535117543`. Серверная роль хранится в таблице D1 `admins`; роль администратора не следует менять одной только правкой client-side константы. Команды, блокировки, CSV и правила миграций см. в [cloudflare-backend/README.md](cloudflare-backend/README.md).

## Backend и развёртывание

- Worker: `anti-openedu-api` — <https://anti-openedu-api.anti-openedu-bot.workers.dev>
- D1: `anti-openedu-db`
- Source: `cloudflare-backend/src/index.js`

Интеграция использует Telegram webhook, D1, Cloudflare Workers и YooKassa. Worker secrets задаются только через Cloudflare, не в исходниках. Перед production deploy или SQL миграцией обязательно сверьте действующую среду и применённые миграции. Подробности: [backend README](cloudflare-backend/README.md) и [AGENTS.md](AGENTS.md).

## Проверки разработки

Из корня расширения:

```bash
node --check popup.js
node --check background.js
node --check cloudflare-backend/src/index.js
python3 -m json.tool manifest.json >/dev/null
python3 -m json.tool cloudflare-backend/package.json >/dev/null
```

Отдельного автоматизированного test suite сейчас нет; эти проверки подтверждают синтаксис, но не end-to-end работу в реальном курсе/Telegram/YooKassa.

## Документация

- [AGENTS.md](AGENTS.md) — канонические инструкции для следующих Manus-агентов.
- [HANDOFF.md](HANDOFF.md) — компактный перенос контекста.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — схема расширения.
- [docs/TECHNICAL_DETAILS.md](docs/TECHNICAL_DETAILS.md) — извлечение и matching.
- [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md) — диагностика.
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — история изменений.
- [docs/PRODUCTION_DEPLOYMENTS.md](docs/PRODUCTION_DEPLOYMENTS.md) — подтверждённые сведения о production Worker/D1 и замечание о несовпадении live/source checksum.
- [docs/STORE_AND_SERVER_ENTITLEMENT_DESIGN.md](docs/STORE_AND_SERVER_ENTITLEMENT_DESIGN.md) — план Chrome Web Store и границы серверного контроля платных функций.
- [docs/CWS_CICD_GUIDE.md](docs/CWS_CICD_GUIDE.md) — настройка GitHub Actions для будущих CWS релизов; пример workflow пока не активирован.
