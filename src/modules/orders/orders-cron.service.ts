import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { PrismaService } from '../../lib/prisma.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';

@Injectable()
export class OrdersCronService {
    private readonly logger = new Logger(OrdersCronService.name);

    constructor(
        private prisma: PrismaService,
        private whatsappService: WhatsappService
    ) { }

    /**
     * Abandoned Cart Logic
     * If cart inactive for 10 minutes, send reminder.
     * We look for sessions with cart items, last updated between 10-12 mins ago.
     */
    @Cron('*/2 * * * *') // Runs every 2 minutes
    async handleAbandonedCarts() {
        this.logger.log('🛒 Checking for abandoned carts...');

        const now = new Date();
        const tenMinsAgo = new Date(now.getTime() - 10 * 60 * 1000);
        const twelveMinsAgo = new Date(now.getTime() - 12 * 60 * 1000);

        try {
            const abandonedSessions = await this.prisma.session.findMany({
                where: {
                    updatedAt: {
                        lte: tenMinsAgo,
                        gte: twelveMinsAgo
                    },
                    cartItems: { some: {} } // Has items in cart
                },
                include: { cartItems: { include: { menuItem: true } } }
            });

            for (const session of abandonedSessions) {
                // Check if they already placed an order recently to avoid false positives
                const recentOrder = await this.prisma.order.findFirst({
                    where: {
                        sessionId: session.id,
                        createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) } // order in last hour
                    }
                });

                if (!recentOrder) {
                    const message = `⏳ You still have items in your cart:\n\n` +
                        session.cartItems.map(i => `• ${i.quantity}x ${i.menuItem.name}`).join('\n') +
                        `\n\nWould you like to complete your order? Just reply to this message!`;

                    await this.whatsappService.sendMessage({
                        to: session.phoneNumber,
                        message
                    });

                    this.logger.log(`Sent abandoned cart reminder to ${session.phoneNumber}`);
                }
            }
        } catch (error) {
            this.logger.error(`Abandoned cart check failed: ${error.message}`);
        }
    }

    /**
     * Daily summary generated at 10:30 PM (Assuming closing at 10 PM)
     * Total Orders, Total Revenue, Top Selling Items.
     */
    @Cron('30 22 * * *', { name: 'daily-restaurant-report', timeZone: 'Africa/Lagos' })
    async handleDailyReport() {
        this.logger.log('📊 Generating Daily Restaurant Reports...');

        try {
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            const tenants = await this.prisma.tenant.findMany({
                where: { isActive: true }
            });

            for (const tenant of tenants) {
                const orders = await this.prisma.order.findMany({
                    where: {
                        tenantId: tenant.id,
                        createdAt: { gte: today },
                        status: { notIn: ['CANCELLED', 'PENDING'] } // Consider only paid/confirmed/delivered
                    },
                    include: { items: true }
                });

                if (orders.length === 0) continue;

                const totalOrders = orders.length;
                const totalRevenue = orders.reduce((sum, o) => sum + Number(o.total), 0);

                // Calculate Top Selling Items
                const itemCounts: Record<string, number> = {};
                for (const o of orders) {
                    for (const item of o.items) {
                        itemCounts[item.itemName] = (itemCounts[item.itemName] || 0) + item.quantity;
                    }
                }

                const topItems = Object.entries(itemCounts)
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 3)
                    .map(([name, qty]) => `${qty}x ${name}`)
                    .join('\\n');

                const reportMessage = `📈 *Daily Summary - ${tenant.name}*\n\n` +
                    `*Total Orders:* ${totalOrders}\n` +
                    `*Total Revenue:* ₦${totalRevenue.toLocaleString()}\n\n` +
                    `*🏆 Top Selling Items:*\n${topItems}\n\n` +
                    `Have a great evening! 🌙`;

                const adminPhones = tenant.adminPhone.split(',').map(p => p.trim());
                for (const phone of adminPhones) {
                    await this.whatsappService.sendMessage({
                        to: phone,
                        message: reportMessage
                    });
                }
            }
        } catch (error) {
            this.logger.error(`Daily report generation failed: ${error.message}`);
        }
    }
}
