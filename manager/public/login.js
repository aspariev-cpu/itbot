const managerRoot = location.pathname.startsWith('/manager/') ? '/manager' : '';
document.getElementById('loginForm').addEventListener('submit', async event => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const response = await fetch(managerRoot + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(form)) });
    if (response.ok) location.assign(managerRoot + '/');
    else document.getElementById('error').textContent = (await response.json()).error || 'Не удалось выполнить вход.';
});
