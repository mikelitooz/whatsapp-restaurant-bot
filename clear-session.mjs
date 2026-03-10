const BASE = 'http://localhost:3000';
const PHONE = '8564340863';

async function clear() {
    await fetch(`${BASE}/sessions/${PHONE}/cart`, { method: 'DELETE' });
    await fetch(`${BASE}/sessions/${PHONE}/conversation`, { method: 'DELETE' });
    await fetch(`${BASE}/sessions/${PHONE}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderType: 'UNKNOWN' })
    });
    const res = await fetch(`${BASE}/sessions/${PHONE}`);
    const s = await res.json();
    console.log('Cart:', s.cart.length, '| Order:', s.order_type, '| History:', s.conversation_history.length, '| CLEAN ✅');
}
clear();
