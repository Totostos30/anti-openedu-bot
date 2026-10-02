# AntiOpenEduBot — руководство для следующих Manus-агентов

> Этот файл — основной handoff проекта. Перед любой работой прочитайте его, затем проверьте фактические файлы, `git status`, текущий D1/Worker state и доступность коннекторов. История чатов и старые handoff-документы могут быть устаревшими.

## 1. Назначение и требования владельца

Проект состоит из Chromium Manifest V3 расширения и Cloudflare backend для OpenEdu. Расширение бесплатно показывает ответы из таблиц POLYVSP; вход через Telegram нужен для проверки тарифа и доступа к платным функциям. Платный доступ разблокирует автоматическое решение тестов и автоматическое продвижение по теоретическому материалу. Тариф — 99 ₽ на 30 дней, продление вручную, **автосписаний нет**.

Постоянные продуктовые требования:

- интерфейс пастельный и адаптивный;
- название расширения `AntiOpenEduBot`, текущая версия в `manifest.json` — 2.0.6;
- диагностика iframe и административный предпросмотр видны только админу;
- в UI единственный admin allowlist ID — `7535117543`; Worker дополнительно сверяет полномочия с D1 `admins` и отдаёт `isAdmin` в entitlements;
- аккаунт `2014907832` ранее был администратором, но права переданы; не возвращайте его в админы автоматически;
- не генерируйте ZIP/архивы, если пользователь отдельно не просит: владелец предпочитает получать только изменённые файлы/ссылки на репозиторий;
- общий security review от 2026-10-01 описан в `docs/SECURITY_AUDIT_2026-10-01.md`; проверка JWT/D1 и ограничения её scope — в `docs/SECURITY_REVIEW_JWT_D1_2026-10-01.md`.
- security review обнаружил единственного Cloudflare Super Administrator с выключенной 2FA; не считать это устранённым, пока владелец отдельно не подтвердит настройку.
- обновления Worker в исходниках сами по себе не означают, что их уже развернули.
- production deployment 2026-10-01: Worker version 20 активна на 100% трафика, migration 0008 применена. Deployed Worker checksum отличается от `cloudflare-backend/src/index.js` в Git; перед backend deployment прочитайте `docs/PRODUCTION_DEPLOYMENTS.md` и не выполняйте blind redeploy.
- проект CWS distribution/server-side entitlements описан в `docs/STORE_AND_SERVER_ENTITLEMENT_DESIGN.md`; настройка GitHub Actions — в `docs/CWS_CICD_GUIDE.md`. Это design/guide, **workflow не активирован и CWS secrets не настроены**; это не разрешение публиковать extension или менять production Worker/D1.

## 2. Карта проекта

### Расширение

- `manifest.json` — MV3, версия, permissions, иконки и side panel.
- `background.js` — открывает Side Panel по нажатию на action.
- `popup.html` / `popup.css` — исторические имена HTML/CSS боковой панели; здесь UI аккаунта, выбора предмета, тарифного доступа, результата, инструкции первого запуска и админских элементов.
- `popup.js` — основной клиент: Telegram login, entitlement и payment calls, каталог предметов, чтение iframe, matching ответов, тестовый solver, автопереход, блокировка UI и admin-preview.
- `backend-config.js` — только публичные адрес backend и username бота. **Не помещать сюда секреты.**
- `icons/` — размеры иконки 16/32/48/128 px.
- `docs/` — технические заметки и диагностика.

### Backend

- `cloudflare-backend/src/index.js` — Worker API, Telegram webhook/меню и YooKassa flow.
- `cloudflare-backend/schema.sql` — полная текущая D1 схема для чистой установки.
- `cloudflare-backend/migrations/` — исторические incremental SQL изменения; см. осторожность по 0002/0008 ниже.
- `cloudflare-backend/wrangler.jsonc` — публичные Worker vars и D1 binding (не содержит секретных значений).
- `cloudflare-backend/scripts/set-telegram-webhook.py` — интерактивная настройка Telegram webhook; секреты вводятся локально и не должны записываться в файлы/логи.
- `cloudflare-backend/README.md` — эксплуатационные инструкции backend.

## 3. Архитектура расширения

1. Chromium открывает `popup.html` как persistent Side Panel.
2. `popup.js` получает текущую вкладку и находит `iframe#unit-iframe`.
3. Через `chrome.webNavigation.getAllFrames()` ищется реальный `frameId`; извлечение выполняется внутри **уже работающего DOM iframe**, а не через обычный `fetch()` его HTML — OpenEdu динамически создаёт блоки JavaScript-кодом.
   Для `chrome.scripting.executeScript` host permissions должны включать и `https://apps.openedu.ru/*`, и origin iframe `https://courses.openedu.ru/*`; не заменяйте их на `<all_urls>`.
4. Теоретический контент/вопросы обнаруживаются по `.problem` и `.problem-header`; обработка учитывает варианты формулировки/копирования заголовка «Вопрос».
5. Каталог предметов загружается с `https://polyvsp.ru/vibpredmet/`. В список добавляются ссылки только на `polyvsp.ru`; по умолчанию используется `/rgom/` — «Россия: государственное основание и мировоззрение».
6. Страница выбранного предмета разбирается по заголовкам «ВОПРОС» / «ОТВЕТ», не по жёстко заданному ID таблицы.
7. Совпадения нормализуются, прямые/частичные совпадения предпочтительнее fuzzy; показываются уникальные варианты. Источник ответов — выбранная таблица POLYVSP. Не добавляйте сетевой поисковый API или выдуманные ответы без отдельного запроса владельца.
8. На теории автоматический режим ждёт интервал 5–20 секунд (по умолчанию 10) и нажимает `button.next-btn` («Далее»). При обнаружении тестовых задач по DOM `.problem` цикл не должен просто переходить дальше: платный solver выбирает подходящие ответы, отправляет их и продолжает движение согласно текущей логике кода.

Проверьте фактическую реализацию в `popup.js` перед изменением селекторов: детали OpenEdu могут меняться.

## 4. Аккаунты, тарифы, администрирование

- Telegram bot username: `anti_openedu_bot` (`@anti_openedu_bot`).
- Free: поиск и просмотр ответов.
- Paid: автоматическое решение материала/тестов.
- Цены и длительность задаются Worker vars и API; публичный endpoint оплаты при последней проверке вернул `{ available: true, priceRub: "99.00", periodDays: 30 }` (2026-09-30). Это подтверждает настройку checkout, но само по себе не является end-to-end тестом оплаты.
- Admin ID в клиентском UI: `7535117543`. Клиентский константный ID нужен для сокрытия/показа admin UI, но **не является серверной защитой**. Админские команды и entitlement должны проверяться таблицей `admins` в Worker/D1.
- Текущий production admin roster после передачи роли был проверен: `7535117543` — admin; старый ID `2014907832` — не admin. Повторно сверяйте таблицу перед изменением прав.
- Админские Telegram-команды: `/admin`, `/export`, `/grant <ID> <дни|forever>`, `/setplan <ID> free`, `/setplan <ID> paid <дни|forever>`, `/block <ID>`, `/unblock <ID>`, `/update` с прикреплённым CRX-файлом.
- `/grant` продлевает платный доступ; `/setplan` заменяет текущий тариф. Блокировка применяется сервером к уже существующим access tokens, платежи заблокированным аккаунтам запрещены.
- CSV включает Telegram ID, username, план, ban flag, дату регистрации и срок тарифа. Перед `/export` Worker может обновить usernames через `getChat` партиями до 40 пользователей; Telegram не гарантирует username для каждого ID.
- Admin-preview в расширении должен быть привязан к текущему Telegram ID в local storage; при смене/выходе из аккаунта старый preview очищается.

## 5. Worker, API и D1

Production Worker: `anti-openedu-api` — `https://anti-openedu-api.anti-openedu-bot.workers.dev`.

Production D1: `anti-openedu-db`, binding `DB`; database ID указан в `cloudflare-backend/wrangler.jsonc`. В D1 есть таблицы `users`, `admins`, `blocked_users`, `login_requests`, `telegram_updates`, `payment_orders`, `purchase_sessions`, `extension_update_notice`.

Последнее подтверждённое состояние Worker/D1, migration 0008 и caveat о source parity записаны в `docs/PRODUCTION_DEPLOYMENTS.md`.

Основные routes в `src/index.js`:

- `GET /health`
- `POST /api/v1/auth/telegram/start`
- `POST /api/v1/auth/telegram/status`
- `GET /api/v1/entitlements` (Bearer access token; возвращает plan/features и серверный admin flag)
- Последний CRX хранится в D1 как Telegram `file_id`; команда `/update` принимает прикреплённый CRX и сразу рассылает его пользователям.
- `GET /api/v1/payments/config`
- `POST /api/v1/payments/create`
- `POST /api/v1/payments/yookassa/webhook`
- `GET /billing/return`
- `POST /telegram/webhook`

Платёж — YooKassa СБП с redirect/checkout; подтверждённый статус сверяется у YooKassa перед применением entitlement, обработка идемпотентная. Покупка подтверждается отдельной кнопкой бота после product/confirmation этапов. Никакой автоплатёжный метод не сохраняется.

### D1 миграции и администратор

Для **чистой установки** применяйте `cloudflare-backend/schema.sql` один раз; он задаёт актуальные таблицы/колонки. Включите в свежую схему seed только текущего админа `7535117543` (если seed изменится — согласуйте с владельцем).

Историческая `migrations/0002_subscription_admin.sql` создаёт `admins` и добавляет старого администратора `2014907832`. Не запускайте её повторно на актуальном production DB: она может восстановить прежние права. Для старой базы изучите какие migration уже применены, запускайте только отсутствующие миграции; production migration 0008 уже применена. После этого сверяйте admin row с текущим ID отдельной SQL-операцией. Не применяйте `schema.sql` поверх действующей базы и не запускайте `ALTER TABLE` migrations повторно.

Доступ к D1/Worker — через текущий Cloudflare connector или авторизованный Wrangler. Всегда сверяйте именно активную среду/аккаунт перед удалёнными SQL, deploy или secret operations. Новые D1 migrations должны быть отдельными, документированными и проверенными на совместимость.

## 6. YooKassa и секреты

Секреты хранятся только в Cloudflare Worker **Secrets/Variables** или в менеджере секретов, не в Git. Имена, которые могут понадобиться:

- secrets: `TELEGRAM_BOT_TOKEN`, `JWT_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, `YOOKASSA_SECRET_KEY`;
- обычная переменная магазина: `YOOKASSA_SHOP_ID`;
- публичные vars тарифа задаются в Wrangler config.

Webhook YooKassa: `https://anti-openedu-api.anti-openedu-bot.workers.dev/api/v1/payments/yookassa/webhook`; требуемые события описаны в backend README. Для проверки readiness используйте только `GET /api/v1/payments/config`, не создавая платёж. Не отправляйте реальные checkout/платежи и не меняйте webhooks без явного запроса владельца.

Перед commit проверяйте, что в staged changes нет `.env`, `.dev.vars`, токенов, приватных ключей, credentials, экспортов пользовательских данных, логов или архивов. Не вставляйте значения секретов в документы, команды, сообщения или GitHub issues. Владелец уже передавал Telegram bot token в прежней переписке — **никогда не копировать его в репозиторий**.

## 7. Работа Manus-агентов с проектом

1. Начинайте с `git status --short --branch`, проверки текущей папки и чтения этой инструкции; не предполагайте, что старый sandbox или remote всё ещё активен.
2. Уточняйте у владельца при изменении тарифных правил, admin ownership, доступов, платёжного поведения, пользовательских данных или production schema.
3. Не публикуйте repo публично: владелец выбрал private GitHub repository.
4. Не выполнять production deploy, D1 migrations, user grants/bans или платежи только потому, что вы меняли локальный код. Для каждого внешнего изменения проверяйте авторизацию и получайте необходимое подтверждение.
5. Сохраняйте текущую архитектуру/темы и изменяйте минимальный набор файлов. Не создавайте новый архив, если пользователь просит только изменения.
6. После клиентской модификации увеличивайте `manifest.json` version. Не делайте широкую перестройку без причины.
7. Минимальная проверка перед commit: `node --check popup.js`, `node --check background.js`, `node --check cloudflare-backend/src/index.js`, `python3 -m json.tool manifest.json`, `python3 -m json.tool cloudflare-backend/package.json`. Для визуального/функционального теста OpenEdu потребуется пользовательская сессия; не утверждайте, что он выполнен без фактической проверки.
8. Для deployment: `cd cloudflare-backend && npm install && npm run deploy` только при наличии Cloudflare login и явного разрешения на production publish. `npm run db:*` выполняет remote D1 операции; заранее проверьте target DB и историю миграций.

## 8. Сборка и установка расширения

Расширение загружается распакованным: Chromium → `chrome://extensions` → Developer mode → «Load unpacked» → выбрать корень `chromium-question-extractor`. После изменения исходников нажмите «Reload» на карточке расширения и перезагрузите OpenEdu вкладку. Side panel открывается по action значку. Не обещайте поддержку расширений во всех мобильных Chromium: наличие mobile browser extension APIs зависит от конкретного браузера.

## 9. Документы

- `README.md` — обзор и установка для владельца.
- `HANDOFF.md` — короткий перенос контекста.
- `cloudflare-backend/README.md` — админ-команды, секреты, webhook, платежи, D1.
- `docs/ARCHITECTURE.md` — frontend архитектура.
- `docs/TECHNICAL_DETAILS.md` — алгоритмы парсинга/matching.
- `docs/TROUBLESHOOTING.md` — типовые ошибки.
- `docs/CHANGELOG.md` — исторические изменения.
- `docs/PRODUCTION_DEPLOYMENTS.md` — проверенное production-состояние Worker/D1 и замечание о source parity.

Если краткие документы расходятся с текущими исходниками или этим guide, сначала установите актуальное состояние по коду/D1/Worker; затем исправьте документацию в том же изменении.
