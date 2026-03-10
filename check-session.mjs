// Check current state of the real user's session
const BASE = 'http://localhost:3000';
const PHONE = '8564340863';

async function check() {
    const res = await fetch(`${BASE}/sessions/${PHONE}`);
    const s = await res.json();
    console.log('=== SESSION STATE ===');
    console.log('Cart items:', s.cart.length);
    console.log('Cart:', JSON.stringify(s.cart, null, 2));
    console.log('Cart subtotal:', s.cart_subtotal);
    console.log('Order type:', s.order_type);
    console.log('History count:', s.conversation_history.length);
    if (s.conversation_history.length > 0) {
        console.log('\nConversation:');
        s.conversation_history.forEach(m => {
            console.log(`  [${m.role}] ${m.content.substring(0, 80)}`);
        });
    } else {
        console.log('\nNo conversation history!');
    }
}
check().catch(e => console.error('ERROR:', e));
