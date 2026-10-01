# Production deployment record

Последнее подтверждённое состояние: **2026-10-01**. Этот документ фиксирует факты удалённого состояния, проверенные через Cloudflare API после публикации уведомлений об обновлении. Он не заменяет сверку production перед будущими миграциями или релизами.

## Cloudflare Worker

- Worker: `anti-openedu-api` (`https://anti-openedu-api.anti-openedu-bot.workers.dev`).
- Deployed Worker version: **20**, version ID `6f1eee70-bf0d-40bd-afe9-d254c571fb07`.
- Production deployment ID: `1b828cc5-a46b-48b4-8f52-85eecd482a93`; **100% traffic** направлено на version 20.
- Дата переключения: `2026-10-01T18:03:39Z`.
- Существующие D1, текстовые и секретные bindings сохранены. Секретные значения во время публикации не читались и не менялись.
- После deployment `GET /health` вернул HTTP 200 и `{"ok":true}`; `GET /api/v1/extension-update` вернул HTTP 200 и `{"active":false}`.

Version 20 добавила администраторские команды `/update <Google Drive URL>` и `/update_off` и публичный endpoint `GET /api/v1/extension-update`. Изменение ссылки принимается только в личном чате Telegram, проходит проверку admin-роли через D1 и ограничено HTTPS-ссылками на `drive.google.com`.

## D1

- Database: `anti-openedu-db`, binding `DB`.
- Migration `0008_extension_update_notice.sql` применена; таблица `extension_update_notice` проверена в production.
- На момент проверки таблица уведомления была пустой, поэтому endpoint корректно возвращал `active: false`.
- В таблице `admins` найден новый администратор `7535117543`; прежний ID `2014907832` администратором не найден.

**Не запускать повторно миграцию 0008 вслепую.** Для новой среды сверяйте схему и выполняйте только отсутствующие миграции; см. [backend migration guide](../cloudflare-backend/README.md).

## Source synchronization caveat

Production Worker script, прочитанный после deployment, имеет длину 50,923 байта и SHA-256 `2b89838b1f29a70d06af39940053bfced523cd5b80ef0555c7ddc6891c40bb54`. Файл `cloudflare-backend/src/index.js` в GitHub `main` на момент проверки имеет длину 55,953 байта и SHA-256 `045e610da54a86259f442549495f01d3131bfa3705cab5ed4d3a74d627958cc6`.

Обе версии содержат функцию уведомлений, но checksum не совпадает. Точная причина и полный семантический diff live Worker против Git source не установлены. Поэтому этот deployment record **не утверждает**, что production script побайтно собран из текущего Git файла; последующие backend deployments должны сначала сравнить обе версии и убедиться, что не потеряют другие production-функции.

## Безопасность и границы

- Production payment flow и настройки YooKassa не менялись.
- Ни пользовательские тарифы/блокировки, ни секреты не менялись.
- До отдельного запроса владельца не выполнять повторный production deploy или D1 migration только на основании этого документа.
