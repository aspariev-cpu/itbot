const frame = [0, 0, 1650, 927];
const loginCrop = [620, 245, 410, 440];
const adminCrop = [36, 375, 565, 535];
const workerCrop = [655, 75, 335, 475];

const dika = {
    name: 'Dika-Knit',
    service: 'dika',
    result: {
        title: '50 изделий учтено',
        description: 'Администратор создал задание, вязальщик внёс выработку, а система обновила прогресс. Все участники видят актуальные данные, а история доступна в отчётах.'
    },
    scenes: [
        {
            image: 'launch.webp',
            title: 'Запуск Dika-Knit',
            hint: 'Знакомьтесь с системой управления вязальным цехом.',
            mobile: [520, 275, 610, 365],
            duration: 450,
            next: 1
        },
        {
            image: 'login.webp',
            title: 'Вход в систему',
            hint: 'Демонстрационные данные уже заполнены. Нажмите «Войти».',
            mobile: loginCrop,
            fields: [
                [690, 390, 275, 32, 'demo_admin'],
                [690, 444, 275, 32, '••••••••']
            ],
            action: [680, 518, 291, 40, 'Войти'],
            next: 2
        },
        {
            image: 'admin.webp',
            title: 'Панель администратора',
            hint: 'Модель, цвет и тираж уже заполнены. Нажмите «Создать».',
            mobile: adminCrop,
            fields: [
                [60, 457, 525, 34, 'Модель «Север»'],
                [60, 535, 525, 34, 'Графит (D-12)'],
                [60, 611, 525, 34, 'Без дополнительного цвета'],
                [60, 688, 240, 34, 'Демо-производство'],
                [60, 765, 240, 32, '300']
            ],
            action: [52, 860, 215, 42, 'Создать'],
            next: 3
        },
        {
            image: 'worker.webp',
            title: 'Панель вязальщика',
            hint: 'Задание на 300 изделий создано. Нажмите «Сохранить», чтобы учесть 50 готовых изделий.',
            mobile: workerCrop,
            fields: [
                [765, 136, 171, 25, 'Модель «Север»'],
                [765, 184, 171, 25, 'Графит (D-12)'],
                [685, 423, 75, 25, '№3'],
                [767, 423, 140, 25, '50'],
                [813, 363, 131, 19, '0 из 300 шт. (0%)']
            ],
            progress: [685, 385, 257, 7, 0],
            action: [685, 453, 96, 26, 'Сохранить'],
            next: 4
        },
        {
            image: 'worker.webp',
            title: 'Выработка сохранена',
            hint: 'Прогресс задания обновился.',
            mobile: workerCrop,
            fields: [
                [765, 136, 171, 25, 'Модель «Север»'],
                [765, 184, 171, 25, 'Графит (D-12)'],
                [685, 423, 75, 25, '№3'],
                [767, 423, 140, 25, '50'],
                [813, 363, 131, 19, '50 из 300 шт. (17%)'],
                [685, 453, 110, 26, 'Сохранено ✓']
            ],
            progress: [685, 385, 257, 7, 16.67],
            complete: true
        }
    ]
};
export const demos = { dika };

export function createDemo(config, { haptic }) {
    const el = id => document.getElementById(id);
    const stage = el('demoStage');
    const screen = el('demoScreen');
    const overlay = el('demoOverlay');
    const viewport = el('demoViewport');
    let current = 0;
    let timer;
    let disposed = false;

    function fit() {
        const width = viewport.clientWidth;
        if (!width) return;
        const scene = config.scenes[current];
        const [x, y, cropWidth, cropHeight] = width < 690 && scene.mobile ? scene.mobile : frame;
        const scale = width / cropWidth;
        stage.style.transform = `translate(${-x * scale}px, ${-y * scale}px) scale(${scale})`;
        viewport.style.height = `${cropHeight * scale}px`;
    }

    function overlayItem(tag, className, [x, y, width, height, value]) {
        const element = document.createElement(tag);
        element.className = className;
        Object.assign(element.style, { left: `${x}px`, top: `${y}px`, width: `${width}px`, height: `${height}px` });
        if (tag === 'button') element.type = 'button';
        element.textContent = value;
        overlay.append(element);
        return element;
    }

    function show(index) {
        if (disposed) return;
        clearTimeout(timer);
        current = index;
        const scene = config.scenes[index];
        const imageUrl = new URL(scene.image, import.meta.url).href;
        el('demoError').hidden = true;
        screen.onerror = () => { el('demoError').hidden = false; };
        if (screen.src !== imageUrl) screen.src = imageUrl;
        else if (screen.complete && !screen.naturalWidth) el('demoError').hidden = false;
        el('demoHeading').textContent = scene.title;
        el('demoHint').textContent = scene.hint;
        el('demoResult').hidden = !scene.complete;
        el('demoProgress').replaceChildren(...config.scenes.map((_, step) => {
            const segment = document.createElement('span');
            segment.classList.toggle('complete', step <= index);
            return segment;
        }));
        overlay.replaceChildren();
        for (const field of scene.fields || []) overlayItem('span', 'demo-field', field);
        if (scene.progress) {
            const [x, y, width, height, percent] = scene.progress;
            const bar = overlayItem('div', 'demo-meter', [x, y, width, height, '']);
            const fill = bar.appendChild(document.createElement('span'));
            requestAnimationFrame(() => requestAnimationFrame(() => { fill.style.width = `${percent}%`; }));
        }
        if (scene.action) {
            const action = overlayItem('button', 'demo-hotspot', scene.action);
            action.onclick = () => {
                haptic();
                show(scene.next);
            };
        }
        fit();
        overlay.animate?.([{ opacity: .45 }, { opacity: 1 }], {
            duration: matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160
        });
        if (scene.next !== undefined) {
            const nextImage = config.scenes[scene.next].image;
            if (nextImage !== scene.image) new Image().src = new URL(nextImage, import.meta.url).href;
        }
        if (scene.duration) timer = setTimeout(() => show(scene.next), scene.duration);
    }

    el('demoName').textContent = config.name;
    el('demoResult').querySelector('h2').textContent = config.result.title;
    el('demoResult').querySelector('p').textContent = config.result.description;
    el('demoBack').href = `#service/${config.service}`;
    el('restartDemo').onclick = () => {
        haptic();
        show(0);
        el('demoHeading').scrollIntoView({ block: 'start' });
    };
    const resize = new ResizeObserver(fit);
    resize.observe(viewport);
    show(0);

    return () => {
        disposed = true;
        clearTimeout(timer);
        resize.disconnect();
        screen.onerror = null;
    };
}

