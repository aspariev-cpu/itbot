# ITCherkessk

Telegram-бот и Mini App находятся в корне, CRM Manager — в папке `manager`. В объединённой конфигурации оба приложения работают в одном процессе. Меню и Mini App используют `/`, демонстрации — `/demo/`, а CRM открывается на `/manager/`.

| Команда | Назначение |
| --- | --- |
| `npm ci` | Установка зависимостей обоих приложений |
| `npm start` | Запуск общего HTTP-сервиса и фоновых задач |
| `npm run check` | Проверка JavaScript Telegram и общего запуска |
| `npm run check --workspace itcherkessk-manager` | Проверка JavaScript CRM |
| `npm test` | Тесты Telegram, CRM, Instagram и общего запуска |

Для переменных окружения используйте [единый шаблон](.env.example). Для тестового запуска с сетевым доступом используйте отдельные тестовые аккаунты. При запуске сервер регистрирует Webhook бота на настроенном HTTPS-адресе.

[Настройки Render, переключение и откат](UNIFIED-RENDER.md) · [Мост Telegram и CRM](INTEGRATION.md) · [Документация CRM](manager/README.md)

## Каталог и медиа

Услуги и имена медиаматериалов задаются в `public/services.json`. Чтобы добавить проморолик или презентацию, положите соответствующий MP4 или PDF в `public/media`. Кнопка материала появляется при наличии файла. Каталог запрашивает видео после нажатия на плеер. Данные конструктора хранятся в `public/project.json`. Сценарии демо, координаты активных областей и переходы описаны в `public/demo/demo.js`.

## Заявки

При запуске сервер добавляет необходимые поля и таблицы PostgreSQL. Клиент может писать разработчику сразу после открытия обращения. Кнопка «Взять в работу» сохраняет ответственного и время принятия. После закрытия сохраняется переписка. Новое сообщение в чате с ботом открывает последнюю тему повторно, а явное обращение через «Связаться с разработчиком» после закрытия создаёт новую заявку.


## Подключение Instagram через Meta Unified Login

В **Environment** сервиса Render добавьте следующие переменные. Существующие переменные бота остаются в силе.

| Переменная | Значение |
| --- | --- |
| `META_APP_ID` | ID приложения Meta в **App Settings → Basic** |
| `META_APP_SECRET` | App Secret этого же приложения Meta |
| `META_INSTAGRAM_CONFIG_ID` | `config_id` из Login URL конфигурации **API setup with Unified login** |
| `META_INSTAGRAM_TOKEN_KEY` | Постоянный случайный ключ из 32 байт в Base64 для шифрования токенов в PostgreSQL |
| `META_GRAPH_API_VERSION` | Необязательно. По умолчанию используется `v27.0` |

Для нового подключения сгенерируйте ключ один раз и сохраните его в Render. При замене ключа потребуется подключить сохранённые аккаунты заново.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Для этого сервиса задайте `WEBAPP_URL=https://itbot-74lb.onrender.com`. В конфигурации Unified Login в Meta сохраните точный Redirect URL `https://itbot-74lb.onrender.com/auth/instagram/callback`. Сервер строит его из домена `WEBAPP_URL`. У конфигурации должен быть доступ к Instagram-аккаунтам и разрешение `instagram_basic` для чтения их имён.

После обновления сервиса отправьте `/admin` в личном чате с ботом с аккаунта из `ADMIN_IDS`. Откройте одноразовую ссылку в браузере и выберите **Подключить Instagram**. В окне Meta выберите бизнес-портфолио и профессиональный Instagram-аккаунт. После возврата в админ-панели появятся статус подключения и имя аккаунта.

[Документация Meta по Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) · [Хранение и срок действия токенов Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)
