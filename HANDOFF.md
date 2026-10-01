# Handoff для следующего Manus-агента

Проект `AntiOpenEduBot` находится в корне этого каталога. Перед работой прочитайте [AGENTS.md](AGENTS.md): там актуальные требования, архитектура расширения и Worker, платежи, admin ID, секреты, D1 migrations и правила production-деплоя.

## Текущее состояние

- Chromium MV3 Side Panel extension, версия `1.9.6` в `manifest.json`; последняя проверка безопасности — `docs/SECURITY_AUDIT_2026-10-01.md`.
- Ответы бесплатно читаются из выбранной таблицы POLYVSP; список предметов загружается с `/vibpredmet/`, `/rgom/` — начальный предмет.
- Платный тариф: 99 ₽ / 30 дней, ручное продление без автосписаний. Доступны автоматическое решение тестов и автоматическое продвижение по теории.
- Авторизация через `@anti_openedu_bot`; backend — Cloudflare Worker `anti-openedu-api`, база D1 `anti-openedu-db`, платёжный провайдер — YooKassa (СБП).
- Текущий администратор — Telegram ID `7535117543`. Сверяйте D1 `admins`; `migrations/0002_subscription_admin.sql` исторически содержит старый ID `2014907832` и не должна повторно запускаться поверх актуальной базы.
- В UI admin-preview/диагностика завязаны на аккаунт и серверный admin flag. Серверные права проверяются Worker/D1, а не только расширением.
- В extension host permissions ограничены OpenEdu, POLYVSP и backend API; source changes Worker для `no-store` не были production-deployed в рамках security review.
- Оплата конфигурационно доступна при последней проверке (2026-09-30), но полную транзакцию не создавали в рамках подготовки документации.

## Базовые команды проверки

В корне `chromium-question-extractor`:

```bash
node --check popup.js
node --check background.js
node --check cloudflare-backend/src/index.js
python3 -m json.tool manifest.json >/dev/null
python3 -m json.tool cloudflare-backend/package.json >/dev/null
```

End-to-end тест требует реального OpenEdu iframe/Telegram аккаунта. Не утверждайте, что он пройден, если тест не выполнялся. Не запускайте production deploy, D1 migrations, grants/bans или checkout без основания и проверки текущей среды.

## Секреты

Не коммитьте bot token, JWT/webhook secrets, YooKassa secret key, `.env`, `.dev.vars`, приватные ключи, пользовательские CSV и логи. Значения секретов размещаются только в Cloudflare Worker Secrets. Репозиторий должен быть **private**.

См. [README.md](README.md), [cloudflare-backend/README.md](cloudflare-backend/README.md) и остальные файлы `docs/` для деталей.
