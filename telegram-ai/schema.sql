CREATE TABLE IF NOT EXISTS telegram_ai_work (
    ticket_id BIGINT PRIMARY KEY REFERENCES tickets(id),
    latest_id BIGINT NOT NULL,
    claimed_id BIGINT,
    first_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    state TEXT NOT NULL CHECK(state IN ('queued','generating','ready','sending','sent','cancelled','failed','unknown')),
    owner UUID,
    lease_until TIMESTAMPTZ,
    generation_attempts INTEGER NOT NULL DEFAULT 0,
    send_attempts INTEGER NOT NULL DEFAULT 0,
    decision JSONB,
    summary TEXT,
    reason TEXT,
    private_message_id BIGINT,
    group_message_id BIGINT,
    notified_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_ai_work_ready_idx ON telegram_ai_work(run_at)
    WHERE state IN ('queued','ready');
CREATE INDEX IF NOT EXISTS telegram_ai_work_lease_idx ON telegram_ai_work(lease_until)
    WHERE state IN ('generating','sending');

CREATE TABLE IF NOT EXISTS telegram_ai_media (
    asset TEXT PRIMARY KEY,
    file_id TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS telegram_ai_updates (
    update_id BIGINT PRIMARY KEY,
    ticket_id BIGINT NOT NULL,
    received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS telegram_ai_updates_received_idx ON telegram_ai_updates(received_at);
