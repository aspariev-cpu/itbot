const phoneLabel = /^(?:(?:мой\s+)?(?:телефон|мобильный|номер(?:\s+телефона)?)|(?:my\s+)?(?:phone(?:\s+number)?|mobile)|(?:позвоните|напишите)\s+мне\s+(?:по\s+номеру|на\s+номер)|(?:call|text)\s+me\s+at)(?:\s*[:—–]\s*|\s+)(.+)$/iu;
const emailLabel = /^(?:(?:мой|моя)\s+)?(?:электронная\s+почта|почта|e-?mail)(?:\s*[:—–]\s*|\s+)(.+)$/iu;
const emailPhrase = /^(?:my\s+e-?mail(?:\s+address)?(?:\s+is)?|e-?mail\s+me\s+at|напишите\s+мне\s+на\s+почту)(?:\s*[:—–]\s*|\s+)(.+)$/iu;

function normalizePhone(value) {
    if (!/^(?:\+)?\d[\d(). \t-]{6,28}\d$/.test(value)) return null;
    const digits = value.replace(/\D/g, '');
    if (value.startsWith('+') && /^[1-9]\d{8,14}$/.test(digits)) return '+' + digits;
    if (/^[78]\d{10}$/.test(digits)) return '+7' + digits.slice(1);
    return null;
}

function normalizeEmail(value) {
    const match = /^([a-z0-9!#$%&'*+/=?^_{}~.-]{1,64})@([a-z0-9.-]+\.[a-z]{2,63})$/i.exec(value);
    if (!match || value.length > 254 || /\.\.|^\./.test(match[1]) || match[1].endsWith('.')) return null;
    if (match[2].split('.').some(part => !part || part.length > 63 || part.startsWith('-') || part.endsWith('-'))) return null;
    return match[1] + '@' + match[2].toLowerCase();
}

function readSharedContacts(text) {
    if (typeof text !== 'string') return {};
    const phones = new Set(), emails = new Set();
    for (const line of text.split(/\r?\n/)) {
        const input = line.trim().replace(/[.,;]$/, '');
        const phone = phoneLabel.exec(input);
        const email = emailPhrase.exec(input) || emailLabel.exec(input);
        if (phone) {
            const value = normalizePhone(phone[1].trim());
            if (value) phones.add(value);
        }
        if (email) {
            const value = normalizeEmail(email[1].trim());
            if (value) emails.add(value);
        }
    }
    return {
        phone: phones.size === 1 ? phones.values().next().value : null,
        email: emails.size === 1 ? emails.values().next().value : null
    };
}

async function saveSharedContacts(db, clientId, inboundId, input) {
    const { phone, email } = readSharedContacts(input);
    if (!phone && !email) return;
    const { rows: [before] } = await db.query('SELECT phone,email FROM clients WHERE id=$1 FOR UPDATE', [clientId]);
    const newPhone = !before?.phone?.trim() ? phone : null;
    const newEmail = !before?.email?.trim() ? email : null;
    if (!newPhone && !newEmail) return;
    await db.query('UPDATE clients SET phone=coalesce($2,phone),email=coalesce($3,email),updated_at=now() WHERE id=$1',
        [clientId, newPhone, newEmail]);
    await db.query("INSERT INTO audit_log(actor,action,subject,details) VALUES('instagram','crm.client.contact_shared',$1,$2)",
        [String(clientId), JSON.stringify({ inboundId, fields: [newPhone && 'phone', newEmail && 'email'].filter(Boolean) })]);
}

module.exports = { saveSharedContacts };
