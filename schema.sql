CREATE TABLE IF NOT EXISTS tickets (
    id BIGSERIAL PRIMARY KEY,
    telegram_id BIGINT NOT NULL,
    name TEXT NOT NULL,
    username TEXT,
    service TEXT NOT NULL,
    thread_id BIGINT UNIQUE,
    status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'working', 'closed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE tickets
    ADD COLUMN IF NOT EXISTS project JSONB,
    ADD COLUMN IF NOT EXISTS card_message_id BIGINT,
    ADD COLUMN IF NOT EXISTS developer_id BIGINT,
    ADD COLUMN IF NOT EXISTS accepted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS closed_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS greeted_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS promo_sent_at TIMESTAMPTZ;

CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_open ON tickets(telegram_id) WHERE status != 'closed';
CREATE INDEX IF NOT EXISTS tickets_client_history ON tickets(telegram_id, id DESC);

CREATE TABLE IF NOT EXISTS bot_welcomes (
    telegram_id BIGINT PRIMARY KEY
);

CREATE TABLE IF NOT EXISTS ticket_messages (
    ticket_id BIGINT NOT NULL REFERENCES tickets(id),
    private_message_id BIGINT NOT NULL,
    group_message_id BIGINT NOT NULL,
    PRIMARY KEY (ticket_id, private_message_id),
    UNIQUE (ticket_id, group_message_id)
);

CREATE TABLE IF NOT EXISTS ticket_status_history (
    id BIGSERIAL PRIMARY KEY,
    ticket_id BIGINT NOT NULL REFERENCES tickets(id),
    status TEXT NOT NULL CHECK (status IN ('new', 'working', 'closed')),
    actor_id BIGINT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
