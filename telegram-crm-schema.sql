-- Shared by the Telegram service and Manager. Additive only.
CREATE TABLE IF NOT EXISTS telegram_crm_messages (
    id BIGSERIAL PRIMARY KEY,
    ticket_id BIGINT NOT NULL,
    private_message_id BIGINT NOT NULL,
    group_message_id BIGINT,
    direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
    origin TEXT NOT NULL CHECK (origin IN ('client','group','manager','bot','ai')),
    message_type TEXT NOT NULL DEFAULT 'text',
    body TEXT NOT NULL DEFAULT '',
    attachments JSONB NOT NULL DEFAULT '[]'::jsonb,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(ticket_id,private_message_id)
);
CREATE INDEX IF NOT EXISTS telegram_crm_messages_ticket_idx ON telegram_crm_messages(ticket_id,id DESC);
CREATE TABLE IF NOT EXISTS telegram_crm_outbox (
    id BIGSERIAL PRIMARY KEY,
    ticket_id BIGINT NOT NULL,
    dedupe_key TEXT NOT NULL UNIQUE,
    body TEXT NOT NULL CHECK (char_length(body) BETWEEN 1 AND 4000),
    actor TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','sending','sent','failed','unknown','cancelled')),
    private_message_id BIGINT,
    group_message_id BIGINT,
    last_error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS telegram_crm_outbox_queued_idx ON telegram_crm_outbox(id) WHERE state='queued';
CREATE INDEX IF NOT EXISTS telegram_crm_outbox_ticket_idx ON telegram_crm_outbox(ticket_id,id DESC);

-- Per-ticket opt-in, durable cursor and revision for Telegram AI.
CREATE TABLE IF NOT EXISTS telegram_crm_ai_modes (
    ticket_id BIGINT PRIMARY KEY,
    enabled BOOLEAN NOT NULL DEFAULT false,
    cursor_id BIGINT NOT NULL DEFAULT 0,
    revision BIGINT NOT NULL DEFAULT 0,
    reason TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
