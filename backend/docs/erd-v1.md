# Логическая ERD бэкенда v1

Первый срез Phase 1 для обсуждения с командой и Finance. Схема охватывает владельца средств, клиентскую операцию, учёт, внешние события и сверку. Ограничения физической схемы, типы миграций и индексы определяются после согласования Ledger Design.

```mermaid
erDiagram
    CLIENT ||--o{ MEMBERSHIP : authorizes
    USER ||--o{ MEMBERSHIP : acts_through
    CLIENT ||--o{ SERVING_CONTEXT : retains
    LEGAL_ENTITY ||--o{ SERVING_CONTEXT : serves
    LEGAL_ENTITY ||--o{ LEDGER_ACCOUNT : scopes
    LEGAL_ENTITY ||--o{ EXTERNAL_ACCOUNT : holds
    CLIENT o|--o{ LEDGER_ACCOUNT : owns_entitlement
    ASSET ||--o{ ASSET_ROUTE : enables
    ASSET ||--o{ LEDGER_ACCOUNT : denominates
    SERVING_CONTEXT o|--o{ OPERATION : scopes
    ASSET_ROUTE o|--o{ OPERATION : routes
    OPERATION ||--o{ OPERATION_TRANSITION : records
    OPERATION ||--o{ APPROVAL : requires
    OPERATION ||--o{ RESERVATION : protects
    OPERATION ||--o{ JOURNAL : causes
    OPERATION ||--o{ EXTERNAL_TRANSFER : submits_or_receives
    OPERATION ||--o{ OUTBOX_MESSAGE : schedules
    OPERATION ||--o{ IDEMPOTENCY_RECORD : identifies
    EXTERNAL_TRANSFER o|--o{ INBOX_EVENT : correlates
    EXTERNAL_ACCOUNT ||--o{ EXTERNAL_TRANSFER : carries
    EXTERNAL_ACCOUNT o|--o{ LEDGER_ACCOUNT : identifies_holdings
    LEDGER_ACCOUNT ||--o{ RESERVATION : controls
    RESERVATION ||--o{ RESERVATION_TRANSITION : records
    LEDGER_ACCOUNT ||--o| BALANCE_PROJECTION : derives
    LEDGER_ACCOUNT ||--o{ POSTING : receives
    JOURNAL ||--|{ POSTING : contains
    CONVERSION_QUOTE o|--o| OPERATION : binds
    RECONCILIATION_RUN ||--o{ RECONCILIATION_EXCEPTION : records
    RECONCILIATION_EXCEPTION o|--o{ JOURNAL : links_correction
```

| Сущности | Данные и ограничения |
|---|---|
| Client, User, Membership | Client владеет правами на средства, User хранит персональную учётную запись. Membership определяет полномочия в рамках Client. Для корпораций Phase 1 допускает одного активного именного User. История членства хранится с датами. Служебные профили и клиентское членство имеют разные правила назначения. |
| LegalEntity, ServingContext | Исторический контекст обслуживающего юрлица и допуска с датой начала и окончания действия. Регулируемая операция хранит ссылку на применённую запись. Служебная операция компании имеет собственный контекст и юрлицо. |
| Asset, AssetRoute, ExternalAccount | Актив хранит утверждённую точность. Маршрут задаёт сеть или банковский канал и направление работы. Внешний счёт хранит провайдера, устойчивую ссылку, назначение и владельца. История адресов хранит сетевую и клиентскую атрибуцию после ротации. |
| Operation, OperationTransition, Approval | Operation содержит тип, состояние, версию, корреляцию, инициатора и ссылки на клиента или юрлицо. У перехода есть причина, актор, время и предыдущая версия. Одобрение ссылается на версию и параметры операции, профиль полномочий и конкретного сотрудника. |
| LedgerAccount, Journal, Posting | Счёт определён активом, классом, юрлицом и применимым клиентским или внешним контекстом. Journal ссылается на событие операции и исходный journal при корректировке. Posting имеет счёт, сторону и положительную сумму. Валюта и юрлицо соответствуют счёту. |
| Reservation, ReservationTransition, BalanceProjection | Резерв связан с операцией и счётом. Неизменяемые переходы сохраняют сумму, правило освобождения, статус и связанный journal при погашении. Проекция обновляется в транзакции Ledger и восстанавливается по журналу и истории резервов. |
| ConversionQuote | Снимок суммы продажи и получения, валюты, комиссии, источника цены, версий правил, срока действия и клиента. Принятие закрепляет за котировкой единственную операцию Convert. |
| ExternalTransfer, InboxEvent | Transfer различает канал, провайдера, внешний счёт, устойчивую ссылку и подтверждённый исход. Inbox хранит ключ доставки, защищённую ссылку на оригинал, время события и получения, обработку и связь с Transfer после атрибуции. Один перевод может иметь несколько событий. |
| IdempotencyRecord, OutboxMessage | Ключ команды ограничен типом команды и клиентским, служебным или provider scope. Храним отпечаток и связанный результат. Outbox сохраняет идентификатор сообщения, операцию, время доступности и историю доставки. |
| ReconciliationRun, ReconciliationException | Run хранит scope, время источника, cut-off, доказательства, версии сравнения и три статуса из §13.2. Exception хранит категорию, ожидаемое и внешнее значение, историю решений и необходимые одобрения. Journal исправления связан с исключением, если применимо. |

Сквозной audit trail хранит акторов, причину, UTC, область доступа и ссылки на версии записей. Использование общего Operation не объединяет финансовые и compliance-статусы. История принадлежит соответствующим доменам, а операция связывает записи для расследования и поддержки.
