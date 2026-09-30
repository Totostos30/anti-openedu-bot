# Архитектура

## Общая схема

```text
Текущая вкладка Chromium
        |
        | document.getElementById('unit-iframe')
        v
Iframe OpenEdu
        |
        | chrome.webNavigation.getAllFrames()
        | chrome.scripting.executeScript({ frameIds: [...] })
        v
Живой DOM iframe после выполнения JavaScript
        |
        | getElementsByClassName('problem-header')
        v
Список вопросов
        |
        | fetch('https://polyvsp.ru/vibpredmet/')
        v
Выпадающий список предметов и ссылок
        |
        | выбранный URL предмета, по умолчанию /rgom/
        v
Таблица POLYVSP: вопрос -> ответ
        |
        | exact / contains / fuzzy matching
        v
Боковая панель: вопрос + все найденные ответы
```

## Компоненты

### `manifest.json`

Используется Manifest V3.

Разрешения:

- `activeTab` — доступ к текущей вкладке;
- `scripting` — выполнение кода в основном документе и iframe;
- `storage` — оставлено для диагностических файлов;
- `webNavigation` — получение списка фреймов и их `frameId`;
- `sidePanel` — постоянная боковая панель.

Host permissions:

```json
"host_permissions": ["<all_urls>"]
```

Широкое разрешение используется потому, что домен страницы курса заранее неизвестен, а iframe может быть на другом домене. В текущей реализации реально используются OpenEdu и POLYVSP.

### `background.js`

При установке и запуске включает поведение открытия боковой панели при нажатии на значок:

```javascript
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
```

### `popup.html` / `popup.css`

Название историческое: HTML-файл используется как `side_panel.default_path`. В интерфейсе есть статус, список результатов и скрытая до ошибки кнопка повторного поиска iframe.

### `popup.js`

Основной код:

1. загружает ссылки предметов из `.post-text` страницы `/vibpredmet/`;
2. выбирает `/rgom/` по умолчанию или использует выбор пользователя;
3. получает активную вкладку и ждёт `iframe#unit-iframe`;
4. через `webNavigation.getAllFrames()` ищет frame и выполняет функцию внутри него;
5. извлекает `problem-header`;
6. загружает страницу выбранного предмета и ищет таблицу по заголовкам «ВОПРОС»/«ОТВЕТ»;
7. сопоставляет вопросы и ответы и рисует список в боковой панели.

## Почему не используется обычный `fetch()` iframe для вопросов

`fetch()` возвращает серверный HTML. В OpenEdu нужные элементы могут появляться только после выполнения JavaScript. Поэтому серверный HTML мог не содержать `problem-header`, хотя в видимом iframe блок уже существовал.

Текущий вариант сканирует живой DOM через `executeScript` с конкретным `frameId`.

## Повторное сканирование

- `getIframeUrl()` ждёт появление iframe до 10 секунд.
- `findIframeFrame()` ждёт появление загруженного frame до 10 секунд.
- `chrome.tabs.onActivated` запускает сканирование при смене вкладки.
- `chrome.tabs.onUpdated` запускает сканирование после полной загрузки вкладки.
- При ошибке отображается `retry`-кнопка.
