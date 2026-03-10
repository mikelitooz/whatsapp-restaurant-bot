import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { CreateOrderDto } from './orders.dto';
import { OrderStatus, OrderType } from '@prisma/client';
import { SessionService } from '../session/session.service';
import { GoogleSheetsService } from '../restaurant/google-sheets.service';
import { GlovoService, GlovoDeliveryResult } from './glovo.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { PaystackService } from '../billing/paystack.service';

@Injectable()
export class OrdersService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly sessionService: SessionService,
        private readonly googleSheets: GoogleSheetsService,
        private readonly glovo: GlovoService,
        private readonly whatsappService: WhatsappService,
        private readonly paystack: PaystackService,
    ) { }

    /**
     * Generate unique order number
     */
    private async generateOrderNumber(): Promise<string> {
        const today = new Date();
        const datePrefix = `${today.getFullYear()}${String(today.getMonth() + 1).padStart(2, '0')}${String(today.getDate()).padStart(2, '0')}`;

        const startOfDay = new Date(today.setHours(0, 0, 0, 0));
        const count = await this.prisma.order.count({
            where: { createdAt: { gte: startOfDay } },
        });

        return `ORD-${datePrefix}-${String(count + 1).padStart(3, '0')}`;
    }

    /**
     * Create order from session cart
     */
    async createOrderFromCart(createDto: CreateOrderDto) {
        const normalizedPhone = createDto.phoneNumber.replace(/[\s-]/g, '');

        const session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone },
            include: { cartItems: { include: { menuItem: true } } },
        });

        if (!session) throw new NotFoundException('Session not found');
        if (session.cartItems.length === 0) throw new BadRequestException('Cart is empty');

        const restaurant = await this.prisma.restaurant.findFirst({
            where: { tenantId: session.tenantId },
        });
        if (!restaurant) throw new NotFoundException('Restaurant not found');

        const subtotal = session.cartItems.reduce(
            (sum, item) => sum + Number(item.menuItem.price) * item.quantity, 0,
        );

        const orderType = createDto.orderType || session.orderType;
        const deliveryFee = orderType === OrderType.DELIVERY ? Number(restaurant.deliveryFee) : 0;
        const total = subtotal + deliveryFee;

        if (subtotal < Number(restaurant.minimumOrder)) {
            throw new BadRequestException(
                `Order minimum is ₦${restaurant.minimumOrder}. Your subtotal is ₦${subtotal}`,
            );
        }

        const orderNumber = await this.generateOrderNumber();

        const order = await this.prisma.$transaction(async (tx) => {
            const newOrder = await tx.order.create({
                data: {
                    orderNumber,
                    orderType,
                    deliveryAddress: createDto.deliveryAddress || session.deliveryAddress,
                    customerName: createDto.customerName || session.customerName,
                    customerPhone: normalizedPhone,
                    notes: createDto.notes || session.notes,
                    subtotal,
                    deliveryFee,
                    total,
                    status: OrderStatus.PENDING,
                    sessionId: session.id,
                    restaurantId: restaurant.id,
                    tenantId: session.tenantId,
                    items: {
                        create: session.cartItems.map((item) => ({
                            quantity: item.quantity,
                            unitPrice: item.menuItem.price,
                            totalPrice: Number(item.menuItem.price) * item.quantity,
                            notes: item.notes,
                            itemName: item.menuItem.name,
                            menuItemId: item.menuItem.id,
                        })),
                    },
                },
                include: { items: true },
            });

            // Clear cart after order
            await tx.cartItem.deleteMany({ where: { sessionId: session.id } });

            // Reset session
            await tx.session.update({
                where: { id: session.id },
                data: { upsellOffered: false },
            });

            return newOrder;
        });

        // Save to Google Sheets
        const itemsStr = order.items.map(i => `${i.quantity} ${i.itemName}`).join(', ');
        await this.googleSheets.saveOrder({
            order_id: order.orderNumber,
            timestamp: new Date().toISOString(),
            items: itemsStr,
            total: Number(order.total),
            payment_status: 'PENDING',
            delivery_address: order.deliveryAddress || 'Pickup',
            customer_phone: order.customerPhone,
            restaurant_note: order.notes || '',
            rider_note: '' // Currently not in schema, will be added if passed
        });

        // Generate Paystack Payment Link
        let paymentLink = null;
        try {
            const mockEmail = `customer_${order.customerPhone.replace(/\D/g, '')}@example.com`;
            const reference = `ORDER-${order.orderNumber}-${Date.now()}`;
            const paystackRes = await this.paystack.initializeTransaction({
                amount: Number(order.total) * 100, // Paystack requires kobo (NGN * 100)
                email: mockEmail,
                reference: reference,
                metadata: {
                    billing_type: 'food_order',
                    order_id: order.orderNumber,
                }
            });

            if (paystackRes && paystackRes.data && paystackRes.data.authorization_url) {
                paymentLink = paystackRes.data.authorization_url;

                // Store payment reference
                await this.prisma.payment.create({
                    data: {
                        amount: order.total,
                        currency: 'NGN',
                        reference: paystackRes.data.reference,
                        status: 'PENDING',
                        orderId: order.id,
                    }
                });
            }
        } catch (error) {
            console.error('Failed to generate Paystack link:', error.message);
        }

        const formattedOrder = this.formatOrderForAI(order);
        return {
            ...formattedOrder,
            paymentLink
        };
    }

    /**
     * Place order from session (called by n8n when AI confirms order)
     */
    async placeOrderFromSession(phoneNumber: string) {
        return this.createOrderFromCart({ phoneNumber });
    }

    /**
     * Get all orders with filters and pagination (for dashboard)
     */
    async getAllOrders(filters?: {
        status?: string;
        dateFrom?: string;
        dateTo?: string;
        page?: number;
        limit?: number;
    }) {
        const page = filters?.page || 1;
        const limit = filters?.limit || 20;
        const skip = (page - 1) * limit;

        const where: any = {};

        if (filters?.status && filters.status !== 'all') {
            where.status = filters.status.toUpperCase();
        }

        if (filters?.dateFrom || filters?.dateTo) {
            where.createdAt = {};
            if (filters.dateFrom) where.createdAt.gte = new Date(filters.dateFrom);
            if (filters.dateTo) where.createdAt.lte = new Date(filters.dateTo + 'T23:59:59Z');
        }

        const [orders, total] = await Promise.all([
            this.prisma.order.findMany({
                where,
                include: { items: true, payment: true },
                orderBy: { createdAt: 'desc' },
                skip,
                take: limit,
            }),
            this.prisma.order.count({ where }),
        ]);

        return {
            orders: orders.map(o => this.formatOrderForDashboard(o)),
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        };
    }

    /**
     * Get analytics data for dashboard
     */
    async getAnalytics(dateFrom?: string, dateTo?: string) {
        const from = dateFrom ? new Date(dateFrom) : new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const to = dateTo ? new Date(dateTo + 'T23:59:59Z') : new Date();

        const dateFilter = { createdAt: { gte: from, lte: to } };

        const orders = await this.prisma.order.findMany({
            where: dateFilter,
            include: { items: true },
        });

        const totalOrders = orders.length;
        const totalRevenue = orders.reduce((sum, o) => sum + Number(o.total), 0);
        const avgOrderValue = totalOrders > 0 ? totalRevenue / totalOrders : 0;

        // Orders by status
        const statusCounts: Record<string, number> = {};
        for (const o of orders) {
            statusCounts[o.status] = (statusCounts[o.status] || 0) + 1;
        }

        // Top selling items
        const itemCounts: Record<string, { name: string; quantity: number; revenue: number }> = {};
        for (const o of orders) {
            for (const item of o.items) {
                if (!itemCounts[item.itemName]) {
                    itemCounts[item.itemName] = { name: item.itemName, quantity: 0, revenue: 0 };
                }
                itemCounts[item.itemName].quantity += item.quantity;
                itemCounts[item.itemName].revenue += Number(item.totalPrice);
            }
        }
        const topItems = Object.values(itemCounts)
            .sort((a, b) => b.quantity - a.quantity)
            .slice(0, 10);

        // Orders by hour (peak hours)
        const hourlyOrders = new Array(24).fill(0);
        for (const o of orders) {
            const hour = new Date(o.createdAt).getHours();
            hourlyOrders[hour]++;
        }

        // Daily revenue (for chart)
        const dailyRevenue: Record<string, number> = {};
        for (const o of orders) {
            const day = new Date(o.createdAt).toISOString().split('T')[0];
            dailyRevenue[day] = (dailyRevenue[day] || 0) + Number(o.total);
        }
        const revenueByDay = Object.entries(dailyRevenue)
            .map(([date, revenue]) => ({ date, revenue }))
            .sort((a, b) => a.date.localeCompare(b.date));

        // Order type split
        const deliveryCount = orders.filter(o => o.orderType === 'DELIVERY').length;
        const pickupCount = orders.filter(o => o.orderType === 'PICKUP').length;

        return {
            summary: {
                totalOrders,
                totalRevenue: Math.round(totalRevenue),
                avgOrderValue: Math.round(avgOrderValue),
                deliveryCount,
                pickupCount,
            },
            statusCounts,
            topItems,
            hourlyOrders,
            revenueByDay,
            period: { from: from.toISOString(), to: to.toISOString() },
        };
    }

    /**
     * Get order by ID
     */
    async getOrder(orderId: string) {
        const order = await this.prisma.order.findUnique({
            where: { id: orderId },
            include: { items: true, payment: true },
        });
        if (!order) throw new NotFoundException('Order not found');
        return this.formatOrderForAI(order);
    }

    /**
     * Get order by order number
     */
    async getOrderByNumber(orderNumber: string) {
        const order = await this.prisma.order.findUnique({
            where: { orderNumber },
            include: { items: true, payment: true },
        });
        if (!order) throw new NotFoundException('Order not found');
        return this.formatOrderForAI(order);
    }

    /**
     * Get orders by phone number
     */
    async getOrdersByPhone(phoneNumber: string) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');
        const orders = await this.prisma.order.findMany({
            where: { customerPhone: normalizedPhone },
            include: { items: true, payment: true },
            orderBy: { createdAt: 'desc' },
            take: 10,
        });
        return orders.map((order) => this.formatOrderForAI(order));
    }

    /**
     * Update order status + send Telegram notification to customer
     */
    async updateOrderStatus(orderId: string, status: OrderStatus) {
        const order = await this.prisma.order.findUnique({ where: { id: orderId } });
        if (!order) throw new NotFoundException('Order not found');

        const statusTimestamps: Record<string, Date> = {};
        if (status === OrderStatus.CONFIRMED) statusTimestamps.confirmedAt = new Date();
        if (status === OrderStatus.PREPARING) statusTimestamps.preparingAt = new Date();
        if (status === OrderStatus.READY) statusTimestamps.readyAt = new Date();
        if (status === OrderStatus.DELIVERED) statusTimestamps.deliveredAt = new Date();
        if (status === OrderStatus.CANCELLED) statusTimestamps.cancelledAt = new Date();

        const updated = await this.prisma.order.update({
            where: { id: orderId },
            data: { status, ...statusTimestamps },
            include: { items: true, payment: true, restaurant: true },
        });

        // 1. Send status notification via WhatsApp (replace Telegram)
        await this.sendStatusNotification(updated);

        // 2. Dispatch Glovo Delivery if status is READY and order is DELIVERY
        if (status === OrderStatus.READY && updated.orderType === 'DELIVERY') {
            await this.dispatchGlovoDelivery(updated);
        }

        return this.formatOrderForDashboard(updated);
    }

    /**
     * Parse items for Glovo description
     */
    private formatItemsDescription(items: any[]): string {
        return items.map(i => `${i.quantity}x ${i.itemName}`).join(', ');
    }

    /**
     * Dispatch Glovo/PandaGo Delivery
     */
    public async dispatchGlovoDelivery(order: any): Promise<GlovoDeliveryResult | null> {
        try {
            // Optional DB keys mapping (for multi-tenant usage)
            const credentials = order.restaurant?.glovoClientId ? {
                clientId: order.restaurant.glovoClientId,
                keyId: order.restaurant.glovoKeyId,
                privateKey: order.restaurant.glovoPrivateKey,
                scope: order.restaurant.glovoScope || 'pandago.api.sg.*'
            } : undefined;

            // Get session for delivery coordinates
            const session = await this.prisma.session.findFirst({
                where: { id: order.sessionId },
            });

            const glovoResponse = await this.glovo.createDelivery({
                order_id: order.orderNumber,
                pickup_location: order.restaurant?.address || process.env.RESTAURANT_ADDRESS || 'Restaurant Address',
                delivery_address: order.deliveryAddress,
                delivery_latitude: session?.deliveryLat ? Number(session.deliveryLat) : undefined,
                delivery_longitude: session?.deliveryLng ? Number(session.deliveryLng) : undefined,
                customer_phone: order.customerPhone,
                customer_name: order.customerName || 'Customer',
                rider_note: session?.riderNote || order.notes,
                restaurant_note: order.notes,
                items_description: this.formatItemsDescription(order.items),
                amount: Number(order.total),
                credentials
            });

            if (glovoResponse.success && glovoResponse.trackingLink) {
                const message = `🚴 *Rider Dispatched!*\n\nGreat news! Your order #${order.orderNumber} is ready and a rider has been dispatched!\n\nTrack your delivery:\n${glovoResponse.trackingLink}\n\nThank you for choosing ${process.env.RESTAURANT_NAME || 'us'}! 🙏`;
                await this.whatsappService.sendMessage({
                    to: order.customerPhone,
                    message,
                    previewUrl: true,
                });
            } else if (glovoResponse.success) {
                await this.whatsappService.sendMessage({
                    to: order.customerPhone,
                    message: `🚴 Your order #${order.orderNumber} is ready and a rider is being assigned! We'll notify you when they're on the way.`,
                });
            } else {
                await this.whatsappService.sendMessage({
                    to: order.customerPhone,
                    message: `✅ Your order #${order.orderNumber} is ready! We're arranging delivery — you'll be notified when the rider is on the way!`,
                });
            }

            return glovoResponse;
        } catch (error: any) {
            console.error('Glovo dispatch failed:', error.message);
            return null;
        }
    }

    /**
     * Send WhatsApp notification when order status changes
     */
    private async sendStatusNotification(order: any) {
        const chatId = order.customerPhone;
        const statusMessages: Record<string, string> = {
            CONFIRMED: `✅ Your order #${order.orderNumber} has been confirmed!`,
            PREPARING: `🍳 Your order #${order.orderNumber} is being prepared!`,
            READY: order.orderType === 'DELIVERY'
                ? `📦 Your order #${order.orderNumber} is ready! We are calling a rider now.`
                : `🔔 Your order #${order.orderNumber} is ready for pickup!`,
            DELIVERED: `🎉 Your order #${order.orderNumber} has been delivered! Enjoy your meal!😋`,
            CANCELLED: `We're sorry — the kitchen is unable to fulfill this order right now. Your payment will be refunded shortly.`,
        };

        const message = statusMessages[order.status];
        if (!message) return;

        try {
            await this.whatsappService.sendMessage({
                to: chatId,
                message,
            });
            console.log(`📨 Sent WhatsApp status notification to ${chatId}: ${order.status}`);
        } catch (error) {
            console.error('Failed to send WhatsApp notification:', error.message);
        }
    }

    /**
     * Format order for dashboard (includes all details + timestamps)
     */
    private formatOrderForDashboard(order: any) {
        return {
            id: order.id,
            orderNumber: order.orderNumber,
            status: order.status,
            orderType: order.orderType,
            customerName: order.customerName,
            customerPhone: order.customerPhone,
            deliveryAddress: order.deliveryAddress,
            notes: order.notes,
            items: order.items.map((item: any) => ({
                name: item.itemName,
                quantity: item.quantity,
                unitPrice: Number(item.unitPrice),
                totalPrice: Number(item.totalPrice),
                notes: item.notes,
            })),
            subtotal: Number(order.subtotal),
            deliveryFee: Number(order.deliveryFee),
            total: Number(order.total),
            paymentStatus: order.payment?.status || 'PENDING',
            confirmedAt: order.confirmedAt,
            preparingAt: order.preparingAt,
            readyAt: order.readyAt,
            deliveredAt: order.deliveredAt,
            cancelledAt: order.cancelledAt,
            createdAt: order.createdAt,
            updatedAt: order.updatedAt,
        };
    }

    /**
     * Format order for AI consumption
     */
    private formatOrderForAI(order: any) {
        return {
            order_id: order.id,
            order_number: order.orderNumber,
            status: order.status.toLowerCase(),
            order_type: order.orderType.toLowerCase(),
            customer_name: order.customerName,
            customer_phone: order.customerPhone,
            delivery_address: order.deliveryAddress,
            notes: order.notes,
            items: order.items.map((item: any) => ({
                name: item.itemName,
                quantity: item.quantity,
                unit_price: Number(item.unitPrice),
                total_price: Number(item.totalPrice),
                notes: item.notes,
            })),
            subtotal: Number(order.subtotal),
            delivery_fee: Number(order.deliveryFee),
            total: Number(order.total),
            payment_status: order.payment?.status?.toLowerCase() || 'pending',
            payment_url: order.payment?.authorizationUrl,
            created_at: order.createdAt,
        };
    }

    /**
     * Send order notification to staff with Accept/Reject buttons
     * Called after successful payment webhook
     */
    async sendStaffOrderNotification(orderId: string) {
        const order = await this.prisma.order.findUnique({
            where: { id: orderId },
            include: { items: true, payment: true, tenant: true },
        });

        if (!order) return;

        const itemsList = order.items.map(i => `${i.quantity}x ${i.itemName}`).join('\n');

        const staffMessage = [
            `🆕 *NEW ORDER!*`,
            ``,
            `Order #${order.orderNumber}`,
            ``,
            `*Items:*`,
            itemsList,
            ``,
            `*Subtotal:* ₦${Number(order.subtotal).toLocaleString()}`,
            `*Delivery Fee:* ₦${Number(order.deliveryFee).toLocaleString()}`,
            `*Total:* ₦${Number(order.total).toLocaleString()}`,
            ``,
            `📍 ${order.orderType === 'DELIVERY' ? `Delivery to: ${order.deliveryAddress}` : 'Pickup'}`,
            `📞 Customer: ${order.customerPhone}`,
            order.customerName ? `👤 Name: ${order.customerName}` : '',
            order.notes ? `📝 Kitchen Note: ${order.notes}` : '',
            ``,
            `💳 Payment: *PAID* ✅`,
        ].filter(Boolean).join('\n');

        // Send to all staff admin numbers
        const adminPhones = (order.tenant?.adminPhone || process.env.STAFF_ADMIN_NUMBERS || '').split(',').map((p: string) => p.trim()).filter(Boolean);

        for (const adminPhone of adminPhones) {
            try {
                await this.whatsappService.sendButtons(adminPhone, staffMessage, [
                    { id: `staff_accept::${order.orderNumber}`, title: '✅ Accept' },
                    { id: `staff_reject::${order.orderNumber}`, title: '❌ Reject' },
                ]);
            } catch (err: any) {
                console.error(`Failed to send staff notification to ${adminPhone}: ${err.message}`);
                // Fallback to plain text
                await this.whatsappService.sendMessage({ to: adminPhone, message: staffMessage });
            }
        }

        // Update order status to CONFIRMED (payment received)
        await this.prisma.order.update({
            where: { id: order.id },
            data: { status: OrderStatus.PAID, confirmedAt: new Date() },
        });
    }
}

