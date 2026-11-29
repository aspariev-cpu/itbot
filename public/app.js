import { createDemo, demos } from './demo/demo.js';

const tg = window.Telegram?.WebApp;
const el = id => document.getElementById(id);
const serviceById = new Map();
const selections = new Map();
let directions = [];
let botUsername;
let route;
let currentService;
let currentDemo;
let disposeDemo;
let busy = false;
let pendingBotChat = false;

tg?.ready();
tg?.expand();

function haptic() {
    tg?.HapticFeedback?.impactOccurred('light');
}

function syncInsets() {
    const root = document.documentElement.style;
    for (const edge of ['top', 'bottom', 'left', 'right']) {
        const inset = (tg?.safeAreaInset?.[edge] || 0) + (tg?.contentSafeAreaInset?.[edge] || 0);
        root.setProperty(`--telegram-${edge}`, `${inset}px`);
    }
    if (tg?.viewportStableHeight) root.setProperty('--telegram-height', `${tg.viewportStableHeight}px`);
}
syncInsets();
for (const event of ['safeAreaChanged', 'contentSafeAreaChanged', 'viewportChanged']) {
    tg?.onEvent(event, syncInsets);
}

function node(tag, className, content) {
    const item = document.createElement(tag);
    if (className) item.className = className;
    if (content) item.textContent = content;
    return item;
}

function button(label, action) {
    const item = node('button', 'chip', label);
    item.type = 'button';
    item.onclick = action;
    return item;
}

function announce(text = '', openChat = false) {
    el('status').textContent = text;
    el('notice').hidden = !text;
    el('openChat').hidden = !openChat || !botUsername;
    pendingBotChat = openChat;
}

function cover(service) {
    const art = node('div', `service-art art-${service.id}`);
    if (service.cover) {
        const image = node('img');
        image.src = service.cover;
        image.alt = '';
        image.loading = 'lazy';
        image.decoding = 'async';
        art.append(image);
    } else {
        const glyph = node('span', 'glyph', service.icon);
        glyph.setAttribute('aria-hidden', 'true');
        art.append(glyph);
    }
    return art;
}

function renderCatalog() {
    for (const service of serviceById.values()) {
        const card = node('a', 'card');
        card.href = `#service/${service.id}`;
        const contents = node('div', 'card-content');
        const arrow = node('span', 'card-arrow', '↗');
        arrow.setAttribute('aria-hidden', 'true');
        contents.append(node('h3', '', service.name), node('p', '', service.subtitle), arrow);
        if (service.kind === 'ready') {
            contents.append(node('p', 'card-description', service.description));
        }
        card.append(cover(service), contents);
        el(service.kind).append(card);
    }
}

function stopVideo() {
    const video = el('video');
    video.pause();
    if (video.hasAttribute('src')) {
        video.removeAttribute('src');
        video.load();
    }
    el('player').hidden = true;
    el('videoError').hidden = true;
    el('playVideo').hidden = true;
}

async function startVideo() {
    const video = el('video');
    try {
        await video.play();
        el('playVideo').hidden = true;
    } catch (error) {
        if (error.name === 'NotAllowedError' && !el('player').hidden) el('playVideo').hidden = false;
    }
}

function renderService(service) {
    el('detailCover').replaceChildren(cover(service));
    el('serviceName').textContent = service.name;
    el('description').textContent = service.description;
    el('features').replaceChildren(...service.features.map(feature => node('li', '', feature)));
    const demo = el('demoLink');
    demo.hidden = !Object.hasOwn(demos, service.demo);
    if (!demo.hidden) demo.href = `#demo/${service.demo}`;
    const presentation = el('presentation');
    presentation.hidden = !service.presentation;
    if (service.presentation) presentation.href = service.presentation;
    else presentation.removeAttribute('href');
    el('showVideo').hidden = !service.video;
}

function renderBlueprint() {
    const sections = directions.filter(direction => selections.has(direction.id)).map(direction => {
        const component = node('li', 'component');
        component.append(node('strong', '', direction.name));
        const features = Array.from(selections.get(direction.id));
        if (features.length) {
            const list = node('ul');
            list.append(...features.map(feature => node('li', '', feature)));
            component.append(list);
        }
        return component;
    });
    el('components').replaceChildren(...sections);
    el('emptyProject').hidden = sections.length > 0;
}

function renderBuilder() {
    const rows = directions.map(direction => {
        const row = node('div', 'direction');
        const choices = node('div', 'choices');
        choices.id = `options-${direction.id}`;
        const control = button(direction.name, () => {
            haptic();
            if (selections.has(direction.id)) selections.delete(direction.id);
            else selections.set(direction.id, new Set());
            update();
            renderBlueprint();
        });
        control.setAttribute('aria-controls', choices.id);

        function update() {
            const selected = selections.get(direction.id);
            control.setAttribute('aria-pressed', Boolean(selected));
            choices.hidden = !selected;
            choices.replaceChildren();
            if (!selected) return;
            for (const feature of direction.features) {
                const choice = button(feature, () => {
                    haptic();
                    if (selected.has(feature)) selected.delete(feature);
                    else selected.add(feature);
                    choice.setAttribute('aria-pressed', selected.has(feature));
                    renderBlueprint();
                });
                choice.setAttribute('aria-pressed', selected.has(feature));
                choices.append(choice);
            }
        }

        update();
        row.append(control, choices);
        return row;
    });
    el('directions').replaceChildren(...rows);
    renderBlueprint();
}

function selectRoute() {
    const requested = location.hash.slice(1) || 'home';
    if (requested === route) return;
    route = requested;
    const [name, id] = requested.split('/');
    currentService = name === 'service' ? serviceById.get(id) : undefined;
    currentDemo = name === 'demo' && Object.hasOwn(demos, id) ? demos[id] : undefined;
    const visible = currentService ? 'detail' : currentDemo ? 'demo' : name === 'builder' ? 'builder' : 'home';

    stopVideo();
    disposeDemo?.();
    disposeDemo = undefined;
    if (!busy && !pendingBotChat) announce();
    for (const page of ['home', 'detail', 'builder', 'demo']) el(page).hidden = page !== visible;
    if (currentService) renderService(currentService);
    if (currentDemo) disposeDemo = createDemo(currentDemo, { haptic });
    for (const link of document.querySelectorAll('.bottom-nav a')) {
        const target = visible === 'builder' ? '#builder' : '#home';
        if (link.hash === target) link.setAttribute('aria-current', 'page');
        else link.removeAttribute('aria-current');
    }
    if (visible === 'home') tg?.BackButton?.hide();
    else tg?.BackButton?.show();
    window.scrollTo(0, 0);
}

function back() {
    haptic();
    location.replace(currentDemo ? `#service/${currentDemo.service}` : '#home');
}

async function submitTicket(service, project) {
    const response = await fetch('/api/tickets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ initData: tg.initData, service, project })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Не удалось отправить заявку.');
    return result;
}

function requestChatAccess() {
    if (!tg?.isVersionAtLeast?.('6.9') || !tg.requestWriteAccess) return Promise.resolve(false);
    return new Promise(resolve => tg.requestWriteAccess(resolve));
}

async function contact(service, project) {
    if (busy) return;
    haptic();
    if (!tg?.initData) {
        announce('Для отправки заявки откройте приложение через Telegram.');
        return;
    }
    busy = true;
    const buttons = document.querySelectorAll('[data-contact], #serviceContact, #builderContact, #navContact, #demoContact');
    buttons.forEach(item => { item.disabled = true; });
    announce('Отправляем заявку…');
    try {
        let result = await submitTicket(service, project);
        if (!result.notified && await requestChatAccess()) result = await submitTicket(service, project);
        if (result.notified) {
            tg.HapticFeedback?.notificationOccurred('success');
            announce(`Заявка №${result.id} принята. Продолжите общение в чате с ботом.`);
            tg.close();
        } else {
            announce('Заявка принята. Откройте чат с ботом и нажмите «Запустить», чтобы продолжить.', true);
        }
    } catch (error) {
        announce(error instanceof TypeError ? 'Не удалось подключиться. Попробуйте ещё раз.' : error.message);
    } finally {
        busy = false;
        buttons.forEach(item => { item.disabled = false; });
    }
}

el('openChat').onclick = () => {
    if (!botUsername) return;
    haptic();
    const url = `https://t.me/${botUsername}?start=contact`;
    if (tg?.openTelegramLink) tg.openTelegramLink(url);
    else location.href = url;
};
for (const item of document.querySelectorAll('[data-contact]')) item.onclick = () => contact(item.dataset.contact);
el('serviceContact').onclick = () => contact(currentService.id);
el('demoContact').onclick = () => contact(currentDemo.service);
el('builderContact').onclick = () => {
    const project = Object.fromEntries([...selections].map(([id, features]) => [id, [...features]]));
    if (selections.size) contact('custom', project);
    else contact('general');
};
el('navContact').onclick = () => {
    if (route === 'builder') el('builderContact').click();
    else contact(currentService?.id || currentDemo?.service || 'general');
};
el('showVideo').onclick = () => {
    if (!currentService?.video) return;
    haptic();
    el('player').hidden = false;
    const video = el('video');
    if (!video.hasAttribute('src')) {
        video.src = currentService.video;
        video.muted = true;
    }
    el('player').scrollIntoView({ block: 'nearest' });
    startVideo();
};
el('playVideo').onclick = startVideo;
el('video').addEventListener('error', () => {
    if (el('video').hasAttribute('src')) {
        el('videoError').hidden = false;
        el('playVideo').hidden = true;
    }
});

tg?.BackButton?.onClick(back);
window.addEventListener('hashchange', selectRoute);
document.addEventListener('click', event => {
    if (event.target.closest('a[href^="#"]')) haptic();
});

async function load() {
    try {
        const [configResponse, builderResponse] = await Promise.all([fetch('/api/config'), fetch('/project.json')]);
        if (!configResponse.ok || !builderResponse.ok) throw new Error('Каталог недоступен');
        const [config, projectDirections] = await Promise.all([configResponse.json(), builderResponse.json()]);
        botUsername = config.botUsername;
        directions = projectDirections;
        for (const service of config.services) serviceById.set(service.id, service);
        renderCatalog();
        renderBuilder();
        route = undefined;
        selectRoute();
    } catch {
        announce('Не удалось загрузить каталог. Обновите страницу.');
    }
}
load();

