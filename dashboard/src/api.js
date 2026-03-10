const API_BASE = 'http://localhost:3000';

export async function fetchOrders(filters = {}) {
    const params = new URLSearchParams();
    if (filters.status && filters.status !== 'all') params.set('status', filters.status);
    if (filters.page) params.set('page', filters.page.toString());
    if (filters.limit) params.set('limit', filters.limit.toString());

    const res = await fetch(`${API_BASE}/orders?${params}`);
    if (!res.ok) throw new Error('Failed to fetch orders');
    return res.json();
}

export async function fetchAnalytics(dateFrom, dateTo) {
    const params = new URLSearchParams();
    if (dateFrom) params.set('dateFrom', dateFrom);
    if (dateTo) params.set('dateTo', dateTo);

    const res = await fetch(`${API_BASE}/orders/stats?${params}`);
    if (!res.ok) throw new Error('Failed to fetch analytics');
    return res.json();
}

export async function updateOrderStatus(orderId, status) {
    const res = await fetch(`${API_BASE}/orders/${orderId}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
    });
    if (!res.ok) throw new Error('Failed to update status');
    return res.json();
}

export async function fetchOrder(orderId) {
    const res = await fetch(`${API_BASE}/orders/${orderId}`);
    if (!res.ok) throw new Error('Failed to fetch order');
    return res.json();
}
