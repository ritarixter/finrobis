# Finrobis Backend

Каркас API на Node.js 26 LTS, TypeScript и NestJS 12. Локальные PostgreSQL 17 и Redis 7 запускаются в Docker Compose.

## Локальный запуск

В PowerShell из каталога `backend`:

```powershell
Copy-Item .env.example .env
docker compose up -d --wait
npm.cmd ci
npm.cmd run db:migrate
npm.cmd run start:dev
```

| URL | Назначение |
|---|---|
| `http://127.0.0.1:3001/api/v1/health/live` | Процесс отвечает, проверка подключений не выполняется |
| `http://127.0.0.1:3001/api/v1/health/ready` | PostgreSQL и Redis отвечают. При недоступности зависимости возвращается 503 |
| `http://127.0.0.1:3001/api/v1/docs` | Swagger UI для просмотра и вызова API |
| `http://127.0.0.1:3001/api/v1/openapi.json` | Контракт OpenAPI в JSON |

Локальные адреса PostgreSQL и Redis — `127.0.0.1:15432` и `127.0.0.1:6380`. Проверка сборки и API с имитацией состояний зависимостей запускается через `npm.cmd test`. Остановить локальные зависимости можно командой `docker compose stop`.

## Как проверить защищённый маршрут в Swagger

1. Откройте `http://127.0.0.1:3001/api/v1/docs` и выберите `POST /api/v1/auth/{audience}/login`.
2. Нажмите **Try it out**. Выберите `customer` или `staff`, введите email, пароль и текущий TOTP-код локальной учётной записи.
3. Скопируйте `token` из ответа и вставьте в **Authorize** без префикса `Bearer`. Затем вызовите `GET /api/v1/auth/{audience}/me` с тем же `audience`.

Для запросов, которые создают или меняют обращение, укажите `Idempotency-Key`, например UUID. Swagger UI и JSON доступны в development и test. Токен Swagger хранится только до перезагрузки страницы.

## Миграции PostgreSQL

`npm.cmd run db:migrate` применяет новые SQL-миграции из `migrations/` через `node-pg-migrate`. Команда использует `DATABASE_URL` из окружения или `.env`. Повторный запуск сверяется с историей применённых миграций. Запускайте миграции перед развёртыванием приложения с ролью, которой выданы права на изменение схемы.

Первая миграция создаёт `client_identity.users`, `clients` и `memberships`. Для пользователя сохраняются имя и нормализованный email. Новый Client находится в состоянии `onboarding`. Завершение membership сохраняет историческую запись. PostgreSQL допускает только одну действующую связь для корпоративного Client, в том числе при конкурирующих запросах.

### Интеграционные тесты

Создайте отдельную локальную базу и примените миграции перед запуском тестов:

```powershell
docker compose exec -T postgres createdb -U finrobis finrobis_identity_test
$env:TEST_DATABASE_URL = 'postgresql://finrobis:finrobis_dev@127.0.0.1:15432/finrobis_identity_test'
npm.cmd run db:migrate -- --database-url-var TEST_DATABASE_URL
npm.cmd run test:identity:integration
```

Тесты проверяют изоляцию клиентских связей, конкурентное назначение и сохранение истории. Обычная команда `npm.cmd test` не требует тестовой базы.

## Auth и RBAC

Локальный API использует отдельные клиентские и служебные сессии. В обоих случаях вход требует пароль и шестизначный TOTP. Перед выдачей клиентских реквизитов внутренний сервис требует подтверждение email и телефона. Сессия отзывается при выходе, отключении или замене реквизитов. Начальные значения срока сессии — 15 минут бездействия и 8 часов максимум.

### Настройка локального ключа

Если в `.env` ещё нет `AUTH_TOTP_KEY`, сгенерируйте значение один раз. Сохраняйте ключ при перезапусках, иначе ранее зашифрованные TOTP-факторы станут недоступны.

```powershell
$authKey = node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64url'))"
Add-Content -LiteralPath .env -Value "`nAUTH_TOTP_KEY=$authKey"
Remove-Variable authKey
```

Для разработки можно настроить реквизиты существующего тестового User через `npm.cmd run auth:provision:dev` после сборки и миграции. Команда читает JSON из stdin с полями `userId`, `audience` (`customer` или `staff`), `password` и `totpSecret` (Base32, используйте отдельный случайный секрет для каждой учётной записи). Для локального первого администратора передайте `bootstrapAdmin: true` и `audience: "staff"`. Утилита использует только локальную PostgreSQL и требует `NODE_ENV=development`. Клиентские подтверждения контактов создаются как тестовые данные.

| Маршрут после `/api/v1` | Назначение |
|---|---|
| `POST /auth/{audience}/login` | Принимает `email`, `password`, `otp`, выдаёт токен сессии |
| `GET /auth/{audience}/me`, `POST /auth/{audience}/logout` | Чтение и завершение текущей сессии |
| `GET /customer/clients/{clientId}` | Чтение клиента с действующим Membership |
| `GET /backoffice/clients/{clientId}` | Чтение клиента с профильным разрешением в его области |
| `GET /backoffice/access/grants` | Реестр действующих служебных доступов для администратора. Следующая страница запрашивается с `after=<nextCursor>` |
| `GET` и `POST /backoffice/access/users/{userId}/grants` | История и назначение стандартного профиля, назначение требует причины и ссылки на решение |
| `POST /backoffice/access/grants/{grantId}/revoke` | Отзыв профиля с причиной и ссылкой на решение |

Защищённые маршруты используют заголовок `Authorization: Bearer <token>`. Служебный профиль проверяется по живым данным в PostgreSQL. Назначение администратора требует ссылки на решение Management, подтверждённое вне платформы. В этом срезе реализованы стандартные профили и права для перечисленных маршрутов. Профили согласования, полный onboarding, выпуск и восстановление production-реквизитов и подключение frontend относятся к следующим этапам.

Для отдельной тестовой базы из раздела выше запустите `npm.cmd run test:auth:integration`. По умолчанию тесты используют локальную Redis DB 13. Другой тестовый Redis задаётся через `TEST_REDIS_URL`.

## Обращения в поддержку

Клиенты создают, читают и дополняют обращения своей организации. Customer Support отвечает, добавляет внутренние заметки и переводит дело в очередь Operations, Compliance или Finance. Сотрудники видят только заявки в явно назначенной области клиента. Стандартный профиль функциональной очереди даёт доступ к направленным в неё обращениям и не расширяет полномочия сотрудника на финансовые или compliance-операции. Клиент видит публичные сообщения и статус. Внутренние заметки доступны только сотрудникам с доступом к очереди, в которой их оставили.

| Маршрут после `/api/v1` | Контракт |
|---|---|
| `GET /support/{audience}/clients/{clientId}/tickets` | Обращения клиента. Фильтр `status`, для staff также `queue`. Продолжение страницы через `after` |
| `POST /support/{audience}/clients/{clientId}/tickets` | Создание обращения. Поля `category`, `subject`, `message` и необязательный `operationId` |
| `GET /support/{audience}/clients/{clientId}/tickets/{ticketId}` | Обращение и доступная хронология. Продолжение хронологии через `after` |
| `POST /support/{audience}/clients/{clientId}/tickets/{ticketId}/{action}` | `reply` и `note` принимают `message`. `status` и `escalate` принимают `version`, `reason` и соответственно `status` или `queue`. `link-operation` принимает `operationId` |
| `GET /support/staff/queues/{queue}/tickets` | Общая очередь в пределах назначенных сотруднику клиентов, от старых обращений к новым. Фильтр `status` и пагинация через `after` |

Для записи нужен заголовок `Idempotency-Key` длиной 16–128 символов, например UUID. При повторе той же команды возвращается исходная квитанция с `ticketId` и `activityId`. Другие параметры с тем же ключом или устаревшая версия при смене статуса и эскалации дают `409`. Версия хранится в представлении staff. Ответ клиента переводит обращение из `awaiting_customer` в `awaiting_staff`. Связь можно установить при создании обращения или один раз добавить к открытому обращению. API принимает только зарегистрированную операцию того же Client. В деталях обращения клиент и сотрудник с `operation.reference.read` видят ссылку, тип и время регистрации. В staff назначение также должно относиться к этому Client. Клиентский API не выдаёт суммы, статусы расчёта или ссылки провайдера в составе этой записи.

`OperationsService.register` регистрирует стабильный идентификатор в серверных модулях и принимает текущую транзакцию PostgreSQL при необходимости. Для регистрации нет HTTP-маршрута. Финансовые модули будут регистрировать операции при создании своих доменных записей.

Для отдельной тестовой базы выполните `npm.cmd run db:migrate -- --database-url-var TEST_DATABASE_URL`, затем `npm.cmd run test:support:integration`. Тесты используют локальную Redis DB 12 либо `TEST_SUPPORT_REDIS_URL`.

## Контейнер API

Команда `docker build -t finrobis-backend:dev .` собирает образ. Контейнер слушает порт 3001. Передайте `DATABASE_URL` и `REDIS_URL` доступных из контейнера сервисов и `AUTH_TOTP_KEY` из хранилища секретов. Ограничьте доступ к API сетевой границей с TLS. По умолчанию лимит на IP использует адрес TCP-соединения. Перед развёртыванием за прокси настройте `TRUSTED_PROXY_IPS` со списком IP/CIDR доверенных прокси. Режим по умолчанию в образе — `production`.

## Проектирование Phase 1

- [Архитектура бэкенда](docs/backend-architecture-v1.md)
- [Логическая ERD](docs/erd-v1.md)
- [Ledger Design для согласования](docs/ledger-design-v1.md)
- [Сценарии для согласования с Finance](docs/ledger-finance-review.md)

Текущий API обслуживает проверки состояния, Auth, RBAC и обращения в поддержку. Проект Ledger относится к `PROP-LED-001` ТЗ v68 и подлежит согласованию перед реализацией финансового ядра.
