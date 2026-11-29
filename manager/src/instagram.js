const VERSION = process.env.META_GRAPH_API_VERSION || 'v27.0';
const HOST = 'https://graph.facebook.com';

class InstagramApiError extends Error {
    constructor(message, { status = 502, metaCode = null, transient = false } = {}) {
        super(message);
        this.name = 'InstagramApiError';
        this.status = status;
        this.metaCode = metaCode;
        this.transient = transient;
    }
}

function credentials() {
    const token = process.env.INSTAGRAM_ACCESS_TOKEN;
    const accountId = process.env.INSTAGRAM_ACCOUNT_ID;
    if (!token || !/^\d+$/.test(accountId || '')) {
        throw new InstagramApiError('Instagram API не настроен. Добавьте системный токен и ID аккаунта.', { status: 503 });
    }
    return { token, accountId };
}

async function request(path, params = {}, signal = AbortSignal.timeout(15000), method = 'GET') {
    const { token } = credentials();
    if (!/^[a-zA-Z0-9_-]{1,512}(?:\/[a-z_]+)?$/i.test(path)) {
    throw new Error('Invalid Graph API path');
}
    const url = new URL(`/${VERSION}/${path}`, HOST);
    const body = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
        if (value === undefined || value === null) continue;
        const serialized = typeof value === 'object' ? JSON.stringify(value) : String(value);
        if (method === 'GET') url.searchParams.set(key, serialized);
        else body.set(key, serialized);
    }
    const response = await fetch(url, {
        method,
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}`, ...(method === 'GET' ? {} : { 'Content-Type': 'application/x-www-form-urlencoded' }) },
        body: method === 'GET' ? undefined : body,
        signal,
        redirect: 'error',
        cache: 'no-store'
    });
    let result;
    try { result = await response.json(); } catch { throw new InstagramApiError('Meta вернула некорректный ответ.'); }
    if (!response.ok || result?.error) {
        const meta = result?.error || {};
        const status = response.status === 401 || meta.code === 190 ? 401 : response.status === 429 ? 429 : 502;
        const message = status === 401 ? 'Токен Instagram недействителен или отозван.'
            : status === 429 ? 'Meta временно ограничила частоту запросов.'
                : 'Не удалось получить данные от Instagram.';
        throw new InstagramApiError(message, { status, metaCode: meta.code, transient: Boolean(meta.is_transient) });
    }
    return result;
}

async function profile() {
    const { accountId } = credentials();
    const data = await request(accountId, {
        fields: 'id,username,name,profile_picture_url,followers_count,follows_count,media_count,biography,website'
    });
    return { ...data, connected: true };
}

async function accountInsights({ period = 'day', since, until } = {}) {
    const { accountId } = credentials();
    const periods = new Set(['day','week','days_28','month','lifetime','total_over_range']);
    if (!periods.has(period)) throw new InstagramApiError('Недопустимый период аналитики аккаунта.', { status: 400 });
    const validDate = value => !value || (/^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(new Date(`${value}T00:00:00Z`).getTime()) && new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value);
    if (!validDate(since) || !validDate(until)) throw new InstagramApiError('Укажите существующие даты в формате ГГГГ-ММ-ДД.', { status: 400 });
    if (since && until && since > until) throw new InstagramApiError('Начальная дата не может быть позже конечной.', { status: 400 });
    const metrics = ['reach','profile_views','views','total_interactions','accounts_engaged','follower_count','website_clicks','profile_links_taps'];
    let result;
    try {
        result = await request(`${accountId}/insights`, { metric: metrics.join(','), period, since, until });
    } catch (error) {
        if (error.metaCode !== 100) throw error;
        const data = await Promise.all(metrics.map(async name => {
            try {
                const single = await request(`${accountId}/insights`, { metric: name, period, since, until });
                return single.data?.[0] || { name, values: [] };
            } catch (metricError) {
                return { name, values: [], unavailable: metricError.message };
            }
        }));
        result = { data };
    }
    return {
        data: (result.data || []).map(metric => ({
            name: metric.name,
            title: metric.title || metric.name,
            description: metric.description || null,
            values: Array.isArray(metric.values) ? metric.values : [],
            total_value: metric.total_value?.value ?? null,
            unavailable: metric.unavailable || null
        })),
        paging: { next: Boolean(result.paging?.next), after: result.paging?.cursors?.after || null }
    };
}

async function mediaPage({ after, limit = 18 } = {}) {
    const { accountId } = credentials();
    const safeLimit = Math.min(50, Math.max(1, Number(limit) || 18));
    const result = await request(`${accountId}/media`, {
        fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count',
        limit: safeLimit,
        after
    });
    const posts = await Promise.all((result.data || []).map(async post => {
        let insights = null;
        try {
            const metrics = await request(`${post.id}/insights`, {
                metric: 'reach,views,likes,comments,saved,shares'
            });
            insights = Object.fromEntries((metrics.data || []).map(m => [m.name, m.values?.[0]?.value ?? m.value ?? null]));
        } catch (error) {
            insights = { unavailable: error.message };
        }
        return { ...post, insights };
    }));
    return { data: posts, paging: { next: Boolean(result.paging?.next), after: result.paging?.cursors?.after || null } };
}

async function stories() {
    const { accountId } = credentials();
    const edge = await request(`${accountId}/stories`);
    const entries = (edge.data || []).filter(item => /^\d+$/.test(String(item.id || ''))).slice(0, 25);
    const data = await Promise.all(entries.map(async item => {
        let media = item;
        try { media = { ...item, ...await request(String(item.id), { fields: 'id,caption,media_type,media_product_type,media_url,thumbnail_url,permalink,timestamp,like_count,comments_count' }) }; } catch { /* Keep the official edge result if optional media fields are unavailable. */ }
        try {
            const result = await request(`${item.id}/insights`, { metric: 'reach,views,likes,comments,shares,saved' });
            media.insights = Object.fromEntries((result.data || []).map(metric => [metric.name, metric.values?.[0]?.value ?? metric.value ?? null]));
        } catch (error) { media.insights = { unavailable: error.message }; }
        return media;
    }));
    return { data };
}

async function checkConnection() {
    try {
        const data = await profile();
        return { connected: true, username: data.username, checkedAt: new Date().toISOString() };
    } catch (error) {
        const tokenRejected = error instanceof InstagramApiError && error.metaCode === 190;
        return { connected: false, tokenRejected, message: error instanceof InstagramApiError
            ? error.message : 'Не удалось связаться с Instagram.', checkedAt: new Date().toISOString() };
    }
}

async function conversations({ after, limit = 30 } = {}) {
    const { accountId } = credentials();
    const result = await request(`${accountId}/conversations`, {
        platform: 'instagram', fields: 'id,updated_time,participants,unread_count', limit: Math.min(50, Math.max(1, Number(limit) || 30)), after
    });
    return { data: result.data || [], paging: { next: Boolean(result.paging?.next), after: result.paging?.cursors?.after || null } };
}

async function conversationMessages(id, { after, limit = 30 } = {}) {
    if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,512}$/.test(id)) {
    throw new InstagramApiError('Некорректный ID диалога.', { status: 400 });
}
    const result = await request(`${id}/messages`, { fields: 'id,created_time,from,to,message,attachments,reply_to', limit: Math.min(50, Math.max(1, Number(limit) || 30)), after });
    return { data: result.data || [], paging: { next: Boolean(result.paging?.next), after: result.paging?.cursors?.after || null } };
}

async function sendMessage(recipientId, text) {
    const { accountId } = credentials();
    if (!/^\d+$/.test(String(recipientId)) || typeof text !== 'string' || !text.trim() || text.length > 1000) {
        throw new InstagramApiError('Проверьте получателя и текст сообщения.', { status: 400 });
    }
    return request(`${accountId}/messages`, { recipient: { id: recipientId }, message: { text: text.trim() } }, AbortSignal.timeout(20000), 'POST');
}

async function sendMediaMessage(recipientId, mediaType, mediaUrl) {
    const { accountId } = credentials();
    const type=String(mediaType||'').toLowerCase();
    let url;try{url=new URL(mediaUrl)}catch{throw new InstagramApiError('Не удалось подготовить файл для Direct.',{status:400})}
    if(!/^\d+$/.test(String(recipientId))||!['image','video'].includes(type)||url.protocol!=='https:')throw new InstagramApiError('Проверьте получателя и медиафайл.',{status:400});
    return request(`${accountId}/messages`,{recipient:{id:String(recipientId)},message:{attachment:{type,payload:{url:url.href}}}},AbortSignal.timeout(30000),'POST');
}

async function comments(mediaId, { after, limit = 30 } = {}) {
    if (!/^\d+$/.test(String(mediaId))) throw new InstagramApiError('Некорректный ID публикации.', { status: 400 });
    const result = await request(`${mediaId}/comments`, { fields: 'id,text,username,timestamp,like_count,hidden,from,parent_id,replies{id,text,username,timestamp}', limit: Math.min(50, Math.max(1, Number(limit) || 30)), after });
    return { data: result.data || [], paging: { next: Boolean(result.paging?.next), after: result.paging?.cursors?.after || null } };
}

async function replyToComment(commentId, text) {
    if (!/^\d+$/.test(String(commentId)) || typeof text !== 'string' || !text.trim() || text.length > 2000) throw new InstagramApiError('Проверьте комментарий и текст ответа.', { status: 400 });
    return request(`${commentId}/replies`, { message: text.trim() }, AbortSignal.timeout(15000), 'POST');
}

async function setCommentHidden(commentId, hidden) {
    if (!/^\d+$/.test(String(commentId)) || typeof hidden !== 'boolean') throw new InstagramApiError('Некорректный комментарий или статус.', { status: 400 });
    return request(String(commentId), { hide: hidden }, AbortSignal.timeout(15000), 'POST');
}

async function deleteComment(commentId) {
    if (!/^\d+$/.test(String(commentId))) throw new InstagramApiError('Некорректный ID комментария.', { status: 400 });
    return request(String(commentId), {}, AbortSignal.timeout(15000), 'DELETE');
}

async function createMediaContainer({ caption = '', mediaUrl, mediaType = 'IMAGE', mimeType = '' }) {
    const { accountId } = credentials();
    const type = String(mediaType).toUpperCase();
    if (!['IMAGE', 'VIDEO', 'REELS', 'STORIES'].includes(type)) throw new InstagramApiError('Поддерживаются IMAGE, VIDEO, REELS и STORIES.', { status: 400 });
    let url;
    try { url = new URL(mediaUrl); } catch { throw new InstagramApiError('Укажите публичный HTTPS URL медиафайла.', { status: 400 }); }
    if (url.protocol !== 'https:') throw new InstagramApiError('Instagram принимает медиа по HTTPS.', { status: 400 });
    if (type === 'STORIES') {
        const detected=mimeType||(/\.(?:jpg|jpeg|png)$/i.test(url.pathname)?'image/jpeg':/\.mp4$/i.test(url.pathname)?'video/mp4':'');
        if(!['image/jpeg','image/png','video/mp4'].includes(detected))throw new InstagramApiError('Для Stories используйте JPG, PNG или MP4.',{status:400});
        return request(`${accountId}/media`, { media_type:'STORIES', ...(detected==='video/mp4'?{video_url:url.href}:{image_url:url.href}) }, AbortSignal.timeout(20000), 'POST');
    }
    return request(`${accountId}/media`, {
        caption: String(caption).slice(0, 2200),
        ...(type === 'IMAGE' ? { image_url: url.href } : { video_url: url.href, media_type: type === 'REELS' ? 'REELS' : 'VIDEO' })
    }, AbortSignal.timeout(20000), 'POST');
}

async function createCarouselItem({ mediaUrl, mimeType }) {
    const { accountId } = credentials();
    let url;
    try { url = new URL(mediaUrl); } catch { throw new InstagramApiError('Для карусели нужны HTTPS URL.', { status: 400 }); }
    if (url.protocol !== 'https:' || !['image/jpeg','image/png','video/mp4'].includes(mimeType)) throw new InstagramApiError('Карусель поддерживает JPG, PNG и MP4 по HTTPS.', { status: 400 });
    return request(`${accountId}/media`, {
        is_carousel_item: true,
        ...(mimeType === 'video/mp4' ? { media_type: 'VIDEO', video_url: url.href } : { image_url: url.href })
    }, AbortSignal.timeout(20000), 'POST');
}

async function createCarouselContainer({ caption = '', children }) {
    const { accountId } = credentials();
    if (!Array.isArray(children) || children.length < 2 || children.length > 10 || children.some(id => !/^\d+$/.test(String(id)))) throw new InstagramApiError('Карусель должна содержать от 2 до 10 подготовленных элементов.', { status: 400 });
    return request(`${accountId}/media`, { media_type: 'CAROUSEL', children: children.join(','), caption: String(caption).slice(0,2200) }, AbortSignal.timeout(20000), 'POST');
}

async function mediaContainerStatus(id) {
    if (!/^\d+$/.test(String(id))) throw new InstagramApiError('Некорректный ID медиаконтейнера.', { status: 400 });
    return request(String(id), { fields: 'id,status_code,status' });
}

async function publishContainer(id) {
    const { accountId } = credentials();
    if (!/^\d+$/.test(String(id))) throw new InstagramApiError('Некорректный ID медиаконтейнера.', { status: 400 });
    return request(`${accountId}/media_publish`, { creation_id: id }, AbortSignal.timeout(20000), 'POST');
}

module.exports = { InstagramApiError, profile, accountInsights, mediaPage, stories, checkConnection, conversations, conversationMessages, sendMessage, sendMediaMessage, comments, replyToComment, setCommentHidden, deleteComment, createMediaContainer, createCarouselItem, createCarouselContainer, mediaContainerStatus, publishContainer };
