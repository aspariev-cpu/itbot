# Instagram Direct через Unified Login и Facebook Login

Панель загружает диалоги и историю с системным токеном `INSTAGRAM_ACCESS_TOKEN`. По умолчанию Direct использует `POST /v27.0/{IG_ID}/messages` на `graph.facebook.com`. Meta документирует для Unified Login Business Integration System User Access Token с `instagram_manage_messages` и доступом к Instagram-активу. Системный токен, вручную выпущенный в Business Settings, может иметь другой тип: успешное чтение диалогов подтверждает доступ к чтению, а право на отправку нужно проверить отдельно. [Meta Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login) · [Маршрут отправки](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/migration-guide#step-8-update-your-api-calls)

При заполнении двух переменных Page применяется Facebook Login Send API `POST /v27.0/{PAGE_ID}/messages` с её Page access token. При частичной настройке сервер сообщает отсутствующее имя. После ошибки отправки переключения на другой токен или маршрут нет. В обоих режимах получатель — Instagram-scoped ID (IGSID), ID диалога используется для чтения истории, а ID сообщения возвращает Meta при подтверждении. [Meta Send API](https://developers.facebook.com/documentation/business-messaging/messenger-platform/send-messages)

## Переменные Render

В двух локальных экспортах отсутствуют `INSTAGRAM_PAGE_ID` и `INSTAGRAM_PAGE_ACCESS_TOKEN`. Для Unified Login они не нужны. Если выбираете Facebook Login Send API, добавьте обе переменные в Environment сервиса **Manager**. В обоих режимах сохраните текущие `INSTAGRAM_ACCESS_TOKEN`, `INSTAGRAM_ACCOUNT_ID=17841449292481728`, `META_GRAPH_API_VERSION=v27.0`, `META_APP_ID`, `META_APP_SECRET` и `META_WEBHOOK_VERIFY_TOKEN`.

Экспортированный системный токен прошёл три запроса чтения Graph API v27.0. Профиль совпал с настроенным аккаунтом, `/me/assigned_instagram_accounts` вернул нужный Instagram-актив, а `/me/permissions` подтвердил `instagram_manage_messages`. Код не отправлял сообщений и не публиковал контент.

1. В Meta Business Settings проверьте, что Facebook Page связана с `@itcherkessk`. Назначьте системному пользователю ITCherkesskBOT-API доступ к этой странице с задачей обработки сообщений (`MESSAGING`). [Требования Meta к странице и сообщениям](https://developers.facebook.com/docs/graph-api/reference/page/conversations/)
2. Если системный токен имеет `pages_read_engagement`, запросите `GET /v27.0/me/accounts?fields=id,name,tasks,access_token` на `graph.facebook.com`, передав его в заголовке `Authorization: Bearer …`. Выберите строку нужной Page. Если система не возвращает страницу, проверьте назначение актива и права. Также можно получить Page token через тот же Meta App с пользовательским Facebook Login от сотрудника с задачей `MESSAGING` через `GET /v27.0/me/accounts` с разрешением `pages_show_list`. [Получение Page token системным пользователем](https://developers.facebook.com/docs/business-management-apis/system-users/guides/api-calls/) · [Meta Pages API](https://developers.facebook.com/documentation/pages-api/getting-started)
3. Проверьте связь страницы через `GET /v27.0/{PAGE_ID}?fields=instagram_business_account{id,username}` с пользовательским токеном сотрудника, имеющего доступ к Page. Ожидаемый Instagram ID — `17841449292481728`. Проверьте выданный Page token в Meta Access Token Debugger по приложению, сроку действия и разрешениям. Для Direct проверьте `instagram_basic`, `instagram_manage_messages`, `pages_messaging` и `pages_manage_metadata`; для получения токена действуют права из предыдущего пункта. [Meta Page](https://developers.facebook.com/docs/graph-api/reference/page/) · [Разрешения сообщений](https://developers.facebook.com/docs/graph-api/reference/conversation/messages/) · [Access Token Debugger](https://developers.facebook.com/tools/debug/accesstoken/)
4. Поместите `id` строки страницы в `INSTAGRAM_PAGE_ID`, а её `access_token` — в `INSTAGRAM_PAGE_ACCESS_TOKEN` в Render. Храните ответ с токеном локально и вводите секрет непосредственно в Render.

### Для вложений

В экспорте Manager также отсутствуют `STORAGE_ENDPOINT`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY`, `STORAGE_SECRET_KEY` и `STORAGE_REGION`. Первые четыре требуются для отправки файлов из панели. Возьмите HTTPS S3 endpoint и имя приватного bucket из панели провайдера хранилища. Выпустите пару ключей с правом записи и чтения объектов этого bucket и доступом для проверки bucket. Для очистки файлов требуется удаление объектов. `STORAGE_REGION` по умолчанию `auto`. Для S3, которому требуется регион, укажите регион bucket. Meta получает временную подписанную HTTPS-ссылку на файл.

В экспорте также отсутствуют необязательные настройки резервных ИИ-провайдеров. Текущий Groq уже имеет ключ в экспорте. Для Direct код поддерживает Groq, Gemini, OpenRouter и Ollama. Для передачи контекста резервной модели нужны явная настройка `AI_ALLOW_FALLBACK_DATA` и имя провайдера в `AI_FALLBACK_PROVIDERS`. OpenAI и Cloudflare в таблице относятся к другим функциям ИИ, а для текущего Direct не требуются.

| Провайдер | Переменные | Где взять |
| --- | --- | --- |
| Gemini | `GEMINI_API_KEY`, `GEMINI_MODEL` | Ключ в Google AI Studio, ID модели из списка Gemini API. |
| OpenRouter | `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` | Ключ и ID модели из панели OpenRouter. |
| OpenAI | `OPENAI_API_KEY`, `OPENAI_MODEL` | Ключ проекта и ID модели из панели OpenAI. |
| Cloudflare | `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_MODEL` | ID аккаунта, API-токен с доступом к Workers AI и ID модели из каталога Cloudflare. |
| Ollama | `OLLAMA_BASE_URL`, `OLLAMA_MODEL` | HTTPS адрес доступного Manager сервера Ollama и имя установленной модели. |

Платные запросы по текущей конфигурации запрещены. Добавление ключа само по себе не включает провайдера для автоответов. См. [шаблон окружения](.env.example).

## Обработка Webhooks

`POST /webhooks/instagram` сверяет HMAC SHA-256 исходного тела по `META_APP_SECRET`. Записи доставки и ключи отдельных событий хранятся в PostgreSQL. `GET /api/instagram/webhook-events` для администратора показывает время и количество полученных событий по каждому из 12 типов.

| События | Обработка |
| --- | --- |
| `messages` | Входящее сохраняется в CRM, проходит условия ИИ и автоматизаций. Эхо исходящего сохраняется отдельно от входящих. Удаление меняет известное сообщение. |
| `message_edit` | Обновляет известное сообщение с проверкой автора и времени события. |
| `comments`, `live_comments` | Сохраняет комментарий, создаёт уведомление и передаёт событие автоматизациям. |
| `messaging_handover`, `standby` | Фиксирует событие и останавливает ожидающую автоотправку, когда приложение теряет управление диалогом или получает standby. |
| `mentions`, `message_reactions`, `messaging_postbacks`, `messaging_referral`, `messaging_seen`, `story_insights` | Сохраняет факт и данные доставки. Специализированные действия CRM, запуск ИИ и отображение этих метаданных в переписке не реализованы. |

Порядок событий в Meta может отличаться от порядка доставки. Правка уже известного сообщения применяется по времени. Правку, пришедшую раньше самого сообщения, нужно сверять с историей Meta. [Объект Instagram Webhooks](https://developers.facebook.com/docs/graph-api/webhooks/reference/instagram)

### Диагностика доставки на Render

В журнале Render ищите `"component":"instagram_webhook"`. Каждый POST, дошедший до Express, создаёт запись `received`, а ответ — `http_result` с результатом проверки подписи, HTTP-статусом и известными типами событий. Заголовок ответа `X-Webhook-Request-Id` связывает эти записи с `worker_result` фонового обработчика. В логах нет тела запроса, подписи, секретов или идентификаторов собеседников.

- `401` с `missing`, `malformed` или `invalid` означает отказ проверки подписи. Сверьте, что callback использует App Secret этого приложения Meta. Секрет GET-проверки задаётся отдельно.
- `400`, `413` и `415` различают некорректное тело, превышение 1 МБ и неподдерживаемый тип или кодирование. POST принимается как несжатый JSON, а HMAC проверяется по исходным байтам до разбора.
- `200` с `queued` подтверждает запись пакета и задания в PostgreSQL. `worker_result` сообщает число сохранённых квитанций, дублей и self-тестов. `ignored_scope_or_type` возможен для теста Dashboard с условным ID аккаунта. Такой тест подтверждает HTTP-доставку и подпись, а счётчик рабочего аккаунта может остаться прежним.
- Если на ожидаемое время нет `received`, в журнале приложения нет подтверждения, что запрос дошёл до Express. Сверьте статус и URL доставки в Meta, а также тип объекта Instagram. Успешный GET подтверждает проверку адреса, а доставка POST проверяется отдельно.

Для контролируемой проверки используйте подписанный `messages` с `is_self: true`, идентификатором своего Instagram-аккаунта и уникальным синтетическим `mid` без текста. После обработки появится квитанция `messages`. Self-тест не создаёт диалог, клиента, уведомление или автоответ. [Форматы событий Meta](https://developers.facebook.com/documentation/instagram-platform/webhooks/examples)

## Проверка после Deploy

1. Проверьте профиль и историю в админ-панели. В разделе «Состояние системы» проверьте выбранный режим Direct. Для Unified Login проверьте тип токена, Instagram-актив и право `instagram_manage_messages` через Access Token Debugger. Наличие переменных само по себе не подтверждает права и доставку. [Разрешения Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login/permissions)
2. Проверьте Live Mode, App Review и Advanced Access для условий использования приложения, доступ подключённого приложения к сообщениям Instagram и Conversation Routing. В режиме разработки используйте тестера или пользователя с ролью приложения. [Требования Webhooks Meta](https://developers.facebook.com/docs/graph-api/webhooks/getting-started/webhooks-for-instagram/) · [Conversation Routing Meta](https://developers.facebook.com/documentation/business-messaging/instagram-messaging/changelog/)
3. С тестового Instagram-аккаунта начните разговор, проверьте появление входящего в CRM и счётчик `messages`. Затем с подтверждения владельца ответьте на этот тестовый аккаунт текстом, JPEG/PNG и MP4. Сервер ограничивает стандартный ответ 24 часами. При неопределённом результате сначала сверяйте историю Instagram: приложение блокирует повтор той же попытки и идентичного содержимого.
4. Проверьте комментарии, их ответы и Insights по реально доступным типам публикаций. Отдельно проверьте Reels, Stories и карусель на разрешённом тестовом контенте. Meta требует JPEG для фотографий в публикациях, а интерфейс Direct отдельно принимает JPEG и PNG. Для публикаций, комментариев и статистики подтвердите права `instagram_content_publish`, `instagram_manage_comments` и `instagram_manage_insights` соответственно. [Meta Content Publishing](https://developers.facebook.com/documentation/instagram-platform/content-publishing)
5. Для проверки Groq, базы знаний, передачи менеджеру и автоматизаций начните с режима черновика. Автоматический ответ включайте отдельно, с разрешения администратора.

## Код 10, подкод 2534022 при свежем входящем

Так Meta сообщает об отказе по окну ответа. Наличие сообщения в истории подтверждает, что сообщение доступно для чтения. Для диагностики доставки отдельно проверьте актив и входящие события. [Коды ошибок Meta](https://developers.facebook.com/documentation/business-messaging/messenger-platform/error-codes)

1. В Manager откройте «Состояние системы» и запишите режим Direct. Для Facebook Login и Unified Login используются разные конечные точки. Сопоставляйте собеседника по IGSID из `from.id` у входящего сообщения и сверяйте историю по ID диалога, который вернул выбранный режим. Идентификаторы диалога и сообщения могут различаться между режимами.
2. Для Unified Login проверьте `GET /v27.0/{IG_ID}/subscribed_apps` с системным токеном приложения. Если нужного приложения нет, воспользуйтесь **API setup with Unified login → Configure webhooks** и подпишите сам Instagram-аккаунт. Документированный путь через API — `POST /v27.0/{IG_ID}/subscribed_apps` с `subscribed_fields` из настроек приложения, включая `messages`. После успешной операции перепроверьте список приложений и рост счётчика `messages` в Manager после нового входящего с тестового аккаунта. [Настройка Webhooks Instagram](https://developers.facebook.com/documentation/instagram-platform/webhooks/setup)
3. Для проверки подписки Facebook Page выполните `GET /v27.0/{PAGE_ID}/subscribed_apps` с токеном этой Page. Для этого запроса нужны `pages_manage_metadata`, `pages_show_list` и подходящая задача на Page. Ответ о недостаточных правах не устанавливает состояние подписки. Поля события Instagram выбираются для объекта Instagram в App Dashboard. [Page Subscribed Apps](https://developers.facebook.com/docs/graph-api/reference/page/subscribed_apps/)
4. Запросите `is_owner` для нужного диалога через Conversations API с токеном отправки. Если Meta возвращает `false`, проверьте назначенное приложение в Conversation Routing и владельца диалога. Пустое поле не подтверждает отсутствие управления. Проверьте уровень доступа к `instagram_manage_messages` в **App Review → Permissions and Features**. Access Token Debugger показывает выданное разрешение, но не его уровень. Для подключения чужих профессиональных аккаунтов требуется Advanced Access и App Review. [Поле is_owner](https://developers.facebook.com/docs/graph-api/reference/conversation/) · [Уровни доступа Instagram](https://developers.facebook.com/documentation/instagram-platform/overview#access-levels)
5. После подтверждённого входящего вебхука повторите тест с разрешения владельца. Если отказ останется, передайте поддержке Meta время входящего и попытки, HTTP-статус, код, подкод и `fbtrace_id`. Доступность входящего сообщения в Conversations API и время в CRM не меняют решение Meta о доставке.
