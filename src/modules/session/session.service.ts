import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { UpdateSessionDto, CartActionDto } from './session.dto';
import { OrderType } from '@prisma/client';

@Injectable()
export class SessionService {
    constructor(private readonly prisma: PrismaService) { }

    /**
     * Resolve tenantId from a phone number.
     * In multi-tenant mode, the webhook provides the restaurant's WhatsApp number
     * which maps to a tenant. For now, we default to the first active tenant.
     */
    private async resolveTenantId(tenantWhatsappNumber?: string): Promise<string> {
        if (tenantWhatsappNumber) {
            const tenant = await this.prisma.tenant.findUnique({
                where: { whatsappNumber: tenantWhatsappNumber },
            });
            if (tenant) return tenant.id;
        }
        // Fallback: use first active tenant (single-tenant mode during development)
        const defaultTenant = await this.prisma.tenant.findFirst({
            where: { isActive: true },
        });
        if (!defaultTenant) throw new Error('No active tenant found. Please seed the database.');
        return defaultTenant.id;
    }

    /**
     * Find session by phone number (uses findFirst since phoneNumber is no longer globally unique)
     */
    private async findSessionByPhone(phoneNumber: string, tenantId?: string) {
        const where: any = { phoneNumber };
        if (tenantId) where.tenantId = tenantId;
        return this.prisma.session.findFirst({ where });
    }

    /**
     * Get or create session by phone number
     */
    async getOrCreateSession(phoneNumber: string, tenantWhatsappNumber?: string) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');
        const tenantId = await this.resolveTenantId(tenantWhatsappNumber);

        let session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone, tenantId },
            include: {
                cartItems: {
                    include: {
                        menuItem: {
                            select: { id: true, name: true, price: true, category: true },
                        },
                    },
                },
            },
        });

        if (!session) {
            session = await this.prisma.session.create({
                data: {
                    phoneNumber: normalizedPhone,
                    orderType: OrderType.UNKNOWN,
                    tenantId,
                },
                include: {
                    cartItems: {
                        include: {
                            menuItem: {
                                select: { id: true, name: true, price: true, category: true },
                            },
                        },
                    },
                },
            });
        }

        // Update last message timestamp
        await this.prisma.session.update({
            where: { id: session.id },
            data: {
                lastMessageAt: new Date(),
                messageCount: { increment: 1 },
            },
        });

        return this.formatSessionForAI(session);
    }

    /**
     * Format session data for AI consumption
     */
    private formatSessionForAI(session: any) {
        const cart = session.cartItems.map((item: any) => ({
            item_id: item.menuItem.id,
            name: item.menuItem.name,
            quantity: item.quantity,
            unit_price: Number(item.menuItem.price),
            total_price: Number(item.menuItem.price) * item.quantity,
            notes: item.notes,
        }));

        const subtotal = cart.reduce((sum: number, item: any) => sum + item.total_price, 0);

        const conversationHistory = Array.isArray(session.conversationHistory)
            ? session.conversationHistory.slice(-10)
            : [];

        return {
            phone_number: session.phoneNumber,
            tenant_id: session.tenantId,
            order_type: session.orderType.toLowerCase(),
            delivery_address: session.deliveryAddress,
            customer_name: session.customerName,
            notes: session.notes,
            upsell_offered: session.upsellOffered,
            cart,
            cart_subtotal: subtotal,
            cart_item_count: cart.length,
            has_main_items: cart.some((item: any) =>
                !['Drinks', 'Desserts'].includes(session.cartItems.find((ci: any) => ci.menuItem.id === item.item_id)?.menuItem?.category || '')
            ),
            conversation_history: conversationHistory,
        };
    }

    /**
     * Add a message to conversation history
     */
    async addConversationMessage(phoneNumber: string, role: 'user' | 'assistant', content: string) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');

        const session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone },
        });

        if (!session) return;

        const history = Array.isArray(session.conversationHistory)
            ? session.conversationHistory as any[]
            : [];

        history.push({ role, content, timestamp: new Date().toISOString() });
        const trimmedHistory = history.slice(-20);

        await this.prisma.session.update({
            where: { id: session.id },
            data: { conversationHistory: trimmedHistory },
        });
    }

    /**
     * Clear conversation history
     */
    async clearConversationHistory(phoneNumber: string) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');

        await this.prisma.session.updateMany({
            where: { phoneNumber: normalizedPhone },
            data: { conversationHistory: [] },
        });
    }

    /**
     * Process AI response: save message + update cart + update order type in one call
     */
    async processAIResponse(
        phoneNumber: string,
        message: string,
        cartActions?: Array<{ item_name: string; quantity: number }>,
        orderType?: string,
    ) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');
        console.log('🔧 [service] processAIResponse for:', normalizedPhone);
        console.log('🔧 [service] cartActions:', JSON.stringify(cartActions));
        console.log('🔧 [service] orderType:', orderType);

        // 1. Get the session
        let session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone },
        });

        if (!session) {
            const tenantId = await this.resolveTenantId();
            session = await this.prisma.session.create({
                data: { phoneNumber: normalizedPhone, tenantId },
            });
        }

        // 2. Handle cart actions
        if (cartActions && cartActions.length > 0) {
            const menuItems = await this.prisma.menuItem.findMany();
            console.log('🔧 [service] Found', menuItems.length, 'menu items in DB');

            for (const action of cartActions) {
                const itemName = action.item_name.toLowerCase().trim();
                const matched = menuItems.find(mi => {
                    const name = mi.name.toLowerCase();
                    return name === itemName || name.includes(itemName) || itemName.includes(name);
                });

                if (matched) {
                    console.log('🔧 [service] MATCHED:', action.item_name, '→', matched.id, 'qty:', action.quantity);
                    await this.addToCart(session.id, matched.id, action.quantity || 1);
                } else {
                    console.log('⚠️ [service] NO MATCH for:', action.item_name);
                }
            }
        }

        // 3. Handle order type update
        if (orderType && orderType !== 'null' && orderType !== 'unknown') {
            const type = orderType.toUpperCase();
            if (type === 'PICKUP' || type === 'DELIVERY') {
                console.log('🔧 [service] Updating order type to:', type);
                await this.prisma.session.update({
                    where: { id: session.id },
                    data: { orderType: type as any },
                });
            }
        }

        // 4. Save bot response to conversation history
        await this.addConversationMessage(normalizedPhone, 'assistant', message);
        console.log('🔧 [service] Saved assistant message');

        return { success: true };
    }

    /**
     * Update session data
     */
    async updateSession(phoneNumber: string, updateDto: UpdateSessionDto) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');
        const tenantId = await this.resolveTenantId();

        // Find existing session
        const existing = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone, tenantId },
        });

        let session;
        if (existing) {
            session = await this.prisma.session.update({
                where: { id: existing.id },
                data: {
                    orderType: updateDto.orderType,
                    deliveryAddress: updateDto.deliveryAddress,
                    customerName: updateDto.customerName,
                    notes: updateDto.notes,
                    upsellOffered: updateDto.upsellOffered,
                },
                include: { cartItems: { include: { menuItem: true } } },
            });
        } else {
            session = await this.prisma.session.create({
                data: {
                    phoneNumber: normalizedPhone,
                    tenantId,
                    orderType: updateDto.orderType || OrderType.UNKNOWN,
                    deliveryAddress: updateDto.deliveryAddress,
                    customerName: updateDto.customerName,
                    notes: updateDto.notes,
                    upsellOffered: updateDto.upsellOffered || false,
                },
                include: { cartItems: { include: { menuItem: true } } },
            });
        }

        return this.formatSessionForAI(session);
    }

    /**
     * Handle cart actions (add, update, remove, clear)
     */
    async handleCartAction(phoneNumber: string, cartAction: CartActionDto) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');

        let session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone },
        });

        if (!session) {
            const tenantId = await this.resolveTenantId();
            session = await this.prisma.session.create({
                data: { phoneNumber: normalizedPhone, tenantId },
            });
        }

        switch (cartAction.action) {
            case 'add':
                if (cartAction.items) {
                    for (const item of cartAction.items) {
                        await this.addToCart(session.id, item.itemId, item.quantity || 1, item.notes);
                    }
                }
                break;
            case 'update':
                if (cartAction.items) {
                    for (const item of cartAction.items) {
                        await this.updateCartItem(session.id, item.itemId, item.quantity || 1, item.notes);
                    }
                }
                break;
            case 'remove':
                if (cartAction.items) {
                    for (const item of cartAction.items) {
                        await this.removeFromCart(session.id, item.itemId);
                    }
                }
                break;
            case 'clear':
                await this.clearCart(normalizedPhone);
                break;
        }

        return this.getOrCreateSession(normalizedPhone);
    }

    private async addToCart(sessionId: string, menuItemId: string, quantity: number, notes?: string) {
        const existing = await this.prisma.cartItem.findUnique({
            where: { sessionId_menuItemId: { sessionId, menuItemId } },
        });

        if (existing) {
            await this.prisma.cartItem.update({
                where: { id: existing.id },
                data: { quantity: existing.quantity + quantity, notes: notes || existing.notes },
            });
        } else {
            await this.prisma.cartItem.create({
                data: { sessionId, menuItemId, quantity, notes },
            });
        }
    }

    private async updateCartItem(sessionId: string, menuItemId: string, quantity: number, notes?: string) {
        if (quantity <= 0) {
            await this.removeFromCart(sessionId, menuItemId);
            return;
        }

        await this.prisma.cartItem.upsert({
            where: { sessionId_menuItemId: { sessionId, menuItemId } },
            update: { quantity, notes },
            create: { sessionId, menuItemId, quantity, notes },
        });
    }

    private async removeFromCart(sessionId: string, menuItemId: string) {
        await this.prisma.cartItem.deleteMany({ where: { sessionId, menuItemId } });
    }

    async clearCart(phoneNumber: string) {
        const normalizedPhone = phoneNumber.replace(/[\s-]/g, '');
        const session = await this.prisma.session.findFirst({
            where: { phoneNumber: normalizedPhone },
        });

        if (session) {
            await this.prisma.cartItem.deleteMany({ where: { sessionId: session.id } });
        }

        return { success: true, message: 'Cart cleared' };
    }

    async getCartWithTotals(phoneNumber: string) {
        const session = await this.getOrCreateSession(phoneNumber);

        const restaurant = await this.prisma.restaurant.findFirst({
            select: { deliveryFee: true, minimumOrder: true },
        });

        const subtotal = session.cart_subtotal;
        const deliveryFee = session.order_type === 'delivery' ? Number(restaurant?.deliveryFee || 0) : 0;
        const total = subtotal + deliveryFee;
        const meetsMinimum = subtotal >= Number(restaurant?.minimumOrder || 0);

        return {
            ...session,
            delivery_fee: deliveryFee,
            total,
            minimum_order: Number(restaurant?.minimumOrder || 0),
            meets_minimum: meetsMinimum,
        };
    }
}
