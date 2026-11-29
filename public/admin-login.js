async function signIn() {
    const secret = window.location.hash.slice(1);
    if (!secret) return;
    window.history.replaceState(null, '', window.location.pathname);
    const status = document.getElementById('loginStatus');
    status.textContent = 'Выполняем вход…';
    try {
        const response = await fetch('/admin/login', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ secret })
        });
        if (response.ok) {
            window.location.replace('/admin');
        } else if (response.status === 400 || response.status === 403) {
            status.textContent = 'Ссылка истекла или уже использована. Отправьте /admin боту ещё раз.';
        } else {
            status.textContent = 'Сервис временно недоступен. Попробуйте открыть админ-панель позже.';
        }
    } catch {
        status.textContent = 'Не удалось связаться с сервером. Попробуйте открыть админ-панель ещё раз.';
    }
}

signIn();
