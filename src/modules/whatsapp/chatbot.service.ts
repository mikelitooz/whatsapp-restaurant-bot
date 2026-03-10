import { Injectable, Inject, forwardRef, Logger } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { WhatsappService } from './whatsapp.service';
import { OrdersService } from '../orders/orders.service';
import { PaystackService } from '../billing/paystack.service';
import { OrderType, OrderStatus, PaymentStatus } from '@prisma/client';

@Injectable()
export class ChatbotService {
    private readonly logger = new Logger(ChatbotService.name);

    constructor(
        private prisma: PrismaService,
        private whatsapp: WhatsappService,
        @Inject(forwardRef(() => OrdersService))
        private ordersService: OrdersService,
        private paystackService: PaystackService,
    ) { }

    private normalize(value: string) {
        return String(value || '').trim().toLowerCase();
    }

    private formatMoney(amount: number) {
        return '₦' + amount.toLocaleString('en-NG');
    }

    /**
     * Check if restaurant is currently open based on operating hours
     */
    private isWithinOperatingHours(operatingHours: any): boolean {
        if (!operatingHours) return true; // No hours set = always open

        const now = new Date();
        const dayNames = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'];
        const today = dayNames[now.getDay()];

        const todayHours = operatingHours[today];
        if (!todayHours) return false; // Day not listed = closed

        const currentTime = now.getHours() * 100 + now.getMinutes(); // e.g., 1430 for 2:30 PM
        const [openH, openM] = (todayHours.open || '09:00').split(':').map(Number);
        const [closeH, closeM] = (todayHours.close || '22:00').split(':').map(Number);

        const openTime = openH * 100 + openM;
        const closeTime = closeH * 100 + closeM;

        return currentTime >= openTime && currentTime <= closeTime;
    }

    async handleIncomingMessage(event: any) {
        if (!event.from) return;
        const phone = event.from.replace(/[\s-]/g, '');

        // Multi-tenant: get the tenant
        const tenant = await this.prisma.tenant.findFirst({ where: { isActive: true } });
        if (!tenant) return;

        let session = await this.prisma.session.findFirst({
            where: { phoneNumber: phone, tenantId: tenant.id },
            include: { cartItems: { include: { menuItem: true } } }
        });

        if (!session) {
            session = await this.prisma.session.create({
                data: { phoneNumber: phone, tenantId: tenant.id },
                include: { cartItems: { include: { menuItem: true } } }
            });
        }

        // Update last message timestamp
        await this.prisma.session.update({
            where: { id: session.id },
            data: { lastMessageAt: new Date(), messageCount: { increment: 1 } }
        });

        const rawText = String(event.text || '').trim();
        const key = this.normalize(event.buttonId || rawText);

        const isStaff = tenant.adminPhone.includes(phone) || (process.env.STAFF_ADMIN_NUMBERS || '').includes(phone);

        // ====================================================================
        // 1. STAFF COMMANDS (Accept / Reject / Ready)
        // ====================================================================
        if (key.startsWith('staff_')) {
            if (!isStaff) return;
            const parts = (event.buttonId || '').split('::');
            const orderId = parts[1] || '';
            const order = await this.prisma.order.findUnique({
                where: { orderNumber: orderId },
                include: { payment: true, items: true, restaurant: true }
            });

            if (!order) {
                await this.whatsapp.sendMessage({ to: phone, message: `Order ${orderId} was not found.` });
                return;
            }

            if (key.startsWith('staff_accept')) {
                await this.prisma.order.update({ where: { id: order.id }, data: { status: OrderStatus.PREPARING, preparingAt: new Date() } });
                await this.whatsapp.sendMessage({ to: phone, message: `✅ Order ${orderId} accepted! Kitchen is now preparing.` });
                await this.whatsapp.sendMessage({
                    to: order.customerPhone,
                    message: `🍳 Great news! Your order #${orderId} has been accepted and the kitchen is now preparing your food! 😋`
                });
                return;
            }

            if (key.startsWith('staff_reject')) {
                await this.prisma.order.update({ where: { id: order.id }, data: { status: OrderStatus.CANCELLED, cancelledAt: new Date() } });

                // Process Paystack refund if payment was made
                if (order.payment && order.payment.status === PaymentStatus.PAID && order.payment.reference) {
                    try {
                        const refundResult = await this.paystackService.refundTransaction(order.payment.reference);
                        if (refundResult.success) {
                            await this.prisma.payment.update({
                                where: { id: order.payment.id },
                                data: { status: PaymentStatus.REFUNDED }
                            });
                            this.logger.log(`Refund processed for order ${orderId}: ${refundResult.message}`);
                        }
                    } catch (e: any) {
                        this.logger.error(`Refund failed for order ${orderId}: ${e.message}`);
                    }
                }

                await this.whatsapp.sendMessage({ to: phone, message: `❌ Order ${orderId} rejected. Customer will be notified and refund has been initiated.` });
                await this.whatsapp.sendMessage({
                    to: order.customerPhone,
                    message: `We're sorry — the kitchen is unable to fulfill your order #${orderId} right now. 😔\n\nYour payment will be refunded shortly.\n\nPlease try again later or contact us for assistance. 🙏`
                });
                return;
            }

            if (key.startsWith('staff_ready')) {
                await this.prisma.order.update({ where: { id: order.id }, data: { status: OrderStatus.READY, readyAt: new Date() } });

                if (order.orderType === OrderType.DELIVERY) {
                    await this.whatsapp.sendMessage({ to: phone, message: `📦 Order ${orderId} marked ready. Dispatching rider now...` });
                    try {
                        const result = await this.ordersService.dispatchGlovoDelivery(order);
                        if (result?.success) {
                            await this.whatsapp.sendMessage({ to: phone, message: `✅ Rider dispatched for ${orderId}!${result.glovoOrderId ? ` PandaGo ID: ${result.glovoOrderId}` : ''}` });
                        } else {
                            await this.whatsapp.sendMessage({ to: phone, message: `⚠️ Rider dispatch issue for ${orderId}. ${result?.error || 'Please arrange delivery manually.'}` });
                        }
                    } catch (e: any) {
                        await this.whatsapp.sendMessage({ to: phone, message: `⚠️ Failed to dispatch rider for ${orderId}. Error: ${e.message}. Please arrange manually.` });
                    }
                } else {
                    await this.whatsapp.sendMessage({ to: phone, message: `✅ Order ${orderId} marked ready for pickup. Customer notified.` });
                    await this.whatsapp.sendMessage({
                        to: order.customerPhone,
                        message: `🔔 *Your order is ready!*\n\nOrder #${orderId}\n\n🏪 Please come pick up your order!\n\n📍 ${process.env.RESTAURANT_ADDRESS || 'Our restaurant'}\n\nShow this message to collect your food.\n\nThank you for your patience! 🙏\nEnjoy your meal! 🍛`
                    });
                }
                return;
            }
        }

        // ====================================================================
        // 2. TRACK ORDER (by order number like #2451 or "Track #2451")
        // ====================================================================
        const trackedOrderId = rawText.match(/#?\b(ORD-\d+-\d+)\b/i)?.[1] || rawText.match(/#(\d+)/)?.[0];
        if (trackedOrderId) {
            const order = await this.prisma.order.findUnique({
                where: { orderNumber: trackedOrderId.toUpperCase() },
                include: { items: true }
            });
            if (order) {
                const statusEmoji: Record<string, string> = {
                    'PENDING': '⏳', 'CONFIRMED': '✅', 'PAID': '💳',
                    'PREPARING': '🍳', 'READY': '📦', 'RIDER_ASSIGNED': '🚴',
                    'PICKED_UP': '🛵', 'DELIVERED': '🎉', 'CANCELLED': '❌'
                };
                const emoji = statusEmoji[order.status] || '📋';
                const itemsList = order.items.map(i => `• ${i.quantity}x ${i.itemName}`).join('\n');

                await this.whatsapp.sendMessage({
                    to: phone,
                    message: `${emoji} *Order Status*\n\nOrder #${order.orderNumber}\n\nStatus: *${order.status.replace('_', ' ')}*\n\n${itemsList}\n\nTotal: ${this.formatMoney(Number(order.total))}`
                });
            } else {
                await this.whatsapp.sendMessage({ to: phone, message: `Sorry, I couldn't find that order. Please check the order number and try again. 🔍` });
            }
            return;
        }

        // ====================================================================
        // 3. MAIN MENU RESET
        // ====================================================================
        if (['hi', 'hello', 'hey', 'start', 'menu', 'order'].includes(key)) {
            // Check operating hours
            const restaurant = await this.prisma.restaurant.findFirst({ where: { tenantId: tenant.id } });
            if (restaurant?.operatingHours && !this.isWithinOperatingHours(restaurant.operatingHours)) {
                await this.whatsapp.sendMessage({
                    to: phone,
                    message: `Hey there! 👋\n\nWe are currently closed.\n\n🕐 Opening hours: 9AM — 10PM\n\nWe'll be happy to serve you when we reopen! 😊\n\nYou can still track your order or ask questions in the meantime.`
                });
                await this.whatsapp.sendButtons(phone, 'What would you like to do?', [
                    { id: 'MAIN_TRACK_ORDER', title: 'Track Order' },
                    { id: 'MAIN_ASK_QUESTION', title: 'Ask a Question' }
                ]);
                return;
            }

            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'MAIN_MENU' } });
            await this.whatsapp.sendButtons(phone, 'Welcome 👋\n\nWhat would you like to do?', [
                { id: 'MAIN_VIEW_MENU', title: '🍔 View Menu' },
                { id: 'MAIN_TRACK_ORDER', title: '📦 Track Order' },
                { id: 'MAIN_ASK_QUESTION', title: '❓ Ask a Question' }
            ]);
            return;
        }

        // ====================================================================
        // 4. PRE-DEFINED FAQ
        // ====================================================================
        if (key === 'main_ask_question' || key === 'ask a question' || key === 'ask question') {
            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'FAQ' } });
            await this.whatsapp.sendButtons(phone, 'What would you like to know? 🤔', [
                { id: 'FAQ_HOURS', title: '🕐 Opening Hours' },
                { id: 'FAQ_LOCATION', title: '📍 Location' },
                { id: 'FAQ_DELIVERY', title: '🚴 Delivery Areas' }
            ]);
            return;
        }
        if (session.step === 'FAQ') {
            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'MAIN_MENU' } });
            if (key.includes('hours') || key === 'faq_hours') {
                await this.whatsapp.sendMessage({ to: phone, message: '🕐 We are open *9AM — 10PM* every day! Come visit us anytime. 😊' });
            } else if (key.includes('location') || key === 'faq_location') {
                await this.whatsapp.sendMessage({ to: phone, message: `📍 We are located at *${process.env.RESTAURANT_ADDRESS || 'Lagos'}*.\n\nCome say hi! 😊` });
            } else if (key.includes('parking')) {
                await this.whatsapp.sendMessage({ to: phone, message: '🅿️ Yes, parking is available at our location! 🚗' });
            } else if (key.includes('delivery') || key === 'faq_delivery') {
                await this.whatsapp.sendMessage({ to: phone, message: '🚴 We deliver across Lagos! Delivery fees vary based on your location. Place an order and we\'ll calculate the fee for you. 😊' });
            } else if (key.includes('allergen')) {
                await this.whatsapp.sendMessage({ to: phone, message: '⚠️ Please inform us of any allergies when placing your order. Add a note in the "kitchen note" step and we\'ll take care of you! 🙏' });
            } else {
                await this.whatsapp.sendMessage({ to: phone, message: '🤔 I can help with opening hours, location, parking, allergens, delivery areas, and menu questions.\n\nJust ask away!' });
            }
            return;
        }

        if (key === 'main_track_order' || key === 'track order') {
            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'TRACK_ORDER' } });
            await this.whatsapp.sendMessage({ to: phone, message: 'Sure! Reply with your order number.\n\nFor example: *#ORD-20260310-001*' });
            return;
        }
        if (session.step === 'TRACK_ORDER') {
            await this.whatsapp.sendMessage({ to: phone, message: 'Please reply with your order number.\n\nFor example: *#ORD-20260310-001*' });
            return;
        }

        // ====================================================================
        // 5. THE STATE MACHINE (Conversational Checkout)
        // ====================================================================
        if (key === 'main_view_menu' || key === 'add_more' || key === 'add item' || key === 'view menu' || key === '🍔 view menu') {
            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'BROWSING_MENU' } });
            const menu = await this.prisma.menuItem.findMany({ where: { isAvailable: true } });

            if (menu.length === 0) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Sorry, our menu is currently unavailable. Please try again later! 😊' });
                return;
            }

            // Group by category
            const categories: Record<string, typeof menu> = {};
            menu.forEach(item => {
                const cat = item.category || 'Other';
                if (!categories[cat]) categories[cat] = [];
                categories[cat].push(item);
            });

            let lines = ['🍽️ *Our Menu*\n'];
            let itemIndex = 1;
            for (const [category, items] of Object.entries(categories)) {
                lines.push(`*${category}*`);
                items.forEach(item => {
                    lines.push(`${itemIndex}. ${item.name} — ${this.formatMoney(Number(item.price))}${item.description ? `\n   _${item.description}_` : ''}`);
                    itemIndex++;
                });
                lines.push('');
            }
            lines.push('Reply with the item number to add it to your cart! 🛒');

            await this.whatsapp.sendMessage({ to: phone, message: lines.join('\n') });
            return;
        }

        if (session.step === 'BROWSING_MENU') {
            const index = Number(rawText);
            const menu = await this.prisma.menuItem.findMany({ where: { isAvailable: true } });
            const item = menu[index - 1];

            if (!Number.isInteger(index) || !item) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Hmm, that doesn\'t look right. 🤔\n\nPlease reply with a valid item number from the menu.' });
                return;
            }

            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'ENTERING_QTY', notes: item.id } });
            await this.whatsapp.sendMessage({ to: phone, message: `Great choice! 😋\n\n*${item.name}* — ${this.formatMoney(Number(item.price))}\n\nHow many would you like?` });
            return;
        }

        if (session.step === 'ENTERING_QTY') {
            const qty = Number(rawText);
            if (!Number.isInteger(qty) || qty <= 0 || qty > 50) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Please enter a valid quantity (1-50). 🔢' });
                return;
            }

            const itemId = session.notes;
            if (!itemId) return;

            // Add to cart
            const existing = await this.prisma.cartItem.findUnique({ where: { sessionId_menuItemId: { sessionId: session.id, menuItemId: itemId } } });
            if (existing) {
                await this.prisma.cartItem.update({ where: { id: existing.id }, data: { quantity: existing.quantity + qty } });
            } else {
                await this.prisma.cartItem.create({ data: { sessionId: session.id, menuItemId: itemId, quantity: qty } });
            }

            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'ADD_MORE', notes: null } });

            // Re-fetch cart
            const updatedSession = await this.prisma.session.findUnique({ where: { id: session.id }, include: { cartItems: { include: { menuItem: true } } } });

            let cartText = '🛒 *Your Cart*\n\n';
            let total = 0;
            updatedSession?.cartItems.forEach((line, i) => {
                const lineTotal = line.quantity * Number(line.menuItem.price);
                total += lineTotal;
                cartText += `${i + 1}. ${line.quantity}x ${line.menuItem.name} — ${this.formatMoney(lineTotal)}\n`;
            });
            cartText += `\n*Subtotal: ${this.formatMoney(total)}*`;

            await this.whatsapp.sendButtons(phone, `Added! ✅\n\n${cartText}`, [
                { id: 'ADD_MORE', title: '➕ Add More' },
                { id: 'CHECKOUT', title: '💳 Checkout' }
            ]);
            return;
        }

        if (key === 'checkout' || key === '💳 checkout') {
            if (!session.cartItems || session.cartItems.length === 0) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Your cart is empty! Reply "Menu" to browse our menu. 🍽️' });
                return;
            }
            await this.prisma.session.update({ where: { id: session.id }, data: { step: 'ASK_NAME' } });
            await this.whatsapp.sendMessage({ to: phone, message: 'What name should we put on the order? 📝' });
            return;
        }

        // NEW: Customer name collection
        if (session.step === 'ASK_NAME') {
            const customerName = rawText;
            if (!customerName || customerName.length < 2) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Please enter your name (at least 2 characters). 📝' });
                return;
            }
            await this.prisma.session.update({ where: { id: session.id }, data: { customerName, step: 'DELIVERY_OR_PICKUP' } });
            await this.whatsapp.sendButtons(phone, `Thanks, ${customerName}! 😊\n\nHow would you like to receive your order?`, [
                { id: 'DELIVERY', title: '🚴 Delivery' },
                { id: 'PICKUP', title: '🏪 Pickup' }
            ]);
            return;
        }

        if (session.step === 'DELIVERY_OR_PICKUP') {
            if (!['delivery', 'pickup', '🚴 delivery', '🏪 pickup'].includes(key)) {
                await this.whatsapp.sendButtons(phone, 'Please choose delivery or pickup:', [
                    { id: 'DELIVERY', title: '🚴 Delivery' },
                    { id: 'PICKUP', title: '🏪 Pickup' }
                ]);
                return;
            }
            const isDelivery = key.includes('delivery');
            await this.prisma.session.update({
                where: { id: session.id },
                data: { step: 'CALLING_PHONE', orderType: isDelivery ? OrderType.DELIVERY : OrderType.PICKUP }
            });
            await this.whatsapp.sendMessage({ to: phone, message: '📞 Please enter your calling phone number:' });
            return;
        }

        if (session.step === 'CALLING_PHONE') {
            const callingPhone = rawText.replace(/[\s-]/g, '');
            if (callingPhone.length < 10) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Please enter a valid phone number (at least 10 digits). 📞' });
                return;
            }
            const nextStep = session.orderType === OrderType.DELIVERY ? 'DELIVERY_ADDRESS' : 'RESTAURANT_NOTE';
            await this.prisma.session.update({ where: { id: session.id }, data: { callingPhone, step: nextStep } });

            if (session.orderType === OrderType.DELIVERY) {
                await this.whatsapp.sendMessage({ to: phone, message: '📍 Please enter your delivery address:' });
            } else {
                await this.whatsapp.sendMessage({ to: phone, message: '📝 Would you like to leave a note for the kitchen?\n\nExample: _No onions, Extra spicy_\n\nReply "none" if no note.' });
            }
            return;
        }

        if (session.step === 'DELIVERY_ADDRESS') {
            if (rawText.length < 5) {
                await this.whatsapp.sendMessage({ to: phone, message: 'Please enter a valid delivery address. 📍' });
                return;
            }
            await this.prisma.session.update({ where: { id: session.id }, data: { deliveryAddress: rawText, step: 'DELIVERY_COORDINATES' } });
            await this.whatsapp.sendMessage({ to: phone, message: '📌 Please send your WhatsApp location pin now.\n\nOr type your coordinates: _6.52,3.37_\n\nThis helps us dispatch the rider accurately! 🚴' });
            return;
        }

        if (session.step === 'DELIVERY_COORDINATES') {
            let lat: number | null = null;
            let lng: number | null = null;

            if (event.location?.latitude && event.location?.longitude) {
                lat = event.location.latitude;
                lng = event.location.longitude;
            } else {
                const match = rawText.match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
                if (match) {
                    lat = Number(match[1]);
                    lng = Number(match[2]);
                }
            }

            if (!lat || !lng) {
                await this.whatsapp.sendMessage({ to: phone, message: '📌 Please send a WhatsApp location pin or reply in this format: _6.5244,3.3792_' });
                return;
            }

            await this.prisma.session.update({ where: { id: session.id }, data: { deliveryLat: lat, deliveryLng: lng, step: 'RESTAURANT_NOTE' } });
            await this.whatsapp.sendMessage({ to: phone, message: '📝 Would you like to leave a note for the kitchen?\n\nExample: _No onions, Extra spicy_\n\nReply "none" if no note.' });
            return;
        }

        if (session.step === 'RESTAURANT_NOTE') {
            const note = key === 'none' ? '' : rawText;
            const nextStep = session.orderType === OrderType.DELIVERY ? 'RIDER_NOTE' : 'CONFIRM_PAYMENT';

            await this.prisma.session.update({ where: { id: session.id }, data: { notes: note, step: nextStep } });

            if (nextStep === 'RIDER_NOTE') {
                await this.whatsapp.sendMessage({ to: phone, message: '🚴 Any note for the delivery rider?\n\nExample: _Call when outside, Use the side entrance_\n\nReply "none" if no note.' });
            } else {
                await this.finalizeCheckout(session.id, phone);
            }
            return;
        }

        if (session.step === 'RIDER_NOTE') {
            const note = key === 'none' ? '' : rawText;
            await this.prisma.session.update({ where: { id: session.id }, data: { riderNote: note, step: 'CONFIRM_PAYMENT' } });
            await this.finalizeCheckout(session.id, phone);
            return;
        }

        if (session.step === 'CONFIRM_PAYMENT') {
            if (key === 'cancel_order' || key === 'cancel' || key === '❌ cancel') {
                await this.prisma.cartItem.deleteMany({ where: { sessionId: session.id } });
                await this.prisma.session.update({ where: { id: session.id }, data: { step: 'MAIN_MENU' } });
                await this.whatsapp.sendMessage({ to: phone, message: 'Order cancelled. 🙁\n\nReply "Menu" whenever you want to start again! 🍽️' });
                return;
            }
            if (key !== 'confirm_pay' && key !== 'proceed pay' && key !== '✅ proceed to pay') {
                await this.whatsapp.sendButtons(phone, 'Ready to proceed?', [
                    { id: 'CONFIRM_PAY', title: '✅ Proceed to Pay' },
                    { id: 'CANCEL_ORDER', title: '❌ Cancel' }
                ]);
                return;
            }

            try {
                const orderData = await this.ordersService.createOrderFromCart({
                    phoneNumber: phone,
                    orderType: session.orderType,
                    deliveryAddress: session.deliveryAddress || '',
                    customerName: session.customerName || event.name || 'Customer',
                    notes: session.notes || ''
                });

                await this.prisma.session.update({ where: { id: session.id }, data: { step: 'MAIN_MENU' } });

                if (orderData.paymentLink) {
                    await this.whatsapp.sendMessage({
                        to: phone,
                        message: `Awesome! 🎉\n\nYour order *${orderData.order_number}* has been placed!\n\nHere's your secure payment link:\n${orderData.paymentLink}\n\nOnce paid, the kitchen will be notified immediately! 🍳`,
                        previewUrl: true
                    });
                } else {
                    await this.whatsapp.sendMessage({
                        to: phone,
                        message: `Order ${orderData.order_number} saved! We couldn't generate a payment link at this moment. We'll contact you shortly. 🙏`
                    });
                }

            } catch (e: any) {
                this.logger.error(`Order creation error: ${e.message}`);
                await this.whatsapp.sendMessage({ to: phone, message: `Sorry, there was an error creating your order. 😔\n\n${e.message}\n\nPlease try again or contact us for help.` });
            }

            return;
        }

        // ====================================================================
        // CATCH-ALL: Show main menu
        // ====================================================================
        await this.whatsapp.sendButtons(phone, 'Welcome 👋\n\nWhat would you like to do?', [
            { id: 'MAIN_VIEW_MENU', title: '🍔 View Menu' },
            { id: 'MAIN_TRACK_ORDER', title: '📦 Track Order' },
            { id: 'MAIN_ASK_QUESTION', title: '❓ Ask a Question' }
        ]);
    }

    /**
     * Build and send the order summary + payment buttons
     */
    private async finalizeCheckout(sessionId: string, phone: string) {
        const session = await this.prisma.session.findUnique({
            where: { id: sessionId },
            include: { cartItems: { include: { menuItem: true } } }
        });
        if (!session || session.cartItems.length === 0) {
            await this.whatsapp.sendMessage({ to: phone, message: 'Your cart is empty. Reply "Menu" to start over. 🍽️' });
            return;
        }

        let subtotal = 0;
        let cartText = '';
        session.cartItems.forEach((line) => {
            const lineTotal = line.quantity * Number(line.menuItem.price);
            subtotal += lineTotal;
            cartText += `${line.quantity}x ${line.menuItem.name} — ${this.formatMoney(lineTotal)}\n`;
        });

        const restaurant = await this.prisma.restaurant.findFirst({ where: { tenantId: session.tenantId } });
        const fee = session.orderType === OrderType.DELIVERY ? Number(restaurant?.deliveryFee || 0) : 0;
        const grandTotal = subtotal + fee;

        const summaryLines = [
            '📋 *Order Summary*',
            '',
            cartText.trim(),
            '',
            `Items Total: ${this.formatMoney(subtotal)}`,
            `Delivery: ${this.formatMoney(fee)}`,
            `*Grand Total: ${this.formatMoney(grandTotal)}*`,
            '',
            session.orderType === OrderType.DELIVERY ? `📍 ${session.deliveryAddress}` : '🏪 Pickup',
            session.customerName ? `👤 ${session.customerName}` : '',
            session.notes ? `📝 Kitchen note: ${session.notes}` : '',
            session.riderNote ? `🚴 Rider note: ${session.riderNote}` : '',
            '',
            'Ready to pay?'
        ].filter(Boolean);

        await this.whatsapp.sendButtons(phone, summaryLines.join('\n'), [
            { id: 'CONFIRM_PAY', title: '✅ Proceed to Pay' },
            { id: 'CANCEL_ORDER', title: '❌ Cancel' }
        ]);
    }
}
