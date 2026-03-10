import { useState, useEffect } from 'react';
import { fetchAnalytics } from '../api';
import {
    BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
    AreaChart, Area, Cell
} from 'recharts';

const COLORS = ['#6366f1', '#8b5cf6', '#a78bfa', '#c4b5fd', '#ddd6fe', '#818cf8', '#6d28d9', '#7c3aed', '#9333ea', '#a855f7'];

function formatCurrency(n) {
    return `₦${Number(n).toLocaleString()}`;
}

export default function AnalyticsPage() {
    const [analytics, setAnalytics] = useState(null);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        async function load() {
            try {
                const data = await fetchAnalytics();
                setAnalytics(data);
            } catch (err) {
                console.error('Failed to load analytics:', err);
            } finally {
                setLoading(false);
            }
        }
        load();
    }, []);

    if (loading) {
        return <div className="loading"><div className="spinner"></div> Loading analytics...</div>;
    }

    if (!analytics) {
        return (
            <div className="empty-state">
                <div className="icon">📊</div>
                <h3>No analytics data</h3>
                <p>Analytics will appear after orders are placed</p>
            </div>
        );
    }

    const { summary, topItems, hourlyOrders, revenueByDay } = analytics;

    // Build hourly data for chart
    const hourlyData = hourlyOrders.map((count, hour) => ({
        hour: `${hour.toString().padStart(2, '0')}:00`,
        orders: count,
    }));

    // Custom recharts tooltip
    const CustomTooltip = ({ active, payload, label }) => {
        if (active && payload && payload.length) {
            return (
                <div style={{
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border)',
                    borderRadius: 8,
                    padding: '10px 14px',
                    fontSize: 13,
                }}>
                    <p style={{ color: 'var(--text-muted)', marginBottom: 4 }}>{label}</p>
                    <p style={{ color: 'var(--accent-light)', fontWeight: 600 }}>
                        {payload[0].name === 'revenue' ? formatCurrency(payload[0].value) : `${payload[0].value} orders`}
                    </p>
                </div>
            );
        }
        return null;
    };

    return (
        <>
            <div className="page-header">
                <h2>Analytics</h2>
                <p>Performance overview for the last 30 days</p>
            </div>

            <div className="stats-grid">
                <div className="stat-card">
                    <div className="stat-icon">📦</div>
                    <div className="label">Total Orders</div>
                    <div className="value">{summary.totalOrders}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">💰</div>
                    <div className="label">Total Revenue</div>
                    <div className="value currency">{summary.totalRevenue.toLocaleString()}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">🧾</div>
                    <div className="label">Avg Order Value</div>
                    <div className="value currency">{summary.avgOrderValue.toLocaleString()}</div>
                </div>
                <div className="stat-card">
                    <div className="stat-icon">🚗</div>
                    <div className="label">Delivery / Pickup</div>
                    <div className="value">{summary.deliveryCount} / {summary.pickupCount}</div>
                </div>
            </div>

            <div className="charts-grid">
                {/* Revenue Over Time */}
                <div className="chart-card full-width">
                    <h3>💰 Revenue Over Time</h3>
                    {revenueByDay.length > 0 ? (
                        <ResponsiveContainer width="100%" height={250}>
                            <AreaChart data={revenueByDay}>
                                <defs>
                                    <linearGradient id="revenueGrad" x1="0" y1="0" x2="0" y2="1">
                                        <stop offset="5%" stopColor="#6366f1" stopOpacity={0.3} />
                                        <stop offset="95%" stopColor="#6366f1" stopOpacity={0} />
                                    </linearGradient>
                                </defs>
                                <XAxis dataKey="date" stroke="#64748b" fontSize={11} tickFormatter={d => d.slice(5)} />
                                <YAxis stroke="#64748b" fontSize={11} tickFormatter={v => `₦${(v / 1000).toFixed(0)}k`} />
                                <Tooltip content={<CustomTooltip />} />
                                <Area type="monotone" dataKey="revenue" stroke="#6366f1" fill="url(#revenueGrad)" strokeWidth={2} />
                            </AreaChart>
                        </ResponsiveContainer>
                    ) : (
                        <p style={{ fontSize: 14, color: 'var(--text-muted)', padding: 20, textAlign: 'center' }}>No revenue data yet</p>
                    )}
                </div>

                {/* Peak Hours */}
                <div className="chart-card">
                    <h3>🕐 Orders by Hour</h3>
                    <ResponsiveContainer width="100%" height={250}>
                        <BarChart data={hourlyData}>
                            <XAxis dataKey="hour" stroke="#64748b" fontSize={10} interval={2} />
                            <YAxis stroke="#64748b" fontSize={11} />
                            <Tooltip content={<CustomTooltip />} />
                            <Bar dataKey="orders" radius={[4, 4, 0, 0]}>
                                {hourlyData.map((entry, index) => (
                                    <Cell key={index} fill={entry.orders > 0 ? '#6366f1' : 'rgba(99, 102, 241, 0.2)'} />
                                ))}
                            </Bar>
                        </BarChart>
                    </ResponsiveContainer>
                </div>

                {/* Top Items */}
                <div className="chart-card">
                    <h3>🏆 Top Selling Items</h3>
                    {topItems.length > 0 ? (
                        topItems.map((item, i) => (
                            <div key={i} className="top-item">
                                <div className="top-item-rank">{i + 1}</div>
                                <div className="top-item-info">
                                    <div className="top-item-name">{item.name}</div>
                                    <div className="top-item-qty">{item.quantity} sold</div>
                                </div>
                                <div className="top-item-revenue">{formatCurrency(item.revenue)}</div>
                            </div>
                        ))
                    ) : (
                        <p style={{ fontSize: 14, color: 'var(--text-muted)', padding: 20, textAlign: 'center' }}>No item data yet</p>
                    )}
                </div>
            </div>
        </>
    );
}
