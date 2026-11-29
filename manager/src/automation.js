const { transaction, requestCategories, redact } = require('./direct-ai');

const events = {
    message: 'Новое сообщение Direct', comment: 'Комментарий', keyword: 'Ключевое слово',
    client_created: 'Новый клиент', request_created: 'Новая заявка',
    request_status: 'Изменение статуса заявки', publish_due: 'Время публикации',
    new_dialog: 'Первое входящее сообщение', contact_shared: 'Добавлены контакты', ai_help: 'ИИ передал диалог менеджеру'
};
const actions = {
    notify: 'Внутреннее уведомление', create_request: 'Создать заявку', handoff: 'Передать менеджеру',
    telegram: 'Уведомить в Telegram', add_tag: 'Добавить тег', assign: 'Назначить сотрудника',
    client_status: 'Изменить статус клиента', reminder: 'Создать напоминание',
    suggest_ai: 'Подготовить черновик ИИ', send_reply: 'Отправить ответ Direct', create_client: 'Создать карточку клиента'
};
const statuses = ['new', 'qualified', 'active', 'customer', 'inactive'];
const priorities = ['low', 'normal', 'high', 'urgent'];
const requestStatuses = ['new', 'in_progress', 'waiting', 'done', 'cancelled'];
const conditionNames = {
    text: 'Текст содержит', category: 'Категория или услуга', clientStatus: 'Статус клиента',
    tag: 'Тег клиента', priority: 'Приоритет клиента', employee: 'Ответственный',
    requestStatus: 'Статус заявки', requestPriority: 'Приоритет заявки', hours: 'Дни и время'
};
const needsClient = new Set(['add_tag', 'assign', 'client_status', 'reminder', 'suggest_ai', 'send_reply']);
const directActions = new Set(['suggest_ai', 'send_reply']);
const clean = value => typeof value === 'string' ? value.trim() : '';
const validText = (value, limit) => Boolean(value) && value.length <= limit && !value.includes('\0');
const validEmployee = value => /^[1-9]\d{0,17}$/.test(value);
const validTime = value => /^\d{2}:\d{2}$/.test(value || '') && value.slice(0, 2) <= '23' && value.slice(3) <= '59';
const lower = value => String(value ?? '').toLocaleLowerCase('ru-RU');

function readRule(body = {}) {
    const { triggerType, action } = body;
    const name = clean(body.name);
    const keyword = clean(body.keyword);
    const rawConditions = body.conditions ?? [];
    if (!validText(name, 120) || !Object.hasOwn(events, triggerType) || !Object.hasOwn(actions, action) ||
        (keyword && !validText(keyword, 120)) || !Array.isArray(rawConditions) || rawConditions.length > 8) {
        throw new Error('Проверьте название, событие, условия и действие.');
    }
    const conditions = rawConditions.map(condition => {
        const type = condition?.type;
        if (!Object.hasOwn(conditionNames, type)) throw new Error('Неизвестное условие.');
        if (type === 'hours') {
            const { from, to, days, timezone } = condition;
            if (!validTime(from) || !validTime(to) || from === to || !Array.isArray(days) || !days.length ||
                days.some(day => !Number.isInteger(day) || day < 1 || day > 7) ||
                !validText(clean(timezone), 64)) throw new Error('Укажите дни, интервал и часовой пояс.');
            try { new Intl.DateTimeFormat('en-GB', { timeZone: timezone }); }
            catch { throw new Error('Часовой пояс должен быть в формате Europe/Moscow.'); }
            return { type, from, to, days: [...new Set(days)], timezone };
        }
        const value = clean(condition.value);
        if (!validText(value, 160) || (type === 'tag' && value.length > 40) ||
            (type === 'clientStatus' && !statuses.includes(value)) ||
            (['priority','requestPriority'].includes(type) && !priorities.includes(value)) ||
            (type === 'employee' && !validEmployee(value)) ||
            (type === 'requestStatus' && !requestStatuses.includes(value))) throw new Error('Проверьте значение условия.');
        return { type, value };
    });
    if (triggerType === 'keyword' && !keyword && !conditions.some(condition => condition.type === 'text')) {
        throw new Error('Для события по ключевому слову добавьте условие по тексту.');
    }
    const config = { conditions };
    if (directActions.has(action) && !['message', 'new_dialog', 'keyword'].includes(triggerType)) {
        throw new Error('Для действия Direct выберите входящее сообщение, первый диалог или ключевое слово.');
    }
    if (action === 'send_reply') {
        config.replyText = clean(body.replyText);
        if (!validText(config.replyText, 1000)) throw new Error('Введите текст ответа до 1000 символов.');
    }
    if (action === 'create_request') {
        config.category = clean(body.category);
        if (!requestCategories.includes(config.category)) throw new Error('Выберите категорию заявки.');
    }
    if (action === 'add_tag') {
        config.tag = clean(body.tag);
        if (!validText(config.tag, 40)) throw new Error('Введите тег до 40 символов.');
    }
    if (action === 'assign') {
        config.employeeId = clean(body.employeeId);
        if (!validEmployee(config.employeeId)) throw new Error('Выберите сотрудника.');
    }
    if (action === 'client_status') {
        config.status = clean(body.status);
        if (!statuses.includes(config.status)) throw new Error('Выберите статус клиента.');
    }
    if (action === 'reminder') {
        config.title = clean(body.reminderTitle);
        config.delayMinutes = Number(body.delayMinutes);
        if (!validText(config.title, 240) || !Number.isInteger(config.delayMinutes) ||
            config.delayMinutes < 1 || config.delayMinutes > 43200) throw new Error('Укажите напоминание и задержку от 1 до 43 200 минут.');
    }
    const cooldownMinutes = Number(body.cooldownMinutes ?? 5);
    if (!Number.isInteger(cooldownMinutes) || cooldownMinutes < 0 || cooldownMinutes > 1440) {
        throw new Error('Пауза между срабатываниями должна быть от 0 до 1440 минут.');
    }
    config.cooldownMinutes = action === 'telegram' ? Math.max(1, cooldownMinutes) : cooldownMinutes;
    return { name, triggerType, keyword, action, config };
}

function insideHours(condition, date) {
    const format = new Intl.DateTimeFormat('en-GB', {
        timeZone: condition.timezone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
    });
    const parts = Object.fromEntries(format.formatToParts(date).map(part => [part.type, part.value]));
    const day = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1;
    const time = parts.hour + ':' + parts.minute;
    if (condition.from < condition.to) return condition.days.includes(day) && time >= condition.from && time < condition.to;
    return condition.days.includes(day) && time >= condition.from ||
        condition.days.includes(day === 1 ? 7 : day - 1) && time < condition.to;
}

function evaluate(rule, sample) {
    const conditions = [...(rule.config?.conditions || [])];
    if (rule.keyword) conditions.unshift({ type: 'text', value: rule.keyword });
    const checks = conditions.map(condition => {
        const { type, value } = condition;
        let matched;
        if (type === 'text') matched = lower(sample.text).includes(lower(value));
        else if (type === 'hours') matched = insideHours(condition, sample.occurredAt ?? new Date());
        else if (type === 'tag') matched = (sample.tags || []).some(tag => lower(tag) === lower(value));
        else matched = lower(sample[type]) === lower(value);
        return { type, label: conditionNames[type], matched };
    });
    const matched = checks.every(check => check.matched);
    let applicabilityReason;
    if (needsClient.has(rule.action) && !sample.clientId) applicabilityReason = 'Действию нужна карточка клиента.';
    else if (directActions.has(rule.action) && !sample.messageId) applicabilityReason = 'Действию нужно входящее сообщение Direct.';
    else if (rule.action === 'create_client' && !sample.clientId && !sample.scopedId) {
        applicabilityReason = 'В событии нет подтверждённого идентификатора клиента.';
    }
    return { matched, applicable: !applicabilityReason, applicabilityReason, checks, preview: actions[rule.action] };
}

async function enqueueAutomation(db, eventType, eventKey, data) {
    const event = { eventType, eventKey: String(eventKey), ...data };
    await db.query(
        "INSERT INTO job_queue(kind,payload) SELECT 'automation_event',$1::jsonb " +
        'WHERE EXISTS (SELECT 1 FROM automation_rules WHERE enabled AND trigger_type=$2) ON CONFLICT DO NOTHING',
        [JSON.stringify(event), eventType]);
}

async function runAutomation(pool, event, directAi) {
    const { eventType, eventKey, requestId, contentId } = event;
    let { clientId, text } = event;
    if (!eventKey || !Object.hasOwn(events, eventType)) return;
    const { rows: rules } = await pool.query(
        'SELECT id FROM automation_rules WHERE enabled=true AND trigger_type=$1 ORDER BY id', [eventType]);
    if (!rules.length) return;
    const { rows: [request] } = requestId ? await pool.query('SELECT * FROM requests WHERE id=$1', [requestId]) : { rows: [] };
    if (requestId && !request) return;
    const { rows: [content] } = contentId ? await pool.query('SELECT caption FROM content_items WHERE id=$1', [contentId]) : { rows: [] };
    if (contentId && !content) return;
    let scopedId, username;
    if (event.messageId || event.commentId) {
        const { rows: [message] } = event.messageId
            ? await pool.query("SELECT text,sent_at AS received_at,sender_id AS scoped_id FROM messages WHERE ig_message_id=$1 AND direction='inbound'", [event.messageId])
            : await pool.query("SELECT text,timestamp AS received_at,raw->'from'->>'id' AS scoped_id,username FROM ig_comments WHERE ig_comment_id=$1", [event.commentId]);
        if (!message) return;
        text = message.text;
        if (/^\d+$/.test(message.scoped_id || '') && message.scoped_id !== process.env.INSTAGRAM_ACCOUNT_ID) scopedId = message.scoped_id;
        username = clean(message.username).slice(0, 120) || null;
        event.occurredAt ||= message.received_at;
    }
    clientId = clientId ?? request?.client_id;
    const { rows: [client] } = clientId ? await pool.query(
        'SELECT c.*,ARRAY(SELECT tag FROM client_tags WHERE client_id=c.id) AS tags FROM clients c WHERE c.id=$1',
        [clientId]) : { rows: [] };
    if (clientId && !client) return;
    const sample = {
        clientId, requestId, messageId: event.messageId, scopedId, username,
        text: clean(text) || request?.description || request?.title || content?.caption || '',
        category: request?.category || client?.service, clientStatus: client?.status, tags: client?.tags,
        priority: client?.priority, requestPriority: request?.priority,
        employee: request?.assigned_to ?? client?.owner_id, requestStatus: event.requestStatus || request?.status,
        occurredAt: event.occurredAt ? new Date(event.occurredAt) : new Date()
    };
    for (const ruleId of rules) await transaction(pool, async db => {
        const { rows: [rule] } = await db.query('SELECT * FROM automation_rules WHERE id=$1 AND enabled=true AND trigger_type=$2 FOR UPDATE',
            [ruleId.id, eventType]);
        if (!rule) return;
        const evaluation = evaluate(rule, sample);
        if (!evaluation.matched) return;
        const subject = clientId ? 'client:' + clientId : scopedId ? 'instagram:' + scopedId : 'global';
        const { rows: [run] } = await db.query(
            "INSERT INTO automation_runs(rule_id,event_key,event_type,subject_key,state) VALUES($1,$2,$3,$4,'processing') " +
            'ON CONFLICT(rule_id,event_key) DO NOTHING RETURNING id', [rule.id, eventKey, eventType, subject]);
        if (!run) return;
        const cooldown = rule.config?.cooldownMinutes ?? (rule.action === 'telegram' ? 1 : 0);
        const finish = async (state, data) => {
            await db.query('UPDATE automation_runs SET state=$2,result=$3 WHERE id=$1', [run.id, state, JSON.stringify(data)]);
            await db.query("INSERT INTO audit_log(actor,action,subject,details) VALUES('automation','automation.run',$1,$2)",
                [String(rule.id), JSON.stringify({ eventType, runId: run.id, state })]);
        };
        if (cooldown > 0 && (await db.query(
            "SELECT id FROM automation_runs WHERE rule_id=$1 AND subject_key=$2 AND state='done' AND " +
            "created_at > now()-make_interval(mins=>$3::int) LIMIT 1", [rule.id, subject, cooldown])).rows.length) {
            await finish('skipped', { reason: 'Пауза между срабатываниями' });
            return;
        }
        if (!evaluation.applicable) {
            await finish('skipped', { reason: evaluation.applicabilityReason });
            return;
        }
        await db.query('SAVEPOINT automation_action');
        let result;
        try { result = await applyAction(db, rule, sample, directAi); }
        catch {
            await db.query('ROLLBACK TO SAVEPOINT automation_action');
            await finish('failed', { error: 'Не удалось выполнить действие' });
            return;
        }
        await db.query('RELEASE SAVEPOINT automation_action');
        await finish(result.skipped ? 'skipped' : 'done', result);
    });
}

async function applyAction(db, rule, sample, directAi) {
    const { clientId, requestId, text } = sample;
    const config = rule.config || {};
    const notify = (title, body = '') => db.query(
        "INSERT INTO notifications(kind,title,body) VALUES('automation',$1,$2)", [title, redact(body).slice(0, 240)]);
    switch (rule.action) {
        case 'suggest_ai':
        case 'send_reply':
            return directAi.queueFromRule(db, { inboundId: sample.messageId, clientId, rule });
        case 'create_client': {
            if (clientId) return { clientId, existing: true };
            const { rows: [client] } = await db.query(
                "INSERT INTO clients(instagram_scoped_id,username,display_name,source) VALUES($1,$2,$2,'instagram') " +
                'ON CONFLICT(instagram_scoped_id) DO UPDATE SET updated_at=now() RETURNING id',
                [sample.scopedId, sample.username]);
            return { clientId: client.id };
        }
        case 'notify':
            await notify('Автоматизация: ' + rule.name, text);
            return { notified: true };
        case 'create_request': {
            const title = text.trim().slice(0, 240) || 'Новое обращение';
            const { rows: [request] } = await db.query(
                "INSERT INTO requests(title,category,description,client_id,created_by) VALUES($1,$2,$3,$4,'automation') RETURNING id,status",
                [title, config.category || 'Другие проекты', text.slice(0, 10000), clientId ?? null]);
            await db.query("INSERT INTO request_status_history(request_id,status,changed_by) VALUES($1,$2,'automation')", [request.id, request.status]);
            await notify('Создана заявка по автоматизации', title);
            return { requestId: request.id };
        }
        case 'handoff':
            if (clientId) {
                await directAi.takeOver(db, clientId);
                await db.query("UPDATE conversations SET status='pending',updated_at=now() WHERE client_id=$1 AND status='open'", [clientId]);
            }
            await notify('Требуется менеджер', text);
            return { handedToManager: true };
        case 'telegram': {
            const { rows: [job] } = await db.query(
                "INSERT INTO job_queue(kind,payload) VALUES('telegram_notify',$1) RETURNING id",
                [JSON.stringify({ event: 'automation', ruleName: rule.name })]);
            return { telegramJobId: job.id };
        }
        case 'add_tag':
            await db.query('INSERT INTO client_tags(client_id,tag) VALUES($1,$2) ON CONFLICT DO NOTHING', [clientId, config.tag]);
            return { tag: config.tag };
        case 'assign':
            if (!(await db.query('SELECT id FROM employees WHERE id=$1 AND active', [config.employeeId])).rows.length) {
                return { skipped: true, reason: 'Сотрудник недоступен' };
            }
            await directAi.takeOver(db, clientId);
            await db.query('UPDATE clients SET owner_id=$2,updated_at=now() WHERE id=$1', [clientId, config.employeeId]);
            await db.query("UPDATE conversations SET assigned_to=$2,updated_at=now() WHERE client_id=$1 AND status IN ('open','pending')",
                [clientId, config.employeeId]);
            if (requestId) await db.query('UPDATE requests SET assigned_to=$2,updated_at=now() WHERE id=$1', [requestId, config.employeeId]);
            return { employeeId: config.employeeId };
        case 'client_status':
            await db.query('UPDATE clients SET status=$2,updated_at=now() WHERE id=$1', [clientId, config.status]);
            return { status: config.status };
        case 'reminder': {
            const { rows: [reminder] } = await db.query(
                "INSERT INTO client_reminders(client_id,title,due_at,created_by) VALUES($1,$2,now()+make_interval(mins=>$3::int),'automation') RETURNING id",
                [clientId, config.title, config.delayMinutes]);
            return { reminderId: reminder.id };
        }
        default: throw new Error('Unknown automation action');
    }
}

module.exports = { events, actions, conditionNames, statuses, priorities, requestStatuses, readRule, evaluate, enqueueAutomation, runAutomation };
