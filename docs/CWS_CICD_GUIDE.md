# CI/CD: публикация AntiOpenEduBot в Chrome Web Store

**Статус:** инструкция и пример, не включённый workflow. Никакие Google/GitHub secrets не настраивались; публикация в Chrome Web Store не запускалась. Сначала выполните ручную первоначальную настройку магазина, затем подключайте workflow.

## Как будет работать релиз

```text
Pull request без secrets → review/проверки → защищённый tag extension-vX.Y.Z
→ минимальный ZIP runtime-файлов → OAuth refresh token → CWS upload
→ fetchStatus при необходимости → publish submission → проверка Chrome Web Store
```

Вызов `publish` отправляет пакет на проверку. Он **не гарантирует мгновенную публикацию**: Chrome Web Store публикует версию после успешного review; проверка может занять от нескольких дней до нескольких недель. Видимость (public/unlisted/private, если доступно для аккаунта) задаётся в Developer Dashboard, а не в этом workflow.

## 1. Однократная настройка Chrome Web Store

1. В Google аккаунте владельца включите двухэтапную проверку. Chrome Web Store требует 2-step verification для публикации/обновления расширений.
2. Откройте [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole/). Создайте item и выполните **первую загрузку вручную**. Выберите подходящую владельцу видимость; заполните Store listing и Privacy tabs, включая нужные описания разрешений и пользовательских данных. Эти вкладки должны быть заполнены перед публикацией нового item через API.
3. После создания item запишите **Publisher ID** из Publisher → Settings и **Extension ID** со страницы item. Проверьте, что он совпадает с ID, который планируется раздавать пользователям. Ранее локально упакованный CRX мог получить ID от собственного `.pem`; Web Store управляет подписью Store-релизов самостоятельно. Не загружайте приватный `.pem` ни в GitHub, ни в Chrome Web Store API. До миграции существующих установок отдельно проверьте совпадение ID и путь обновления; при несовпадении пользователям может понадобиться переустановка.
4. В [Google Cloud Console](https://console.cloud.google.com/) выберите/создайте проект, включите **Chrome Web Store API**, настройте OAuth consent screen и OAuth Client ID типа Web application. Для OAuth Playground добавьте redirect URI `https://developers.google.com/oauthplayground`.
5. Получите OAuth refresh token для scope `https://www.googleapis.com/auth/chromewebstore`: откройте [OAuth 2.0 Playground](https://developers.google.com/oauthplayground), включите **Use your own OAuth credentials**, введите Client ID/Secret, добавьте scope, авторизуйте именно аккаунт издателя и выполните обмен authorization code на tokens. Сохраните refresh token локально и сразу перенесите его в GitHub Secrets; не вставляйте его в issue, коммит или сообщение.
6. **Не оставляйте OAuth consent app в External/Testing для постоянной CI.** Google указывает, что при таком статусе refresh token для non-basic scopes истекает через 7 дней. Для надёжной автоматизации настройте подходящий production/verified consent или рассмотрите вариант Service Account из руководства CWS API. Храните аварийный способ публикации у владельца.

Полный официальный walkthrough и endpoint-ы: [Use the Chrome Web Store API](https://developer.chrome.com/docs/webstore/using-api). API обновляет существующий item; первоначальный item и данные карточки настраиваются вручную.

## 2. GitHub Actions secrets и vars

В private repo `Totostos30/anti-openedu-bot` откройте **Settings → Secrets and variables → Actions**. Предпочтительно создать Environment `cws-production`, включить required reviewer/ограничение deployment refs (если тариф GitHub это позволяет), затем добавить secrets на уровне Environment:

| Имя | Тип | Источник |
|---|---|---|
| `CWS_CLIENT_ID` | Secret | Google Cloud OAuth Client ID |
| `CWS_CLIENT_SECRET` | Secret | Google Cloud OAuth Client Secret |
| `CWS_REFRESH_TOKEN` | Secret | OAuth Playground; scope `chromewebstore` |

Добавьте как обычные Actions variables, не secrets (это идентификаторы, не credentials):

| Имя | Значение |
|---|---|
| `CWS_PUBLISHER_ID` | Publisher ID из Developer Dashboard |
| `CWS_EXTENSION_ID` | ID существующего Chrome Web Store item |

На некоторых планах GitHub Environment protections/secrets недоступны для private repository. Если Environment создать нельзя, используйте repository-level Actions secrets, но компенсируйте отсутствие approval gate защищённым tag ruleset и строгими правами, кто может создать релизный tag. Проверьте возможности текущего тарифа GitHub.

## 3. Пример неактивного workflow

Сохраните как `.github/workflows/cws-release.yml`, только когда item создан и все параметры готовы. Пример запускается **только** на `extension-v*` tag. Pull request workflow должен быть отдельным и не иметь доступа к CWS secrets.

Ниже используются полные commit SHA официальных Actions, проверенные 2026-10-01; при обновлении сверяйте SHA/релиз в upstream репозиториях. Не заменяйте pin на изменяемый branch/tag без осознанного решения.

```yaml
name: Publish Chrome Web Store update

on:
  push:
    tags:
      - 'extension-v*'

permissions:
  contents: read

concurrency:
  group: cws-publish-${{ github.ref }}
  cancel-in-progress: false

jobs:
  publish:
    if: startsWith(github.ref, 'refs/tags/extension-v')
    runs-on: ubuntu-latest
    environment: cws-production
    steps:
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # checkout v7.0.1

      - uses: actions/setup-node@820762786026740c76f36085b0efc47a31fe5020 # setup-node v7.0.0
        with:
          node-version: '22'

      - name: Validate and package extension
        shell: bash
        run: |
          set -euo pipefail
          VERSION="$(node -p "require('./manifest.json').version")"
          test "$GITHUB_REF_NAME" = "extension-v$VERSION"
          node --check popup.js
          node --check background.js
          python3 -m json.tool manifest.json >/dev/null
          rm -rf dist
          mkdir -p dist
          zip -X -r dist/anti-openedu-bot.zip \
            manifest.json background.js popup.html popup.css popup.js \
            backend-config.js icons
          unzip -t dist/anti-openedu-bot.zip
          sha256sum dist/anti-openedu-bot.zip

      - name: Upload package and request CWS publication
        env:
          CWS_CLIENT_ID: ${{ secrets.CWS_CLIENT_ID }}
          CWS_CLIENT_SECRET: ${{ secrets.CWS_CLIENT_SECRET }}
          CWS_REFRESH_TOKEN: ${{ secrets.CWS_REFRESH_TOKEN }}
          CWS_PUBLISHER_ID: ${{ vars.CWS_PUBLISHER_ID }}
          CWS_EXTENSION_ID: ${{ vars.CWS_EXTENSION_ID }}
        shell: bash
        run: |
          set -euo pipefail
          node --input-type=module <<'NODE'
          import { readFile } from 'node:fs/promises';

          const required = ['CWS_CLIENT_ID', 'CWS_CLIENT_SECRET', 'CWS_REFRESH_TOKEN', 'CWS_PUBLISHER_ID', 'CWS_EXTENSION_ID'];
          for (const name of required) if (!process.env[name]) throw new Error(`Missing ${name}`);

          const oauthResponse = await fetch('https://oauth2.googleapis.com/token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
              client_id: process.env.CWS_CLIENT_ID,
              client_secret: process.env.CWS_CLIENT_SECRET,
              refresh_token: process.env.CWS_REFRESH_TOKEN,
              grant_type: 'refresh_token'
            })
          });
          if (!oauthResponse.ok) throw new Error(`Google OAuth refresh failed: HTTP ${oauthResponse.status}`);
          const oauth = await oauthResponse.json();
          if (!oauth.access_token) throw new Error('Google OAuth response has no access token');

          const publisher = encodeURIComponent(process.env.CWS_PUBLISHER_ID);
          const item = encodeURIComponent(process.env.CWS_EXTENSION_ID);
          const apiBase = `https://chromewebstore.googleapis.com/v2/publishers/${publisher}/items/${item}`;
          const auth = { Authorization: `Bearer ${oauth.access_token}` };
          async function cws(url, options = {}) {
            const response = await fetch(url, { ...options, headers: { ...auth, ...(options.headers || {}) } });
            const text = await response.text();
            let data = {};
            try { data = text ? JSON.parse(text) : {}; } catch { /* response may be empty */ }
            if (!response.ok) throw new Error(`Chrome Web Store API failed: HTTP ${response.status}`);
            return data;
          }

          const zip = await readFile('dist/anti-openedu-bot.zip');
          const uploadUrl = `https://chromewebstore.googleapis.com/upload/v2/publishers/${publisher}/items/${item}:upload`;
          let upload = await cws(uploadUrl, { method: 'POST', headers: { 'Content-Type': 'application/zip' }, body: zip });
          let state = upload.uploadState;
          for (let attempt = 0; state === 'IN_PROGRESS' && attempt < 30; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 2000));
            const status = await cws(`${apiBase}:fetchStatus`, { method: 'GET' });
            state = status.lastAsyncUploadState;
          }
          if (state === 'IN_PROGRESS') throw new Error('CWS upload is still processing after 60 seconds');
          if (state !== 'SUCCEEDED') throw new Error(`CWS upload did not succeed (state=${state || 'missing'})`);

          await cws(`${apiBase}:publish`, { method: 'POST' });
          console.log('CWS publish request submitted. The item still must pass Chrome Web Store review.');
          NODE
```

В актуальной v2 discovery schema upload состояния: `UPLOAD_STATE_UNSPECIFIED`, `SUCCEEDED`, `IN_PROGRESS`, `FAILED`, `NOT_FOUND`; `fetchStatus` сообщает асинхронный результат в `lastAsyncUploadState`. Пример завершает workflow ошибкой для любого состояния, кроме `SUCCEEDED`. Не переносите старые имена статусов из прежних API snippets без повторной сверки.

Перед первым production запуском проверьте workflow на отдельном тестовом item/аккаунте, если он доступен: CWS API может вернуть ошибку из-за неувеличенной версии, не заполненных Store listing/Privacy tabs, изменённой visibility или OAuth consent. Workflow намеренно не печатает access/refresh tokens.

### Что попадёт в ZIP

В пакет включаются только runtime-файлы из `manifest.json`: `manifest.json`, `background.js`, `popup.html`, `popup.css`, `popup.js`, `backend-config.js` и `icons/`. В ZIP **не должны** попадать `cloudflare-backend/`, документы, `.git/`, локальные CSV/логи и `.pem`. CWS сам управляет подписью Store package; приватный ключ для CRX этому pipeline не нужен. Обновление manifest version обязательно должно быть больше загруженной версии.

## 4. Защита workflow и релизная процедура

1. Настройте GitHub ruleset/branch protection: изменения идут через review в `main`, создание `extension-v*` tags разрешено только владельцу/релизным администраторам. Нельзя полагаться только на `if: startsWith(...)` в YAML.
2. На `pull_request` запускайте только безопасные проверки без `CWS_*` secrets. Не выдавайте secrets job-ам, которые checkout-ят код из fork или запускают непроверенный PR.
3. Используйте минимальные `permissions: contents: read`, pin GitHub Actions на full commit SHA, запретите `set -x`, не echo-те переменные и не сохраняйте OAuth access token как artifact/cache.
4. Измените `manifest.json` version, откройте PR, пройдите review/проверки и слейте в `main`. Создайте tag, совпадающий с версией, например:

   ```bash
   git tag -s extension-v1.9.7 -m "AntiOpenEduBot 1.9.7"
   git push origin extension-v1.9.7
   ```

5. Просмотрите GitHub Actions summary/logs: там должны быть только результаты проверки, checksum ZIP и сообщение о принятой CWS submission, не credentials. Следите за письмами/Developer Dashboard до завершения review.

Не помещайте Cloudflare API token или YooKassa/Telegram secrets в этот workflow: публикация Chrome extension и deploy Worker — разные pipelines с отдельными минимальными credential boundaries. Если понадобится Worker CI/CD, спроектируйте его отдельно.

## Источники

- [Chrome Web Store API: OAuth, upload, fetchStatus, publish](https://developer.chrome.com/docs/webstore/using-api)
- [Chrome Web Store API v2 REST reference](https://developer.chrome.com/docs/webstore/api/reference/rest)
- [CWS v2 upload reference](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/media/upload)
- [CWS v2 fetchStatus reference](https://developer.chrome.com/docs/webstore/api/reference/rest/v2/publishers.items/fetchStatus)
- [CWS v2 discovery document](https://chromewebstore.googleapis.com/$discovery/rest?version=v2)
- [Публикация расширения в Chrome Web Store](https://developer.chrome.com/docs/webstore/publish)
- [Chrome Web Store review process](https://developer.chrome.com/docs/webstore/review-process)
- [Chrome Web Store distribution options](https://developer.chrome.com/docs/webstore/cws-dashboard-distribution)
- [Chrome Web Store Limited Use policy](https://developer.chrome.com/docs/webstore/program-policies/limited-use)
- [Google OAuth 2.0: refresh token expiration](https://developers.google.com/identity/protocols/oauth2)
- [GitHub Actions security hardening](https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions)
- [GitHub Actions secrets](https://docs.github.com/en/actions/security-guides/using-secrets-in-github-actions)
- [GitHub deployment environments](https://docs.github.com/en/actions/deployment/targeting-different-environments/using-environments-for-deployment)
