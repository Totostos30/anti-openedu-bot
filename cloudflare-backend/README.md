# Cloudflare backend для расширения OpenEdu

## Развёрнутые ресурсы

- Worker: `anti-openedu-api`
- URL: `https://anti-openedu-api.anti-openedu-bot.workers.dev`
- D1: `anti-openedu-db`
- Telegram bot: `@anti_openedu_bot`

Добавлена одноразовая оплата по СБП через YooKassa: **99 ₽ за 30 дней**, без автосписания. Покупка доступна из Telegram-бота и расширения. Бот показывает страницу продукта, отдельное подтверждение суммы и функций, затем создаёт checkout и отправляет кнопку-ссылку на СБП. Оплаченный доступ включается только после серверной перепроверки статуса платежа у YooKassa.

## Управление подписками через бота

В личном чате с `@anti_openedu_bot` администратор может установить любой из текущих типов тарифа (`free` или `paid`) либо продлить платный доступ:

```text
/grant <Telegram_ID> <число_дней>
/grant <Telegram_ID> forever
/setplan <Telegram_ID> free
/setplan <Telegram_ID> paid <число_дней|forever>
/block <Telegram_ID>
/unblock <Telegram_ID>
/update <ссылка Google Drive>
/update_off
```

Примеры:

```text
/grant 6203048218 30
/grant 5822755226 forever
/setplan 123456789 free
/setplan 123456789 paid 30
/setplan 123456789 paid forever
/block 123456789
/unblock 123456789
```

В `/grant` срок допускается от 1 до 3650 дней либо `forever` для бессрочного доступа; дни добавляются к действующему ограниченному платному тарифу, а бессрочный тариф остаётся бессрочным. Команда `/setplan` заменяет текущий тариф: `free` сразу снимает платный доступ, а `paid` требует срок от 1 до 3650 дней либо `forever`. `/block` закрывает авторизованному аккаунту доступ к расширению и оплате; блок-лист проверяется сервером также для уже выданных токенов. `/unblock` снимает блокировку. Администраторов блокировать нельзя. Команды принимает только ID из `admins` и только в личном чате; остальные пользователи получают отказ. Так как бесплатный поиск ответов работает без входа, блокировка по Telegram ID применяется к аккаунту после его привязки в расширении; без авторизации сервис не может связать браузер с Telegram ID.

`/update <URL>` публикует для всех установок расширения баннер со ссылкой на новую версию; разрешены только HTTPS-ссылки с хоста `drive.google.com`. Проверьте, что у файла на Google Drive включён доступ по ссылке. Уведомление загружается при запуске расширения; `/update_off` скрывает его. Публичный `GET /api/v1/extension-update` отдаёт только активную ссылку, а публикация/снятие доступны лишь администратору из таблицы `admins`.

Текущий администратор — Telegram ID `7535117543`. Источник истины — таблица `admins` в production D1; клиентская константа в расширении нужна только для отображения admin UI. Миграция `migrations/0002_subscription_admin.sql` — историческая и добавляет прежний ID `2014907832`; **не запускайте её повторно на актуальной базе**, иначе старый аккаунт может получить права снова. Для новых установок `schema.sql` создаёт актуальную схему и добавляет текущего администратора.

Если переносите старую базу, сначала проверьте роли; затем отдельной операцией удалите прежнюю admin-запись и добавьте новый Telegram ID. Не меняйте роли только в UI:

```sql
INSERT OR IGNORE INTO admins (telegram_id, created_at)
VALUES ('7535117543', unixepoch());
DELETE FROM admins WHERE telegram_id = '2014907832';
```

Чтобы снять права любого администратора:

```sql
DELETE FROM admins WHERE telegram_id = 'TELEGRAM_ID';
```

Администратор может назначать доступ, но не может выдавать или отзывать права администратора через Telegram. После изменения проверьте D1 `admins` и entitlement endpoint; тариф и admin role — разные поля.

## Стартовое меню и тарифы

Команда `/start` показывает ID, дату регистрации, текущий тариф, доступные функции и постоянную клавиатуру с кнопкой **«Купить подписку»**. Поток `/buy`: продуктовая карточка → отдельное подтверждение условий (**99 ₽ за 30 дней**, автопереход и автоматическое решение тестов, без автопродления) → создание платёжной ссылки СБП. Черновик оформления истекает через 15 минут. Ссылка появляется только после явного нажатия пользователем кнопки подтверждения.

Кнопка **«Админ-панель»** или команда `/admin` показывает общее число аккаунтов, число пользователей с активным платным доступом и число бесплатных/истёкших тарифов.

## Экспорт пользователей

В личном чате администратор может нажать **«Выгрузить пользователей»** или отправить `/export`. Бот пришлёт CSV с колонками `Telegram ID`, `Никнейм Telegram`, `Текущий тариф`, `Забанен`, `Дата регистрации UTC` и `Доступ до UTC`. При экспорте бот обновляет username через Telegram Bot API `getChat` для партии до 40 пользователей, у которых давно не проверялся профиль; повторяйте `/export`, пока подпись не сообщит, что все доступные аккаунты проверены. Пользователи, написавшие боту, обновляются сразу. Telegram может не вернуть username, если он отсутствует или бот не может получить данные чата; такие ячейки останутся пустыми. Выгрузка читается страницами по 500 записей и ограничена 100 000 аккаунтов на один файл.

## Секреты и Telegram webhook

Три Cloudflare Worker secrets должны быть заданы в **Workers & Pages → anti-openedu-api → Settings → Variables and Secrets**:

- `TELEGRAM_BOT_TOKEN`
- `JWT_SECRET`
- `TELEGRAM_WEBHOOK_SECRET`

Для изменения кода выполнить **Deploy** после добавления секретов/переменных.

Webhook endpoint: `https://anti-openedu-api.anti-openedu-bot.workers.dev/telegram/webhook`. Скрипт `scripts/set-telegram-webhook.py` интерактивно запросит URL, bot token и webhook secret, скрывая ввод секретных значений:

```bash
python3 scripts/set-telegram-webhook.py
```

## Миграция

Для **чистой установки** используйте `schema.sql` один раз: это полная актуальная схема с текущей admin-записью. Не применяйте incremental migrations поверх `schema.sql`.

Для **старой базы** сначала установите, какие миграции уже применены; запускайте только отсутствующие. `0002_subscription_admin.sql` создаёт legacy admin `2014907832`, поэтому после неё обязательно перенесите права на `7535117543` и проверьте результат. Не запускайте `ALTER TABLE` migrations повторно:

```bash
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0002_subscription_admin.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0003_yookassa_payments.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0004_telegram_purchase_flow.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0005_user_blocks.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0006_telegram_usernames.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0007_telegram_username_lookup.sql
npx wrangler d1 execute anti-openedu-db --remote --file=migrations/0008_extension_update_notice.sql
```

Текущий набор инкрементальных миграций заканчивается `0008_extension_update_notice.sql`. Перед каждым remote SQL вызовом сверьте Worker/D1 environment и состояние схемы; не копируйте команды вслепую из handoff. Migration 0008 уже применена в production; проверенное состояние Worker/D1 и deployment записано в [production deployment record](../docs/PRODUCTION_DEPLOYMENTS.md). Важно: текущий production Worker source имеет другой SHA-256, чем `src/index.js` в Git; перед backend deployment обязательно выясните/сверьте расхождение, не выполняйте blind redeploy.

## Ручное управление тарифом через D1

Если бот временно недоступен, в **D1 → anti-openedu-db → Console** можно выдать бессрочный тариф вручную:

```sql
UPDATE users
SET plan = 'paid', paid_until = NULL, updated_at = unixepoch()
WHERE telegram_id = 'TELEGRAM_ID';
```

Пользователь проверяет тариф командой `/account`. Поиск и просмотр ответов бесплатны; автопереход и автоматическое решение тестов требуют тарифа `paid`.

## Активация YooKassa

Для работы оплаты владелец должен подключить продавца в YooKassa и добавить в **Cloudflare → Workers & Pages → anti-openedu-api → Settings → Variables and Secrets**:

- `YOOKASSA_SHOP_ID` — обычная текстовая переменная из кабинета магазина.
- `YOOKASSA_SECRET_KEY` — Secret; не добавлять в исходники, расширение или сообщения.

Затем в кабинете YooKassa включить HTTP-уведомления для событий `payment.succeeded` и `payment.canceled` на адрес:

```text
https://anti-openedu-api.anti-openedu-bot.workers.dev/api/v1/payments/yookassa/webhook
```

Новая D1-таблица создаётся миграцией из `cloudflare-backend/`:

```bash
npm run db:migrate:payments
```

Подписка продлевается вручную новым платежом; сохранение платёжного метода и автоматические списания не запрашиваются. Проверьте отдельно порядок выдачи чеков/квитанций самозанятого в YooKassa и «Мой налог».

## API

- `GET /health` — состояние Worker.
- `POST /api/v1/auth/telegram/start` — создаёт одноразовую ссылку входа.
- `POST /api/v1/auth/telegram/status` — подтверждает привязку и выдаёт access token.
- `GET /api/v1/entitlements` — возвращает тариф и feature flags; требует `Authorization: Bearer …`.
- `GET /api/v1/payments/config` — публичный статус подключения и параметры плана.
- `POST /api/v1/payments/create` — создаёт платёж СБП для вошедшего пользователя; требует Bearer token.
- `POST /api/v1/payments/yookassa/webhook` — проверяет уведомление через YooKassa API и активирует доступ идемпотентно.
- `POST /api/v1/report-bug` — принимает описание ошибки, ссылку на страницу и HTML-снимок iframe; сразу передаёт описание и `.html`-файл администратору в Telegram.
- `GET /billing/return` — страница возврата в расширение после платёжной формы.
- `POST /telegram/webhook` — принимает сообщения Telegram и проверяет `X-Telegram-Bot-Api-Secret-Token`.
