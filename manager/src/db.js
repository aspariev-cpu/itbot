const { Pool } = require('pg');

function databaseUrl() {
    const raw = process.env.DATABASE_URL;
    const value = process.env.ITCHERKESSK_UNIFIED === 'true' && raw
        ? require('../../telegram-crm').botDatabaseUrl(raw) : raw;
    if (!value) return value;
    if (process.env.NODE_ENV !== 'production' && process.env.DB_SSL !== 'true') return value;
    let url;
    try { url = new URL(value); }
    catch { throw new Error('DATABASE_URL must be a PostgreSQL connection URL'); }
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname) {
        throw new Error('DATABASE_URL must be a PostgreSQL connection URL');
    }
    url.searchParams.delete('ssl');
    url.searchParams.set('sslmode', 'verify-full');
    return url.toString();
}

const pool = new Pool({
    connectionString: databaseUrl(),
    connectionTimeoutMillis: 8000,
    max: 10,
    enableChannelBinding: true
});

pool.on('error', () => console.error('PostgreSQL pool error'));

async function migrate(db = pool) {
    await db.query(`
        CREATE TABLE IF NOT EXISTS app_migrations (
            name TEXT PRIMARY KEY,
            applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS audit_log (
            id BIGSERIAL PRIMARY KEY,
            actor TEXT NOT NULL,
            action TEXT NOT NULL,
            subject TEXT,
            details JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log(created_at DESC);
        CREATE TABLE IF NOT EXISTS job_queue (
            id BIGSERIAL PRIMARY KEY,
            kind TEXT NOT NULL,
            payload JSONB NOT NULL DEFAULT '{}'::jsonb,
            run_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','running','done','failed','cancelled')),
            attempts INTEGER NOT NULL DEFAULT 0,
            last_error TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS job_queue_due_idx ON job_queue(run_at) WHERE state='queued';
        CREATE INDEX IF NOT EXISTS job_queue_running_idx ON job_queue(updated_at) WHERE state='running';
        CREATE TABLE IF NOT EXISTS instagram_snapshots (
            id BIGSERIAL PRIMARY KEY,
            account_id TEXT NOT NULL,
            captured_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            followers_count BIGINT,
            media_count BIGINT,
            data JSONB NOT NULL DEFAULT '{}'::jsonb
        );
        CREATE INDEX IF NOT EXISTS instagram_snapshots_account_time_idx ON instagram_snapshots(account_id,captured_at DESC);
        CREATE TABLE IF NOT EXISTS employees (
            id BIGSERIAL PRIMARY KEY, login TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
            display_name TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('owner','admin','manager','content','analyst')),
            active BOOLEAN NOT NULL DEFAULT true, totp_secret_enc BYTEA, permissions JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_seen_at TIMESTAMPTZ
        );
        CREATE TABLE IF NOT EXISTS clients (
            id BIGSERIAL PRIMARY KEY, instagram_scoped_id TEXT UNIQUE, username TEXT,
            display_name TEXT, phone TEXT, email TEXT, city TEXT, source TEXT NOT NULL DEFAULT 'instagram',
            service TEXT, budget NUMERIC(14,2), expected_at DATE, description TEXT, owner_id BIGINT REFERENCES employees(id) ON DELETE SET NULL,
            priority TEXT NOT NULL DEFAULT 'normal' CHECK(priority IN ('low','normal','high','urgent')),
            status TEXT NOT NULL DEFAULT 'new', first_contact_at TIMESTAMPTZ NOT NULL DEFAULT now(), last_contact_at TIMESTAMPTZ NOT NULL DEFAULT now(),
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS clients_search_idx ON clients USING GIN (to_tsvector('simple', coalesce(username,'')||' '||coalesce(display_name,'')||' '||coalesce(phone,'')));
        CREATE TABLE IF NOT EXISTS client_notes (
            id BIGSERIAL PRIMARY KEY, client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
            author TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS client_tags (
            client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE, tag TEXT NOT NULL,
            PRIMARY KEY(client_id,tag)
        );
        CREATE TABLE IF NOT EXISTS conversations (
            id BIGSERIAL PRIMARY KEY, ig_conversation_id TEXT NOT NULL UNIQUE, client_id BIGINT REFERENCES clients(id) ON DELETE SET NULL,
            status TEXT NOT NULL DEFAULT 'open' CHECK(status IN ('open','pending','closed','archived')),
            assigned_to BIGINT REFERENCES employees(id) ON DELETE SET NULL, unread_count INTEGER NOT NULL DEFAULT 0,
            last_message_at TIMESTAMPTZ, last_message_preview TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE conversations ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;
        ALTER TABLE conversations ADD COLUMN IF NOT EXISTS ai_mode TEXT NOT NULL DEFAULT 'off';
        CREATE TABLE IF NOT EXISTS messages (
            id BIGSERIAL PRIMARY KEY, ig_message_id TEXT NOT NULL UNIQUE, conversation_id BIGINT REFERENCES conversations(id) ON DELETE CASCADE,
            sender_id TEXT, direction TEXT NOT NULL CHECK(direction IN ('inbound','outbound')), message_type TEXT NOT NULL DEFAULT 'text',
            text TEXT, attachments JSONB NOT NULL DEFAULT '[]'::jsonb, sent_at TIMESTAMPTZ, raw JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS message_templates (
            id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
            created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS messages_conversation_time_idx ON messages(conversation_id,sent_at DESC);
        CREATE TABLE IF NOT EXISTS instagram_send_attempts (
            request_id UUID PRIMARY KEY, fingerprint TEXT NOT NULL,
            state TEXT NOT NULL CHECK (state IN ('reserved','sent','rejected','uncertain')),
            message_id TEXT, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS instagram_webhook_receipts (
            event_key CHAR(64) PRIMARY KEY, kind TEXT NOT NULL, target_id TEXT,
            received_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS instagram_webhook_kind_idx ON instagram_webhook_receipts(kind,received_at DESC);
        CREATE UNIQUE INDEX IF NOT EXISTS instagram_send_pending_idx ON instagram_send_attempts(fingerprint)
            WHERE state IN ('reserved','uncertain');
        CREATE INDEX IF NOT EXISTS messages_inbound_sender_idx ON messages(sender_id,sent_at DESC,id DESC)
            WHERE direction='inbound';
        CREATE INDEX IF NOT EXISTS messages_outbound_recipient_idx ON messages((raw->>'recipientId'),sent_at DESC)
            WHERE direction='outbound';
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS direct_ai_mode TEXT
            CHECK (direct_ai_mode IN ('off','assistant','approval','auto'));
        CREATE TABLE IF NOT EXISTS ig_comments (
            id BIGSERIAL PRIMARY KEY, ig_comment_id TEXT NOT NULL UNIQUE, media_id TEXT NOT NULL, username TEXT,
            text TEXT NOT NULL DEFAULT '', timestamp TIMESTAMPTZ, parent_comment_id TEXT, hidden BOOLEAN NOT NULL DEFAULT false,
            raw JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS content_items (
            id BIGSERIAL PRIMARY KEY, caption TEXT NOT NULL DEFAULT '', media_urls JSONB NOT NULL DEFAULT '[]'::jsonb,
            media_keys JSONB NOT NULL DEFAULT '[]'::jsonb,
            media_type TEXT NOT NULL DEFAULT 'IMAGE', status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft','scheduled','publishing','published','failed','cancelled')),
            scheduled_at TIMESTAMPTZ, ig_media_id TEXT, last_error TEXT, idempotency_key TEXT UNIQUE,
            created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS content_templates (
            id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, caption TEXT NOT NULL DEFAULT '',
            media_type TEXT NOT NULL DEFAULT 'IMAGE', created_by TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS content_items_schedule_idx ON content_items(scheduled_at) WHERE status='scheduled';
        ALTER TABLE content_items ADD COLUMN IF NOT EXISTS series_id UUID;
        CREATE INDEX IF NOT EXISTS content_items_series_idx ON content_items(series_id) WHERE series_id IS NOT NULL;
        CREATE TABLE IF NOT EXISTS webhook_events (
            id BIGSERIAL PRIMARY KEY, event_key TEXT NOT NULL UNIQUE, payload JSONB NOT NULL,
            state TEXT NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','processing','done','failed')),
            attempts INTEGER NOT NULL DEFAULT 0, received_at TIMESTAMPTZ NOT NULL DEFAULT now(), processed_at TIMESTAMPTZ
        );
        CREATE TABLE IF NOT EXISTS app_settings (
            key TEXT PRIMARY KEY, value JSONB NOT NULL DEFAULT '{}'::jsonb, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        INSERT INTO app_settings(key,value) VALUES('direct_ai','{"enabled":false,"newMode":"off"}')
            ON CONFLICT (key) DO NOTHING;
        INSERT INTO app_settings(key,value)
            VALUES('telegram_auto_reply',jsonb_build_object('enabled',true,'newThreadsFrom',now()))
            ON CONFLICT (key) DO NOTHING;
        CREATE TABLE IF NOT EXISTS direct_ai_replies (
            inbound_id TEXT PRIMARY KEY, client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
            state TEXT NOT NULL DEFAULT 'queued' CHECK (state IN ('queued','draft','sending','sent','handoff','skipped','failed')),
            draft TEXT, provider TEXT, model TEXT, reason TEXT, meta_message_id TEXT,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE direct_ai_replies ADD COLUMN IF NOT EXISTS queued_mode TEXT
            CHECK (queued_mode IN ('assistant','approval','auto'));
        ALTER TABLE direct_ai_replies ADD COLUMN IF NOT EXISTS automation_rule_id BIGINT;
        ALTER TABLE direct_ai_replies ADD COLUMN IF NOT EXISTS automation_rule_updated_at TIMESTAMPTZ;
        ALTER TABLE direct_ai_replies ADD COLUMN IF NOT EXISTS automation_action TEXT
            CHECK (automation_action IN ('suggest_ai','send_reply'));
        ALTER TABLE direct_ai_replies ADD COLUMN IF NOT EXISTS automation_text TEXT;
        CREATE INDEX IF NOT EXISTS direct_ai_client_idx ON direct_ai_replies(client_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS totp_recovery_codes (
            login TEXT NOT NULL, code_hash TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), used_at TIMESTAMPTZ,
            PRIMARY KEY(login,code_hash)
        );
        CREATE TABLE IF NOT EXISTS notifications (
            id BIGSERIAL PRIMARY KEY, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL DEFAULT '',
            source_key TEXT UNIQUE, read_at TIMESTAMPTZ, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE notifications ADD COLUMN IF NOT EXISTS source_key TEXT UNIQUE;
        CREATE TABLE IF NOT EXISTS automation_rules (
            id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, trigger_type TEXT NOT NULL CHECK(trigger_type IN ('message','comment')),
            keyword TEXT NOT NULL DEFAULT '', action TEXT NOT NULL CHECK(action IN ('notify','create_request','handoff','telegram')),
            enabled BOOLEAN NOT NULL DEFAULT false, config JSONB NOT NULL DEFAULT '{}'::jsonb,
            created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS automation_runs (
            id BIGSERIAL PRIMARY KEY, rule_id BIGINT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
            event_key TEXT NOT NULL, event_type TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('processing','done','failed')),
            result JSONB NOT NULL DEFAULT '{}'::jsonb, created_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(rule_id,event_key)
        );
        CREATE INDEX IF NOT EXISTS automation_runs_created_idx ON automation_runs(created_at DESC);
        ALTER TABLE automation_runs DROP CONSTRAINT IF EXISTS automation_runs_state_check;
        ALTER TABLE automation_runs ADD CONSTRAINT automation_runs_state_check CHECK(state IN ('processing','done','failed','skipped'));
        ALTER TABLE automation_runs ADD COLUMN IF NOT EXISTS subject_key TEXT;
        CREATE INDEX IF NOT EXISTS automation_runs_cooldown_idx ON automation_runs(rule_id,subject_key,created_at DESC) WHERE state='done';
        ALTER TABLE automation_rules DROP CONSTRAINT IF EXISTS automation_rules_trigger_type_check;
        ALTER TABLE automation_rules ADD CONSTRAINT automation_rules_trigger_type_check
            CHECK(trigger_type IN ('message','comment','keyword','client_created','request_created','request_status','publish_due','new_dialog','contact_shared','ai_help'));
        ALTER TABLE automation_rules DROP CONSTRAINT IF EXISTS automation_rules_action_check;
        ALTER TABLE automation_rules ADD CONSTRAINT automation_rules_action_check
            CHECK(action IN ('notify','create_request','handoff','telegram','add_tag','assign','client_status','reminder','suggest_ai','send_reply','create_client'));
        CREATE UNIQUE INDEX IF NOT EXISTS automation_event_job_idx ON job_queue((payload->>'eventType'),(payload->>'eventKey'))
            WHERE kind='automation_event';
        CREATE TABLE IF NOT EXISTS deal_stages (
            id BIGSERIAL PRIMARY KEY, name TEXT NOT NULL, position INTEGER NOT NULL UNIQUE, active BOOLEAN NOT NULL DEFAULT true
        );
        INSERT INTO deal_stages(name,position) VALUES
            ('Новый клиент',1),('Первичный контакт',2),('Выяснение потребностей',3),('Подготовка предложения',4),
            ('Согласование стоимости',5),('Ожидание оплаты',6),('Оплачено',7),('В работе',8),('Тестирование',9),('Завершено',10),('Отказ',11)
            ON CONFLICT(position) DO NOTHING;
        ALTER TABLE deal_stages ADD COLUMN IF NOT EXISTS outcome TEXT CHECK(outcome IN ('open','won','lost'));
        UPDATE deal_stages SET outcome=CASE name WHEN 'Завершено' THEN 'won' WHEN 'Отказ' THEN 'lost' ELSE 'open' END
            WHERE outcome IS NULL;
        ALTER TABLE deal_stages ALTER COLUMN outcome SET DEFAULT 'open';
        ALTER TABLE deal_stages ALTER COLUMN outcome SET NOT NULL;
        DO $deal_seed$
        BEGIN
            INSERT INTO app_migrations(name) VALUES('deal_stage_technical_spec') ON CONFLICT DO NOTHING;
            IF FOUND AND NOT EXISTS (SELECT 1 FROM deal_stages WHERE name='Подготовка технического задания') THEN
                UPDATE deal_stages SET position=-position WHERE position>=4;
                UPDATE deal_stages SET position=1-position WHERE position<0;
                INSERT INTO deal_stages(name,position) VALUES('Подготовка технического задания',4);
            END IF;
        END;
        $deal_seed$;
        CREATE TABLE IF NOT EXISTS deals (
            id BIGSERIAL PRIMARY KEY, client_id BIGINT REFERENCES clients(id) ON DELETE SET NULL,
            title TEXT NOT NULL, amount NUMERIC(14,2), stage_id BIGINT REFERENCES deal_stages(id) ON DELETE SET NULL,
            owner_id BIGINT REFERENCES employees(id) ON DELETE SET NULL, next_action_at TIMESTAMPTZ,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS deal_stage_history (
            id BIGSERIAL PRIMARY KEY, deal_id BIGINT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
            previous_stage_id BIGINT REFERENCES deal_stages(id) ON DELETE SET NULL,
            stage_id BIGINT REFERENCES deal_stages(id) ON DELETE SET NULL,
            changed_by TEXT NOT NULL, changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS deal_stage_history_deal_idx ON deal_stage_history(deal_id,changed_at DESC);
        CREATE TABLE IF NOT EXISTS deal_notes (
            id BIGSERIAL PRIMARY KEY, deal_id BIGINT NOT NULL REFERENCES deals(id) ON DELETE CASCADE,
            author TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS deal_notes_deal_idx ON deal_notes(deal_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS requests (
            id BIGSERIAL PRIMARY KEY, client_id BIGINT REFERENCES clients(id) ON DELETE SET NULL,
            category TEXT NOT NULL, title TEXT NOT NULL, description TEXT NOT NULL DEFAULT '',
            budget NUMERIC(14,2), due_date DATE, status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','in_progress','waiting','done','cancelled')),
            assigned_to BIGINT REFERENCES employees(id) ON DELETE SET NULL, created_by TEXT NOT NULL,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE TABLE IF NOT EXISTS request_status_history (
            id BIGSERIAL PRIMARY KEY, request_id BIGINT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
            previous_status TEXT, status TEXT NOT NULL, changed_by TEXT NOT NULL,
            changed_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS request_status_history_idx ON request_status_history(request_id,changed_at DESC);
        CREATE INDEX IF NOT EXISTS requests_status_idx ON requests(status,updated_at DESC);
        ALTER TABLE requests ADD COLUMN IF NOT EXISTS priority TEXT NOT NULL DEFAULT 'normal'
            CHECK (priority IN ('low','normal','high','urgent'));
        ALTER TABLE requests ADD COLUMN IF NOT EXISTS requirements TEXT NOT NULL DEFAULT '';
        ALTER TABLE requests ADD COLUMN IF NOT EXISTS contact_details TEXT NOT NULL DEFAULT '';
        ALTER TABLE requests ADD COLUMN IF NOT EXISTS draft_brief TEXT NOT NULL DEFAULT '';
        CREATE TABLE IF NOT EXISTS request_notes (
            id BIGSERIAL PRIMARY KEY, request_id BIGINT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
            author TEXT NOT NULL, body TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS request_notes_request_idx ON request_notes(request_id,id DESC);
        CREATE OR REPLACE FUNCTION manager_queue_crm_automation() RETURNS trigger LANGUAGE plpgsql AS $automation$
        DECLARE event_type text; data jsonb; event_key text;
        BEGIN
            IF TG_TABLE_NAME='clients' THEN
                IF TG_OP='UPDATE' THEN
                    IF NOT ((NULLIF(OLD.phone,'') IS NULL AND NULLIF(NEW.phone,'') IS NOT NULL)
                         OR (NULLIF(OLD.email,'') IS NULL AND NULLIF(NEW.email,'') IS NOT NULL)) THEN
                        RETURN NEW;
                    END IF;
                    event_type := 'contact_shared';
                    event_key := 'contact:' || NEW.id || ':' || pg_current_xact_id()::text;
                ELSE
                    event_type := 'client_created';
                    event_key := 'client:' || NEW.id;
                END IF;
                data := jsonb_build_object('clientId',NEW.id::text);
            ELSIF TG_OP='INSERT' THEN
                IF NEW.created_by='automation' THEN RETURN NEW; END IF;
                event_type := 'request_created';
                event_key := 'request:' || NEW.id;
                data := jsonb_build_object('requestId',NEW.id::text,'clientId',NEW.client_id::text,'requestStatus',NEW.status);
            ELSE
                IF NEW.status IS NOT DISTINCT FROM OLD.status THEN RETURN NEW; END IF;
                event_type := 'request_status';
                event_key := 'status:' || NEW.id || ':' || pg_current_xact_id()::text;
                data := jsonb_build_object('requestId',NEW.id::text,'clientId',NEW.client_id::text,'requestStatus',NEW.status);
            END IF;
            IF EXISTS (SELECT 1 FROM automation_rules WHERE enabled AND trigger_type=event_type) THEN
                INSERT INTO job_queue(kind,payload) VALUES('automation_event',
                    data || jsonb_build_object('eventType',event_type,'eventKey',event_key,'occurredAt',clock_timestamp()))
                    ON CONFLICT DO NOTHING;
            END IF;
            RETURN NEW;
        END;
        $automation$;
        CREATE OR REPLACE TRIGGER manager_client_automation AFTER INSERT ON clients
            FOR EACH ROW EXECUTE FUNCTION manager_queue_crm_automation();
        CREATE OR REPLACE TRIGGER manager_contact_automation AFTER UPDATE OF phone,email ON clients
            FOR EACH ROW EXECUTE FUNCTION manager_queue_crm_automation();
        CREATE OR REPLACE TRIGGER manager_request_automation AFTER INSERT OR UPDATE OF status ON requests
            FOR EACH ROW EXECUTE FUNCTION manager_queue_crm_automation();
        CREATE INDEX IF NOT EXISTS deals_stage_idx ON deals(stage_id,updated_at DESC);
        CREATE TABLE IF NOT EXISTS knowledge_documents (
            id BIGSERIAL PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL DEFAULT 'Общее',
            tags TEXT[] NOT NULL DEFAULT '{}', enabled BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'Общее';
        ALTER TABLE knowledge_documents ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';
        CREATE INDEX IF NOT EXISTS knowledge_search_idx ON knowledge_documents USING GIN (to_tsvector('simple',title||' '||body)) WHERE enabled=true;
        CREATE OR REPLACE FUNCTION manager_knowledge_vector(category text, tags text[], title text, body text)
        RETURNS tsvector LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $knowledge$
            SELECT to_tsvector('pg_catalog.simple'::regconfig, category || ' ' ||
                array_to_string(tags, ' ') || ' ' || title || ' ' || body)
        $knowledge$;
        CREATE INDEX IF NOT EXISTS knowledge_search_v3_idx ON knowledge_documents
            USING GIN (manager_knowledge_vector(category,tags,title,body)) WHERE enabled=true;
        CREATE TABLE IF NOT EXISTS knowledge_document_versions (
            id BIGSERIAL PRIMARY KEY, document_id BIGINT NOT NULL REFERENCES knowledge_documents(id) ON DELETE CASCADE,
            title TEXT NOT NULL, body TEXT NOT NULL, category TEXT NOT NULL, tags TEXT[] NOT NULL DEFAULT '{}',
            enabled BOOLEAN NOT NULL, changed_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS knowledge_document_versions_idx ON knowledge_document_versions(document_id,created_at DESC);
        CREATE TABLE IF NOT EXISTS ai_usage (
            id BIGSERIAL PRIMARY KEY, provider TEXT NOT NULL, model TEXT, input_tokens INTEGER NOT NULL DEFAULT 0,
            output_tokens INTEGER NOT NULL DEFAULT 0, status TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE ai_usage ADD COLUMN IF NOT EXISTS channel TEXT NOT NULL DEFAULT 'shared';
        CREATE INDEX IF NOT EXISTS ai_usage_created_idx ON ai_usage(created_at DESC);
        CREATE TABLE IF NOT EXISTS media_assets (
            id BIGSERIAL PRIMARY KEY, object_key TEXT NOT NULL UNIQUE, public_url TEXT, original_name TEXT NOT NULL,
            mime_type TEXT NOT NULL, size_bytes BIGINT NOT NULL, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        ALTER TABLE clients ADD COLUMN IF NOT EXISTS avatar_url TEXT;
        CREATE TABLE IF NOT EXISTS client_reminders (
            id BIGSERIAL PRIMARY KEY, client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
            title TEXT NOT NULL, due_at TIMESTAMPTZ NOT NULL, assigned_to BIGINT REFERENCES employees(id) ON DELETE SET NULL,
            completed_at TIMESTAMPTZ, created_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS client_reminders_due_idx ON client_reminders(due_at) WHERE completed_at IS NULL;
        CREATE TABLE IF NOT EXISTS client_documents (
            id BIGSERIAL PRIMARY KEY, client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
            object_key TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL, mime_type TEXT NOT NULL,
            size_bytes BIGINT NOT NULL, uploaded_by TEXT NOT NULL, created_at TIMESTAMPTZ NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS client_documents_client_idx ON client_documents(client_id,created_at DESC);
    `);
    await db.query("ALTER TABLE content_items ADD COLUMN IF NOT EXISTS media_keys JSONB NOT NULL DEFAULT '[]'::jsonb");
    await db.query('ALTER TABLE employees ADD COLUMN IF NOT EXISTS totp_secret_enc BYTEA');
    await db.query("ALTER TABLE employees ADD COLUMN IF NOT EXISTS permissions JSONB NOT NULL DEFAULT '{}'::jsonb");
    await require('./telegram-crm').migrateTelegram(db);
}

module.exports = { pool, migrate };
