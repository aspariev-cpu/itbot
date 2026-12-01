const managerRoot = location.pathname.startsWith('/manager/') ? '/manager' : '';
const managerUrl = path => managerRoot + path;
const managerFetch = (url, options) => fetch(url.startsWith('/api/') ? managerUrl(url) : url, options);
const $ = id => document.getElementById(id);
const fmt = value => value == null ? '—' : Number(value).toLocaleString('ru-RU');
const metric = (post, key) => post.insights && !post.insights.unavailable ? post.insights[key] ?? (key === 'likes' ? post.like_count : key === 'comments' ? post.comments_count : null) : null;
let profile, posts = [], nextAfter = null, chartA, chartB, selectedView = 'overview', lastBusinessReport = null, canPublish = false, canManageSettings = false, canUseAi = false, refreshActiveDirect, refreshActiveCalendar;
async function refreshNotificationCount(){const button=document.querySelector('#nav [data-view="notifications"]');if(!button)return;let badge=button.querySelector('.notification-badge');if(!badge){badge=document.createElement('span');badge.className='notification-badge';button.append(badge)}try{const d=await api('/api/notifications/unread-count');badge.textContent=d.count>99?'99+':d.count?String(d.count):'';badge.hidden=!d.count}catch{badge.hidden=true}}
const titles = { overview: 'Обзор', posts: 'Публикации', analytics: 'Аналитика', telegram: 'Telegram', direct: 'Instagram Direct', clients: 'Клиенты', pipeline: 'Воронка продаж', requests: 'Заявки', create: 'Создать публикацию', reels: 'Reels', stories: 'Stories', comments: 'Комментарии', calendar: 'Календарь', library: 'Медиатека', ai: 'Искусственный интеллект', settings: 'Настройки', staff:'Сотрудники', knowledge:'База знаний', automation:'Автоматизация', notifications:'Уведомления', audit:'Журнал действий', integrations:'Интеграции', status:'Состояние системы' };
async function loadBusinessAnalytics(){
 const from=$('businessFrom')?.value,to=$('businessTo')?.value;if(!from||!to){showNotice('Выберите начало и конец периода.');return}
 try{const d=await api(`/api/analytics/business?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`);lastBusinessReport=d;$('businessSummary').innerHTML=[['Новые клиенты',d.summary.new_clients],['Заявки',d.summary.requests],['Сделки',d.summary.deals],['Завершённые сделки',d.summary.completed_deals],['Подтверждённая выручка',d.summary.confirmed_revenue==null?null:`${fmt(d.summary.confirmed_revenue)} ₽`],['Потенциальная сумма',d.summary.potential_value==null?null:`${fmt(d.summary.potential_value)} ₽`],['Запросы ИИ',d.aiUsage.requests],['Ошибки ИИ',d.aiUsage.errors]].map(([label,value])=>`<article class="stat-card"><span>${esc(label)}</span><strong class="stat-value">${value==null?'—':typeof value==='number'?fmt(value):esc(value)}</strong></article>`).join('');$('businessCategories').innerHTML=d.requestsByCategory.map(x=>`<div class="client-row"><span>${esc(x.category)}</span><b>${fmt(x.count)}</b></div>`).join('')||'<p class="muted">Нет заявок за этот период.</p>';$('businessSources').innerHTML=d.clientsBySource.map(x=>`<div class="client-row"><span>${esc(x.source||'Не указан')}</span><b>${fmt(x.count)}</b></div>`).join('')||'<p class="muted">Нет новых клиентов за этот период.</p>';$('businessEmployees').innerHTML=d.employeeActivity.map(x=>`<div class="client-row"><span>${esc(x.actor)}</span><b>${fmt(x.audit_events)} действий в журнале</b></div>`).join('')||'<p class="muted">Нет действий в журнале за этот период.</p>';$('businessAvailability').textContent=`ИИ: ${fmt(d.aiUsage.input_tokens)} входных и ${fmt(d.aiUsage.output_tokens)} выходных токенов. ${d.availability.reason}`;$('businessExport').disabled=false}catch(e){showNotice(e)}
}
async function loadAccountInsights(){const form=$('accountInsightsForm');if(!form)return;const data=Object.fromEntries(new FormData(form));const params=new URLSearchParams({period:data.period});if(data.period!=='lifetime'){if(data.since)params.set('since',data.since);if(data.until)params.set('until',data.until)}$('accountInsightsState').textContent='Запрашиваем доступную статистику аккаунта…';try{const result=await api('/api/instagram/account-insights?'+params.toString());const rows=[];for(const metric of result.data){if(metric.values.length){for(const point of metric.values)rows.push([metric.title,point.end_time?new Date(point.end_time).toLocaleDateString('ru-RU'):'—',point.value])}else if(metric.unavailable)rows.push([metric.title,'Недоступно',metric.unavailable]);else if(metric.total_value!==null)rows.push([metric.title,'Итого',metric.total_value])} $('accountInsightsRows').innerHTML=rows.map(([name,date,value])=>`<tr><td>${esc(name)}</td><td>${esc(date)}</td><td>${value==null?'—':esc(fmt(value))}</td></tr>`).join('')||'<tr><td colspan="3">Meta не вернула значения для выбранного периода.</td></tr>';$('accountInsightsState').textContent=rows.length?`Получено метрик: ${rows.length}. Источник: Instagram Graph API.`:'Для выбранного периода доступных значений нет.'}catch(error){$('accountInsightsState').textContent=error.message;$('accountInsightsRows').innerHTML=''}}
function exportBusinessCsv(){if(!lastBusinessReport)return;const r=lastBusinessReport,rows=[['Раздел','Показатель','Значение'],['Период','С',r.from],['Период','По',r.to],...Object.entries(r.summary).map(([k,v])=>['Сводка',k,v??'']),...r.requestsByCategory.map(x=>['Заявки по услугам',x.category,x.count]),...r.clientsBySource.map(x=>['Клиенты по источникам',x.source||'Не указан',x.count]),...r.employeeActivity.map(x=>['Активность сотрудников',x.actor,x.audit_events]),...Object.entries(r.aiUsage).map(([k,v])=>['Использование ИИ',k,v??''])];const csv=rows.map(row=>row.map(v=>`"${String(v).replace(/"/g,'""')}"`).join(';')).join('\r\n');const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download=`itcherkessk-business-${r.from}-${r.to}.csv`;a.click();URL.revokeObjectURL(url)}
function exportPostAnalytics(){const headers=['Instagram ID','Дата','Тип','Описание','Охват','Просмотры','Лайки','Комментарии','Репосты','Сохранения','Ссылка'];const rows=[headers,...posts.map(p=>[p.id,p.timestamp,p.media_product_type||p.media_type,p.caption,metric(p,'reach'),metric(p,'views'),metric(p,'likes'),metric(p,'comments'),metric(p,'shares'),metric(p,'saved'),p.permalink])];const cell=v=>{let s=String(v??'');if(/^[\s\u0000-\u001f]*[=+\-@]/.test(s))s="'"+s;return `"${s.replace(/"/g,'""')}"`};const csv=rows.map(row=>row.map(cell).join(';')).join('\r\n'),url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'})),a=document.createElement('a');a.href=url;a.download='itcherkessk-instagram-post-analytics.csv';a.click();URL.revokeObjectURL(url)}
function showNotice(message) { if (message instanceof Error) console.error('[Manager]', message); const el = $('notice'); if (!el) return; el.textContent = message instanceof Error ? message.message : String(message); el.classList.remove('hidden'); }
function esc(text = '') { return String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); }
async function api(url, options = {}) {
    const r = await managerFetch(url, { ...options, headers: { Accept: 'application/json', ...options.headers } });
    let data;
    try { data = await r.json(); } catch {
        if (r.status === 401) location.assign(managerUrl('/login'));
        throw Error('Сервер вернул неожиданный ответ (HTTP ' + r.status + ').');
    }
    if (!r.ok) {
        if (r.status === 401 && !data?.meta) location.assign(managerUrl('/login'));
        const meta = data?.meta;
        const diagnostics = meta ? [meta.httpStatus == null ? '' : 'HTTP Meta ' + meta.httpStatus, meta.code == null ? '' : 'код ' + meta.code,
            meta.subcode == null ? '' : 'подкод ' + meta.subcode, meta.description].filter(Boolean).join(' · ') : '';
        const error = Error([data?.error || 'Запрос не выполнен', diagnostics,
            data?.uncertain ? 'Проверьте переписку перед новой попыткой.' : ''].filter(Boolean).join(' — '));
        error.status = r.status;
        error.uncertain = Boolean(data?.uncertain);
        error.apiResponse = true;
        throw error;
    }
    return data;
}

async function directAttempt(thread, payload) {
    const message = typeof payload === 'string' ? new TextEncoder().encode(payload) : await payload.arrayBuffer();
    const kind = typeof payload === 'string' ? 'text' : payload.type;
    const hash = await crypto.subtle.digest('SHA-256', message);
    const signature = [...new Uint8Array(hash)].map(value => value.toString(16).padStart(2,'0')).join('');
    const cacheKey = ['direct-send',thread.id,kind,signature].join(':');
    const requestId = sessionStorage.getItem(cacheKey) || crypto.randomUUID();
    sessionStorage.setItem(cacheKey,requestId);
    return { requestId, finish: () => sessionStorage.removeItem(cacheKey) };
}
function renderPost(p) { const img = p.media_type === 'VIDEO' ? p.thumbnail_url : p.media_url; const title = (p.caption || 'Без описания').slice(0, 110); const i = p.insights || {}; return `<article class="post-card"><a class="post-image" href="${esc(p.permalink || '#')}" target="_blank" rel="noopener">${img ? `<img src="${esc(img)}" loading="lazy" alt="">` : '<span class="image-placeholder">ITC</span>'}<span class="media-chip">${esc(p.media_product_type || p.media_type || 'MEDIA')}</span></a><div class="post-copy"><p class="post-caption">${esc(title)}</p><div class="post-date">${p.timestamp ? new Date(p.timestamp).toLocaleDateString('ru-RU') : '—'}</div><div class="post-metrics"><span>◉ ${fmt(metric(p,'reach'))}</span><span>♡ ${fmt(metric(p,'likes'))}</span><span>▤ ${fmt(metric(p,'comments'))}</span></div><div class="post-submetrics"><span>Просмотры ${fmt(metric(p,'views'))}</span><span>Сохранения ${fmt(metric(p,'saved'))}</span></div></div></article>`; }
function updateViews() { $('postGrid').innerHTML = posts.slice(0, 6).map(renderPost).join('') || '<p class="muted">Instagram не вернул публикации.</p>'; $('allPosts').innerHTML = posts.map(renderPost).join(''); const items = posts.slice(0, 4); $('recentPosts').innerHTML = items.map(p => `<a class="recent-item" href="${esc(p.permalink||'#')}" target="_blank" rel="noopener"><span class="recent-thumb">${p.thumbnail_url||p.media_url ? `<img src="${esc(p.thumbnail_url||p.media_url)}" alt="">` : 'IC'}</span><span class="recent-detail"><b>${esc((p.caption||'Публикация без описания').slice(0,45))}</b><small>${esc(p.media_product_type||p.media_type||'')} · ${p.timestamp?new Date(p.timestamp).toLocaleDateString('ru-RU'):''}</small></span><span class="recent-reach">${fmt(metric(p,'reach'))}<small>охват</small></span></a>`).join('') || '<p class="muted">Нет публикаций.</p>'; const sums = key => posts.reduce((s,p)=>s+(Number(metric(p,key))||0),0); $('reach').textContent=fmt(sums('reach')); $('engagement').textContent=fmt(sums('likes')+sums('comments')); $('aReach').textContent=fmt(sums('reach')); $('aViews').textContent=fmt(sums('views')); $('aLikes').textContent=fmt(sums('likes')); $('aSaves').textContent=fmt(sums('saved')); $('analyticsRows').innerHTML=posts.map(p=>`<tr><td><a href="${esc(p.permalink||'#')}" target="_blank" rel="noopener">${esc((p.caption||'Без описания').slice(0,40))}</a></td><td>${esc(p.media_product_type||p.media_type||'—')}</td><td>${fmt(metric(p,'reach'))}</td><td>${fmt(metric(p,'views'))}</td><td>${fmt(metric(p,'likes'))}</td><td>${fmt(metric(p,'comments'))}</td><td>${fmt(metric(p,'shares'))}</td><td>${fmt(metric(p,'saved'))}</td></tr>`).join(''); drawCharts(); }
function drawCharts() { const make = id => { const canvas=$(id); if(!canvas||!window.Chart) return null; return new Chart(canvas,{type:'bar',data:{labels:posts.slice(0,8).map(p=>p.timestamp?new Date(p.timestamp).toLocaleDateString('ru-RU',{day:'numeric',month:'short'}):''),datasets:[{label:'Охват',data:posts.slice(0,8).map(p=>metric(p,'reach')) ,backgroundColor:'#8b78ff',borderRadius:6},{label:'Просмотры',data:posts.slice(0,8).map(p=>metric(p,'views')),backgroundColor:'#45c8ad',borderRadius:6}]},options:{responsive:true,maintainAspectRatio:false,plugins:{legend:{labels:{color:'#9da2b7',usePointStyle:true}}},scales:{x:{ticks:{color:'#777d95'},grid:{display:false}},y:{ticks:{color:'#777d95'},grid:{color:'rgba(255,255,255,.06)'}}}}}); }; if(chartA)chartA.destroy();if(chartB)chartB.destroy();chartA=make('postChart');chartB=make('analyticsChart');$('chartEmpty').classList.toggle('hidden',posts.length>0);$('analyticsEmpty').classList.toggle('hidden',posts.length>0); }
async function loadProfile() { try { profile=await api('/api/instagram/profile'); $('profileName').textContent='@'+(profile.username||''); $('profileBio').textContent=profile.biography||'Профессиональный аккаунт Instagram'; $('followers').textContent=fmt(profile.followers_count); $('mediaCount').textContent=fmt(profile.media_count); if(profile.profile_picture_url)$('profileAvatar').innerHTML=`<img src="${esc(profile.profile_picture_url)}" alt="">`; if(profile.username)$('profileLink').href=`https://instagram.com/${encodeURIComponent(profile.username)}`; $('connectionText').textContent='Instagram подключён'; $('connectionDot').classList.add('online'); } catch(e){ $('connectionText').textContent='Instagram недоступен'; showNotice(e); } }
async function loadPosts(after) { try { const page=await api('/api/instagram/media?limit=18'+(after?'&after='+encodeURIComponent(after):'')); posts=after?posts.concat(page.data):page.data; nextAfter=page.paging.after; updateViews(); $('loadMore').classList.toggle('hidden',!page.paging.next);$('loadMoreAll').classList.toggle('hidden',!page.paging.next); } catch(e){ showNotice(e); } }
async function mountDirectAiSettings(panel) {
    const card = document.createElement('section');
    card.className = 'panel ai-simulation';
    card.innerHTML = [
        '<h2>ИИ в Instagram Direct</h2>',
        '<form class="draft-form">',
        '<label class="ai-knowledge-toggle"><input type="checkbox" name="enabled"> Разрешить автоматические ответы</label>',
        '<label>Режим по умолчанию для диалогов без индивидуального выбора<select name="newMode">',
        '<option value="off">Выключен</option><option value="assistant">Помощник менеджера</option>',
        '<option value="approval">Черновик для подтверждения</option><option value="auto">Автоматический</option></select></label>',
        '<button class="button primary" type="submit">Сохранить настройки Direct</button>',
        '<p class="muted" role="status">Загрузка настроек…</p></form>'
    ].join('');
    panel.prepend(card);
    const form = card.querySelector('form');
    const feedback = card.querySelector('[role="status"]');
    const submit = form.querySelector('button');
    submit.disabled = true;
    try {
        const state = await api('/api/direct-ai/settings');
        form.elements.enabled.checked = state.enabled && state.automaticAvailable;
        form.elements.enabled.disabled = !state.automaticAvailable;
        form.elements.newMode.value = state.newMode;
        feedback.textContent = state.automaticAvailable
            ? 'Автоответы работают только в диалогах с режимом «Автоматический».'
            : 'Разрешение на автоответы не задано в Render.';
        submit.disabled = false;
    } catch (error) {
        feedback.textContent = error.message;
    }
    form.onsubmit = async event => {
        event.preventDefault();
        const enabled = form.elements.enabled.checked;
        const newMode = form.elements.newMode.value;
        if (enabled && !confirm('Разрешить ИИ автоматически отвечать в Instagram Direct?')) return;
        submit.disabled = true;
        try {
            await api('/api/direct-ai/settings', {
                method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled, newMode })
            });
            feedback.textContent = enabled ? 'Автоответы разрешены.' : 'Автоответы выключены.';
        } catch (error) {
            feedback.textContent = error.message;
        } finally {
            submit.disabled = false;
        }
    };
}


function mountAiSimulation(root) {
    const provider = root.querySelector('#aiProvider');
    const model = root.querySelector('#aiModel');
    const panel = document.createElement('section');
    panel.className = 'panel ai-simulation';
    panel.innerHTML = [
        '<h2>Тестовый диалог</h2>',
        '<p class="muted">Используется основная модель, выбранная выше. Запросы расходуют её квоту. Вводите тестовые данные.</p>',
        '<form class="draft-form">',
        '<label>Сценарий<select name="scenario"><option value="conversation">Ответ клиенту</option><option value="request">Подготовка заявки</option></select></label>',
        '<label>Инструкции для проверки<textarea name="instructions" rows="2" maxlength="1200" placeholder="Например, задавай по одному вопросу"></textarea></label>',
        '<label class="ai-knowledge-toggle"><input name="knowledge" type="checkbox" checked> Использовать базу знаний</label>',
        '<div class="ai-transcript" role="log" aria-label="Тестовая переписка"></div>',
        '<label>Сообщение от клиента<textarea name="message" rows="3" required maxlength="1200"></textarea></label>',
        '<div class="inline-form"><button class="button primary" type="submit">Получить тестовый ответ</button>',
        '<button class="button" type="button" data-reset>Сбросить переписку</button></div>',
        '<p class="muted" role="status">Модель учитывает до восьми предыдущих обменов сообщениями.</p>',
        '</form>'
    ].join('');
    root.querySelector('#aiCompareResults').closest('section').before(panel);
    const form = panel.querySelector('form');
    const transcript = panel.querySelector('.ai-transcript');
    const status = panel.querySelector('[role="status"]');
    const submit = form.querySelector('[type="submit"]');
    const reset = form.querySelector('[data-reset]');
    const fields = form.elements;
    let history = [];

    const appendLine = (parent, tag, text, className) => {
        const element = document.createElement(tag);
        if (className) element.className = className;
        element.textContent = text;
        parent.append(element);
        return element;
    };

    reset.onclick = () => {
        history = [];
        transcript.replaceChildren();
        fields.message.value = '';
        status.textContent = 'Переписка сброшена.';
        fields.message.focus();
    };

    form.onsubmit = async event => {
        event.preventDefault();
        const message = fields.message.value.trim();
        if (!message) return;
        if (!provider.value || !model.value) {
            status.textContent = 'Выберите провайдера и модель в верхней форме.';
            return;
        }
        submit.disabled = reset.disabled = fields.message.disabled = true;
        status.textContent = 'Ожидаем ответ модели…';
        const scenario = fields.scenario.value;
        const useKnowledge = fields.knowledge.checked;
        try {
            const result = await api('/api/ai/simulate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    provider: provider.value, model: model.value, scenario, message, history,
                    instructions: fields.instructions.value, useKnowledge
                })
            });
            const turn = document.createElement('article');
            turn.className = 'ai-simulation-turn';
            appendLine(turn, 'b', 'Клиент');
            appendLine(turn, 'p', message);
            appendLine(turn, 'b', 'Ответ модели');
            appendLine(turn, 'p', result.reply);
            appendLine(turn, 'small', [
                result.provider + ' · ' + result.model,
                fmt(result.latencyMs) + ' мс',
                fmt(result.usage.inputTokens) + ' входных / ' + fmt(result.usage.outputTokens) + ' выходных токенов'
            ].join(' · '), 'muted');

            if (result.knowledge.length) {
                const details = document.createElement('details');
                appendLine(details, 'summary', 'Материалы, переданные модели');
                for (const item of result.knowledge) {
                    appendLine(details, 'b', item.category + ' · ' + item.title);
                    appendLine(details, 'p', item.excerpt);
                }
                turn.append(details);
            } else {
                appendLine(turn, 'small', useKnowledge
                    ? 'Подходящие материалы не найдены.' : 'База знаний отключена для этого запроса.', 'muted');
            }

            if (scenario === 'request' && result.request) {
                const { title, description, requirements, budget, deadline } = result.request;
                const draft = document.createElement('details');
                draft.open = true;
                appendLine(draft, 'summary', 'Тестовый черновик заявки');
                appendLine(draft, 'b', title);
                appendLine(draft, 'p', description);
                if (requirements.length) {
                    const list = document.createElement('ul');
                    for (const text of requirements) appendLine(list, 'li', text);
                    draft.append(list);
                }
                appendLine(draft, 'small', 'Бюджет — ' + (budget || 'не указан') + ' · Сроки — ' + (deadline || 'не указаны'), 'muted');
                turn.append(draft);
            } else if (scenario === 'request') {
                appendLine(turn, 'small', 'Модель запрашивает уточнения перед подготовкой заявки.', 'muted');
            }

            transcript.append(turn);
            transcript.scrollTop = transcript.scrollHeight;
            history = [...history, { message, reply: result.reply.slice(0, 1500) }].slice(-8);
            fields.message.value = '';
            status.textContent = 'Ответ получен. Добавьте следующее сообщение от клиента.';
        } catch (error) {
            status.textContent = error.message;
        } finally {
            submit.disabled = reset.disabled = fields.message.disabled = false;
            if (form.isConnected) fields.message.focus();
        }
    };
}

async function renderKnowledge(root) {
    const panel = document.createElement('article');
    panel.className = 'panel knowledge-panel';
    panel.innerHTML = `<h2>Единая база знаний ITCherkessk</h2><p class="muted">Вставьте один документ. Разделяйте темы заголовками # или ##. ИИ подбирает подходящие фрагменты из всего текста.</p>
        <form class="draft-form"><label>Основной документ<textarea name="body" rows="22" maxlength="50000" required></textarea></label>
        <p data-length class="muted"></p><label>Импорт TXT, MD, PDF, DOCX<input type="file" accept=".txt,.md,.pdf,.docx" data-file></label>
        <div class="inline-form"><button type="button" class="button" data-import>Извлечь текст</button><button class="button primary" type="submit">Сохранить документ</button><button type="button" class="button" data-export>Экспорт TXT</button><button type="button" class="button" data-versions>История версий</button></div>
        <p data-status role="status" class="muted">Загрузка…</p></form><div data-history></div><details><summary>Предыдущие отдельные материалы</summary><div data-legacy><article class="placeholder-panel"></article></div></details>`;
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const form=panel.querySelector('form'), body=form.elements.body, feedback=panel.querySelector('[data-status]');
    const file=panel.querySelector('[data-file]'), save=form.querySelector('[type=submit]'), load=panel.querySelector('[data-import]');
    const versions=panel.querySelector('[data-versions]'), history=panel.querySelector('[data-history]');
    let current=null, busy=false;
    const updateLength=()=>panel.querySelector('[data-length]').textContent=body.value.length+' / 50 000 символов';
    const lock=value=>{busy=value;body.readOnly=value||!canManageSettings;save.disabled=load.disabled=file.disabled=value||!canManageSettings;versions.disabled=value||!current;};
    body.oninput=updateLength;
    lock(true);
    try { ({document:current}=await api('/api/knowledge/main')); body.value=current?.body||''; feedback.textContent=current?'Обновлено: '+new Date(current.updated_at).toLocaleString('ru-RU'):'Документ ещё не сохранён.'; updateLength(); lock(false); }
    catch(e){feedback.textContent=e.message;return;}
    form.onsubmit=async event=>{event.preventDefault();if(busy||!canManageSettings)return;lock(true);try{
        ({document:current}=await api('/api/knowledge/main',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:body.value,expectedUpdatedAt:current?.updated_at||null})}));
        feedback.textContent='Документ сохранён. Поиск использует новую версию.';history.replaceChildren();
    }catch(e){feedback.textContent=e.message;}finally{lock(false);}};
    load.onclick=async()=>{if(busy||!canManageSettings)return;if(!file.files[0]){feedback.textContent='Выберите файл.';return;}if(body.value.trim()&&!confirm('Заменить текст в редакторе?'))return;lock(true);try{const data=new FormData();data.append('file',file.files[0]);data.append('name',file.files[0].name);data.append('encoding','utf-8');const result=await api('/api/knowledge/import-preview',{method:'POST',body:data});body.value=result.body;updateLength();feedback.textContent=result.truncated?'Импорт ограничен 50 000 символами. Проверьте текст перед сохранением.':'Текст извлечён. Проверьте и сохраните документ.';}catch(e){feedback.textContent=e.message;}finally{lock(false);}};
    panel.querySelector('[data-export]').onclick=()=>{const url=URL.createObjectURL(new Blob([body.value],{type:'text/plain;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='ITCherkessk-knowledge.txt';a.click();URL.revokeObjectURL(url);};
    versions.onclick=async()=>{if(!current||busy)return;lock(true);try{const {data}=await api('/api/knowledge/'+encodeURIComponent(current.id)+'/versions');history.replaceChildren();for(const version of data){const row=document.createElement('details'), summary=document.createElement('summary'), text=document.createElement('p');summary.textContent=new Date(version.created_at).toLocaleString('ru-RU')+' · '+version.changed_by;text.textContent=version.body;row.append(summary,text);if(canManageSettings){const button=document.createElement('button');button.type='button';button.className='button';button.textContent='Восстановить в редактор';button.onclick=()=>{if(busy)return;if(confirm('Заменить текст редактора этой версией?')){body.value=version.body;updateLength();feedback.textContent='Версия загружена в редактор. Сохраните для применения.';}};row.append(button);}history.append(row);}}catch(e){feedback.textContent=e.message;}finally{lock(false);}};
    const legacy=panel.querySelector('[data-legacy]');
    legacy.parentElement.addEventListener('toggle',()=>{if(legacy.parentElement.open&&legacy.querySelector('.placeholder-panel'))renderLegacyKnowledge(legacy).catch(e=>{feedback.textContent=e.message;});});
}

async function renderLegacyKnowledge(root) {
    root.querySelector('.placeholder-panel').outerHTML = [
        '<article class="panel knowledge-panel">',
        '<form class="draft-form"><h2>Добавить материал</h2>',
        '<label>Заголовок<input name="title" maxlength="240" required></label>',
        '<label>Категория<input name="category" maxlength="120" value="Общее"></label>',
        '<label>Теги через запятую<input name="tags" maxlength="800"></label>',
        '<details class="knowledge-import"><summary>Загрузить документ</summary>',
        '<label>Файл TXT, PDF или DOCX до 8 МБ<input type="file" accept=".txt,.pdf,.docx" data-import-file></label>',
        '<label>Кодировка TXT<select data-import-encoding><option value="utf-8">UTF-8 / UTF-16 с BOM</option><option value="windows-1251">Windows-1251</option></select></label>',
        '<button class="button" type="button" data-import-preview>Извлечь текст</button>',
        '<p class="muted" data-import-status role="status">Проверьте извлечённый текст перед сохранением.</p></details>',
        '<label>Содержание<textarea name="body" rows="8" maxlength="50000" required></textarea></label>',
        '<div class="inline-form"><button class="button primary" type="submit">Сохранить материал</button>',
        '<button class="button hidden" type="button" data-cancel>Отменить редактирование</button></div></form>',
        '<div class="inline-form"><input type="search" aria-label="Поиск по базе знаний" placeholder="Поиск по тексту, категориям и тегам">',
        '<select aria-label="Статус материалов"><option value="">Все статусы</option>',
        '<option value="enabled">Включены</option><option value="disabled">Выключены</option></select></div>',
        '<div data-results aria-live="polite">Загрузка…</div></article>'
    ].join('');
    const panel = root.querySelector('.knowledge-panel');
    const results = panel.querySelector('[data-results]');
    const search = panel.querySelector('[type="search"]');
    const status = panel.querySelector('select[aria-label="Статус материалов"]');
    const form = panel.querySelector('form');
    const cancel = form.querySelector('[data-cancel]');
    const saveButton = form.querySelector('[type="submit"]');
    const importButton = form.querySelector('[data-import-preview]');
    const importFile = form.querySelector('[data-import-file]');
    const importEncoding = form.querySelector('[data-import-encoding]');
    const importStatus = form.querySelector('[data-import-status]');
    const importHint = importStatus.textContent;
    let documents = [];
    let editing;

    form.classList.toggle('hidden', !canManageSettings);
    const makeText = (tag, text) => {
        const element = document.createElement(tag);
        element.textContent = text;
        return element;
    };

    const resetForm = () => {
        editing = undefined;
        form.reset();
        importStatus.textContent = importHint;
        form.querySelector('h2').textContent = 'Добавить материал';
        cancel.classList.add('hidden');
    };
    cancel.onclick = resetForm;
    importFile.onchange = () => {
        importStatus.textContent = importHint;
        importEncoding.disabled = !importFile.files[0]?.name.toLowerCase().endsWith('.txt');
    };
    importFile.onchange();
    importButton.onclick = async () => {
        const file = importFile.files[0];
        if (!file) {
            importStatus.textContent = 'Сначала выберите файл.';
            return;
        }
        if (file.size > 8 * 1024 * 1024) {
            importStatus.textContent = 'Максимальный размер файла — 8 МБ.';
            return;
        }
        const source = form.elements.body.value;
        const current = editing;
        if (source.trim() && !confirm('Заменить текст в форме текстом из файла?')) return;

        importButton.disabled = saveButton.disabled = importFile.disabled = true;
        importStatus.textContent = 'Извлекаем текст…';
        try {
            const upload = new FormData();
            upload.append('file', file);
            upload.append('name', file.name);
            upload.append('encoding', file.name.toLowerCase().endsWith('.txt') ? importEncoding.value : 'utf-8');
            const data = await api('/api/knowledge/import-preview', { method: 'POST', body: upload });
            if (editing !== current || form.elements.body.value !== source) {
                importStatus.textContent = 'Форма изменилась во время обработки. Повторите импорт для текущего материала.';
                return;
            }
            if (!form.elements.title.value.trim()) form.elements.title.value = data.title;
            form.elements.body.value = data.body;
            importStatus.textContent = data.truncated
                ? 'Извлечены первые 50 000 символов. Разделите файл, если нужно импортировать остальной текст.'
                : 'Проверьте текст и нажмите «Сохранить материал».';
            if (form.isConnected) form.elements.body.focus();
        } catch (error) {
            importStatus.textContent = error.message;
        } finally {
            importButton.disabled = saveButton.disabled = importFile.disabled = false;
        }
    };
    const openVersions = async item => {
        const { data } = await api('/api/knowledge/' + encodeURIComponent(item.id) + '/versions');
        if (!panel.isConnected) return;
        const dialog = document.createElement('dialog');
        dialog.className = 'panel staff-edit-form knowledge-versions';
        dialog.append(makeText('h2', 'Версии материала «' + item.title + '»'));
        for (const version of data) {
            const details = document.createElement('details');
            details.append(
                makeText('summary', new Date(version.created_at).toLocaleString('ru-RU') + ' · ' + version.changed_by),
                makeText('p', version.title + ' · ' + version.category + ' · ' + (version.enabled ? 'включён' : 'выключен')),
                makeText('p', version.body)
            );
            dialog.append(details);
        }
        if (!data.length) dialog.append(makeText('p', 'Версий пока нет.'));
        const close = makeText('button', 'Закрыть');
        close.className = 'button';
        close.onclick = () => dialog.close();
        dialog.append(close);
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
    };

    const render = () => {
        const terms = search.value.toLocaleLowerCase('ru-RU').trim().split(/\s+/).filter(Boolean);
        const state = status.value;
        const matches = documents.filter(item => {
            if (item.category === 'Основной документ ITCherkessk') return false;
            if (state && item.enabled !== (state === 'enabled')) return false;
            const text = [item.title, item.category, item.body, ...item.tags].join(' ').toLocaleLowerCase('ru-RU');
            return terms.every(term => text.includes(term));
        });
        results.replaceChildren();
        if (!matches.length) results.append(makeText('p', documents.length ? 'Материалы не найдены.' : 'Материалов пока нет.'));
        for (const item of matches) {
            const card = document.createElement('details');
            card.className = 'comment';
            const meta = [item.category, ...item.tags].join(' · ');
            card.append(
                makeText('summary', item.title + (item.enabled ? '' : ' · выключен')),
                makeText('small', meta),
                makeText('p', item.body)
            );
            const addButton = (label, action) => {
                const button = makeText('button', label);
                button.className = 'button';
                button.onclick = async () => {
                    button.disabled = true;
                    try { await action(); } catch (error) { showNotice(error); }
                    finally { button.disabled = false; }
                };
                card.append(button);
            };
            addButton('История версий', () => openVersions(item));
            if (canManageSettings) {
                addButton('Редактировать', () => {
                    editing = item;
                    form.querySelector('h2').textContent = 'Редактировать материал';
                    form.elements.title.value = item.title;
                    form.elements.category.value = item.category;
                    form.elements.tags.value = item.tags.join(', ');
                    form.elements.body.value = item.body;
                    cancel.classList.remove('hidden');
                    form.elements.title.focus();
                });
                addButton(item.enabled ? 'Отключить' : 'Включить', async () => {
                    await api('/api/knowledge/' + encodeURIComponent(item.id), {
                        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ ...item, enabled: !item.enabled })
                    });
                    if (editing?.id === item.id) editing = { ...editing, enabled: !item.enabled };
                    await refresh();
                });
                addButton('Удалить', async () => {
                    if (!confirm('Удалить материал и его версии из базы знаний?')) return;
                    await api('/api/knowledge/' + encodeURIComponent(item.id), { method: 'DELETE' });
                    if (editing?.id === item.id) resetForm();
                    await refresh();
                });
            }
            results.append(card);
        }
    };
    const refresh = async () => {
        ({ data: documents } = await api('/api/knowledge'));
        render();
    };
    search.oninput = status.onchange = render;
    form.onsubmit = async event => {
        event.preventDefault();
        const current = editing;
        const data = Object.fromEntries(new FormData(form));
        data.tags = data.tags.split(',').map(value => value.trim()).filter(Boolean);
        if (current) data.enabled = current.enabled;
        saveButton.disabled = importButton.disabled = true;
        try {
            await api(current ? '/api/knowledge/' + encodeURIComponent(current.id) : '/api/knowledge', {
                method: current ? 'PATCH' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
            });
            if (editing === current) resetForm();
            await refresh();
        } catch (error) {
            showNotice(error);
        } finally {
            saveButton.disabled = importButton.disabled = false;
        }
    };
    await refresh();
}


async function renderAutomation(root) {
    const data = await api('/api/automations');
    if (selectedView !== 'automation' || !root.querySelector('.placeholder-panel')) return;
    const panel = document.createElement('article');
    panel.className = 'panel';
    const labels = {
        new: 'Новый', qualified: 'Квалифицирован', active: 'Активный', customer: 'Клиент',
        inactive: 'Неактивный', low: 'Низкий', normal: 'Обычный', high: 'Высокий', urgent: 'Срочный',
        in_progress: 'В работе', waiting: 'Ожидает', done: 'Выполнено', cancelled: 'Отменено'
    };
    const options = map => Object.entries(map).map(([key,value]) =>
        '<option value="' + esc(key) + '">' + esc(value) + '</option>').join('');
    const allowed = values => Object.fromEntries(values.map(value => [value, labels[value] || value]));
    const staff = Object.fromEntries(data.staff.map(item => [item.id, item.display_name]));
    const categories = allowed(data.categories);
    panel.innerHTML = [
        '<h2>Настройка сценария</h2><form class="draft-form" data-editor>',
        '<label>Название<input name="name" maxlength="120" required></label>',
        '<label>Событие<select name="triggerType">' + options(data.events) + '</select></label>',
        '<fieldset><legend>Условия · должны совпасть все</legend><div data-conditions></div>',
        '<button class="button" type="button" data-add>Добавить условие</button></fieldset>',
        '<label>Действие<select name="action">' + options(data.actions) + '</select></label>',
        '<div data-action-config></div>',
        '<label>Пауза для одного клиента, мин<input type="number" name="cooldownMinutes" min="0" max="1440" value="5" required></label>',
        '<div class="inline-form"><button class="button primary" type="submit">Сохранить</button>',
        '<button class="button hidden" data-cancel type="button">Отменить редактирование</button></div>',
        '<p class="muted" data-feedback role="status"></p></form>',
        '<h2>Сценарии</h2><div data-rules></div><h2>Журнал выполнения</h2><div data-runs></div>'
    ].join('');
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const editor = panel.querySelector('[data-editor]');
    const rules = panel.querySelector('[data-rules]');
    const runs = panel.querySelector('[data-runs]');
    const conditionList = panel.querySelector('[data-conditions]');
    const add = panel.querySelector('[data-add]');
    const cancel = panel.querySelector('[data-cancel]');
    const feedback = panel.querySelector('[data-feedback]');
    const actionConfig = panel.querySelector('[data-action-config]');
    const labelSelect = (name, label, values, optional = false) =>
        '<label>' + label + '<select name="' + name + '"' + (optional ? '' : ' required') + '>' +
        (optional ? '<option value="">Не указано</option>' : '') + options(values) + '</select></label>';
    let editedRule;
    let currentRules = data.rules;
    let currentRuns = data.runs;

    function showAction(config = {}) {
        const action = editor.elements.action.value;
        const forms = {
            create_request: labelSelect('category', 'Категория заявки', categories),
            add_tag: '<label>Тег<input name="tag" maxlength="40" required></label>',
            assign: labelSelect('employeeId', 'Сотрудник', staff),
            client_status: labelSelect('status', 'Новый статус', allowed(data.statuses)),
            send_reply: '<label>Текст ответа<textarea name="replyText" rows="4" maxlength="1000" required></textarea></label>' +
                '<p class="muted">Требуются автоответы в настройках и автоматический режим диалога.</p>',
            reminder: '<label>Напоминание<input name="reminderTitle" maxlength="240" required></label>' +
                '<label>Через сколько минут<input type="number" name="delayMinutes" min="1" max="43200" value="60" required></label>'
        };
        actionConfig.innerHTML = forms[action] || '';
        const values = { ...config, reminderTitle: config.title };
        for (const input of actionConfig.querySelectorAll('[name]')) {
            if (values[input.name] != null) input.value = values[input.name];
        }
    }

    function showAddAvailability() { add.disabled = conditionList.children.length >= 8; }
    function appendCondition(condition = { type: 'text' }) {
        if (conditionList.children.length >= 8) return;
        const row = document.createElement('div');
        row.className = 'draft-form';
        row.innerHTML = '<label>Тип условия<select data-type>' + options(data.conditionNames) +
            '</select></label><div data-fields></div><button class="button" type="button">Удалить условие</button>';
        const type = row.querySelector('[data-type]');
        const fields = row.querySelector('[data-fields]');
        type.value = condition.type;
        const showFields = (selected = {}) => {
            const lists = { clientStatus: allowed(data.statuses), priority: allowed(data.priorities),
                employee: staff, requestStatus: allowed(data.requestStatuses), requestPriority: allowed(data.priorities) };
            if (type.value === 'hours') {
                fields.innerHTML = '<div class="inline-form"><label>С<input type="time" name="from" required></label>' +
                    '<label>До<input type="time" name="to" required></label></div>' +
                    '<label>Дни недели (1 — понедельник, 7 — воскресенье)<input name="days" required></label>' +
                    '<label>Часовой пояс<input name="timezone" required></label>';
                fields.querySelector('[name="from"]').value = selected.from || '09:00';
                fields.querySelector('[name="to"]').value = selected.to || '18:00';
                fields.querySelector('[name="days"]').value = (selected.days || [1,2,3,4,5]).join(',');
                fields.querySelector('[name="timezone"]').value = selected.timezone || 'Europe/Moscow';
            } else {
                fields.innerHTML = lists[type.value] ? labelSelect('value', 'Значение', lists[type.value])
                    : '<label>Значение<input name="value" maxlength="160" required></label>';
                if (selected.value) fields.querySelector('[name="value"]').value = selected.value;
            }
        };
        type.onchange = () => showFields();
        row.querySelector('button').onclick = () => { row.remove(); showAddAvailability(); };
        showFields(condition);
        conditionList.append(row);
        showAddAvailability();
    }
    add.onclick = () => appendCondition();
    editor.elements.action.onchange = () => showAction();
    function reset() {
        editedRule = null;
        editor.reset();
        conditionList.replaceChildren();
        showAddAvailability();
        showAction();
        cancel.classList.add('hidden');
    }
    cancel.onclick = reset;

    function button(label, handler) {
        const item = document.createElement('button');
        item.className = 'button';
        item.type = 'button';
        item.textContent = label;
        item.onclick = async () => {
            item.disabled = true;
            try { await handler(); } catch (error) { showNotice(error); }
            finally { item.disabled = false; }
        };
        return item;
    }
    function preview(rule) {
        const dialog = document.createElement('dialog');
        dialog.className = 'panel staff-edit-form knowledge-versions';
        dialog.innerHTML = [
            '<h2>Предпросмотр сценария</h2><form class="draft-form"><label>Текст события<textarea name="text" rows="3" maxlength="5000"></textarea></label>',
            '<label>Категория или услуга<input name="category"></label><label>Теги через запятую<input name="tags"></label>',
            labelSelect('clientStatus', 'Статус клиента', allowed(data.statuses), true),
            labelSelect('priority', 'Приоритет', allowed(data.priorities), true),
            labelSelect('employee', 'Сотрудник', staff, true),
            labelSelect('requestStatus', 'Статус заявки', allowed(data.requestStatuses), true),
            labelSelect('requestPriority', 'Приоритет заявки', allowed(data.priorities), true),
            '<label>Время события<input type="datetime-local" name="occurredAt"></label>',
            '<label><input type="checkbox" name="hasClient" checked> Есть клиент</label>',
            '<label><input type="checkbox" name="hasInbound" checked> Событие от входящего сообщения Direct</label>',
            '<button class="button primary">Проверить условия</button></form><div data-result role="status"></div>'
        ].join('');
        dialog.append(button('Закрыть', () => dialog.close()));
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
        const form = dialog.querySelector('form');
        form.onsubmit = async event => {
            event.preventDefault();
            const sample = Object.fromEntries(new FormData(form));
            sample.hasClient = form.elements.hasClient.checked;
            sample.hasInbound = form.elements.hasInbound.checked;
            if (sample.occurredAt) sample.occurredAt = new Date(sample.occurredAt).toISOString();
            const output = dialog.querySelector('[data-result]');
            try {
                const result = await api('/api/automations/' + encodeURIComponent(rule.id) + '/test', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sample)
                });
                output.textContent = (result.matched ? 'Условия совпали.' : 'Есть несовпадения.') +
                    (!result.enabled ? ' Сценарий выключен.' : '') +
                    (!result.applicable ? ' ' + result.applicabilityReason : '') + ' Действие: ' + result.preview + '.';
                for (const check of result.checks) {
                    const item = document.createElement('p');
                    item.textContent = check.label + ' — ' + (check.matched ? 'совпало' : 'не совпало');
                    output.append(item);
                }
            } catch (error) { output.textContent = error.message; }
        };
    }
    const patch = (url, payload) => api(url, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    function draw() {
        rules.replaceChildren();
        if (!currentRules.length) rules.textContent = 'Сценариев пока нет.';
        for (const rule of currentRules) {
            const row = document.createElement('div');
            row.className = 'client-row';
            const title = document.createElement('b');
            title.textContent = rule.name + ' · ' + data.events[rule.trigger_type] + ' · ' + data.actions[rule.action];
            const url = '/api/automations/' + encodeURIComponent(rule.id);
            row.append(title, button('Предпросмотр', () => preview(rule)), button('Редактировать', () => {
                editedRule = rule;
                editor.elements.name.value = rule.name;
                editor.elements.triggerType.value = rule.trigger_type;
                editor.elements.action.value = rule.action;
                editor.elements.cooldownMinutes.value = rule.config?.cooldownMinutes ?? (rule.action === 'telegram' ? 1 : 0);
                showAction(rule.config);
                conditionList.replaceChildren();
                if (rule.keyword) appendCondition({ type: 'text', value: rule.keyword });
                for (const condition of rule.config?.conditions || []) appendCondition(condition);
                showAddAvailability();
                cancel.classList.remove('hidden');
                editor.elements.name.focus();
            }), button(rule.enabled ? 'Отключить' : 'Включить', async () => {
                await patch(url + '/enabled', { enabled: !rule.enabled });
                await refresh();
            }), button('Удалить', async () => {
                if (!confirm('Удалить сценарий и его журнал?')) return;
                await api(url, { method: 'DELETE' });
                if (editedRule?.id === rule.id) reset();
                await refresh();
            }));
            rules.append(row);
        }
        runs.replaceChildren();
        if (!currentRuns.length) runs.textContent = 'Запусков пока нет.';
        const states = { done: 'Выполнено', failed: 'Ошибка', skipped: 'Пропуск', processing: 'В работе',
            queued: 'В очереди', running: 'В работе', cancelled: 'Отменено', draft: 'Черновик',
            sending: 'Отправляется', sent: 'Отправлено', handoff: 'Передано менеджеру' };
        for (const run of currentRuns) {
            const row = document.createElement('p');
            row.textContent = [run.name, data.events[run.event_type], states[run.state],
                run.delivery_state && ('Telegram: ' + states[run.delivery_state]),
                run.direct_state && ('Direct: ' + states[run.direct_state]),
                run.result?.reason || run.result?.error, new Date(run.created_at).toLocaleString('ru-RU')].filter(Boolean).join(' · ');
            runs.append(row);
        }
    }
    async function refresh() {
        const result = await api('/api/automations');
        currentRules = result.rules;
        currentRuns = result.runs;
        draw();
    }
    editor.onsubmit = async event => {
        event.preventDefault();
        const { name, triggerType, action, cooldownMinutes } = Object.fromEntries(new FormData(editor));
        const conditions = [...conditionList.children].map(row => {
            const type = row.querySelector('[data-type]').value;
            const value = key => row.querySelector('[name="' + key + '"]').value;
            return type === 'hours'
                ? { type, from: value('from'), to: value('to'), days: value('days').split(',').map(Number), timezone: value('timezone').trim() }
                : { type, value: value('value') };
        });
        const actionData = Object.fromEntries([...actionConfig.querySelectorAll('[name]')].map(input => [input.name, input.value]));
        const payload = { ...actionData, name, triggerType, action, cooldownMinutes, conditions };
        const submit = editor.querySelector('[type="submit"]');
        submit.disabled = true;
        try {
            if (editedRule) await patch('/api/automations/' + encodeURIComponent(editedRule.id), payload);
            else await api('/api/automations', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
            feedback.textContent = 'Сценарий сохранён.';
            reset();
            await refresh();
        } catch (error) { feedback.textContent = error.message; }
        finally { submit.disabled = false; }
    };
    showAction();
    draw();
}


async function renderPipeline(root) {
    const panel = document.createElement('article');
    panel.className = 'panel';
    panel.innerHTML = [
        '<div class="inline-form"><button class="button primary" data-create>Новая сделка</button>',
        '<button class="button" data-stages>Настроить этапы</button><a class="button" data-export>Скачать CSV</a></div>',
        '<form class="inline-form" data-filters><label>Ответственный<select name="owner"></select></label>',
        '<label>Созданы с<input name="from" type="date"></label><label>По<input name="to" type="date"></label>',
        '<button class="button">Применить</button></form><p role="status" data-stats></p><div class="deal-board" data-board></div>'
    ].join('');
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const board = panel.querySelector('[data-board]');
    const filters = panel.querySelector('[data-filters]');
    const stats = panel.querySelector('[data-stats]');
    let data, dragId, revision = 0;
    const types = { open: 'В работе', won: 'Успешно', lost: 'Отказ' };
    const query = () => new URLSearchParams([...new FormData(filters)].filter(([, value]) => value)).toString();
    const json = (path, method, body) => api(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    const option = (id, label, selected) => '<option value="' + esc(id) + '"' +
        (String(id) === String(selected ?? '') ? ' selected' : '') + '>' + esc(label) + '</option>';
    const dealUrl = id => '/api/deals/' + encodeURIComponent(id);
    const button = (name, callback) => {
        const element = document.createElement('button');
        element.type = 'button';
        element.className = 'button';
        element.textContent = name;
        element.onclick = async () => {
            element.disabled = true;
            try { await callback(); } catch (error) { showNotice(error); }
            finally { element.disabled = false; }
        };
        return element;
    };
    function openDialog(html) {
        const dialog = document.createElement('dialog');
        dialog.className = 'panel staff-edit-form knowledge-versions';
        dialog.innerHTML = html;
        dialog.append(button('Закрыть', () => dialog.close()));
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
        return dialog;
    }
    function localTime(iso) {
        if (!iso) return '';
        const date = new Date(iso);
        date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
        return date.toISOString().slice(0,16);
    }
    async function openDeal(item) {
        if (!data) return;
        const { data: clients } = await api('/api/clients');
        if (!panel.isConnected) return;
        const clientItems = [...clients];
        if (item?.client_id && !clientItems.some(client => String(client.id) === String(item.client_id))) {
            clientItems.push({ id: item.client_id, display_name: item.client_name });
        }
        const dialog = openDialog([
            '<h2>' + (item ? 'Карточка сделки' : 'Новая сделка') + '</h2><form class="draft-form" data-edit>',
            '<label>Название<input name="title" maxlength="240" required></label>',
            '<label>Клиент<select name="clientId">' + option('', 'Без клиента', item?.client_id) +
                clientItems.map(client => option(client.id, client.display_name || client.username || ('№' + client.id), item?.client_id)).join('') + '</select></label>',
            '<label>Ответственный<select name="ownerId">' + option('', 'Не назначен', item?.owner_id) +
                data.staff.filter(person => person.active || String(person.id) === String(item?.owner_id))
                    .map(person => option(person.id, person.display_name, item?.owner_id)).join('') + '</select></label>',
            '<label>Потенциальная сумма, ₽<input name="amount" type="number" min="0" step="0.01"></label>',
            '<label>Этап<select name="stageId">' + data.stages.filter(stage => stage.active)
                .map(stage => option(stage.id, stage.name, item?.stage_id)).join('') + '</select></label>',
            '<label>Напоминание<input name="remindAt" type="datetime-local"></label>',
            '<button class="button primary">Сохранить сделку</button></form>',
            item ? '<h3>Комментарии</h3><form class="draft-form" data-comment><textarea name="body" rows="3" maxlength="5000" required aria-label="Комментарий"></textarea>' +
                '<button class="button">Добавить комментарий</button></form><div data-notes></div><h3>История этапов</h3><div data-history></div>' : ''
        ].join(''));
        const form = dialog.querySelector('[data-edit]');
        form.elements.title.value = item?.title || '';
        form.elements.amount.value = item?.amount ?? '';
        form.elements.remindAt.value = localTime(item?.next_action_at);
        form.onsubmit = async event => {
            event.preventDefault();
            const payload = Object.fromEntries(new FormData(form));
            if (payload.remindAt) {
                payload.remindAt = payload.remindAt === localTime(item?.next_action_at)
                    ? item.next_action_at : new Date(payload.remindAt).toISOString();
            }
            const submit = form.querySelector('button');
            submit.disabled = true;
            try {
                await json(item ? dealUrl(item.id) : '/api/deals', item ? 'PATCH' : 'POST', payload);
                dialog.close();
                await refresh();
            } catch (error) { showNotice(error); }
            finally { submit.disabled = false; }
        };
        if (!item) return;
        const noteList = dialog.querySelector('[data-notes]');
        async function refreshNotes() {
            const { data: notes } = await api(dealUrl(item.id) + '/notes');
            noteList.replaceChildren();
            if (!notes.length) noteList.textContent = 'Комментариев пока нет.';
            for (const note of notes) {
                const row = document.createElement('p');
                row.textContent = note.author + ' · ' + new Date(note.created_at).toLocaleString('ru-RU') + ' — ' + note.body;
                noteList.append(row);
            }
        }
        const comment = dialog.querySelector('[data-comment]');
        comment.onsubmit = async event => {
            event.preventDefault();
            const submit = comment.querySelector('button');
            submit.disabled = true;
            try {
                await json(dealUrl(item.id) + '/notes', 'POST', { body: comment.elements.body.value });
                comment.reset();
                await refreshNotes();
            } catch (error) { showNotice(error); }
            finally { submit.disabled = false; }
        };
        const history = api(dealUrl(item.id) + '/history').then(({ data: entries }) => {
            const list = dialog.querySelector('[data-history]');
            if (!entries.length) list.textContent = 'История пока пуста.';
            for (const entry of entries) {
                const row = document.createElement('p');
                row.textContent = (entry.previous_stage || 'Создана') + ' → ' + (entry.stage || 'Без этапа') +
                    ' · ' + entry.changed_by + ' · ' + new Date(entry.changed_at).toLocaleString('ru-RU');
                list.append(row);
            }
        });
        await Promise.all([history, refreshNotes()]);
    }
    function openStages() {
        if (!data) return;
        const dialog = openDialog('<h2>Этапы воронки</h2><div data-stage-list></div><h3>Новый этап</h3><div data-stage-new></div>');
        const list = dialog.querySelector('[data-stage-list]');
        const fresh = dialog.querySelector('[data-stage-new]');
        function stageForm(stage, index) {
            const form = document.createElement('form');
            form.className = 'inline-form';
            form.innerHTML = '<label>Название<input name="name" maxlength="120" required></label>' +
                '<label>Тип<select name="outcome">' + Object.entries(types).map(([key,label]) => option(key,label,stage?.outcome)).join('') +
                '</select></label>';
            form.elements.name.value = stage?.name || '';
            async function save(move = 0, active = stage?.active) {
                if (!form.reportValidity()) return;
                const body = { ...Object.fromEntries(new FormData(form)), move, active };
                await json(stage ? '/api/deals/stages/' + encodeURIComponent(stage.id) : '/api/deals/stages', stage ? 'PATCH' : 'POST', body);
                await refresh();
                drawStages();
            }
            form.append(button(stage ? 'Сохранить' : 'Создать', () => save()));
            form.onsubmit = event => { event.preventDefault(); save().catch(error => showNotice(error)); };
            if (stage) {
                const up = button('Выше', () => save(-1));
                up.disabled = index === 0;
                const down = button('Ниже', () => save(1));
                down.disabled = index === data.stages.length - 1;
                form.append(up, down, button(stage.active ? 'Скрыть' : 'Восстановить', () => save(0,!stage.active)));
            }
            return form;
        }
        function drawStages() {
            list.replaceChildren(...data.stages.map(stageForm));
            fresh.replaceChildren(stageForm());
        }
        drawStages();
    }
    function drawBoard() {
        board.replaceChildren();
        const stages = data.stages.filter(stage => stage.active);
        if (data.deals.some(item => !stages.some(stage => String(stage.id) === String(item.stage_id)))) {
            stages.push({ id: '', name: 'Без активного этапа' });
        }
        for (const stage of stages) {
            const column = document.createElement('section');
            column.className = 'deal-column';
            if (stage.id) column.dataset.stageId = String(stage.id);
            const cards = data.deals.filter(item => stage.id ? String(item.stage_id) === String(stage.id) :
                !data.stages.some(step => step.active && String(step.id) === String(item.stage_id)));
            const title = document.createElement('h3');
            title.textContent = stage.name + ' · ' + cards.length;
            column.append(title);
            for (const item of cards) {
                const card = document.createElement('article');
                card.className = 'deal-card';
                card.draggable = true;
                card.dataset.dealId = String(item.id);
                const heading = document.createElement('b');
                heading.textContent = item.title;
                const summary = document.createElement('small');
                summary.textContent = [item.client_name || 'Без клиента', item.owner_name || 'Без ответственного',
                    item.amount == null ? '' : fmt(item.amount) + ' ₽',
                    item.next_action_at ? 'Напоминание: ' + new Date(item.next_action_at).toLocaleString('ru-RU') : ''].filter(Boolean).join(' · ');
                const select = document.createElement('select');
                select.setAttribute('aria-label', 'Перенести сделку «' + item.title + '»');
                select.innerHTML = (stage.id ? '' : option('', 'Выберите этап', '')) +
                    data.stages.filter(step => step.active).map(step => option(step.id,step.name,item.stage_id)).join('');
                select.onchange = () => move(item.id,select.value).catch(error => { showNotice(error); drawBoard(); });
                card.append(heading,summary,select,button('Карточка',() => openDeal(item)));
                column.append(card);
            }
            board.append(column);
        }
    }
    async function refresh() {
        const current = ++revision;
        const search = query();
        const result = await api('/api/deals' + (search ? '?' + search : ''));
        if (current !== revision || !panel.isConnected) return;
        data = result;
        const owner = filters.elements.owner;
        const selected = owner.value;
        owner.innerHTML = option('', 'Все сотрудники', selected) + option('none','Без ответственного', selected) +
            data.staff.map(person => option(person.id, person.display_name, selected)).join('');
        panel.querySelector('[data-export]').href = '/api/deals/export.csv' + (search ? '?' + search : '');
        const { open, won, lost, conversion } = data.stats;
        stats.textContent = 'В работе: ' + open + ' · Успешно: ' + won + ' · Отказ: ' + lost +
            ' · Успешные среди закрытых: ' + (conversion == null ? '—' : fmt(Math.round(conversion * 10) / 10) + '%');
        drawBoard();
    }
    async function move(id, stageId) {
        const item = data?.deals.find(deal => String(deal.id) === String(id));
        if (!item || !stageId || String(item.stage_id) === stageId) return;
        await json(dealUrl(id) + '/stage', 'PATCH', { stageId });
        await refresh();
    }
    board.ondragstart = event => {
        const card = event.target.closest('[data-deal-id]');
        if (!card || !event.dataTransfer) return;
        dragId = card.dataset.dealId;
        event.dataTransfer.setData('text/plain',dragId);
        event.dataTransfer.effectAllowed = 'move';
    };
    board.ondragend = () => { dragId = null; };
    board.ondragover = event => { if (dragId && event.target.closest('[data-stage-id]')) event.preventDefault(); };
    board.ondrop = event => {
        const target = event.target.closest('[data-stage-id]');
        if (!dragId || !target) return;
        event.preventDefault();
        const id = dragId;
        dragId = null;
        move(id,target.dataset.stageId).catch(error => showNotice(error));
    };
    panel.querySelector('[data-create]').onclick = () => openDeal().catch(error => showNotice(error));
    const editStages = panel.querySelector('[data-stages]');
    editStages.classList.toggle('hidden', !canManageSettings);
    editStages.onclick = openStages;
    filters.onsubmit = event => { event.preventDefault(); refresh().catch(error => showNotice(error)); };
    await refresh();
}


async function renderRequests(root) {
    const panel = document.createElement('article');
    panel.className = 'panel';
    panel.innerHTML = '<form class="inline-form"><input name="q" type="search" maxlength="120" placeholder="Поиск заявок" aria-label="Поиск заявок">' +
        '<select name="status" aria-label="Статус"></select><select name="priority" aria-label="Приоритет"></select>' +
        '<button class="button">Найти</button><button class="button primary" type="button" data-new>Новая заявка</button></form><div data-list>Загрузка…</div>';
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const filters = panel.querySelector('form');
    const list = panel.querySelector('[data-list]');
    const statuses = {new:'Новая',in_progress:'В работе',waiting:'Ожидает',done:'Готова',cancelled:'Отменена'};
    const priorities = {low:'Низкий',normal:'Обычный',high:'Высокий',urgent:'Срочный'};
    let data, revision = 0;
    const option = (id, name) => '<option value="' + esc(id) + '">' + esc(name) + '</option>';
    const options = map => Object.entries(map).map(([key,label]) => option(key,label)).join('');
    const json = (path, method, body) => api(path, {
        method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
    filters.elements.status.innerHTML = option('', 'Все статусы') + options(statuses);
    filters.elements.priority.innerHTML = option('', 'Все приоритеты') + options(priorities);
    async function refresh() {
        const current = ++revision;
        const query = new URLSearchParams([...new FormData(filters)].filter(([,value]) => value));
        const result = await api('/api/requests?' + query);
        if (current !== revision || !panel.isConnected) return;
        data = result;
        list.innerHTML = result.data.map(item => '<div class="client-row"><div><b>' + esc(item.title) +
            '</b><small>' + esc([item.category,statuses[item.status],priorities[item.priority],item.client_name || item.username,
                item.assignee || 'Без ответственного'].filter(Boolean).join(' · ')) +
            '</small></div><button class="button" data-id="' + esc(item.id) + '">Карточка</button></div>').join('') ||
            '<p>Заявки не найдены.</p>';
        if (result.truncated) list.insertAdjacentHTML('beforeend','<p class="muted">Показаны первые 200 результатов. Уточните поиск.</p>');
    }

    async function card(id) {
        if (!data) return;
        const path = id ? '/api/requests/' + encodeURIComponent(id) : '/api/requests';
        const [detail, customers, employees] = await Promise.all([
            id ? api(path) : {}, api('/api/clients'), api('/api/crm/assignees')
        ]);
        if (!panel.isConnected) return;
        const item = detail.request;
        const clients = [...customers.data];
        const staff = [...employees.data];
        if (item?.client_id && !clients.some(client => String(client.id) === String(item.client_id))) {
            clients.push({ id: item.client_id, display_name: item.client_name || item.username });
        }
        if (item?.assigned_to && !staff.some(person => String(person.id) === String(item.assigned_to))) {
            staff.push({ id: item.assigned_to, display_name: item.assignee });
        }
        const dialog = document.createElement('dialog');
        dialog.className = 'panel staff-edit-form knowledge-versions';
        dialog.innerHTML = [
            '<h2>' + (item ? 'Заявка №' + esc(item.id) : 'Новая заявка') + '</h2><form class="draft-form" data-edit>',
            '<label>Заголовок<input name="title" maxlength="240" required></label>',
            '<label>Категория<select name="category">' + data.categories.map(category => option(category,category)).join('') + '</select></label>',
            '<label>Клиент<select name="clientId">' + option('', 'Без карточки') +
                clients.map(client => option(client.id,client.display_name || client.username || '№' + client.id)).join('') + '</select></label>',
            '<label>Ответственный<select name="assignedTo">' + option('', 'Не назначен') +
                staff.map(person => option(person.id,person.display_name || '№' + person.id)).join('') + '</select></label>',
            '<label>Описание<textarea name="description" rows="3" maxlength="10000"></textarea></label>',
            '<label>Требования<textarea name="requirements" rows="3" maxlength="10000"></textarea></label>',
            item?.client_phone || item?.client_email ? '<p class="muted">Из карточки клиента: ' +
                esc([item.client_phone,item.client_email].filter(Boolean).join(' · ')) + '</p>' : '',
            '<label>Контакты и способ связи<textarea name="contactDetails" rows="2" maxlength="1500"></textarea></label>',
            '<label>Бюджет<input name="budget" type="number" min="0" step="0.01"></label>',
            '<label>Срок<input name="dueDate" type="date"></label>',
            '<label>Статус<select name="status">' + options(statuses) + '</select></label>',
            '<label>Приоритет<select name="priority">' + options(priorities) + '</select></label>',
            '<label>Черновик ТЗ<textarea name="draftBrief" rows="6" maxlength="14000"></textarea></label>',
            item && canUseAi ? '<button class="button" type="button" data-brief>Подготовить черновик из сохранённой заявки</button>' : '',
            '<button class="button primary" type="submit">Сохранить заявку</button><p role="status" data-feedback></p></form>',
            item ? '<h3>История</h3><div data-history></div><form class="draft-form" data-note>' +
                '<label>Заметка<textarea name="body" rows="2" maxlength="5000" required></textarea></label><button class="button">Добавить</button></form>' +
                (item.client_id ? '<button class="button" data-messages>Показать переписку клиента</button><div data-chat></div>' : '') : '',
            '<button class="button" type="button" data-close>Закрыть</button>'
        ].join('');
        const form = dialog.querySelector('[data-edit]');
        const feedback = dialog.querySelector('[data-feedback]');
        const fields = {
            title:item?.title, category:item?.category, clientId:item?.client_id, assignedTo:item?.assigned_to,
            description:item?.description,requirements:item?.requirements,contactDetails:item?.contact_details,budget:item?.budget,
            dueDate:item?.due_date && String(item.due_date).slice(0,10),status:item?.status || 'new',
            priority:item?.priority || 'normal',draftBrief:item?.draft_brief
        };
        for (const [key,value] of Object.entries(fields)) if (value != null) form.elements[key].value = value;
        dialog.querySelector('[data-close]').onclick = () => dialog.close();
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
        form.onsubmit = async event => {
            event.preventDefault();
            const submit = form.querySelector('[type="submit"]');
            submit.disabled = true;
            try {
                const fields = Object.fromEntries(new FormData(form));
                await json(path, item ? 'PATCH' : 'POST', { ...fields, expectedUpdatedAt: item?.updated_at });
                dialog.close();
                await refresh();
            } catch (error) { feedback.textContent = error.message; }
            finally { submit.disabled = false; }
        };
        if (!item) return;
        const append = (parent,text) => {
            const row = document.createElement('p'); row.textContent = text; parent.append(row);
        };
        const history = dialog.querySelector('[data-history]');
        const noteText = note => new Date(note.created_at).toLocaleString('ru-RU') + ' · ' + note.author + ' — ' + note.body;
        for (const entry of [
            ...detail.notes.map(note => ({ at:note.created_at,text:noteText(note) })),
            ...detail.history.map(entry => ({ at:entry.changed_at,text:new Date(entry.changed_at).toLocaleString('ru-RU') + ' · ' +
                entry.changed_by + ' · ' + (statuses[entry.previous_status] || 'Создана') + ' → ' + statuses[entry.status] }))
        ].sort((left,right) => new Date(right.at) - new Date(left.at))) append(history,entry.text);
        const note = dialog.querySelector('[data-note]');
        note.onsubmit = async event => {
            event.preventDefault();
            const submit = note.querySelector('button');
            submit.disabled = true;
            try {
                const saved = await json(path + '/notes','POST',{ body:note.elements.body.value });
                const row = document.createElement('p'); row.textContent = noteText(saved); history.prepend(row);
                note.reset();
            } catch (error) { feedback.textContent = error.message; }
            finally { submit.disabled = false; }
        };
        const messages = dialog.querySelector('[data-messages]');
        if (messages) messages.onclick = async () => {
            messages.disabled = true;
            try {
                const { data: entries } = await api(path + '/interactions');
                const chat = dialog.querySelector('[data-chat]');
                chat.replaceChildren();
                if (!entries.length) append(chat,'Сохранённых сообщений нет.');
                for (const entry of entries) append(chat,new Date(entry.sent_at).toLocaleString('ru-RU') + ' · ' +
                    (entry.direction === 'inbound' ? 'Клиент: ' : 'Команда: ') + (entry.text || 'Вложение'));
            } catch (error) { feedback.textContent = error.message; }
            finally { messages.disabled = false; }
        };
        const brief = dialog.querySelector('[data-brief]');
        if (brief) brief.onclick = async () => {
            if (form.elements.draftBrief.value.trim() && !confirm('Заменить текст черновика в форме?')) return;
            brief.disabled = form.querySelector('[type="submit"]').disabled = true;
            feedback.textContent = 'Готовим черновик из сохранённых данных…';
            try {
                const result = await json(path + '/draft-brief','POST',{});
                form.elements.draftBrief.value = result.brief;
                feedback.textContent = 'Проверьте черновик и сохраните заявку.';
            } catch (error) { feedback.textContent = error.message; }
            finally { brief.disabled = form.querySelector('[type="submit"]').disabled = false; }
        };
    }

    list.onclick = event => {
        const button = event.target.closest('[data-id]');
        if (button) card(button.dataset.id).catch(error => showNotice(error));
    };
    panel.querySelector('[data-new]').onclick = () => card().catch(error => showNotice(error));
    filters.onsubmit = event => { event.preventDefault(); refresh().catch(error => showNotice(error)); };
    await refresh();
}


async function renderSystem(root) {
    const panel = document.createElement('article');
    panel.className = 'panel';
    panel.innerHTML = '<div class="panel-heading"><h2>Подключения и очередь</h2>' +
        '<button type="button" class="button" data-refresh>Обновить сводку</button></div>' +
        '<p data-summary role="status">Загрузка…</p><div data-services></div><h3>События Instagram Webhooks</h3>' +
        '<div data-webhooks></div><h3>Последние ошибки очереди</h3><div data-errors></div>';
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const summary = panel.querySelector('[data-summary]');
    const services = panel.querySelector('[data-services]');
    const webhooks = panel.querySelector('[data-webhooks]');
    const errors = panel.querySelector('[data-errors]');
    const refreshButton = panel.querySelector('[data-refresh]');
    const labels = { instagram_webhook:'Webhook Instagram', publish_content:'Публикация', direct_ai:'Direct и ИИ',
        automation_event:'Автоматизация', telegram_notify:'Telegram', deal_reminder:'Напоминание' };
    const date = value => value ? new Date(value).toLocaleString('ru-RU') : 'нет данных';
    const configured = value => value ? 'Настроено, доступ ещё не проверен' : 'Нет настроек';
    const probes = new Map();
    function service(name, detail, target) {
        const row = document.createElement('div');
        row.className = 'client-row';
        const title = document.createElement('b');
        title.textContent = name;
        const status = document.createElement('span');
        status.setAttribute('role','status');
        status.textContent = probes.get(target) || detail;
        row.append(title,status);
        if (target) {
            const button = document.createElement('button');
            button.className = 'button';
            button.textContent = 'Проверить';
            button.onclick = async () => {
                button.disabled = true;
                status.textContent = 'Проверяем…';
                try {
                    const result = await api('/api/system/check/' + encodeURIComponent(target), { method:'POST' });
                    const meta = result.meta;
                    const message = [result.message, meta?.httpStatus && 'HTTP Meta ' + meta.httpStatus,
                        meta?.code != null && 'код ' + meta.code, meta?.subcode != null && 'подкод ' + meta.subcode,
                        meta?.description, date(result.checkedAt)].filter(Boolean).join(' · ');
                    probes.set(target,message);
                    status.textContent = message;
                } catch (error) { status.textContent = error.message; }
                finally { button.disabled = false; }
            };
            row.append(button);
        }
        services.append(row);
    }
    async function refresh() {
        refreshButton.disabled = true;
        try {
            const state = await api('/api/system/status');
            if (!panel.isConnected) return;
            const jobs = state.jobs;
            summary.textContent = 'Manager ' + state.version + ' · В работе ' + fmt(Math.floor(state.uptimeSeconds/60)) +
                ' мин · Очередь: ' + (jobs ? jobs.queued + ' ожидают, ' + jobs.running + ' выполняются, ' + jobs.failed + ' ошибок' : 'нет данных');
            services.replaceChildren();
            service('PostgreSQL', state.database === 'ok' ? 'Отвечает' : 'Ошибка чтения сводки', 'postgres');
            service('Instagram Graph API', configured(state.instagramConfigured) + '. Последний снимок профиля: ' + date(state.lastProfileSync), 'instagram');
            const direct = state.instagramDirect;
            const directMode = direct.mode === 'facebook-page' ? 'Facebook Login' : 'Unified Login';
            service('Отправка Direct · ' + directMode, direct.configured ? 'Параметры заданы, отправка требует проверки в Meta.'
                : direct.missing.length ? 'Добавьте ' + direct.missing.join(', ') : 'Проверьте ID отправителя в настройках Instagram.');
            service('Вебхуки', (state.webhookConfigured ? 'Параметры заданы' : 'Нет настроек') +
                ' · Последний пакет: ' + date(state.webhookLastEvent) + ' · Последняя обработка: ' +
                date(state.webhookLastProcessed) + ' · Ошибок: ' + fmt(state.webhookFailed));
            service('Telegram', configured(state.telegramConfigured), 'telegram');
            service('S3', configured(state.storageConfigured), 's3');
            for (const [provider, key] of Object.entries(state.ai)) service('ИИ · ' + provider,configured(key),provider);
            errors.replaceChildren();
            if (!state.errors.length) errors.textContent = state.jobs ? 'Ошибок в очереди нет.' : 'Данные очереди недоступны.';
            for (const error of state.errors) {
                const row = document.createElement('p');
                row.textContent = date(error.updated_at) + ' · ' + (labels[error.kind] || 'Фоновая задача') + ' · №' + error.id;
                errors.append(row);
            }
            webhooks.textContent = 'Загрузка событий…';
            try {
                const result = await api('/api/instagram/webhook-events');
                webhooks.replaceChildren(...result.data.map(event => {
                    const row = document.createElement('p');
                    row.textContent = event.kind + ' · ' + fmt(event.count) + ' · ' + date(event.lastEvent);
                    return row;
                }));
            } catch (error) { webhooks.textContent = error.message; }
        } catch (error) { summary.textContent = error.message; }
        finally { refreshButton.disabled = false; }
    }
    refreshButton.onclick = refresh;
    await refresh();
}


async function renderFeature(view) { const root=$('placeholder'); if(view==='telegram')return renderTelegram(root); root.innerHTML='<div class="page-heading"><div><p class="eyebrow">РАБОЧИЙ РАЗДЕЛ</p><h1 id="placeholderTitle">Загрузка</h1><p class="muted">Данные из CRM и официального Instagram API.</p></div></div><article class="panel placeholder-panel"><span class="placeholder-icon">✧</span><h2>Загрузка данных</h2></article>'; $('placeholderTitle').textContent=titles[view]||view; root.querySelector('.muted').textContent='Данные и действия загружаются из CRM и официального Instagram API.'; ['direct','comments','clients','create'].includes(view) && document.querySelector(`#nav [data-view="${view}"] .soon`)?.remove();
 if(view==='reels'){const reels=posts.filter(p=>p.media_product_type==='REELS');root.querySelector('.placeholder-panel').outerHTML=`<article class="panel"><p class="muted">Здесь показаны Reels, которые вернул официальный список публикаций Instagram. Загружено публикаций: ${posts.length}.</p></article><div class="post-grid">${reels.map(renderPost).join('')||'<p class="muted">Среди загруженных публикаций Reels нет. Загрузите следующую страницу публикаций и проверьте снова.</p>'}</div>`;return;}
 if(view==='stories'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><p id="storiesStatus" class="muted">Загружаем активные Stories из Instagram Graph API…</p></article><div id="storyGrid" class="post-grid"></div>';try{const d=await api('/api/instagram/stories');$('storiesStatus').textContent=d.data?.length?'Активные Stories, возвращённые Instagram. Доступность медиа и метрик зависит от ответа Meta.':'Instagram не вернул активные Stories.';$('storyGrid').innerHTML=(d.data||[]).map(renderPost).join('')}catch(e){$('storiesStatus').textContent=e.message}return;}
 if(view==='direct')return renderDirect(root);
 if(view==='comments'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><label>Публикация <select id="commentMedia"></select></label><div class="inline-form"><label>Поиск по комментариям<input id="commentSearch" type="search" placeholder="Текст или имя пользователя"></label><label>Фильтр<select id="commentFilter"><option value="all">Все комментарии</option><option value="visible">Видимые</option><option value="hidden">Скрытые</option></select></label></div><div id="commentList" class="comment-list">Выберите публикацию.</div></article>'; $('commentMedia').innerHTML=posts.map(p=>`<option value="${esc(p.id)}">${esc((p.caption||p.id).slice(0,70))}</option>`).join('');$('commentMedia').onchange=async()=>{try{const d=await api(`/api/instagram/media/${$('commentMedia').value}/comments`);$('commentList').innerHTML=(d.data||[]).map(c=>`<div class="comment" data-hidden="${Boolean(c.hidden)}"><b>@${esc(c.username||'instagram user')}</b><p>${esc(c.text)}</p><small>${esc(c.timestamp||'')}</small><form data-comment="${esc(c.id)}"><input name="text" maxlength="2000" placeholder="Ответить на комментарий" required><button class="button">Ответить</button></form><button class="button" data-comment-visibility="${esc(c.id)}" data-hidden="${Boolean(c.hidden)}">${c.hidden?'Показать':'Скрыть'}</button><button class="button danger" data-comment-delete="${esc(c.id)}">Удалить</button></div>`).join('')||'<p class="muted">Комментариев нет.</p>'}catch(e){showNotice(e)}};$('commentMedia').dispatchEvent(new Event('change'));const filterCommentRows=()=>{const q=$('commentSearch').value.trim().toLocaleLowerCase(),mode=$('commentFilter').value;document.querySelectorAll('#commentList .comment').forEach(row=>{const hidden=row.dataset.hidden==='true';row.hidden=(q&&!row.textContent.toLocaleLowerCase().includes(q))||(mode==='hidden'&&!hidden)||(mode==='visible'&&hidden)})};$('commentSearch').oninput=filterCommentRows;$('commentFilter').onchange=filterCommentRows;$('commentList').onclick=async e=>{const visibility=e.target.closest('[data-comment-visibility]');const remove=e.target.closest('[data-comment-delete]');if(!visibility&&!remove)return;const id=visibility?.dataset.commentVisibility||remove?.dataset.commentDelete;const action=visibility?(visibility.dataset.hidden==='true'?'Показать комментарий снова?':'Скрыть комментарий?'):'Удалить комментарий без возможности восстановления?';if(!confirm(action))return;const r=await managerFetch('/api/instagram/comments/'+encodeURIComponent(id)+(visibility?'/visibility':''),{method:visibility?'POST':'DELETE',headers:{'Content-Type':'application/json'},...(visibility?{body:JSON.stringify({hidden:visibility.dataset.hidden!=='true'})}:{})});const d=await r.json();if(!r.ok){showNotice(d.error||'Действие не выполнено');return}showNotice(visibility?'Видимость комментария изменена.':'Комментарий удалён.');$('commentMedia').dispatchEvent(new Event('change'))};$('commentList').onsubmit=async e=>{if(!e.target.matches('form[data-comment]'))return;e.preventDefault();const f=new FormData(e.target);if(!confirm('Опубликовать ответ на комментарий?'))return;try{const r=await managerFetch(`/api/instagram/comments/${e.target.dataset.comment}/replies`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text:f.get('text')})});const d=await r.json();if(!r.ok)throw Error(d.error);showNotice('Ответ отправлен.')}catch(err){showNotice(err)}};return;}
 if(view==='requests')return renderRequests(root);
 if(view==='clients')return renderClients(root);
 if(view==='create'){
  root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><form id="draftForm" class="draft-form"><div class="inline-form"><label>Шаблон<select id="contentTemplate"><option value="">Без шаблона</option></select></label><button type="button" class="button" id="saveContentTemplate">Сохранить как шаблон</button><button type="button" class="button danger" id="deleteContentTemplate">Удалить шаблон</button></div><label>Описание<textarea name="caption" maxlength="2200" rows="5"></textarea></label><label>Тип<select name="mediaType"><option>IMAGE</option><option>VIDEO</option><option>REELS</option><option>STORIES</option><option>CAROUSEL</option></select></label><label>Файлы публикации<input id="mediaUpload" type="file" accept="image/jpeg,image/png,video/mp4" multiple></label><div id="uploadPreview" class="media-preview"></div><small id="uploadStatus" class="muted">Файлы загружаются в подключённое приватное хранилище.</small><label>Публичный HTTPS URL (только для одиночной публикации)<input name="mediaUrl" type="url" placeholder="https://…"></label><label>Дата и время публикации (необязательно)<input name="scheduledAt" type="datetime-local"></label><button class="button primary">Сохранить черновик</button></form><div id="draftRows" class="client-rows"></div></article>';
  let uploadedKeys=[]; const input=$('mediaUpload'), form=$('draftForm'), templateSelect=$('contentTemplate');let templates=[];try{templates=(await api('/api/content/templates')).data;templateSelect.innerHTML='<option value="">Без шаблона</option>'+templates.map(x=>`<option value="${x.id}">${esc(x.title)}</option>`).join('')}catch(e){showNotice(e)}templateSelect.onchange=()=>{const item=templates.find(x=>String(x.id)===templateSelect.value);if(item){form.elements.namedItem('caption').value=item.caption;form.elements.namedItem('mediaType').value=item.media_type}};$('saveContentTemplate').onclick=async()=>{const title=prompt('Название шаблона');if(!title?.trim())return;const r=await managerFetch('/api/content/templates',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({title,caption:form.elements.namedItem('caption').value,mediaType:form.elements.namedItem('mediaType').value})}),d=await r.json();if(!r.ok){showNotice(d.error);return}templates.push(d);templateSelect.insertAdjacentHTML('beforeend',`<option value="${d.id}">${esc(d.title)}</option>`);templateSelect.value=String(d.id);showNotice('Шаблон сохранён.')};$('deleteContentTemplate').onclick=async()=>{if(!templateSelect.value)return showNotice('Выберите сохранённый шаблон.');if(!confirm('Удалить выбранный шаблон?'))return;const id=templateSelect.value,r=await managerFetch('/api/content/templates/'+id,{method:'DELETE'});if(!r.ok){showNotice((await r.json()).error);return}templates=templates.filter(x=>String(x.id)!==id);templateSelect.querySelector(`option[value="${CSS.escape(id)}"]`)?.remove();templateSelect.value='';showNotice('Шаблон удалён.')};
  input.onchange=()=>{uploadedKeys=[];$('uploadStatus').textContent='';$('uploadPreview').innerHTML=[...input.files].map(f=>`<span class="preview-chip">${esc(f.name)} · ${fmt(f.size)} байт</span>`).join('')};
  const refresh=async()=>{const d=await api('/api/content');$('draftRows').innerHTML=(d.data||[]).map(x=>`<div class="client-row"><span>${esc(x.media_type)} · ${esc(x.status)}</span><b>${esc((x.caption||'').slice(0,65))||'Без описания'}</b>${x.scheduled_at?`<span>${new Date(x.scheduled_at).toLocaleString('ru-RU')}</span>`:''}${x.status==='draft'?`<button class="button" data-publish="${x.id}">Опубликовать</button>`:''}${['draft','failed','cancelled'].includes(x.status)?`<button class="button" data-copy-content="${x.id}">Копировать</button><button class="button danger" data-delete-content="${x.id}">Удалить</button>`:''}${x.last_error?`<small>${esc(x.last_error)}</small>`:''}</div>`).join('')||'<p class="muted">Черновиков пока нет.</p>'};
  await refresh(); form.onsubmit=async e=>{e.preventDefault();const fd=new FormData(form),type=fd.get('mediaType'),files=[...input.files],url=String(fd.get('mediaUrl')||'').trim();if(type==='CAROUSEL'?(files.length<2||files.length>10):files.length>1){showNotice(type==='CAROUSEL'?'Для карусели выберите от 2 до 10 файлов.':'Для одиночной публикации выберите один файл.');return}if(files.some(f=>!['image/jpeg','image/png','video/mp4'].includes(f.type)||f.size>100*1024*1024)){showNotice('Поддерживаются JPG, PNG и MP4 до 100 МБ каждый.');return}if(!files.length&&!/^https:\/\//i.test(url)){showNotice('Выберите файл или укажите публичный HTTPS URL.');return}if(type==='CAROUSEL'&&url){showNotice('Карусель должна использовать файлы медиатеки.');return}
   try{uploadedKeys=[];for(let i=0;i<files.length;i++){const upload=new FormData();upload.append('file',files[i]);$('uploadStatus').textContent=`Загрузка ${i+1} из ${files.length}…`;const r=await managerFetch('/api/media/upload',{method:'POST',body:upload});const d=await r.json();if(!r.ok)throw Error(d.error||'Не удалось загрузить файл');uploadedKeys.push(d.object_key)}
    const payload={caption:fd.get('caption'),mediaType:type,mediaKeys:uploadedKeys,mediaUrls:url?[url]:[]};const r=await managerFetch('/api/content/drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});const saved=await r.json();if(!r.ok)throw Error(saved.error||'Черновик не сохранён');const scheduledAt=fd.get('scheduledAt');if(scheduledAt){const scheduled=await managerFetch(`/api/content/${saved.id}/schedule`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({scheduledAt:new Date(scheduledAt).toISOString()})});const result=await scheduled.json();if(!scheduled.ok)throw Error(result.error||'Не удалось запланировать публикацию');showNotice('Публикация добавлена в расписание.')}else showNotice('Черновик сохранён.');form.reset();uploadedKeys=[];$('uploadPreview').innerHTML='';$('uploadStatus').textContent='';await refresh()
   }catch(err){$('uploadStatus').textContent=err.message;showNotice(err)}
  };
  $('draftRows').onclick=async e=>{const copy=e.target.closest('[data-copy-content]'),del=e.target.closest('[data-delete-content]'),b=e.target.closest('[data-publish]');if(copy){const r=await managerFetch(`/api/content/${copy.dataset.copyContent}/copy`,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'}),d=await r.json();if(!r.ok){showNotice(d.error);return}showNotice('Черновик скопирован.');await refresh();return}if(del){if(!confirm('Удалить этот материал?'))return;const r=await managerFetch(`/api/content/${del.dataset.deleteContent}`,{method:'DELETE'}),d=await r.json();if(!r.ok){showNotice(d.error);return}await refresh();return}if(!b||!confirm('Поставить этот материал в очередь публикации Instagram?'))return;try{const r=await managerFetch(`/api/content/${b.dataset.publish}/publish`,{method:'POST'});const d=await r.json();if(!r.ok)throw Error(d.error||'Публикация не поставлена в очередь');showNotice('Материал поставлен в очередь. Статус появится после ответа Meta.');await refresh()}catch(err){showNotice(err)}};return;
 }
 if(view==='pipeline')return renderPipeline(root);
 if(view==='ai'){
 root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><div id="aiStatus" class="muted">Проверка настроек провайдера…</div><form id="aiForm" class="draft-form"><label>Провайдер<select name="provider" id="aiProvider"></select></label><label>Модель<select name="model" id="aiModel" required><option value="">Загрузка доступных моделей…</option></select></label><label>Инструмент<select name="task"><option value="caption">Описание публикации</option><option value="hashtags">Хештеги</option><option value="reels">Идеи и сценарий Reels</option><option value="ad">Рекламный текст</option><option value="plan">Контент-план</option><option value="rewrite">Перефразировать текст</option><option value="proofread">Исправить ошибки</option><option value="variants">Три варианта текста</option><option value="improve">Улучшить черновик</option><option value="reply">Черновик ответа клиенту</option><option value="brief">Предварительное ТЗ</option></select></label><label>Контекст<textarea name="prompt" rows="5" maxlength="12000" placeholder="Опишите услугу, аудиторию, требования или вставьте текст для редактирования…" required></textarea></label><button class="button primary">Подготовить черновик</button></form><article id="aiDraft" class="ai-draft hidden"></article><section class="panel"><h2>Тестовая площадка · сравнение моделей</h2><label>Второй провайдер<select id="aiCompareProvider"></select></label><label>Вторая модель<select id="aiCompareModel"><option value="">Загрузка…</option></select></label><label>Тестовый запрос<textarea id="aiComparePrompt" rows="4" maxlength="1200" placeholder="Проверьте один и тот же вопрос на двух моделях" required></textarea></label><p class="muted">Сравнение делает два реальных запроса и расходует квоты провайдеров. Оно не отправляет сообщения и не создаёт записи. Не вставляйте персональные данные клиентов без разрешения владельца.</p><button class="button" id="aiCompareRun">Сравнить выбранные модели</button><div id="aiCompareResults"></div></section><p class="muted">Здесь ИИ готовит черновики для проверки сотрудником. Автоответы Direct управляются отдельно.</p></article>';
 const aiPanel = root.querySelector('#aiForm').parentElement;
 mountAiSimulation(aiPanel);
 if (canManageSettings) void mountDirectAiSettings(aiPanel);
 const provider = aiPanel.querySelector('#aiProvider');
 const model = aiPanel.querySelector('#aiModel');
 const compareProvider = aiPanel.querySelector('#aiCompareProvider');
 const compareModel = aiPanel.querySelector('#aiCompareModel');
 const aiStatus = aiPanel.querySelector('#aiStatus');
 const modelLoader = (providerField, modelField) => {
     let revision = 0;
     return async () => {
         const current = ++revision;
         const selected = providerField.value;
         if (!selected) return;
         modelField.replaceChildren(new Option('Получаем список моделей…', ''));
         try {
             const { models } = await api('/api/ai/models?provider=' + encodeURIComponent(selected));
             if (current !== revision) return;
             modelField.replaceChildren(...models.map(item => new Option(item.name, item.id)));
             if (!models.length) modelField.add(new Option('Нет доступных моделей', ''));
         } catch (error) {
             if (current !== revision) return;
             modelField.replaceChildren(new Option('Не удалось загрузить модели', ''));
             if (aiPanel.isConnected) showNotice(error);
         }
     };
 };
 const loadPrimary = modelLoader(provider, model);
 const loadComparison = modelLoader(compareProvider, compareModel);
 provider.onchange = loadPrimary;
 compareProvider.onchange = loadComparison;
 try {
     const settings = await api('/api/ai/status');
     if (!aiPanel.isConnected) return;
     aiStatus.textContent = [
         'Основной провайдер — ' + settings.provider,
         'бесплатный режим ' + (settings.freeOnly ? 'включён' : 'отключён'),
         'запросов сегодня — ' + settings.dailyUsed + (settings.dailyLimit ? ' / ' + settings.dailyLimit : ''),
         'токенов за месяц — ' + fmt(settings.monthlyTokens) + (settings.monthlyTokenLimit ? ' / ' + fmt(settings.monthlyTokenLimit) : ''),
         'резервные модели ' + (settings.fallbackAllowed ? 'разрешены' : 'выключены')
     ].join(' · ');
     const indicators = document.createElement('div');
     indicators.className = 'provider-status';
     for (const item of settings.providers) {
         const indicator = document.createElement('span');
         indicator.textContent = item + ' · ' + (settings.configured[item] ? 'настроен' : 'не настроен');
         indicator.classList.toggle('configured', settings.configured[item]);
         indicators.append(indicator);
     }
     aiStatus.append(indicators);
     const enabled = settings.providers.filter(item => settings.configured[item]);
     for (const select of [provider, compareProvider]) {
         select.replaceChildren(...enabled.map(name => new Option(name, name)));
         if (!enabled.length) select.add(new Option('Нет настроенных провайдеров', ''));
     }
     if (enabled.includes(settings.provider)) provider.value = settings.provider;
     if (enabled.length) await Promise.all([loadPrimary(), loadComparison()]);
     else for (const select of [model, compareModel]) select.replaceChildren(new Option('Нет доступных моделей', ''));
 } catch (error) {
     aiStatus.textContent = error.message;
 }
 if (!aiPanel.isConnected) return;

 const compareButton = root.querySelector('#aiCompareRun');
 const compareResults = root.querySelector('#aiCompareResults');
 compareButton.onclick = async () => {
     const message = root.querySelector('#aiComparePrompt').value.trim();
     const choices = [
         { provider: root.querySelector('#aiProvider').value, model: root.querySelector('#aiModel').value },
         { provider: root.querySelector('#aiCompareProvider').value, model: root.querySelector('#aiCompareModel').value }
     ];
     if (!message || choices.some(choice => !choice.provider || !choice.model)) {
         showNotice('Укажите запрос и выберите две доступные модели.');
         return;
     }
     if (choices[0].provider === choices[1].provider && choices[0].model === choices[1].model) {
         showNotice('Для сравнения выберите разные модели или разных провайдеров.');
         return;
     }
     compareButton.disabled = true;
     compareResults.replaceChildren();
     try {
         for (const choice of choices) {
             if (!compareButton.isConnected) break;
             const card = document.createElement('article');
             card.className = 'ai-simulation-turn';
             const title = document.createElement('b');
             title.textContent = choice.provider + ' · ' + choice.model;
             const answer = document.createElement('p');
             answer.textContent = 'Ожидаем ответ…';
             card.append(title, answer);
             compareResults.append(card);
             try {
                 const data = await api('/api/ai/simulate', {
                     method: 'POST',
                     headers: { 'Content-Type': 'application/json' },
                     body: JSON.stringify({
                         ...choice, message, scenario: 'conversation', instructions: '', history: [], useKnowledge: true
                     })
                 });
                 answer.textContent = data.reply;
                 const meta = document.createElement('small');
                 meta.className = 'muted';
                 const tokens = fmt(data.usage.inputTokens) + ' входных / ' + fmt(data.usage.outputTokens) + ' выходных токенов';
                 const sources = data.knowledge.map(item => item.title).join(', ') || 'материалы не найдены';
                 meta.textContent = fmt(data.latencyMs) + ' мс · ' + tokens + ' · База знаний — ' + sources;
                 card.append(meta);
             } catch (error) {
                 answer.textContent = error.message;
                 answer.className = 'error';
             }
         }
     } finally {
         compareButton.disabled = false;
     }
 };
 $('aiForm').onsubmit=async e=>{e.preventDefault();const fd=new FormData(e.currentTarget),task=fd.get('task'),raw=String(fd.get('prompt')||''),instructions={caption:'Напиши короткое естественное описание публикации на русском языке.',hashtags:'Подбери релевантные хештеги и кратко раздели широкие и нишевые.',reels:'Предложи три идеи короткого Reels и сценарий для самой подходящей идеи.',ad:'Подготовь несколько вариантов рекламного текста без выдуманных цен и гарантий.',plan:'Составь реалистичный контент-план на неделю на основании предоставленного контекста.',rewrite:'Перефразируй исходный текст, сохрани факты и смысл.',proofread:'Исправь орфографию и пунктуацию, не меняя смысл.',variants:'Подготовь три отличающихся варианта текста.',improve:'Предложи улучшенную версию черновика и коротко перечисли изменения.',reply:'Подготовь вежливый краткий черновик ответа клиенту.',brief:'Сформируй предварительное техническое задание, а недостающие сведения выдели как вопросы.'};const prompt=`Задача: ${instructions[task]||instructions.caption}\nУчитывай только проверенные факты из контекста и базы знаний.\nКонтекст пользователя:\n${raw}`;const r=await managerFetch('/api/ai/generate',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({provider:fd.get('provider'),prompt,model:$('aiModel').value})}),d=await r.json();if(!r.ok){showNotice(d.error);return}$('aiDraft').classList.remove('hidden');$('aiDraft').innerHTML=`<p class="eyebrow">ЧЕРНОВИК · ${esc(d.provider)} / ${esc(d.model)}</p><p>${esc(d.draft).replace(/\n/g,'<br>')}</p><small>Использовано: ${fmt(d.usage?.inputTokens)} входных и ${fmt(d.usage?.outputTokens)} выходных токенов. Ничего не отправлено и не опубликовано.</small><small>${d.knowledgeUsed?.length?'Материалы базы знаний: '+d.knowledgeUsed.map(esc).join(', '):'Подходящие материалы базы знаний не найдены.'}</small>${canPublish&&['caption','hashtags','reels','ad','plan','rewrite','proofread','variants','improve'].includes(task)?'<button class="button" id="saveAiDraft">Сохранить результат в черновики</button>':''}`;const save=$('saveAiDraft');if(save)save.onclick=async()=>{const text=$('aiDraft').querySelector('p:nth-of-type(2)')?.innerText||d.draft;const sr=await managerFetch('/api/content/drafts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({caption:text,mediaType:'IMAGE',mediaKeys:[],mediaUrls:[]})}),sd=await sr.json();if(!sr.ok){showNotice(sd.error||'Не удалось сохранить черновик');return}showNotice('Черновик сохранён. Добавьте медиафайл перед публикацией.')};};return;
 }
 if(view==='automation')return renderAutomation(root);
 if(view==='staff'){const permissionNames={read:'Просмотр',crm:'Клиенты и заявки',messaging:'Direct',moderate:'Модерация',publish:'Публикации',settings:'Настройки',staff:'Сотрудники и сессии',ai:'Искусственный интеллект'};const permissionsHtml=(prefix,selected={})=>Object.entries(permissionNames).map(([key,label])=>`<label class="permission-option"><input type="checkbox" name="${prefix}${key}" ${selected[key]===true?'checked':''}>${esc(label)}</label>`).join('');root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><h2>Добавить сотрудника</h2><form id="staffForm" class="draft-form"><label>Имя<input name="displayName" required maxlength="120"></label><label>Логин<input name="login" required></label><label>Пароль (12+ символов)<input name="password" type="password" minlength="12" required></label><label>Базовая роль<select name="role"><option value="manager">Менеджер</option><option value="content">Контент-менеджер</option><option value="analyst">Аналитик</option><option value="admin">Администратор</option></select></label><fieldset><legend>Индивидуальные права</legend><div id="newPermissions" class="permission-grid"></div></fieldset><button class="button primary">Добавить сотрудника</button></form><h2>Сотрудники</h2><div id="staffRows" class="client-rows">Загрузка…</div><h2>Активные сессии</h2><div id="sessionRows" class="client-rows">Загрузка…</div></article>';const form=$('staffForm');$('newPermissions').innerHTML=permissionsHtml('perm_',{read:true,crm:true,messaging:true,moderate:true,ai:true});const presets={manager:{read:true,crm:true,messaging:true,moderate:true,ai:true},content:{read:true,publish:true,moderate:true,ai:true},analyst:{read:true},admin:Object.fromEntries(Object.keys(permissionNames).map(k=>[k,true]))};form.elements.namedItem('role').onchange=()=>{const p=presets[form.elements.namedItem('role').value]||{};Object.keys(permissionNames).forEach(k=>form.querySelector(`[name="perm_${k}"]`).checked=p[k]===true)};let staff=[];const refresh=async()=>{const [d,sessions]=await Promise.all([api('/api/employees'),api('/api/sessions')]);staff=d.data;$('staffRows').innerHTML=staff.map(x=>`<div class="client-row"><b>${esc(x.display_name)}</b><span>${esc(x.login)}</span><span>${esc(x.role)}</span><span>${x.online?'В сети':x.active?'Не в сети':'Заблокирован'}</span><span>Последний вход: ${x.last_seen_at?new Date(x.last_seen_at).toLocaleString('ru-RU'):'ещё не входил'}</span><button class="button" data-edit-staff="${x.id}">Права</button><button class="button" data-staff="${x.id}" data-active="${!x.active}">${x.active?'Заблокировать':'Активировать'}</button><button class="button danger" data-delete-staff="${x.id}">Удалить</button></div>`).join('')||'<p class="muted">Сотрудников пока нет.</p>';$('sessionRows').innerHTML=sessions.data.map(x=>`<div class="client-row"><b>${esc(x.login||'Сессия')}</b><span>До ${new Date(x.expire).toLocaleString('ru-RU')}</span><button class="button" data-session="${esc(x.sid)}">Завершить</button></div>`).join('')||'<p class="muted">Активных сессий нет.</p>'};await refresh();form.onsubmit=async e=>{e.preventDefault();const values=Object.fromEntries(new FormData(form));values.permissions=Object.fromEntries(Object.keys(permissionNames).map(k=>[k,form.querySelector(`[name="perm_${k}"]`).checked]));const r=await managerFetch('/api/employees',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(values)});const d=await r.json();if(!r.ok){showNotice(d.error);return}form.reset();form.role.dispatchEvent(new Event('change'));await refresh()};$('staffRows').onclick=async e=>{const edit=e.target.closest('[data-edit-staff]');if(edit){const item=staff.find(x=>String(x.id)===edit.dataset.editStaff);if(!item)return;const overlay=document.createElement('div');overlay.className='modal-shell';overlay.innerHTML=`<form class="panel staff-edit-form"><h2>Доступ сотрудника</h2><label>Имя<input name="displayName" value="${esc(item.display_name)}" required maxlength="120"></label><label>Роль<select name="role"><option value="manager">Менеджер</option><option value="content">Контент-менеджер</option><option value="analyst">Аналитик</option><option value="admin">Администратор</option></select></label><fieldset><legend>Индивидуальные права</legend><div class="permission-grid">${permissionsHtml('edit_',item.permissions||{})}</div></fieldset><div class="inline-form"><button class="button primary">Сохранить права</button><button type="button" class="button" data-close>Закрыть</button></div></form>`;document.body.append(overlay);const editForm=overlay.querySelector('form');editForm.elements.namedItem('role').value=item.role;overlay.querySelector('[data-close]').onclick=()=>overlay.remove();editForm.onsubmit=async ev=>{ev.preventDefault();const permissions=Object.fromEntries(Object.keys(permissionNames).map(k=>[k,editForm.querySelector(`[name="edit_${k}"]`).checked]));const r=await managerFetch(`/api/employees/${item.id}/access`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({displayName:editForm.elements.namedItem('displayName').value,role:editForm.elements.namedItem('role').value,permissions})});const d=await r.json();if(!r.ok){showNotice(d.error);return}overlay.remove();showNotice('Права обновлены. Сессии сотрудника завершены.');await refresh()};return}const session=e.target.closest('[data-session]');if(session){await managerFetch(`/api/sessions/${encodeURIComponent(session.dataset.session)}`,{method:'DELETE'});await refresh();return}const del=e.target.closest('[data-delete-staff]');if(del){if(!confirm('Удалить сотрудника и завершить его сессии?'))return;const r=await managerFetch('/api/employees/'+del.dataset.deleteStaff,{method:'DELETE'});if(!r.ok){showNotice((await r.json()).error||'Удаление не выполнено');return}await refresh();return}const b=e.target.closest('[data-staff]');if(!b)return;const r=await managerFetch(`/api/employees/${b.dataset.staff}/active`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({active:b.dataset.active==='true'})});const d=await r.json();if(!r.ok)showNotice(d.error);await refresh()};$('sessionRows').onclick=async e=>{const b=e.target.closest('[data-session]');if(!b)return;const r=await managerFetch(`/api/sessions/${encodeURIComponent(b.dataset.session)}`,{method:'DELETE'});if(!r.ok)showNotice('Не удалось завершить сессию');await refresh()};return;}
 if(view==='knowledge')return renderKnowledge(root);
 if(view==='notifications'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><div class="inline-form"><label>Тип<select id="notificationKind"><option value="">Все типы</option><option value="instagram.message">Сообщения</option><option value="instagram.comment">Комментарии</option><option value="automation">Автоматизации</option><option value="ai">ИИ</option></select></label><label>Статус<select id="notificationUnread"><option value="false">Все</option><option value="true">Непрочитанные</option></select></label><button id="readAllNotifications" class="button">Отметить все прочитанными</button></div><div id="notificationRows">Загрузка…</div></article>';const refresh=async()=>{const params=new URLSearchParams();if($('notificationKind').value)params.set('kind',$('notificationKind').value);if($('notificationUnread').value==='true')params.set('unread','true');const d=await api('/api/notifications?'+params.toString());$('notificationRows').innerHTML=d.data.map(n=>`<div class="client-row ${n.read_at?'read':''}"><span>${esc(n.kind)}</span><b>${esc(n.title)}</b><span>${esc(n.body)}</span><small>${new Date(n.created_at).toLocaleString('ru-RU')}</small>${n.read_at?'':'<button class="button" data-read="'+n.id+'">Прочитано</button>'}</div>`).join('')||'<p class="muted">Уведомлений нет.</p>'};$('notificationKind').onchange=refresh;$('notificationUnread').onchange=refresh;$('readAllNotifications').onclick=async()=>{const r=await managerFetch('/api/notifications/read-all',{method:'POST'});if(!r.ok){showNotice('Не удалось отметить уведомления');return}await refreshNotificationCount();await refresh()};await refresh();$('notificationRows').onclick=async e=>{const b=e.target.closest('[data-read]');if(!b)return;await managerFetch(`/api/notifications/${b.dataset.read}/read`,{method:'POST'});await refreshNotificationCount();await refresh()};return;}
 if(view==='audit'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><div class="panel-heading"><h2>Журнал аудита</h2><a class="button" href="api/audit/export.csv">Экспорт CSV</a></div><div class="table-scroll"><table><thead><tr><th>Время</th><th>Пользователь</th><th>Действие</th><th>Объект</th></tr></thead><tbody id="auditRows"></tbody></table></div></article>';const d=await api('/api/audit');$('auditRows').innerHTML=d.data.map(x=>`<tr><td>${new Date(x.created_at).toLocaleString('ru-RU')}</td><td>${esc(x.actor)}</td><td>${esc(x.action)}</td><td>${esc(x.subject||'')}</td></tr>`).join('')||'<tr><td colspan="4">Пока нет записей.</td></tr>';return;}
 if(view==='integrations'||view==='status')return renderSystem(root);
 if(view==='library'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><div id="libraryRows">Загрузка…</div></article>';try{const d=await api('/api/media');$('libraryRows').innerHTML=d.data.map(x=>`<div class="client-row"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.original_name)}</a><span>${esc(x.mime_type)}</span><span>${fmt(x.size_bytes)} байт</span><button class="button" data-delete-media="${x.id}">Удалить</button></div>`).join('')||'<p class="muted">Медиатека пока пуста.</p>';$('libraryRows').onclick=async e=>{const b=e.target.closest('[data-delete-media]');if(!b||!confirm('Удалить файл из приватного хранилища?'))return;const r=await managerFetch(`/api/media/${b.dataset.deleteMedia}`,{method:'DELETE'});const x=await r.json();if(!r.ok){showNotice(x.error);return}navigate('library')}}catch(e){showNotice(e)}return;}
 if(view==='calendar')return renderCalendar(root);
 if(view==='settings'){root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><h2>Состояние подключений</h2><pre id="systemStatus">Проверка…</pre><button id="checkStatus" class="button">Проверить сейчас</button></article><article class="panel"><h2>Двухфакторная аутентификация</h2><p id="totpState" class="muted">Проверка…</p><button id="totpStart" class="button">Настроить приложение-аутентификатор</button><div id="totpEnroll" class="hidden"><img id="totpQr" alt="QR для двухфакторной аутентификации"><form id="totpForm" class="inline-form"><input name="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-значный код" required><button class="button primary">Подтвердить</button></form></div></article>';const check=async()=>{$('systemStatus').textContent=JSON.stringify(await api('/api/system/status'),null,2);const d=await api('/api/instagram/status');$('systemStatus').textContent+=`\nInstagram: ${d.connected?'подключён':'недоступен'}${d.username?' (@'+d.username+')':''}${d.message?' — '+d.message:''}`;const t=await api('/api/security/totp');$('totpState').textContent=t.enabled?'Включена для этого пользователя.':'Не настроена.'};$('checkStatus').onclick=()=>check().catch(e=>showNotice(e));$('totpStart').onclick=async()=>{try{const r=await managerFetch('/api/security/totp/setup',{method:'POST'});const d=await r.json();if(!r.ok)throw Error(d.error);$('totpQr').src=d.qr;$('totpEnroll').classList.remove('hidden')}catch(e){showNotice(e)}};$('totpForm').onsubmit=async e=>{e.preventDefault();const r=await managerFetch('/api/security/totp/verify',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(Object.fromEntries(new FormData(e.currentTarget)))});const d=await r.json();if(!r.ok){showNotice(d.error);return}$('totpEnroll').classList.add('hidden');const shell=document.createElement('div');shell.className='modal-shell';shell.innerHTML=`<article class="panel staff-edit-form"><h2>Коды восстановления</h2><p class="muted">Сохраните коды отдельно. Каждый код можно использовать один раз; повторно показать их нельзя.</p><pre id="recoveryCodeList">${(d.recoveryCodes||[]).map(esc).join('\n')}</pre><div class="inline-form"><button type="button" class="button primary" id="copyRecoveryCodes">Копировать коды</button><button type="button" class="button" data-close>Закрыть</button></div></article>`;document.body.append(shell);shell.querySelector('[data-close]').onclick=()=>shell.remove();shell.querySelector('#copyRecoveryCodes').onclick=async()=>{await navigator.clipboard.writeText((d.recoveryCodes||[]).join('\n'));showNotice('Коды скопированы. Сохраните их в надёжном месте.')};await check()};await check().catch(e=>showNotice(e));return;}
 root.querySelector('.placeholder-panel').innerHTML=`<span class="placeholder-icon">✧</span><h2>${esc(titles[view]||view)} пока не реализован</h2><p class="muted">Раздел не подключён и не отображает фиктивные данные.</p>`;
}
async function renderCalendar(root) {
    const panel = document.createElement('div');
    panel.className = 'calendar-workspace';
    panel.innerHTML = [
        '<article class="panel"><div class="inline-form"><label>Представление<select data-mode>',
        '<option value="month">Месяц</option><option value="week">Неделя</option><option value="list">Список и черновики</option></select></label>',
        '<label>Дата<input data-date type="date" required></label><button class="button" data-step="-1">←</button>',
        '<button class="button" data-today>Сегодня</button><button class="button" data-step="1">→</button>',
        '<button class="button" data-refresh>Обновить</button></div>',
        '<p class="muted" data-info role="status"></p><div data-grid></div></article>',
        '<article class="panel"><h2>Публикации</h2><div data-rows></div></article>'
    ].join('');
    root.querySelector('.placeholder-panel').replaceWith(panel);
    const mode = panel.querySelector('[data-mode]');
    const dateField = panel.querySelector('[data-date]');
    const info = panel.querySelector('[data-info]');
    const grid = panel.querySelector('[data-grid]');
    const rows = panel.querySelector('[data-rows]');
    const localDate = date => [
        date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0')
    ].join('-');
    const localTime = date => [String(date.getHours()).padStart(2, '0'), String(date.getMinutes()).padStart(2, '0')].join(':');
    const plusDays = (date, days) => {
        const next = new Date(date);
        next.setDate(next.getDate() + days);
        return next;
    };
    const statuses = { draft: 'Черновик', scheduled: 'Запланировано', publishing: 'В обработке',
        published: 'Опубликовано', failed: 'Ошибка', cancelled: 'Отменено' };
    const post = (path, body) => api(path, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {})
    });
    dateField.value = localDate(new Date());
    let revision = 0;
    let items = [];
    const dateOf = item => new Date(item.scheduled_at || item.updated_at);
    const statusOf = item => Object.hasOwn(statuses, item.status) ? item.status : 'draft';
    const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

    function viewDays() {
        if (mode.value === 'list') return [];
        const selected = new Date(dateField.value + 'T00:00:00');
        if (!Number.isFinite(selected.getTime())) return [];
        const start = mode.value === 'week' ? selected : new Date(selected.getFullYear(), selected.getMonth(), 1);
        const monday = plusDays(start, -((start.getDay() + 6) % 7));
        return Array.from({ length: mode.value === 'week' ? 7 : 42 }, (_, index) => plusDays(monday, index));
    }

    function draw(days) {
        if (!days.length) grid.replaceChildren();
        else grid.innerHTML = '<div class="calendar-grid">' + days.map(day => {
            const dayItems = items.filter(item => localDate(dateOf(item)) === localDate(day));
            const events = dayItems.slice(0, 4).map(item => '<button class="calendar-event ' + statusOf(item) +
                '" data-select="' + esc(item.id) + '" title="' + esc(item.caption || item.media_type) + '">' +
                esc(localTime(dateOf(item)) + ' · ' + (item.caption || item.media_type).slice(0, 30)) + '</button>').join('');
            return '<div class="calendar-day"><b>' + esc(day.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'short' })) +
                '</b>' + events + (dayItems.length > 4 ? '<small>Ещё ' + (dayItems.length - 4) + '</small>' : '') + '</div>';
        }).join('') + '</div>';
        if (!items.length) {
            rows.textContent = 'В этом представлении нет публикаций.';
            return;
        }
        const action = (key, label) => '<button class="button" data-action="' + key + '">' + label + '</button>';
        rows.innerHTML = items.map(item => {
            const state = statusOf(item);
            const time = dateOf(item);
            const editable = ['draft','scheduled'].includes(state);
            const fieldValue = editable && item.scheduled_at ? localDate(time) + 'T' + localTime(time) : '';
            const field = editable ? '<label>Дата и время<input type="datetime-local" data-time value="' + esc(fieldValue) + '"></label>' : '';
            const schedule = editable ? action('schedule', state === 'draft' ? 'Запланировать' : 'Перенести') : '';
            const others = (state === 'draft' ? action('series','Серия') : '') +
                (state === 'scheduled' ? action('cancel','Отменить') : '') +
                (state === 'scheduled' && item.series_id ? action('cancel-series','Отменить всю серию') : '') +
                (['draft','failed','cancelled'].includes(state) ? action('copy','Копировать') + action('remove','Удалить') : '');
            return '<div class="client-row calendar-row" data-item="' + esc(item.id) + '"><div><b>' +
                esc(item.caption?.slice(0,80) || item.media_type) + '</b><small class="calendar-status ' + state + '">' +
                esc(statuses[state]) + (item.series_id ? ' · Серия' : '') + '</small><small>' +
                esc(item.scheduled_at ? 'По расписанию: ' + time.toLocaleString('ru-RU') : time.toLocaleString('ru-RU')) +
                (item.scheduled_at && ['published','failed','cancelled'].includes(state)
                    ? ' · Обновлено: ' + esc(new Date(item.updated_at).toLocaleString('ru-RU')) : '') +
                (item.last_error ? ' · ' + esc(item.last_error) : '') + '</small></div>' + field +
                '<div class="calendar-actions">' + schedule + others + '</div></div>';
        }).join('');
    }

    async function refresh() {
        const current = ++revision;
        const days = viewDays();
        if (mode.value !== 'list' && !days.length) return;
        const query = days.length ? '?' + new URLSearchParams({
            from: days[0].toISOString(), to: plusDays(days.at(-1), 1).toISOString()
        }) : '';
        info.textContent = 'Загрузка календаря…';
        try {
            const result = await api('/api/content/calendar' + query);
            if (!panel.isConnected || current !== revision) return;
            items = result.data;
            info.textContent = (result.truncated ? 'Показана часть записей. Выберите нужный период в календаре. ' : '') +
                'Часовой пояс — ' + timeZone + '.';
            draw(days);
        } catch (error) {
            if (current === revision) info.textContent = error.message;
        }
    }

    function startSeries(item, startValue) {
        const dialog = document.createElement('dialog');
        dialog.className = 'panel staff-edit-form knowledge-versions';
        dialog.innerHTML = [
            '<h2>Запланировать серию</h2><form class="draft-form">',
            '<label>Первая публикация<input name="start" type="datetime-local" required></label>',
            '<label>Повторять<select name="interval"><option value="1">Каждый день</option><option value="7">Каждую неделю</option></select></label>',
            '<label>Всего публикаций<input name="count" type="number" min="2" max="30" value="4" required></label>',
            '<p class="muted">Все публикации используют медиа и подпись этого черновика.</p>',
            '<button class="button primary" type="submit">Создать серию</button>',
            '<button class="button" type="button" data-close>Закрыть</button><p role="status"></p></form>'
        ].join('');
        const form = dialog.querySelector('form');
        const feedback = dialog.querySelector('[role="status"]');
        form.elements.start.value = startValue;
        const close = dialog.querySelector('[data-close]');
        close.onclick = () => dialog.close();
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        document.body.append(dialog);
        dialog.showModal();
        form.onsubmit = async event => {
            event.preventDefault();
            const start = new Date(form.elements.start.value);
            if (!Number.isFinite(start.getTime())) { feedback.textContent = 'Выберите дату и время.'; return; }
            const count = Number(form.elements.count.value);
            const interval = Number(form.elements.interval.value);
            const dates = Array.from({ length: count }, (_, index) => plusDays(start, index * interval).toISOString());
            const submit = form.querySelector('[type="submit"]');
            submit.disabled = close.disabled = true;
            try {
                const result = await post('/api/content/' + encodeURIComponent(item.id) + '/series', { dates });
                dialog.close();
                showNotice('Запланировано публикаций: ' + result.count);
                await refresh();
            } catch (error) { feedback.textContent = error.message; }
            finally { submit.disabled = close.disabled = false; }
        };
    }

    grid.onclick = event => {
        const target = event.target.closest('[data-select]');
        if (target) rows.querySelector('[data-item="' + CSS.escape(target.dataset.select) + '"]')?.scrollIntoView({ block: 'nearest' });
    };
    rows.onclick = async event => {
        const target = event.target.closest('[data-action]');
        const row = target?.closest('[data-item]');
        if (!row) return;
        const item = items.find(item => String(item.id) === row.dataset.item);
        if (!item) return;
        const path = '/api/content/' + encodeURIComponent(item.id);
        target.disabled = true;
        try {
            switch (target.dataset.action) {
                case 'schedule': {
                    const date = new Date(row.querySelector('[data-time]').value);
                    if (!Number.isFinite(date.getTime())) throw Error('Выберите дату и время.');
                    await post(path + '/schedule', { scheduledAt: date.toISOString() });
                    break;
                }
                case 'series': startSeries(item, row.querySelector('[data-time]').value); return;
                case 'cancel':
                    if (!confirm('Отменить публикацию?')) return;
                    await post(path + '/cancel');
                    break;
                case 'cancel-series':
                    if (!confirm('Отменить все ожидающие публикации этой серии?')) return;
                    showNotice('Отменено публикаций: ' + (await post('/api/content/series/' + encodeURIComponent(item.series_id) + '/cancel')).cancelled);
                    break;
                case 'copy': await post(path + '/copy'); break;
                case 'remove':
                    if (!confirm('Удалить запись из календаря?')) return;
                    await api(path, { method: 'DELETE' });
                    break;
                default: return;
            }
            await refresh();
        } catch (error) { showNotice(error); }
        finally { target.disabled = false; }
    };
    panel.querySelector('[data-today]').onclick = () => { dateField.value = localDate(new Date()); void refresh(); };
    for (const button of panel.querySelectorAll('[data-step]')) button.onclick = () => {
        if (mode.value === 'list') return;
        const current = new Date(dateField.value + 'T12:00:00');
        if (!Number.isFinite(current.getTime())) return;
        const step = Number(button.dataset.step);
        const next = mode.value === 'week' ? plusDays(current, step * 7) : new Date(current.getFullYear(), current.getMonth() + step, 1);
        dateField.value = localDate(next);
        void refresh();
    };
    panel.querySelector('[data-refresh]').onclick = refresh;
    mode.onchange = dateField.onchange = refresh;
    refreshActiveCalendar = () => { if (panel.isConnected && selectedView === 'calendar') void refresh(); };
    await refresh();
}


let telegramRefreshTimer;
let refreshActiveTelegram;
async function renderTelegram(root) {
    clearInterval(telegramRefreshTimer);
    root.innerHTML = `<div class="page-heading"><div><p class="eyebrow">ОСНОВНОЙ КАНАЛ</p><h1>Telegram</h1><p class="muted">Диалоги бота, автоответы и черновики ИИ.</p></div><button class="button" data-tg-refresh>Обновить</button></div>
      <div class="inline-form"><button type="button" class="button" data-tg-channel-toggle hidden></button><small class="muted" data-tg-channel-status role="status"></small></div><p class="muted" data-tg-stats></p>
      <div class="messenger telegram-messenger"><aside class="panel thread-list"><div class="inline-form"><input data-tg-search type="search" placeholder="Поиск клиента или заявки" aria-label="Поиск Telegram"><select data-tg-filter aria-label="Статус заявки"><option value="">Все</option><option value="new">Новые</option><option value="working">В работе</option><option value="closed">Закрытые</option></select></div><p class="muted" data-tg-list-status></p><div data-tg-list></div></aside>
      <article class="panel chat-panel"><h2 data-tg-title>Выберите диалог</h2><p class="muted" data-tg-info></p><div data-tg-project></div><p class="muted" data-tg-ai-status role="status"></p><div class="inline-form"><button type="button" class="button" data-tg-ai-control hidden></button></div><p class="muted" data-tg-ai-summary></p><div class="chat-messages" data-tg-chat></div><div data-tg-outbox></div><form class="draft-form hidden" data-tg-compose><label>Ответ клиенту<textarea name="text" rows="3" maxlength="4000" placeholder="Введите сообщение" required></textarea></label><div class="inline-form"><button type="button" class="button" data-tg-draft>✧ Черновик ИИ</button><button type="submit" class="button primary">Отправить через бота</button></div></form><p class="muted" role="status" data-tg-state></p><small class="muted">Отображаются последние 200 сохранённых сообщений. Текст старых сообщений, для которых бот сохранял только ID, недоступен. Вложения пока показаны как сведения о файле.</small></article></div>`;
    const panel=root.querySelector('.telegram-messenger'),el=name=>root.querySelector('[data-tg-'+name+']');
    const list=el('list'),search=el('search'),filter=el('filter'),chat=el('chat'),form=el('compose'),state=el('state'),draft=el('draft'),submit=form.querySelector('[type=submit]');
    const labels={new:'Новая',working:'В работе',closed:'Закрыта'};
    const queueLabels={queued:'В очереди',sending:'Отправляется',sent:'Отправлено',failed:'Ошибка',unknown:'Неизвестный результат',cancelled:'Отменено'};
    const originLabels={client:'Клиент',group:'Разработчик в группе',manager:'CRM',bot:'Бот',ai:'ИИ'};
    const date=value=>value?new Date(value).toLocaleString('ru-RU'):'';
    let rows=[],selected=null,loading=false,selectionVersion=0,sendBusy=false,draftBusy=false,lastHtml='',pendingKey=null,pendingBody=null,pendingTicket=null;
    const active=()=>panel.isConnected&&selectedView==='telegram';
    draft.hidden=!canUseAi;
    const channelToggle=el('channel-toggle');
    let channelEnabled=false, channelBusy=false, unified=false, threadStatus, refreshAgain=false;
    channelToggle.hidden=!canManageSettings;
    channelToggle.disabled=true;
    function showChannel(enabled) {
        channelEnabled=enabled;
        channelToggle.textContent=enabled?'Приостановить автоответы Telegram':'Разрешить автоответы Telegram';
        channelToggle.disabled=channelBusy;
        el('channel-status').textContent=enabled?'ИИ отвечает, пока заявка имеет статус «Новая». Кнопка «Взять в работу» находится в рабочей группе Telegram.':'Автоответы Telegram приостановлены.';
    }
    channelToggle.onclick=async()=>{
        if(channelBusy)return;
        const enabled=!channelEnabled;
        const question=enabled?'Разрешить ИИ отвечать на новые обращения Telegram?':'Приостановить автоответы Telegram и отменить ожидающие отправки ИИ?';
        if(!confirm(question))return;
        channelBusy=true;
        channelToggle.disabled=true;
        try{
            const result=await api('/api/telegram/ai/settings',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({enabled})});
            if(active())showChannel(result.enabled===true);
        }catch(error){if(active())state.textContent=error.message;}
        finally{channelBusy=false;if(active()){channelToggle.disabled=false;await refresh();}}
    };
    function drawList() {
        const q=search.value.trim().toLocaleLowerCase();
        list.innerHTML=rows.filter(t=>(!filter.value||t.status===filter.value)&&(!q||[t.name,t.username,t.id,t.telegram_id,t.preview].some(x=>String(x??'').toLocaleLowerCase().includes(q))))
            .map(t=>`<button class="thread${String(t.id)===selected?' selected':''}" data-tg-ticket="${esc(t.id)}"><b>${esc(t.name||'Клиент')}</b><span>#${esc(t.id)}</span><small>${esc([labels[t.status]||t.status,t.username?'@'+t.username:'',date(t.last_message_at||t.updated_at)].filter(Boolean).join(' · '))}</small><small>${esc(String(t.preview||'Заявка без сохранённых сообщений').slice(0,100))}</small></button>`).join('')||'<p class="muted">Нет подходящих диалогов.</p>';
    }
    async function loadChat() {
        const id=selected,version=selectionVersion;
        if(!id)return;
        const result=await api('/api/telegram/threads/'+encodeURIComponent(id));
        if(!active()||id!==selected||version!==selectionVersion)return;
        const t=result.ticket;
        el('title').textContent=t.name||'Клиент';
        el('info').textContent=['Telegram #'+t.id,labels[t.status]||t.status,t.username?'@'+t.username:'',t.client_id?'Клиент CRM №'+t.client_id:'',t.request_id?'Заявка CRM №'+t.request_id:''].filter(Boolean).join(' · ');
        const project=Array.isArray(t.project)?t.project:[];
        el('project').innerHTML=project.length?'<details><summary>Выбранные клиентом возможности</summary>'+project.map(p=>`<p><b>${esc(p.name||'')}</b><br>${esc(Array.isArray(p.features)?p.features.join(', '):'')}</p>`).join('')+'</details>':'';
        const html=result.messages.map(m=>`<article class="message ${m.direction==='outbound'?'outbound':''}"><p>${esc(m.body||'')}</p>${(m.attachments||[]).map(a=>`<div class="muted">Вложение: ${esc(a.file_name||a.type||'файл')}${a.file_size?' · '+fmt(a.file_size)+' байт':''}</div>`).join('')}<small>${esc(originLabels[m.origin]||m.origin)} · ${esc(date(m.sent_at))}</small></article>`).join('')||'<p class="muted">Новые сообщения появятся здесь после обращения клиента.</p>';
        if(html!==lastHtml){const bottom=chat.scrollHeight-chat.scrollTop-chat.clientHeight<80||!lastHtml;chat.innerHTML=html;lastHtml=html;if(bottom)chat.scrollTop=chat.scrollHeight;}
        el('outbox').innerHTML=result.outbox.map(x=>`<div class="client-row"><small>${esc(queueLabels[x.state]||x.state)} · ${esc(date(x.updated_at))}</small><span>${esc(x.body)}</span>${x.last_error?`<small>${esc(x.last_error)}</small>`:''}</div>`).join('');
        const closed=t.status==='closed';form.classList.toggle('hidden',closed);submit.disabled=closed||sendBusy;draft.disabled=closed||draftBusy;
        el('ai-status').textContent=closed?'':t.status==='working'?'Разработчик взял заявку в работу. ИИ не отвечает автоматически.':
            channelEnabled?'ИИ отвечает, пока заявку не возьмут в работу.':'Автоответы Telegram приостановлены.';
        const assistant=result.assistant;
        threadStatus=t.status;
        const control=el('ai-control');
        control.hidden=!unified||closed;
        control.textContent=t.status==='working'?'Передать ИИ':'Взять в работу';
        if (assistant && !closed) {
            const states={queued:'Собирает сообщения',generating:'Готовит ответ',ready:'Ожидает отправки',sending:'Отправляет',
                sent:'Ответ подтверждён',cancelled:'Обработка отменена',failed:'Требуется разработчик',unknown:'Доставка требует проверки'};
            el('ai-status').textContent += ' '+[states[assistant.state],assistant.reason].filter(Boolean).join(' · ');
        }
        el('ai-summary').textContent=assistant?.summary?'Сводка требований: '+assistant.summary:'';
        if(closed)state.textContent='Заявка закрыта в Telegram. Ответить можно после нового обращения клиента.';
    }
    async function refresh() {
        if(!active())return;
        if(loading){refreshAgain=true;return;}
        loading=true;
        try {
            const result=await api('/api/telegram/threads');
            if(!active())return;
            unified=result.embedded===true;
            if(!channelBusy)showChannel(result.automaticAvailable===true);
            rows=result.data||[];el('list-status').textContent=result.ready?`Диалогов: ${rows.length}${rows.length===200?' (последние 200)':''}`:'Telegram ещё не подключён к этой базе.';
            drawList();if(selected)await loadChat();
        } catch(e){if(active())state.textContent=e.message;}
        finally {
            loading=false;
            if(refreshAgain){refreshAgain=false;queueMicrotask(refresh);}
        }
    }
    function refreshStats() {
        if(!active()||!unified)return;
        void api('/api/telegram/ai/stats').then(({today})=>{
            if(active()&&today)el('stats').textContent='ИИ сегодня: '+fmt(today.requests)+' запросов · '+fmt(today.tokens)+' токенов · '+fmt(today.errors)+' ошибок';
        }).catch(()=>{});
    }
    const aiControl=el('ai-control');
    aiControl.onclick=async()=>{
        if(!selected||aiControl.disabled)return;
        const action=threadStatus==='working'?'resume':'work';
        if(action==='resume'&&!confirm('Передать следующие сообщения клиента ИИ?'))return;
        aiControl.disabled=true;
        try{
            await api('/api/telegram/threads/'+encodeURIComponent(selected)+'/ai',{method:'PATCH',
                headers:{'Content-Type':'application/json'},body:JSON.stringify({action})});
            await refresh();
        }catch(error){if(active())state.textContent=error.message;}
        finally{aiControl.disabled=false;}
    };
    list.onclick=async event=>{
        const button=event.target.closest('[data-tg-ticket]');if(!button||sendBusy||draftBusy)return;
        if(selected!==button.dataset.tgTicket){if(form.elements.text.value.trim()&&!confirm('Перейти в другой диалог? Несохранённый текст будет очищен.'))return;selected=button.dataset.tgTicket;selectionVersion++;form.reset();form.classList.add('hidden');pendingKey=null;lastHtml='';chat.innerHTML='';state.textContent='';drawList();}
        try{await loadChat();}catch(e){if(active())state.textContent=e.message;}
    };
    search.oninput=filter.onchange=drawList;
    root.querySelector('[data-tg-refresh]').onclick=refresh;
    draft.onclick=async()=>{
        if(!selected||draftBusy||sendBusy)return;
        const id=selected;if(form.elements.text.value.trim()&&!confirm('Заменить текущий текст черновиком ИИ?'))return;
        if(!confirm('Передать текст последних сообщений (с маскированием типовых контактов) настроенному провайдеру ИИ для подготовки черновика?'))return;
        draftBusy=true;draft.disabled=true;submit.disabled=true;state.textContent='ИИ готовит черновик…';
        try{const data=await api('/api/telegram/threads/'+encodeURIComponent(id)+'/draft',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'});if(active()&&selected===id){form.elements.text.value=data.draft;pendingKey=null;state.textContent='Черновик готов. Проверьте и при необходимости отредактируйте его. Автоматически ничего не отправлено.';}}
        catch(e){if(active())state.textContent=e.message;}
        finally{draftBusy=false;if(active()){draft.disabled=false;submit.disabled=false;}}
    };
    form.onsubmit=async event=>{
        event.preventDefault();if(!selected||sendBusy||draftBusy)return;
        const text=form.elements.text.value.trim(),id=selected;if(!text)return;
        if(pendingBody!==text||pendingTicket!==id||!pendingKey){pendingKey=crypto.randomUUID();pendingBody=text;pendingTicket=id;}
        sendBusy=true;submit.disabled=true;draft.disabled=true;state.textContent='Сохраняем сообщение в очередь…';
        try{const result=await api('/api/telegram/threads/'+encodeURIComponent(id)+'/reply',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text,idempotencyKey:pendingKey})});if(active()&&selected===id){form.reset();pendingKey=null;state.textContent='Запрос сохранён: '+(queueLabels[result.state]||result.state)+'. Статус обновится после ответа Telegram.';await refresh();}}
        catch(e){if(active())state.textContent=e.message+' Повтор той же команды использует тот же ключ отправки.';}
        finally{sendBusy=false;if(active()){submit.disabled=false;draft.disabled=false;}}
    };
    let eventTimer, statsAt=0;
    refreshActiveTelegram=()=>{
        if(!active()||eventTimer)return;
        eventTimer=setTimeout(()=>{
            eventTimer=undefined;
            void refresh();
            if(Date.now()>statsAt){statsAt=Date.now()+15000;refreshStats();}
        },200);
    };
    await refresh();
    refreshStats();
    if(active()&&!unified)telegramRefreshTimer=setInterval(()=>{if(!active()){clearInterval(telegramRefreshTimer);return;}void refresh();},5000);
}

function renderDirectMessage(x){
 const attachments=x.attachments?.data||[],media=attachments.map(a=>{const url=a.image_data?.url||a.video_data?.url||a.file_url||a.url;let safe='';try{const u=new URL(url);if(u.protocol==='https:'&&(/(^|\.)fbcdn\.net$/.test(u.hostname)||/(^|\.)cdninstagram\.com$/.test(u.hostname)))safe=u.href}catch{}if(!safe)return '<small>Вложение получено; просмотр недоступен для этого типа.</small>';if(a.video_data?.url)return `<video controls preload="metadata" src="${esc(safe)}"></video>`;if(a.image_data?.url)return `<a target="_blank" rel="noopener" href="${esc(safe)}"><img loading="lazy" src="${esc(safe)}" alt="Вложение"></a>`;return `<a target="_blank" rel="noopener" href="${esc(safe)}">Открыть вложение</a>`}).join('');
 return `<article class="message ${x.direction==='outbound'?'outbound':''}"><p>${esc(x.message||'')}</p>${media}<small>${x.created_time?new Date(x.created_time).toLocaleString('ru-RU'):''}</small></article>`;
}
async function renderDirect(root){
 root.querySelector('.placeholder-panel').outerHTML='<div class="messenger"><aside id="threads" class="panel thread-list"><div class="inline-form"><input id="threadSearch" type="search" placeholder="Поиск диалогов"><select id="threadStatus"><option value="">Все статусы</option><option value="open">Открыт</option><option value="pending">Ожидает</option><option value="closed">Закрыт</option><option value="archived">Архив</option></select><button id="refreshThreads" class="button">↻</button></div><div id="threadRows">Загрузка диалогов…</div></aside><section class="panel chat-panel"><div id="chatTitle" class="panel-heading">Выберите диалог</div><div id="threadControls" class="inline-form hidden"><label>Внутренний статус<select id="threadState"><option value="open">Открыт</option><option value="pending">Ожидает</option><option value="closed">Закрыт</option><option value="archived">Архив</option></select></label><label>Ответственный<select id="threadAssignee"></select></label><label>Режим ИИ<select id="threadAiMode"><option value="off">Выключен</option><option value="assistant">Помощник менеджера</option><option value="approval">Подтверждение</option><option value="auto">Автоматический</option></select></label><button id="takeDirect" class="button">Взять диалог в работу</button><button id="threadPin" class="button">Закрепить внутри CRM</button></div><p class="muted" id="directAiSummary" role="status"></p><button class="button hidden" id="directAiDraft">Вставить черновик ИИ</button><p id="replyWindow" class="muted"></p><div id="chatMessages" class="chat-messages"></div><div id="quickReplyTools" class="inline-form hidden"><label>Быстрый ответ<select id="quickReply"><option value="">Выбрать шаблон</option></select></label><button id="saveQuickReply" type="button" class="button">Сохранить текущий текст</button><button id="deleteQuickReply" type="button" class="button danger">Удалить шаблон</button></div><form id="sendMessage" class="chat-compose hidden"><input name="recipientId" type="hidden"><textarea name="text" maxlength="1000" placeholder="Ответ клиенту в Instagram…" required></textarea><button class="button primary">Отправить</button></form><form id="sendAttachment" class="chat-compose hidden"><input name="recipientId" type="hidden"><input name="file" type="file" accept="image/jpeg,image/png,video/mp4" required><button class="button">Отправить фото или видео</button></form><form id="internalNoteForm" class="chat-compose hidden"><textarea name="body" maxlength="10000" placeholder="Внутренняя заметка — видна только сотрудникам" required></textarea><button class="button">Добавить заметку</button></form><div id="internalNotes"></div></section></div>';
 const messenger = root.querySelector('.messenger');
 const [ig, staff, local, templates] = await Promise.all([
     api('/api/instagram/conversations'), api('/api/crm/managers'),
     api('/api/crm/conversations'), api('/api/crm/message-templates')
 ]);
 if (!messenger.isConnected) return;
 let threadData = local.data || [], quickReplies = templates.data || [], selected = null, messageMatchIds = new Set();
 const threadSearch = messenger.querySelector('#threadSearch');
 const quickReply = messenger.querySelector('#quickReply');
 const quickReplyComposer = messenger.querySelector('#sendMessage').elements.namedItem('text');
 const drawQuickReplies = () => {
     quickReply.replaceChildren(new Option('Выбрать шаблон', ''), ...quickReplies.map(item => new Option(item.title, item.id)));
 };
 drawQuickReplies();
 quickReply.onchange = () => {
     const item = quickReplies.find(item => String(item.id) === quickReply.value);
     if (item) quickReplyComposer.value = item.body;
 };
 messenger.querySelector('#saveQuickReply').onclick = async () => {
     const body = quickReplyComposer.value.trim();
     if (!body) return showNotice('Введите текст быстрого ответа.');
     const title = prompt('Название быстрого ответа')?.trim();
     if (!title) return;
     try {
         const saved = await api('/api/crm/message-templates', {
             method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title, body })
         });
         if (!messenger.isConnected) return;
         quickReplies.push(saved);
         drawQuickReplies();
         quickReply.value = String(saved.id);
         showNotice('Быстрый ответ сохранён.');
     } catch (error) { if (messenger.isConnected) showNotice(error); }
 };
 messenger.querySelector('#deleteQuickReply').onclick = async () => {
     const id = quickReply.value;
     if (!id) return showNotice('Выберите сохранённый быстрый ответ.');
     if (!confirm('Удалить выбранный шаблон?')) return;
     try {
         await api('/api/crm/message-templates/' + encodeURIComponent(id), { method: 'DELETE' });
         if (!messenger.isConnected) return;
         quickReplies = quickReplies.filter(item => String(item.id) !== id);
         drawQuickReplies();
         showNotice('Шаблон удалён.');
     } catch (error) { if (messenger.isConnected) showNotice(error); }
 };
 $('threadAssignee').innerHTML='<option value="">Не назначен</option>'+staff.data.map(x=>`<option value="${x.id}">${esc(x.display_name)} · ${esc(x.role)}</option>`).join('');
 const drawThreads=()=>{const q=$('threadSearch').value.toLocaleLowerCase(),status=$('threadStatus').value;const visible=(ig.data||[]).filter(c=>{const person=c.participants?.data?.find(x=>String(x.id)===c.recipient_id);const crm=threadData.find(x=>x.ig_conversation_id===c.id);return(!status||crm?.status===status)&&(!q||`${person?.username||person?.name||''} ${crm?.last_message_preview||''}`.toLocaleLowerCase().includes(q)||messageMatchIds.has(String(c.id)))});$('threadRows').innerHTML=visible.map(c=>{const person=c.participants?.data?.find(x=>String(x.id)===c.recipient_id),crm=threadData.find(x=>x.ig_conversation_id===c.id);return `<button class="thread" data-conversation="${esc(c.id)}" data-recipient="${esc(person?.id||'')}" data-name="${esc(person?.username||person?.name||'Клиент')}"><b>${esc(person?.username||person?.name||'Клиент')}</b><small>${crm?.status?esc(crm.status):'Открыт'}${crm?.assignee?' · '+esc(crm.assignee):''}${c.updated_time?' · '+new Date(c.updated_time).toLocaleString('ru-RU'):''}</small><span>${Number(c.unread_count||0)?`Непрочитано в Instagram: ${fmt(c.unread_count)}`:''}</span></button>`}).join('')||'<p class="muted">Диалогов нет. Поиск использует загруженные диалоги Meta.</p>'};drawThreads();let threadSearchTimer;$('threadSearch').oninput=()=>{clearTimeout(threadSearchTimer);threadSearchTimer=setTimeout(async()=>{if(!messenger.isConnected)return;const q=threadSearch.value.trim();messageMatchIds=new Set();if(q.length>=2){try{const matches=await api('/api/crm/messages/search?q='+encodeURIComponent(q));if(!messenger.isConnected||q!==threadSearch.value.trim())return;messageMatchIds=new Set(matches.data.map(x=>String(x.ig_conversation_id)))}catch(error){if(messenger.isConnected)showNotice(error)}}if(messenger.isConnected)drawThreads()},250)};$('threadStatus').onchange=drawThreads;$('refreshThreads').onclick=()=>renderFeature('direct').catch(e=>showNotice(e));

 const aiSummary = messenger.querySelector('#directAiSummary');
 const useDraft = messenger.querySelector('#directAiDraft');
 let draft;
 const loadDirectAi = async () => {
     const thread = selected;
     aiSummary.textContent = 'Загрузка состояния ИИ…';
     useDraft.classList.add('hidden');
     draft = null;
     if (!thread) return;
     try {
         const state = await api('/api/crm/conversations/' + encodeURIComponent(thread.id) + '/ai');
         if (selected !== thread || !messenger.isConnected) return;
         const mode = messenger.querySelector('#threadAiMode');
         mode.value = state.mode;
         mode.querySelector('[value="auto"]').disabled = !state.automaticAvailable && state.mode !== 'auto';
         draft = state.reply?.draft || null;
         const descriptions = {
             queued: 'ИИ готовит ответ.',
             draft: 'Черновик готов для проверки.',
             sending: 'Ожидается подтверждение отправки.',
             sent: 'Instagram подтвердил отправку ответа.',
             handoff: 'Диалог передан менеджеру.',
             failed: 'Требуется проверка менеджером.',
             skipped: 'Автоматическая обработка отменена.'
         };
         aiSummary.textContent = [
             state.reply ? descriptions[state.reply.state] : 'Событий ИИ в этом диалоге пока нет.',
             state.reply?.reason,
             state.reply?.provider
         ].filter(Boolean).join(' ');
         useDraft.classList.toggle('hidden', !draft);
     } catch (error) {
         if (selected === thread && messenger.isConnected) aiSummary.textContent = error.message;
     }
 };
 useDraft.onclick = () => {
     const composer = messenger.querySelector('#sendMessage').elements.namedItem('text');
     if (!draft || (composer.value.trim() && !confirm('Заменить текст в поле ответа черновиком ИИ?'))) return;
     composer.value = draft;
     composer.focus();
 };
 refreshActiveDirect = async () => {
     if (!messenger.isConnected || selectedView !== 'direct') return;
     if (!selected) {
         await renderFeature('direct').catch(error => showNotice(error));
         return;
     }
     const thread = selected;
     await loadDirectAi();
     if (selected !== thread || !messenger.isConnected) return;
     try {
         const result = await api('/api/instagram/conversations/' + encodeURIComponent(thread.id) + '/messages');
         if (selected === thread && messenger.isConnected) {
             messenger.querySelector('#chatMessages').innerHTML = result.data.map(renderDirectMessage).join('');
         }
     } catch (error) { showNotice(error); }
 };

 const drafts = new Map();
 $('threadRows').onclick = async event => {
     const button = event.target.closest('[data-conversation]');
     if (!button || !messenger.isConnected) return;
     const text = messenger.querySelector('#sendMessage').elements.namedItem('text');
     if (selected) drafts.set(selected.id,text.value);
     const thread = { id:button.dataset.conversation, recipient:button.dataset.recipient,
         name:button.dataset.name, crm:threadData.find(row => row.ig_conversation_id === button.dataset.conversation) };
     selected = thread;
     text.value = drafts.get(thread.id) || '';
     messenger.querySelector('#sendAttachment').elements.file.value = '';
     $('chatTitle').textContent = thread.name;
     for (const id of ['quickReplyTools','internalNoteForm','threadControls']) $(id).classList.remove('hidden');
     $('sendMessage').classList.toggle('hidden',!thread.recipient);
     $('sendAttachment').classList.toggle('hidden',!thread.recipient);
     $('threadState').value = thread.crm?.status || 'open';
     $('threadAssignee').value = thread.crm?.assigned_to || '';
     $('threadPin').textContent = thread.crm?.pinned ? 'Открепить в CRM' : 'Закрепить внутри CRM';
     $('replyWindow').textContent = thread.recipient ? 'Проверяем окно ответа…' : 'Meta не подтвердила одного участника для отправки.';
     $('internalNotes').textContent = '';
     $('chatMessages').textContent = 'Загрузка переписки…';
     void loadDirectAi();
     try {
         if (thread.recipient) {
             const result = await api('/api/instagram/conversations/' + encodeURIComponent(thread.id) + '/messages');
             if (!messenger.isConnected || selected !== thread) return;
             const items = result.data || [];
             $('chatMessages').innerHTML = items.map(renderDirectMessage).join('') || '<p class="muted">История пуста.</p>';
             const last = items.filter(item => item.direction === 'inbound')
                 .map(item => new Date(item.created_time).getTime()).filter(Number.isFinite).sort((a,b)=>b-a)[0];
             $('replyWindow').textContent = last && Date.now()-last < 86400000 && last <= Date.now()
                 ? 'Стандартное окно ответа открыто до ' + new Date(last+86400000).toLocaleString('ru-RU')
                 : 'Нет подтверждённого входящего сообщения за последние 24 часа.';
         } else {
             $('chatMessages').textContent = 'Участник не подтверждён.';
         }
         if (!thread.crm?.client_id) return;
         const notes = await api('/api/clients/' + thread.crm.client_id + '/notes');
         if (!messenger.isConnected || selected !== thread) return;
         for (const note of notes.data) {
             const row = document.createElement('p');
             row.textContent = note.author + ' · ' + note.body;
             $('internalNotes').append(row);
         }
     } catch (error) {
         if (!messenger.isConnected || selected !== thread) return;
         $('replyWindow').textContent = error.message;
     }
 };

 const saveThread = async body => {
     const thread = selected;
     if (!thread) return;
     try {
         const updated = await api('/api/crm/conversations/' + encodeURIComponent(thread.id), {
             method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
         });
         threadData = threadData.map(item => item.ig_conversation_id === thread.id ? { ...item, ...updated } : item);
         thread.crm = { ...thread.crm, ...updated };
         if (selected === thread && messenger.isConnected) {
             messenger.querySelector('#threadState').value = updated.status;
             messenger.querySelector('#threadAssignee').value = updated.assigned_to || '';
             drawThreads();
             await loadDirectAi();
         }
     } catch (error) {
         showNotice(error);
         if (selected === thread) await loadDirectAi();
     }
 };
 $('threadState').onchange = () => saveThread({ status: $('threadState').value });
 $('threadAssignee').onchange = () => saveThread({ assignedTo: $('threadAssignee').value || null });
 $('threadAiMode').onchange = () => saveThread({ aiMode: $('threadAiMode').value });
 $('threadPin').onclick = () => saveThread({ pinned: !selected?.crm?.pinned });
 $('takeDirect').onclick = () => saveThread({ takeOver: true });

 const textForm = messenger.querySelector('#sendMessage');
 const attachmentForm = messenger.querySelector('#sendAttachment');
 const finishManualSend = async thread => {
     showNotice('Сообщение отправлено.');
     if (selected === thread) await refreshActiveDirect();
 };
 textForm.onsubmit = async event => {
     event.preventDefault();
     const thread = selected;
     const text = textForm.elements.namedItem('text').value.trim();
     if (!thread?.recipient || !text || !confirm('Отправить это сообщение в Instagram Direct?')) return;
     const submit = textForm.querySelector('button');
     submit.disabled = true;
     let attempt;
     try {
         attempt = await directAttempt(thread,text);
         await api('/api/instagram/messages', {
             method: 'POST', headers: { 'Content-Type': 'application/json' },
             body: JSON.stringify({ conversationId:thread.id, recipientId:thread.recipient,requestId:attempt.requestId,text })
         });
         attempt.finish();
         if (selected === thread) textForm.elements.namedItem('text').value = '';
         await finishManualSend(thread);
     } catch (error) {
         if (error.apiResponse && !error.uncertain) attempt?.finish();
         showNotice(error);
     } finally { submit.disabled = false; }
 };
 attachmentForm.onsubmit = async event => {
     event.preventDefault();
     const thread = selected;
     const file = attachmentForm.elements.file.files[0];
     if (!thread?.recipient || !file) return;
     const limit = file.type === 'video/mp4' ? 25 * 1024 * 1024 : 8 * 1024 * 1024;
     if (file.size > limit) return showNotice(file.type === 'video/mp4' ? 'Видео должно быть до 25 МБ.' : 'Фото должно быть до 8 МБ.');
     if (!confirm('Отправить файл «' + file.name + '» в Instagram Direct?')) return;
     const body = new FormData();
     body.append('recipientId', thread.recipient);
     body.append('conversationId', thread.id);
     body.append('file', file);
     const submit = attachmentForm.querySelector('button');
     submit.disabled = true;
     let attempt;
     try {
         attempt = await directAttempt(thread,file);
         body.append('requestId',attempt.requestId);
         await api('/api/instagram/messages/attachment', { method: 'POST', body });
         attempt.finish();
         if (selected === thread) attachmentForm.elements.file.value = '';
         await finishManualSend(thread);
     } catch (error) {
         if (error.apiResponse && !error.uncertain) attempt?.finish();
         showNotice(error);
     } finally { submit.disabled = false; }
 };

 const noteForm = messenger.querySelector('#internalNoteForm');
 noteForm.onsubmit = async event => {
     event.preventDefault();
     const thread = selected;
     if (!thread?.crm?.client_id) return;
     const body = new FormData(noteForm).get('body');
     try {
         await api('/api/crm/conversations/' + encodeURIComponent(thread.id) + '/notes', {
             method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ body })
         });
         if (selected !== thread || !messenger.isConnected) return;
         noteForm.reset();
         const notes = await api('/api/clients/' + encodeURIComponent(thread.crm.client_id) + '/notes');
         if (selected !== thread || !messenger.isConnected) return;
         messenger.querySelector('#internalNotes').innerHTML = notes.data.map(note =>
             `<div class="client-row"><b>${esc(note.author)}</b><span>${esc(note.body)}</span><small>${new Date(note.created_at).toLocaleString('ru-RU')}</small></div>`
         ).join('');
     } catch (error) { if (messenger.isConnected) showNotice(error); }
 };
}

async function renderClients(root){
 root.querySelector('.placeholder-panel').outerHTML='<article class="panel"><div class="panel-heading"><div><h2>Новая карточка</h2><p class="muted">Сохраняйте только данные, добровольно предоставленные клиентом.</p></div></div><form id="clientForm" class="draft-form"><div class="inline-form"><label>Имя<input name="displayName" required maxlength="160"></label><label>Instagram username<input name="username" maxlength="120"></label><label>Телефон<input name="phone" maxlength="80"></label><label>Email<input name="email" type="email" maxlength="254"></label><label>Город<input name="city" maxlength="120"></label><label>Услуга<input name="service" maxlength="160"></label><label>Бюджет<input name="budget" type="number" min="0" step="0.01"></label><label>Планируемая дата<input name="expectedAt" type="date"></label><label>Приоритет<select name="priority"><option value="normal">Обычный</option><option value="low">Низкий</option><option value="high">Высокий</option><option value="urgent">Срочный</option></select></label></div><label>Описание проекта<textarea name="description" maxlength="10000" rows="3"></textarea></label><button class="button primary">Создать карточку</button></form></article><article class="panel"><div class="panel-heading"><div><h2>Клиенты</h2><p class="muted">Поиск, фильтры и действия с персональными данными.</p></div><div class="inline-form"><input id="clientSearch" type="search" placeholder="Имя, username, телефон, email"><select id="clientStatus"><option value="">Все статусы</option><option>new</option><option>qualified</option><option>active</option><option>customer</option><option>inactive</option></select><button id="clientExport" class="button">Экспорт CSV</button></div></div><div id="clientRows" class="client-rows">Загрузка…</div></article>';
 const form=$('clientForm'),rows=$('clientRows');let clients=[];
 const refresh=async()=>{const q=$('clientSearch').value.trim(),status=$('clientStatus').value;const d=await api('/api/clients?'+new URLSearchParams({q,status}));clients=d.data||[];rows.innerHTML=clients.map(c=>`<div class="client-row"><div><b>${esc(c.display_name||'Клиент')}</b><small>${c.username?'@'+esc(c.username):esc(c.instagram_scoped_id||'')}</small></div><span>${esc(c.phone||c.email||'')}</span><span>${esc(c.service||'')}</span><span>${esc(c.status||'new')} · ${esc(c.priority||'normal')}</span><span>${(c.tags||[]).map(x=>`#${esc(x)}`).join(' ')}</span><div class="inline-form"><button class="button" data-client-edit="${c.id}">Изменить</button><button class="button" data-client-notes="${c.id}">Заметки</button><button class="button" data-client-reminders="${c.id}">Напоминания</button><button class="button" data-client-documents="${c.id}">Документы</button><button class="button danger" data-client-delete="${c.id}">Удалить</button></div></div>`).join('')||'<p class="muted">По этому фильтру клиентов нет.</p>'};
 await refresh();let debounce; $('clientSearch').oninput=()=>{clearTimeout(debounce);debounce=setTimeout(()=>refresh().catch(e=>showNotice(e)),250)};$('clientStatus').onchange=()=>refresh().catch(e=>showNotice(e));$('clientExport').onclick=()=>{location.href=managerUrl('/api/clients/export.csv')};
 form.onsubmit=async e=>{e.preventDefault();const d=Object.fromEntries(new FormData(form));try{const r=await managerFetch('/api/clients',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(d)}),data=await r.json();if(!r.ok)throw Error(data.error);form.reset();showNotice('Карточка клиента создана.');await refresh()}catch(error){showNotice(error)}};
 const modal=(html)=>{const shell=document.createElement('div');shell.className='modal-shell';shell.innerHTML=html;document.body.append(shell);shell.addEventListener('click',e=>{if(e.target===shell||e.target.closest('[data-close]'))shell.remove()});return shell};
 rows.onclick=async e=>{const b=e.target.closest('[data-client-edit],[data-client-notes],[data-client-reminders],[data-client-documents],[data-client-delete]');if(!b)return;const client=clients.find(x=>String(x.id)===(b.dataset.clientEdit||b.dataset.clientNotes||b.dataset.clientReminders||b.dataset.clientDocuments||b.dataset.clientDelete));if(!client)return;
  if(b.dataset.clientDelete){if(!confirm(`Удалить карточку ${client.display_name||client.username||client.id}, её заметки, напоминания и документы?`))return;try{const r=await managerFetch(`/api/clients/${client.id}`,{method:'DELETE'}),d=await r.json();if(!r.ok)throw Error(d.error||'Удаление не выполнено');showNotice('Карточка и связанные данные удалены.');await refresh()}catch(error){showNotice(error)}return}
  if(b.dataset.clientEdit){const shell=modal(`<form class="panel staff-edit-form"><h2>Карточка клиента</h2><div class="inline-form"><label>Имя<input name="displayName" value="${esc(client.display_name||'')}" required></label><label>Instagram username<input name="username" value="${esc(client.username||'')}"></label><label>Телефон<input name="phone" value="${esc(client.phone||'')}"></label><label>Email<input name="email" type="email" value="${esc(client.email||'')}"></label><label>Город<input name="city" value="${esc(client.city||'')}"></label><label>Услуга<input name="service" value="${esc(client.service||'')}"></label><label>Бюджет<input name="budget" type="number" min="0" step="0.01" value="${esc(client.budget||'')}"></label><label>Планируемая дата<input name="expectedAt" type="date" value="${esc(client.expected_at?String(client.expected_at).slice(0,10):'')}"></label><label>Приоритет<select name="priority">${[['low','Низкий'],['normal','Обычный'],['high','Высокий'],['urgent','Срочный']].map(([v,t])=>`<option value="${v}" ${client.priority===v?'selected':''}>${t}</option>`).join('')}</select></label><label>Статус<select name="status">${['new','qualified','active','customer','inactive'].map(v=>`<option ${client.status===v?'selected':''}>${v}</option>`).join('')}</select></label><label>Теги через запятую<input name="tags" value="${esc((client.tags||[]).join(', '))}"></label></div><label>Описание<textarea name="description" rows="5">${esc(client.description||'')}</textarea></label><div class="inline-form"><button class="button primary">Сохранить</button><button type="button" class="button" data-close>Закрыть</button></div></form>`);const f=shell.querySelector('form');f.onsubmit=async ev=>{ev.preventDefault();const x=Object.fromEntries(new FormData(f));x.tags=x.tags.split(',').map(t=>t.trim()).filter(Boolean);try{const r=await managerFetch(`/api/clients/${client.id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify(x)}),d=await r.json();if(!r.ok)throw Error(d.error);shell.remove();showNotice('Карточка клиента обновлена.');await refresh()}catch(error){showNotice(error)}};return}
  if(b.dataset.clientNotes){try{const d=await api(`/api/clients/${client.id}/notes`);const shell=modal(`<article class="panel staff-edit-form"><h2>Заметки · ${esc(client.display_name||'Клиент')}</h2><form id="noteForm" class="inline-form"><textarea name="body" maxlength="10000" required placeholder="Внутренняя заметка"></textarea><button class="button primary">Добавить</button></form><div id="notesList">${d.data.map(n=>`<div class="client-row"><b>${esc(n.author)}</b><span>${esc(n.body)}</span><small>${new Date(n.created_at).toLocaleString('ru-RU')}</small></div>`).join('')||'<p class="muted">Заметок пока нет.</p>'}</div><button class="button" data-close>Закрыть</button></article>`);shell.querySelector('#noteForm').onsubmit=async ev=>{ev.preventDefault();const body=new FormData(ev.currentTarget).get('body');const r=await managerFetch(`/api/clients/${client.id}/notes`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body})}),x=await r.json();if(!r.ok){showNotice(x.error);return}shell.remove();b.click()}}catch(error){showNotice(error)}return}
  if(b.dataset.clientReminders){try{const d=await api(`/api/clients/${client.id}/reminders`);const shell=modal(`<article class="panel staff-edit-form"><h2>Напоминания · ${esc(client.display_name||'Клиент')}</h2><form id="reminderForm" class="inline-form"><input name="title" maxlength="240" placeholder="Что нужно сделать?" required><input name="dueAt" type="datetime-local" required><button class="button primary">Добавить</button></form><div>${d.data.map(x=>`<div class="client-row"><span>${esc(x.title)}</span><time>${new Date(x.due_at).toLocaleString('ru-RU')}</time><b>${x.completed_at?'Выполнено':'Ожидает'}</b>${x.completed_at?'':`<button class="button" data-reminder-done="${x.id}">Готово</button>`}</div>`).join('')||'<p class="muted">Напоминаний пока нет.</p>'}</div><button class="button" data-close>Закрыть</button></article>`);shell.querySelector('#reminderForm').onsubmit=async ev=>{ev.preventDefault();const x=Object.fromEntries(new FormData(ev.currentTarget));x.dueAt=new Date(x.dueAt).toISOString();const r=await managerFetch(`/api/clients/${client.id}/reminders`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(x)}),d=await r.json();if(!r.ok){showNotice(d.error);return}shell.remove();b.click()};shell.onclick=async ev=>{const done=ev.target.closest('[data-reminder-done]');if(!done)return;const r=await managerFetch(`/api/clients/${client.id}/reminders/${done.dataset.reminderDone}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({completed:true})});if(!r.ok){showNotice((await r.json()).error);return}shell.remove();b.click()}}catch(error){showNotice(error)}return}
  if(b.dataset.clientDocuments){try{const d=await api(`/api/clients/${client.id}/documents`);const shell=modal(`<article class="panel staff-edit-form"><h2>Документы · ${esc(client.display_name||'Клиент')}</h2><form id="documentForm" class="inline-form"><input name="file" type="file" accept=".pdf,.txt,.docx,application/pdf,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document" required><button class="button primary">Загрузить</button></form><div>${d.data.map(x=>`<div class="client-row"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.original_name)}</a><span>${esc(x.mime_type)} · ${fmt(x.size_bytes)} байт</span><button class="button danger" data-document-delete="${x.id}">Удалить</button></div>`).join('')||'<p class="muted">Документы не загружены. Нужен подключённый S3-совместимый сервис.</p>'}</div><button class="button" data-close>Закрыть</button></article>`);shell.querySelector('#documentForm').onsubmit=async ev=>{ev.preventDefault();const data=new FormData();data.append('file',ev.currentTarget.elements.file.files[0]);const r=await managerFetch(`/api/clients/${client.id}/documents`,{method:'POST',body:data}),x=await r.json();if(!r.ok){showNotice(x.error||'Не удалось загрузить файл');return}shell.remove();showNotice('Документ сохранён в приватном хранилище.');b.click()};shell.onclick=async ev=>{const del=ev.target.closest('[data-document-delete]');if(!del||!confirm('Удалить документ без возможности восстановления?'))return;const r=await managerFetch(`/api/clients/${client.id}/documents/${del.dataset.documentDelete}`,{method:'DELETE'}),x=await r.json();if(!r.ok){showNotice(x.error||'Удаление не выполнено');return}shell.remove();b.click()}}catch(error){showNotice(error)}return}
 };
}

function navigate(view) { if(view!=='telegram')clearInterval(telegramRefreshTimer);selectedView=view; const live=['overview','posts','analytics'].includes(view); document.querySelectorAll('.view').forEach(v=>v.classList.add('hidden')); $(live?view:'placeholder').classList.remove('hidden'); if(!live)renderFeature(view).catch(e=>showNotice(e)); $('crumbTitle').textContent=titles[view]||view; document.querySelectorAll('#nav button').forEach(b=>b.classList.toggle('active',b.dataset.view===view)); document.body.classList.remove('nav-open'); }
$('exportPostAnalytics')?.addEventListener('click',exportPostAnalytics);const accountInsightsForm=$('accountInsightsForm');if(accountInsightsForm){const today=new Date(),from=new Date();from.setDate(today.getDate()-27);accountInsightsForm.elements.namedItem('since').value=from.toISOString().slice(0,10);accountInsightsForm.elements.namedItem('until').value=today.toISOString().slice(0,10);accountInsightsForm.elements.namedItem('period').onchange=()=>{const lifetime=accountInsightsForm.elements.namedItem('period').value==='lifetime';accountInsightsForm.elements.namedItem('since').disabled=lifetime;accountInsightsForm.elements.namedItem('until').disabled=lifetime};accountInsightsForm.onsubmit=e=>{e.preventDefault();loadAccountInsights()};loadAccountInsights()};const businessFrom=$('businessFrom'),businessTo=$('businessTo');if(businessFrom&&businessTo){const today=new Date(),start=new Date();start.setDate(today.getDate()-29);businessTo.value=today.toISOString().slice(0,10);businessFrom.value=start.toISOString().slice(0,10);$('businessLoad').addEventListener('click',loadBusinessAnalytics);$('businessExport').addEventListener('click',exportBusinessCsv)}
$('nav').addEventListener('click',e=>{const b=e.target.closest('[data-view]');if(b)navigate(b.dataset.view)});document.querySelectorAll('[data-open]').forEach(b=>b.addEventListener('click',()=>navigate(b.dataset.open)));$('loadMore').addEventListener('click',()=>loadPosts(nextAfter));$('loadMoreAll').addEventListener('click',()=>loadPosts(nextAfter));$('refresh').addEventListener('click',async()=>{ $('refresh').disabled=true; await Promise.all([loadProfile(),loadPosts()]); $('refresh').disabled=false; });$('logout').addEventListener('click',async()=>{await managerFetch('/api/logout',{method:'POST'});location.assign(managerUrl('/login'))});$('menuToggle').addEventListener('click',()=>document.body.classList.toggle('nav-open'));
const globalSearch=$('globalSearch');if(globalSearch){let searchTimer;const results=$('globalSearchResults');globalSearch.addEventListener('input',()=>{clearTimeout(searchTimer);const q=globalSearch.value.trim();if(q.length<2){results.classList.add('hidden');results.innerHTML='';return}searchTimer=setTimeout(async()=>{try{const d=await api('/api/search?q='+encodeURIComponent(q));results.innerHTML=d.data.map(x=>`<button class="search-result" data-search-view="${esc(x.view)}"><small>${esc(x.type)}</small><b>${esc(x.title||'Без названия')}</b><span>${esc(x.detail||'')}</span></button>`).join('')||'<div class="search-empty">Ничего не найдено</div>';results.classList.remove('hidden')}catch(e){results.innerHTML=`<div class="search-empty">${esc(e.message)}</div>`;results.classList.remove('hidden')}},250)});results.addEventListener('click',e=>{const b=e.target.closest('[data-search-view]');if(!b)return;navigate(b.dataset.searchView);results.classList.add('hidden');globalSearch.value=''});globalSearch.addEventListener('keydown',e=>{if(e.key==='Escape')results.classList.add('hidden');if(e.key==='Enter'){const first=results.querySelector('[data-search-view]');if(first)first.click()}});document.addEventListener('click',e=>{if(!e.target.closest('.global-search'))results.classList.add('hidden')})}async function start(){try{const {user}=await api('/api/session');const can=cap=>user.role==='owner'||user.role==='admin'||(user.permissions&&Object.hasOwn(user.permissions,cap))?user.role==='owner'||user.role==='admin'||user.permissions[cap]===true:({manager:['read','crm','messaging','moderate','ai'],content:['read','publish','moderate','ai'],analyst:['read']}[user.role]||[]).includes(cap);canPublish=can('publish');canManageSettings=can('settings');canUseAi=can('ai');const nav=$('nav');if(can('ai'))nav.insertAdjacentHTML('beforeend','<div class="side-label">ИИ И КОНТРОЛЬ</div><button data-view="knowledge"><i>▤</i>База знаний</button>');if(can('read')&&!can('settings'))nav.insertAdjacentHTML('beforeend','<div class="side-label">СИСТЕМА</div><button data-view="notifications"><i>◉</i>Уведомления</button>');if(can('settings'))nav.insertAdjacentHTML('beforeend','<div class="side-label">УПРАВЛЕНИЕ</div><button data-view="automation"><i>⇢</i>Автоматизация</button><button data-view="staff"><i>♟</i>Сотрудники</button><button data-view="notifications"><i>◉</i>Уведомления</button><button data-view="audit"><i>≡</i>Журнал действий</button><button data-view="integrations"><i>⌘</i>Интеграции</button><button data-view="status"><i>◌</i>Состояние системы</button>');const needed={overview:'read',posts:'read',analytics:'read',telegram:'messaging',direct:'messaging',clients:'crm',pipeline:'crm',requests:'crm',create:'publish',reels:'read',stories:'read',comments:'moderate',calendar:'publish',library:'publish',ai:'ai',settings:'settings'};document.querySelectorAll('#nav button[data-view]').forEach(b=>{const cap=needed[b.dataset.view]||({knowledge:'ai',automation:'settings',staff:'staff',notifications:'read',audit:'settings',integrations:'settings',status:'settings'}[b.dataset.view]);if(cap)b.hidden=!can(cap)});if(!can('crm'))document.querySelector('.global-search')?.classList.add('hidden');if(can('messaging'))navigate('telegram');if(can('read'))await Promise.all([loadProfile(),loadPosts()]);await refreshNotificationCount();if(window.io&&can('read')){const socket=io({path:managerUrl('/socket.io')});socket.on('telegram:changed',()=>{if(selectedView==='telegram')refreshActiveTelegram?.()});socket.on('connect',()=>{if(selectedView==='telegram')refreshActiveTelegram?.()});socket.on('instagram:event',()=>{refreshNotificationCount();if(selectedView==='direct')refreshActiveDirect?.();else if(selectedView==='overview'){loadProfile();loadPosts()}});socket.on('content:published',()=>{loadPosts()});socket.on('content:changed',()=>refreshActiveCalendar?.())}}catch(e){if(!location.pathname.includes('login'))location.assign(managerUrl('/login'))}}start();

















