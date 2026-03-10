import { useState, useEffect, useCallback } from 'react';
import { fetchOrders, updateOrderStatus } from '../api';

const STATUSES = ['all', 'PENDING', 'CONFIRMED', 'PREPARING', 'READY', 'DELIVERED', 'CANCELLED'];
const STATUS_LABELS = { all: 'All', PENDING: '🟡 Pending', CONFIRMED: '🔵 Confirmed', PREPARING: '🟣 Preparing', READY: '🟢 Ready', DELIVERED: '✅ Delivered', CANCELLED: '❌ Cancelled' };

const STATUS_FLOW = {
    PENDING: [{ status: 'CONFIRMED', label: 'Confirm', cls: 'confirm' }, { status: 'CANCELLED', label: 'Cancel', cls: 'cancel' }],
    CONFIRMED: [{ status: 'PREPARING', label: '🍳 Start Preparing', cls: 'prepare' }],
    PREPARING: [{ status: 'READY', label: '✅ Mark Ready', cls: 'ready' }],
    READY: [{ status: 'DELIVERED', label: '🎉 Mark Delivered', cls: 'deliver' }],
};

function formatTime(dateStr) {
    const d = new Date(dateStr);
    const now = new Date();
    const diff = now - d;
    if (diff < 60000) return 'Just now';
    if (diff < 3600000) return `${Math.floor(diff / 60000)}m ago`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)}h ago`;
    return d.toLocaleDateString('en-NG', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function formatCurrency(n) {
    return `₦${Number(n).toLocaleString()}`;
}

export default function OrdersPage() {
    const [orders, setOrders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('all');
    const [selectedOrder, setSelectedOrder] = useState(null);
    const [updating, setUpdating] = useState(false);

    const loadOrders = useCallback(async () => {
        try {
            setLoading(true);
            const data = await fetchOrders({ status: filter });
            setOrders(data.orders || []);
        } catch (err) {
            console.error('Failed to load orders:', err);
        } finally {
            setLoading(false);
        }
    }, [filter]);

    useEffect(() => {
        loadOrders();
        const interval = setInterval(loadOrders, 15000); // Poll every 15s
        return () => clearInterval(interval);
    }, [loadOrders]);

    const handleStatusUpdate = async (orderId, newStatus) => {
        try {
            setUpdating(true);
            const updated = await updateOrderStatus(orderId, newStatus);
            setOrders(prev => prev.map(o => o.id === orderId ? updated : o));
            setSelectedOrder(prev => prev?.id === orderId ? updated : prev);
        } catch (err) {
            console.error('Failed to update status:', err);
            alert('Failed to update order status');
        } finally {
            setUpdating(false);
        }
    };

    // Count orders by status
    const statusCounts = {};
    orders.forEach(o => { statusCounts[o.status] = (statusCounts[o.status] || 0) + 1; });

    const pendingCount = statusCounts['PENDING'] || 0;
    const preparingCount = statusCounts['PREPARING'] || 0;
    const readyCount = statusCounts['READY'] || 0;

    return (
        <>
            <div className="page-header">
                <h2>Orders</h2>
                <p>Manage incoming orders and update their status</p>
            </div>

            <div className="stats-grid">
                <div className="stat-card">
                    <div className="stat-icon">⏳</div>
                    <div className="label">Pending</div>
                    <div className="value">{pendingCount}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">🍳</div>
                    <div className="label">Preparing</div>
                    <div className="value">{preparingCount}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">✅</div>
                    <div className="label">Ready</div>
                    <div className="value">{readyCount}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">📦</div>
                    <div className="label">Total Today</div>
                    <div className="value">{orders.length}</div>
                </div>
            </div>

            <div className="filters-bar">
                {STATUSES.map(s => (
                    <button
                        key={s}
                        className={`filter-btn ${filter === s ? 'active' : ''}`}
                        onClick={() => setFilter(s)}
                    >
                        {STATUS_LABELS[s]}
                        {s !== 'all' && statusCounts[s] ? <span className="count">{statusCounts[s]}</span> : null}
                    </button>
                ))}
            </div>

            {loading ? (
                <div className="loading"><div className="spinner"></div> Loading orders...</div>
            ) : orders.length === 0 ? (
                <div className="empty-state">
                    <div className="icon">📭</div>
                    <h3>No orders yet</h3>
                    <p>Orders from the Telegram bot will appear here automatically</p>
                </div>
            ) : (
                <div className="orders-list">
                    {orders.map(order => (
                        <div key={order.id} className="order-card" onClick={() => setSelectedOrder(order)}>
                            <div className="order-card-header">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                    <span className="order-number">{order.orderNumber}</span>
                                    <span className={`status-badge status-${order.status}`}>{order.status}</span>
                                    <span className={`type-badge type-${order.orderType}`}>{order.orderType}</span>
                                </div>
                                <span className="order-time">{formatTime(order.createdAt)}</span>
                            </div>
                            <div className="order-card-body">
                                <div className="order-customer">
                                    <span className="customer-name">{order.customerName || 'Customer'}</span>
                                    <span className="customer-phone">{order.customerPhone}</span>
                                    <span className="order-items-preview">
                                        {order.items.map(i => `${i.quantity}x ${i.name}`).join(', ')}
                                    </span>
                                </div>
                                <span className="order-total">{formatCurrency(order.total)}</span>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Order Detail Modal */}
            {selectedOrder && (
                <div className="modal-overlay" onClick={() => setSelectedOrder(null)}>
                    <div className="modal-content" onClick={e => e.stopPropagation()}>
                        <div className="modal-header">
                            <div>
                                <span className="modal-title">{selectedOrder.orderNumber}</span>
                                <span className={`status-badge status-${selectedOrder.status}`} style={{ marginLeft: 12 }}>
                                    {selectedOrder.status}
                                </span>
                            </div>
                            <button className="modal-close" onClick={() => setSelectedOrder(null)}>✕</button>
                        </div>

                        <div className="modal-section">
                            <h4>Customer</h4>
                            <p style={{ fontSize: 14 }}>{selectedOrder.customerName || 'Unknown'} • {selectedOrder.customerPhone}</p>
                            <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 4 }}>
                                {selectedOrder.orderType === 'DELIVERY' ? `🚗 Delivery${selectedOrder.deliveryAddress ? ` to ${selectedOrder.deliveryAddress}` : ''}` : '🏃 Pickup'}
                            </p>
                        </div>

                        <div className="modal-section">
                            <h4>Items</h4>
                            {selectedOrder.items.map((item, i) => (
                                <div key={i} className="item-row">
                                    <span>{item.name} <span className="item-qty">×{item.quantity}</span></span>
                                    <span>{formatCurrency(item.totalPrice)}</span>
                                </div>
                            ))}
                            <div className="item-row" style={{ color: 'var(--text-muted)' }}>
                                <span>Subtotal</span>
                                <span>{formatCurrency(selectedOrder.subtotal)}</span>
                            </div>
                            {selectedOrder.deliveryFee > 0 && (
                                <div className="item-row" style={{ color: 'var(--text-muted)' }}>
                                    <span>Delivery Fee</span>
                                    <span>{formatCurrency(selectedOrder.deliveryFee)}</span>
                                </div>
                            )}
                            <div className="total-row">
                                <span>Total</span>
                                <span>{formatCurrency(selectedOrder.total)}</span>
                            </div>
                        </div>

                        {selectedOrder.notes && (
                            <div className="modal-section">
                                <h4>Notes</h4>
                                <p style={{ fontSize: 14, color: 'var(--text-secondary)' }}>{selectedOrder.notes}</p>
                            </div>
                        )}

                        <div className="modal-section">
                            <h4>Update Status</h4>
                            <div className="status-actions">
                                {STATUS_FLOW[selectedOrder.status]?.map(action => (
                                    <button
                                        key={action.status}
                                        className={`status-btn ${action.cls}`}
                                        onClick={() => handleStatusUpdate(selectedOrder.id, action.status)}
                                        disabled={updating}
                                    >
                                        {updating ? 'Updating...' : action.label}
                                    </button>
                                )) || <p style={{ fontSize: 13, color: 'var(--text-muted)' }}>No actions available for this status</p>}
                            </div>
                        </div>

                        <div className="modal-section" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                            <p>Created: {new Date(selectedOrder.createdAt).toLocaleString()}</p>
                            {selectedOrder.confirmedAt && <p>Confirmed: {new Date(selectedOrder.confirmedAt).toLocaleString()}</p>}
                            {selectedOrder.preparingAt && <p>Preparing: {new Date(selectedOrder.preparingAt).toLocaleString()}</p>}
                            {selectedOrder.readyAt && <p>Ready: {new Date(selectedOrder.readyAt).toLocaleString()}</p>}
                            {selectedOrder.deliveredAt && <p>Delivered: {new Date(selectedOrder.deliveredAt).toLocaleString()}</p>}
                        </div>
                    </div>
                </div>
            )}
        </>
    );
}
