# Проверка безопасности JWT и Cloudflare D1

**Дата проверки:** 2026-10-01
**Область:** статический обзор Worker/расширения, безопасные unauthenticated HTTP-проверки production Worker и read-only агрегированная проверка состава Cloudflare account members. Изменений кода, базы, secrets или прав не вносилось.

## Краткий вывод

В просмотренном Worker **не найдено очевидной SQL-инъекции или публичного маршрута произвольного доступа к D1**. Проверены 42 места вызова D1 `prepare()`: динамической подстановки пользовательского ввода в SQL не обнаружено; сырых вызовов `DB.exec()` нет. Значения запросов передаются параметрами `bind()`.

Запрос production `GET /api/v1/entitlements` без токена вернул `401 Unauthorized`, а неизвестный маршрут — `404 not_found`. Это подтверждает, что entitlement API не выдаёт данные анонимно и не обнаружен wildcard SQL route. Однако публичный ответ Worker показал `Access-Control-Allow-Origin: *`; это не отменяет Bearer-аутентификацию, но расширяет поверхность для использования уже похищенного токена из браузерного контекста.

**Самая важная обнаруженная проблема находится на уровне Cloudflare аккаунта:** в аккаунте числится один участник с ролью **Super Administrator - All Privileges**, а поле Cloudflare API сообщает, что 2FA для этого аккаунта выключена. Включите двухфакторную аутентификацию как можно скорее.

## Результаты

| ID | Уровень | Наблюдение | Оценка и действие |
|---|---|---|---|
| SEC-01 | **Высокий** | Один участник Cloudflare имеет полную роль `Super Administrator - All Privileges`; Cloudflare сообщает `two_factor_authentication_enabled = false`. | Компрометация единственного аккаунта может открыть Worker secrets, код и D1. Включить 2FA (предпочтительно passkey/security key или authenticator), проверить recovery methods и активные сессии. Для автоматизации далее использовать отдельные API tokens с минимальными правами, а не owner credentials. |
| SEC-02 | **Средний** | JWT — stateless Bearer token со сроком **30 дней** (`ACCESS_TTL_SECONDS`). Сервер не хранит отдельную сессию и не имеет self-revoke/logout endpoint; logout в UI удаляет токен только из локального storage. | Украденный токен останется действительным до `exp`, если аккаунт не заблокировать сервером. Плановое усиление: сократить access-token TTL (например, до 15–60 минут) и добавить ротацию refresh/session token либо `token_version`/revocation list. Блокировка пользователя уже проверяется сервером и закрывает действующий токен. |
| SEC-03 | **Средний** | `POST /api/v1/auth/telegram/start` не требует учётных данных и создаёт запись `login_requests`; одновременно выполняет очистку истёкших записей. Явного rate limit в коде Worker не найдено. | Повторные запросы могут увеличивать D1 writes и расходовать ресурсы. Добавить Cloudflare rate limiting/edge rule либо другой серверный лимитер для IP/маршрута; очистку выполнять ограниченно/периодически, а не без ограничения на каждый запрос. Не доверять присланному клиентом IP. |
| SEC-04 | **Низкий, defense-in-depth** | В исходнике и live response установлено `Access-Control-Allow-Origin: *`, при этом разрешён заголовок `Authorization`. | Само по себе CORS не обходит подпись JWT и не позволяет прочитать `chrome.storage.local`, поэтому это не подтверждённый обход аутентификации. После фиксации CWS extension ID ограничить CORS точным `chrome-extension://<ID>` (и отдельным локальным dev origin при необходимости). CORS не заменяет авторизацию. |
| SEC-05 | **Требует проверки владельцем** | Worker использует `JWT_SECRET` как HMAC-SHA-256 key, но минимальная длина/энтропия в коде не проверяется. Значение Cloudflare Secret намеренно не читается и не может быть оценено по репозиторию. Live `401` вместо `503` подтверждает, что необходимые backend bindings/config доступны, но **не** качество ключа. | Если ключ не создан как случайное значение минимум из 32 случайных байт, замените его на новый случайный секрет такого размера. Не отправляйте ключ в чат/репозиторий. Замена отзовёт все выданные JWT, пользователям потребуется войти повторно. |
| SEC-06 | **Низкий, hardening** | Подпись проверяется фиксированным `HS256`; код также проверяет `typ`, `iss`, `exp`. При этом `aud` не выпускается/не проверяется, `iat` выпускается, но не валидируется. | Для нынешнего единственного API это не выглядит самостоятельным обходом. При расширении числа API/типов токенов добавить ожидаемый `aud`, проверку допустимого `iat` и, при необходимости, явное назначение токена. Это соответствует рекомендациям JWT Best Current Practices. |
| SEC-07 | **Известное ограничение продукта** | Решение тестов/переходы выполняются локально в расширении; сервер отдаёт актуальные entitlements, но не исполняет эти действия и не получает криптографическую attestation кода клиента. | Пользователь, который изменит распакованную копию расширения, может убрать локальный paywall. Chrome Web Store снижает риск подмены обычных установок, но не превращает клиентский код в доверенную среду. Это согласуется с выбранной владельцем моделью «D1-проверка для штатного клиента, локальные функции — мягкий paywall». Не выдавать это за абсолютную защиту от модификации. |

## Положительные контроли

- JWT подписывается HMAC-SHA-256; verifier требует `alg === HS256`, `typ === JWT`, ожидаемый `iss`, строковый `sub`, непросроченный integer `exp`, затем криптографически проверяет подпись. Не обнаружено принятия `alg=none` или выбора алгоритма из непроверенного токена.
- Telegram login challenge использует криптографическую случайность; poll-secret хранится в виде SHA-256 hash, challenge имеет короткий срок жизни, одноразово потребляется атомарным обновлением, blocked ID отклоняется до выдачи токена.
- По просмотренному коду Worker D1 доступна через Cloudflare binding `DB`; HTTP router не содержит SQL-параметра или generic database/query endpoint. D1 binding — доступ Worker к базе, а не публичный D1 HTTP API.
- SQL-поиск: 42 `prepare()` call sites, 0 `DB.exec()` call sites, 1 `DB.batch()`, 0 найденных SQL template interpolations рядом с `prepare()`. Это статическая проверка исходника, не динамический fuzzing.
- CORS `*` не заменяет проверку JWT: production entitlement без Authorization вернул 401. Неизвестный путь вернул 404.

## Cloudflare account/D1 access — границы проверки

Read-only агрегатный запрос к Cloudflare account API показал **1 account member**, роль `Super Administrator - All Privileges`, `2FA off`. Имена, адреса и идентификаторы участников в отчёт не переносились.

Попытка перечислить Cloudflare API-token inventory вернула `9109 Unauthorized to access requested resource`. Это означает, что текущий подключённый connector не смог прочитать этот список; **это не доказывает, что дополнительных API tokens нет**. Не проверялись Cloudflare Dashboard API tokens, все Access policies, audit logs, account recovery settings, реальные значения Worker secrets, резервные копии D1 и YooKassa credentials. Их значения намеренно не запрашивались.

## Рекомендуемый порядок работ

1. **Сразу включить 2FA** для Cloudflare Super Administrator; проверить активные сессии и способы восстановления.
2. В Cloudflare Dashboard самостоятельно проверить пользовательские и account-owned API tokens. Отключить ненужные/широкие; для CI создавать отдельный token только с нужными Worker permissions и ограничением по ресурсам.
3. Проверить длину/источник `JWT_SECRET` без публикации значения. При неизвестном/слабом ключе запланировать замену и повторный вход пользователей.
4. Добавить rate limit для login-start и проверить ограничения на создание временных записей.
5. После фиксации постоянного CWS ID заменить CORS `*` на точный список origin и сохранить нужный localhost/dev режим отдельно.
6. При необходимости реального отзыва украденных сессий уменьшить срок JWT и добавить server-side refresh/session revocation.

## Методика и источники

Проверены `cloudflare-backend/src/index.js`, `cloudflare-backend/schema.sql`, `cloudflare-backend/wrangler.jsonc`, `popup.js`, `manifest.json`; production запросы выполнялись без credentials, платежи, изменения D1 и команды бота не запускались. Это **ограниченный read-only review**, а не сертификация безопасности или полный penetration test.

- [RFC 8725 — JSON Web Token Best Current Practices](https://www.rfc-editor.org/rfc/rfc8725.html)
- [OWASP JWT Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/JSON_Web_Token_for_Java_Cheat_Sheet.html)
- [Cloudflare D1 prepared statements](https://developers.cloudflare.com/d1/worker-api/prepared-statements/)
- [Cloudflare D1 data security](https://developers.cloudflare.com/d1/reference/data-security/)
- [Cloudflare Workers authorization model](https://developers.cloudflare.com/workers/authorization/)
- [Cloudflare authorization for Worker bindings](https://developers.cloudflare.com/workers/authorization/workers/)
