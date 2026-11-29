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


-- Instagram administration and Unified Login
CREATE TABLE IF NOT EXISTS instagram_admin_logins (
    login_hash TEXT PRIMARY KEY,
    admin_id BIGINT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS instagram_admin_sessions (
    session_hash TEXT PRIMARY KEY,
    admin_id BIGINT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS instagram_oauth_states (
    state_hash TEXT PRIMARY KEY,
    session_hash TEXT NOT NULL REFERENCES instagram_admin_sessions(session_hash) ON DELETE CASCADE,
    app_id TEXT NOT NULL,
    config_id TEXT NOT NULL,
    expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS instagram_connections (
    app_id TEXT NOT NULL,
    config_id TEXT NOT NULL,
    business_id TEXT NOT NULL,
    accounts JSONB NOT NULL,
    token_encrypted BYTEA NOT NULL,
    expires_at TIMESTAMPTZ,
    connected_by BIGINT NOT NULL,
    connected_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (app_id, config_id, business_id)
);
