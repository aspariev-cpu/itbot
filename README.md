# Объединённый проект ITCherkessk

Первый этап интеграции Telegram и CRM: см. [INTEGRATION.md](INTEGRATION.md). Бот находится в корне, Manager — в папке `manager`. Ниже сохранена исходная документация Telegram-бота.

# IT Черкесск

Telegram-бот и Mini App с каталогом услуг, конструктором проекта и интерактивной демонстрацией Dika-Knit. Клиенты общаются с разработчиками в личном чате с ботом. Разработчики отвечают из отдельных тем закрытой группы.

## Развёртывание на Render

1. Загрузите проект в Git-репозиторий. Включите исходники, `public`, `schema.sql` и `package-lock.json`. Файл `.env` хранится локально и исключён через `.gitignore`.
2. Создайте **Web Service** на Node.js и подключите репозиторий. Укажите Build Command `npm ci`, Start Command `npm start` и Health Check Path `/health`.
3. Добавьте переменные окружения из таблицы ниже. При подключении Render Postgres из того же региона используйте его Internal Database URL. Render задаёт `PORT` автоматически.
4. В существующей закрытой супергруппе с темами добавьте бота администратором с правами управления темами. В `ADMIN_IDS` укажите личные Telegram ID разработчиков через запятую. Команда `/id` показывает личный ID и ID текущего чата.
5. Для постоянной кнопки меню в чате настройте адрес Mini App в `/setmenubutton` у BotFather. Кнопка в приветственном сообщении работает с адресом из `WEBAPP_URL`.
   
| Переменная | Значение |
| --- | --- |
| `BOT_TOKEN` | Токен бота из BotFather |
| `WEBAPP_URL` | Публичный HTTPS-адрес Web Service, например `https://example.onrender.com` |
| `GROUP_ID` | ID закрытой супергруппы с темами, вида `-100…` |
| `ADMIN_IDS` | Личные ID разработчиков через запятую |
| `DATABASE_URL` | Строка подключения PostgreSQL |
| `DB_SSL` | Необязательно. `true` включает SSL с проверкой сертификата. Параметры SSL можно задать и в строке подключения |

На Render бот регистрирует webhook при запуске. Для локальной работы по умолчанию используется long polling с тем же набором переменных. Запуск локального экземпляра с рабочим токеном переключит этого бота с webhook на long polling, поэтому для локальной работы используйте отдельного бота.

[Документация Render Web Services](https://render.com/docs/web-services) · [Подключение Render Postgres](https://render.com/docs/postgresql-creating-connecting)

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

Сгенерируйте ключ один раз и сохраните его в Render. При замене ключа потребуется подключить сохранённые аккаунты заново.

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

Для этого сервиса задайте `WEBAPP_URL=https://itbot-74lb.onrender.com`. В конфигурации Unified Login в Meta сохраните точный Redirect URL `https://itbot-74lb.onrender.com/auth/instagram/callback`. Сервер строит его из домена `WEBAPP_URL`. У конфигурации должен быть доступ к Instagram-аккаунтам и разрешение `instagram_basic` для чтения их имён.

После обновления сервиса отправьте `/admin` в личном чате с ботом с аккаунта из `ADMIN_IDS`. Откройте одноразовую ссылку в браузере и выберите **Подключить Instagram**. В окне Meta выберите бизнес-портфолио и профессиональный Instagram-аккаунт. После возврата в админ-панели появятся статус подключения и имя аккаунта.

[Документация Meta по Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/get-started) · [Хранение и срок действия токенов Meta](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/authentication)
