// Test the new /process-response endpoint
const BASE = 'http://localhost:3000';
const PHONE = 'test-e2e-123';

async function test() {
    // 0. Clean slate
    await fetch(`${BASE}/sessions/${PHONE}/cart`, { method: 'DELETE' });
    await fetch(`${BASE}/sessions/${PHONE}/conversation`, { method: 'DELETE' });
    await fetch(`${BASE}/sessions/${PHONE}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderType: 'UNKNOWN' })
    });

    // 1. Save a user message (simulates n8n "Save User Message" node)
    console.log('=== STEP 1: Save user message ===');
    const r1 = await fetch(`${BASE}/sessions/${PHONE}/conversation`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'user', content: 'I want 2 plates of jollof rice and 1 pepper soup' })
    });
    console.log('Status:', r1.status, await r1.json());

    // 2. Process AI response with cart_actions (simulates n8n "Save State" node)
    console.log('\n=== STEP 2: Process AI response with cart + order type ===');
    const processBody = {
        message: "I've added 2 plates of Jollof Rice and 1 Pepper Soup to your order! Would you like pickup or delivery?",
        cart_actions: [
            { item_name: "Jollof Rice", quantity: 2 },
            { item_name: "Pepper Soup", quantity: 1 }
        ],
        order_type: null
    };
    const r2 = await fetch(`${BASE}/sessions/${PHONE}/process-response`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processBody)
    });
    console.log('Status:', r2.status, await r2.json());

    // 3. Verify session state
    console.log('\n=== STEP 3: Verify session after cart add ===');
    const r3 = await fetch(`${BASE}/sessions/${PHONE}`);
    const session1 = await r3.json();
    console.log('Cart:', JSON.stringify(session1.cart, null, 2));
    console.log('Cart subtotal:', session1.cart_subtotal);
    console.log('Order type:', session1.order_type);
    console.log('History count:', session1.conversation_history.length);

    // 4. Process another AI response with order type
    console.log('\n=== STEP 4: Process AI response with order type ===');
    const processBody2 = {
        message: "Great, pickup it is! Your order: 2x Jollof Rice + 1x Pepper Soup. Total: ₦11,000. Order placed! 🎉",
        order_type: "pickup"
    };
    const r4 = await fetch(`${BASE}/sessions/${PHONE}/process-response`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(processBody2)
    });
    console.log('Status:', r4.status, await r4.json());

    // 5. Final verification
    console.log('\n=== STEP 5: Final session state ===');
    const r5 = await fetch(`${BASE}/sessions/${PHONE}`);
    const session2 = await r5.json();
    console.log('Cart:', JSON.stringify(session2.cart, null, 2));
    console.log('Cart subtotal: ₦' + session2.cart_subtotal);
    console.log('Order type:', session2.order_type);
    console.log('History count:', session2.conversation_history.length);
    console.log('Last 3 messages:');
    session2.conversation_history.slice(-3).forEach(m => {
        console.log(`  [${m.role}]: ${m.content.substring(0, 60)}...`);
    });

    // 6. Cleanup
    console.log('\n=== CLEANUP ===');
    await fetch(`${BASE}/sessions/${PHONE}/cart`, { method: 'DELETE' });
    await fetch(`${BASE}/sessions/${PHONE}/conversation`, { method: 'DELETE' });
    console.log('Done!');
}

test().catch(e => console.error('FATAL:', e));
