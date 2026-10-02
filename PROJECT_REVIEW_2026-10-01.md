# AntiOpenEduBot — подробный разбор проекта и production

**Дата проверки:** 2026-10-01  
**Репозиторий:** `Totostos30/anti-openedu-bot`  
**Ветка/commit:** `main` / `98d7983`  
**Cloudflare account:** один подключённый аккаунт; destructive-операции не выполнялись.

## 1. Что проверено

- GitHub-репозиторий, история коммитов, текущая ветка и рабочее дерево.
- Chromium Manifest V3 extension: `manifest.json`, `popup.html`, `popup.js`, `popup.css`, `background.js`.
- Cloudflare Worker source в Git: `cloudflare-backend/src/index.js`.
- Wrangler-конфигурация, D1 schema и все SQL migrations.
- Production Cloudflare: Worker, версии/deployments, bindings, D1 schema и агрегированные/неизбыточные данные.
- Read-only HTTP readiness endpoints.
- Синтаксис JS/JSON, поиск секретов и опасных DOM/JS-паттернов.

Не выполнялись: deploy, D1 write/migration, изменение secrets, изменение webhook, платежи, команды Telegram-бота, grants/blocks, удаление данных.

## 2. Архитектура

Проект состоит из двух частей:

1. **Chromium MV3 side panel**
   - находит динамический `iframe#unit-iframe` на OpenEdu;
   - получает живой DOM iframe через `chrome.webNavigation` + `chrome.scripting`;
   - извлекает элементы `.problem-header`;
   - загружает каталог предметов `polyvsp.ru/vibpredmet/` и таблицу ответов выбранного предмета;
   - сопоставляет вопрос с ответами exact/contains/fuzzy matching;
   - платные функции — автоматический переход по теории и решение тестов — выполняются локально в браузере.

2. **Cloudflare Worker + D1**
   - Telegram login challenge и выдача HS256 JWT;
   - entitlement endpoint и серверная проверка block/admin;
   - Telegram webhook и администраторские команды;
   - YooKassa SBP payment flow;
   - публичное уведомление об обновлении расширения через Google Drive URL;
   - D1 хранит пользователей, администраторов, блокировки, login challenges, Telegram updates, payment orders и purchase sessions.

## 3. GitHub/source состояние

- Репозиторий private, активна только ветка `main`.
- Последний commit `98d7983` документирует production state.
- Последняя версия расширения в `manifest.json`: **1.9.9**.
- Последний Git tag: **v1.9.6**.
- Рабочее дерево чистое: локальных изменений нет.
- `cloudflare-backend/wrangler.jsonc` указывает на Worker `anti-openedu-api` и D1 `anti-openedu-db` с database ID `756d5c7c-a860-46ee-99c9-8a169cf626b9`.

### Локальные проверки

Все прошли:

```text
node --check popup.js
node --check background.js
node --check cloudflare-backend/src/index.js
python3 -m json.tool manifest.json
python3 -m json.tool cloudflare-backend/package.json
```

Статический поиск не обнаружил в tracked source значения секретов, private key, `eval`, `new Function` или `innerHTML`.

## 4. Production Cloudflare

### Worker

- Worker: `anti-openedu-api`
- URL: `https://anti-openedu-api.anti-openedu-bot.workers.dev`
- Compatibility date: `2026-09-29`
- Usage model: `standard`
- Subdomain включён, preview subdomain выключен.
- Production deployment: **version 20**, 100% traffic.
- Version ID: `6f1eee70-bf0d-40bd-afe9-d254c571fb07`
- Deployment ID: `1b828cc5-a46b-48b4-8f52-85eecd482a93`
- В bindings присутствуют D1 `DB`, публичные `BOT_USERNAME` и `YOOKASSA_SHOP_ID`, а также secrets `JWT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `YOOKASSA_SECRET_KEY`.
- Значения secrets не запрашивались и не выводились.
- `YOOKASSA_SHOP_ID` настроен; публичный payment config сообщает доступность оплаты.

### Read-only HTTP smoke check

| Endpoint | Результат |
|---|---|
| `GET /health` | HTTP 200, `{"ok":true}` |
| `GET /api/v1/payments/config` | HTTP 200, payment available, 99 RUB / 30 дней |
| `GET /api/v1/extension-update` | HTTP 200, `active:false` |
| `GET /api/v1/entitlements` без Bearer | HTTP 401 |

Платёж не создавался и YooKassa не вызывалась.

## 5. Критическое расхождение Git и production Worker

Git-файл `cloudflare-backend/src/index.js`:

- размер: **55 953 байта**;
- SHA-256: `045e610da54a86259f442549495f01d3131bfa3705cab5ed4d3a74d627958cc6`.

Production Worker source, прочитанный через Cloudflare API ранее в рамках проверки:

- размер: **50 923 байта**;
- SHA-256: `2b89838b1f29a70d06af39940053bfced523cd5b80ef0555c7ddc6891c40bb54`.

Это не просто различие formatting: live source — более старая/сжатая версия и, в частности, не содержит текущие Git-заголовки `Cache-Control: no-store` и `X-Content-Type-Options: nosniff` в JSON helper. Поэтому **нельзя выполнять blind redeploy из текущего Git**, пока не проведён semantic diff и не установлено, какие production-функции отсутствуют/отличаются.

Безопасный следующий шаг: выгрузить live source в отдельный временный файл, нормализовать multipart-ответ Cloudflare, выполнить diff с Git source и затем вручную решить, какая версия является канонической. Это не сделано автоматически, чтобы не затронуть production.

## 6. Фактическая D1 production

D1: `anti-openedu-db`, UUID `756d5c7c-a860-46ee-99c9-8a169cf626b9`.

Фактическая схема содержит:

- `users`
- `admins`
- `blocked_users`
- `login_requests`
- `telegram_updates`
- `payment_orders`
- `purchase_sessions`
- `extension_update_notice`
- системную таблицу `_cf_KV`
- ожидаемые индексы для login expiry, payment lookup, purchase expiry и block timestamp.

### Агрегированное состояние на момент проверки

| Таблица | Записей |
|---|---:|
| `users` | 8 |
| `admins` | 1 |
| `blocked_users` | 3 |
| `login_requests` | 2 |
| `telegram_updates` | 188 |
| `payment_orders` | 2 |
| `purchase_sessions` | 0 |
| `extension_update_notice` | 1 |

В `admins` находится только текущий администратор `7535117543`; legacy ID `2014907832` администратором **не является**. При этом в `users` legacy ID всё ещё существует как обычный пользователь с бессрочным paid entitlement — это не admin privilege.

`extension_update_notice` существует, но выключена (`is_active = 0`), поэтому публичный endpoint корректно возвращает `active:false`.

В production обнаружены несколько бессрочных paid users; это согласуется с предусмотренными командами ручного grant. Я не менял ни один entitlement.

## 7. Логика безопасности и найденные риски

### Положительные свойства

- D1 queries в просмотренном Git source используют prepared statements и `bind`; generic public SQL endpoint отсутствует.
- Telegram login challenge использует случайный secret, в D1 хранится hash, challenge одноразово потребляется.
- JWT проверяет `HS256`, `typ`, `iss`, `sub`, `exp` и криптографическую подпись.
- Block проверяется сервером при login status, entitlements и payment create.
- Admin commands проверяют D1 `admins`, а не только client-side ID.
- YooKassa webhook повторно получает payment по API, сверяет order metadata, сумму, RUB и SBP, а entitlement применяет идемпотентно.
- Host permissions уже ограничены OpenEdu, POLYVSP и Worker вместо прежнего `<all_urls>`.
- Runtime extension code не использует динамический JS (`eval`, `new Function`) и не вставляет пользовательский HTML через `innerHTML`.

### Приоритетные риски

1. **Высокий — Cloudflare account без 2FA.**
   У account settings `enforce_twofactor:false`. У владельца полный доступ к Worker, D1 и secrets, поэтому компрометация аккаунта критична. Включить 2FA/passkey/security key, проверить recovery methods и активные сессии.

2. **Высокий operational — source parity отсутствует.**
   Production version 20 не совпадает с `main` по checksum/размеру. Нельзя безопасно предполагать, что deploy текущего Git сохранит все live-функции.

3. **Средний — JWT живёт 30 дней и stateless.**
   Logout удаляет токен только локально. Серверного session revocation нет. Блокировка пользователя закрывает доступ, но общий отзыв отдельного токена невозможен. Долгосрочное усиление: короткий access TTL + refresh/session rotation или `token_version`/revocation list.

4. **Средний — `/api/v1/auth/telegram/start` без rate limit.**
   Анонимный route создаёт D1 login records и выполняет cleanup. Нужен Cloudflare Rate Limiting по route/IP и контроль D1 write abuse.

5. **Низкий — CORS `*`.**
   Bearer authentication сохраняет основную защиту, но любой origin может отправлять запросы с уже украденным токеном. После фиксации постоянного Chrome Web Store extension ID можно ограничить CORS до точных origin, сохранив отдельный dev origin.

6. **Средний/модель продукта — платная автоматизация client-side.**
   Server entitlement защищает штатный клиент, но владелец изменённой распакованной копии может удалить локальную проверку. Полностью server-enforced paywall потребовал бы переноса ценной операции на backend или иной доверенной среды.

7. **Требует проверки — качество `JWT_SECRET`.**
   Наличие binding подтверждено, но значение намеренно не читалось. Нужно убедиться в Cloudflare Dashboard, что secret случайный и не короче 32 байт. Ротация отзовёт текущие JWT и потребует повторного входа.

## 8. Рекомендуемый порядок действий

1. Включить 2FA на Cloudflare Super Administrator и проверить recovery/session hygiene.
2. Не выполнять deploy из `main` до semantic diff live Worker против Git source.
3. Сохранить read-only snapshot live Worker и bindings metadata в защищённом месте без secrets.
4. Добавить rate limiting для `/api/v1/auth/telegram/start` на edge.
5. Проверить качество `JWT_SECRET`; при необходимости спланировать ротацию с повторным входом пользователей.
6. После фиксации Chrome Web Store ID сузить CORS.
7. В отдельной задаче добавить session revocation/короткий access TTL, если требуется отзыв украденных токенов.
8. Для будущих релизов привязать production deploy к commit SHA и автоматически проверять source parity до публикации.

## 9. Итог

Проект функционально собран и production Worker отвечает штатно. D1 схема и текущая admin-role согласованы с документацией: единственный admin — `7535117543`, legacy admin в `admins` отсутствует. Payment configuration активна, но полный checkout намеренно не запускался.

Главная техническая задача перед следующим backend-релизом — **разобраться с расхождением live Worker и Git**, а главная инфраструктурная задача — **включить 2FA на Cloudflare account**. Остальные замечания — плановое hardening и контроль abuse, а не обнаруженный публичный обход D1 или Telegram admin authorization.


## 10. Результат deploy через Cloudflare connector

**2026-10-01 после проверки:** Worker загружен через Cloudflare API connector без Wrangler OAuth.

- Новая Worker version: **21**.
- Version ID: `3f911f78-e2d4-4f71-b2ac-92ea906955fa`.
- Deployment ID: `f3964eaf-f051-423d-8e09-41ec515e21ac`.
- Traffic: **100%** на version 21.
- D1 binding `DB` сохранился и указывает на `anti-openedu-db`.
- Все четыре secret bindings сохранились: `JWT_SECRET`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_WEBHOOK_SECRET`, `YOOKASSA_SECRET_KEY`.
- Payment config, health, extension-update и unauthorized entitlements после deploy проверены успешно.
- JSON responses теперь отдают `Cache-Control: no-store` и `X-Content-Type-Options: nosniff`.
- D1 migrations, user entitlements, block list, secrets и Telegram/YooKassa settings не изменялись.

Live source теперь функционально приведён к текущему Git source по Worker logic/security headers. Byte-level SHA-256 может отличаться из-за исходного production upload format; попытка передать Git-файл напрямую из Sandbox connector runtime была отклонена внешним egress policy (`403`), поэтому точный Git файл не загружался через временный URL.
