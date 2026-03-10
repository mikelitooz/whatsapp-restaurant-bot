import { Injectable, Logger, NotFoundException, BadRequestException, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { PaystackService } from './paystack.service';
import { BillingCycle, SubscriptionStatus, PaymentStatus, OrderStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { randomUUID } from 'crypto';
import { OrdersService } from '../orders/orders.service';
import { WhatsappService } from '../whatsapp/whatsapp.service';
import { GoogleSheetsService } from '../restaurant/google-sheets.service';
import * as bcrypt from 'bcrypt';

@Injectable()
export class BillingService implements OnModuleInit {
    private readonly logger = new Logger(BillingService.name);

    constructor(
        private prisma: PrismaService,
        private paystack: PaystackService,
        private ordersService: OrdersService,
        private whatsappService: WhatsappService,
        private googleSheets: GoogleSheetsService,
    ) { }

    async onModuleInit() {
        // Ensure a default admin exists for Email/Password login
        const defaultEmail = 'admin@24manager.com';
        const existing = await this.prisma.adminUser.findUnique({ where: { email: defaultEmail } });

        if (!existing) {
            const defaultPassword = process.env.ADMIN_API_KEY || 'securepassword';
            const salt = await bcrypt.genSalt(10);
            const hashedPassword = await bcrypt.hash(defaultPassword, salt);

            await this.prisma.adminUser.create({
                data: {
                    email: defaultEmail,
                    password: hashedPassword,
                    name: 'Super Admin',
                    role: 'superadmin'
                }
            });
            this.logger.log(`Default admin created: ${defaultEmail}`);
        }
    }

    async validateAdminUser(email: string, passwordAttempt: string) {
        const admin = await this.prisma.adminUser.findUnique({ where: { email } });
        if (!admin) return null;

        const isMatch = await bcrypt.compare(passwordAttempt, admin.password);
        if (!isMatch) return null;

        return admin;
    }

    // =========================================================================
    // PLAN MANAGEMENT
    // =========================================================================

    async createPlan(data: {
        name: string;
        description?: string;
        defaultPrice: number;
        billingCycle?: BillingCycle;
        features?: string[];
    }) {
        const plan = await this.prisma.plan.create({
            data: {
                name: data.name,
                description: data.description,
                defaultPrice: data.defaultPrice,
                billingCycle: data.billingCycle || 'MONTHLY',
                features: data.features || [],
            },
        });

        await this.logAudit('PLAN_CREATED', 'Plan', plan.id, null, 'system', null, {
            name: plan.name,
            defaultPrice: plan.defaultPrice,
            billingCycle: plan.billingCycle,
        });

        this.logger.log(`Plan created: ${plan.name} @ ₦${plan.defaultPrice}/${plan.billingCycle}`);
        return plan;
    }

    async getPlans(includeInactive = false) {
        return this.prisma.plan.findMany({
            where: includeInactive ? {} : { isActive: true },
            include: {
                _count: { select: { subscriptions: true } },
            },
            orderBy: { defaultPrice: 'asc' },
        });
    }

    async getPlan(planId: string) {
        const plan = await this.prisma.plan.findUnique({
            where: { id: planId },
            include: {
                subscriptions: {
                    include: {
                        tenant: true,
                        transactions: { orderBy: { createdAt: 'desc' }, take: 5 },
                    },
                },
            },
        });
        if (!plan) throw new NotFoundException('Plan not found');
        return plan;
    }

    async updatePlan(planId: string, data: {
        name?: string;
        description?: string;
        defaultPrice?: number;
        billingCycle?: BillingCycle;
        features?: string[];
        isActive?: boolean;
    }) {
        const existing = await this.prisma.plan.findUnique({ where: { id: planId } });
        if (!existing) throw new NotFoundException('Plan not found');

        const plan = await this.prisma.plan.update({
            where: { id: planId },
            data,
        });

        await this.logAudit('PLAN_UPDATED', 'Plan', planId, null, 'system', {
            name: existing.name,
            defaultPrice: existing.defaultPrice,
            billingCycle: existing.billingCycle,
        }, {
            name: plan.name,
            defaultPrice: plan.defaultPrice,
            billingCycle: plan.billingCycle,
        });

        return plan;
    }

    // =========================================================================
    // SUBSCRIPTION MANAGEMENT
    // =========================================================================

    async createSubscription(data: {
        tenantId: string;
        planId: string;
        email: string;
        customPrice?: number;
    }) {
        // Validate tenant exists
        const tenant = await this.prisma.tenant.findUnique({ where: { id: data.tenantId } });
        if (!tenant) throw new NotFoundException('Tenant not found');

        // Validate plan exists
        const plan = await this.prisma.plan.findUnique({ where: { id: data.planId } });
        if (!plan) throw new NotFoundException('Plan not found');

        // Check for existing active subscription
        const existing = await this.prisma.subscription.findUnique({ where: { tenantId: data.tenantId } });
        if (existing && ['ACTIVE', 'PENDING'].includes(existing.status)) {
            throw new BadRequestException('Tenant already has an active subscription');
        }

        const subscription = await this.prisma.subscription.create({
            data: {
                tenantId: data.tenantId,
                planId: data.planId,
                paystackEmail: data.email,
                customPrice: data.customPrice !== undefined ? data.customPrice : null,
                status: 'PENDING',
            },
            include: { tenant: true, plan: true },
        });

        this.logger.log(`Subscription created for ${tenant.name} on ${plan.name}`);
        return subscription;
    }

    /**
     * Generate a Paystack payment link for initial subscription payment.
     * After payment, we store the authorization_code for future recurring charges.
     */
    async generatePaymentLink(subscriptionId: string, callbackUrl?: string) {
        const sub = await this.prisma.subscription.findUnique({
            where: { id: subscriptionId },
            include: { plan: true, tenant: true },
        });
        if (!sub) throw new NotFoundException('Subscription not found');
        if (!sub.paystackEmail) throw new BadRequestException('No email set for this subscription');

        // Use custom price if set, otherwise use plan's default
        const price = sub.customPrice || sub.plan.defaultPrice;
        const amountInKobo = Math.round(Number(price) * 100);

        const reference = `SUB_${sub.id}_${Date.now()}`;

        const result = await this.paystack.initializeTransaction({
            email: sub.paystackEmail,
            amount: amountInKobo,
            reference,
            metadata: {
                subscription_id: sub.id,
                tenant_id: sub.tenantId,
                plan_id: sub.planId,
                billing_type: 'subscription_initial',
            },
            callback_url: callbackUrl,
        });

        // Create the transaction record
        await this.prisma.subscriptionTransaction.create({
            data: {
                subscriptionId: sub.id,
                amount: Number(price),
                status: 'PENDING',
                paystackRef: reference,
            },
        });

        this.logger.log(`Payment link generated for ${sub.tenant.name}: ${result.data.authorization_url}`);

        return {
            paymentUrl: result.data.authorization_url,
            reference,
            amount: Number(price),
            tenant: sub.tenant.name,
            plan: sub.plan.name,
        };
    }

    /**
     * Handle Paystack webhook for subscription payments.
     * Stores authorization_code on first payment, creates revenue share log.
     */
    async handlePaymentWebhook(event: string, data: any) {
        if (event !== 'charge.success') return;

        const reference = data.reference;
        if (!reference) return;

        // Route webhook based on metadata
        const metadata = data.metadata || {};
        const billingType = metadata.billing_type || metadata.custom_fields?.find((f: any) => f.variable_name === 'billing_type')?.value;

        if (billingType === 'food_order') {
            await this.handleFoodOrderPayment(data);
            return;
        }

        // Find the transaction by Paystack ref (idempotency check)
        const transaction = await this.prisma.subscriptionTransaction.findUnique({
            where: { paystackRef: reference },
            include: { subscription: { include: { plan: true, tenant: true } } },
        });

        if (!transaction) {
            this.logger.warn(`No transaction found for reference: ${reference}`);
            return;
        }

        if (transaction.status === 'PAID') {
            this.logger.log(`Transaction ${reference} already processed (idempotent)`);
            return;
        }

        // Mark transaction as paid
        await this.prisma.subscriptionTransaction.update({
            where: { id: transaction.id },
            data: {
                status: 'PAID',
                providerResponse: data as any,
            },
        });

        const sub = transaction.subscription;

        // Store authorization for recurring charges (first payment only)
        const authorizationCode = data.authorization?.authorization_code;
        const customerCode = data.customer?.customer_code;

        const nextBillingDate = this.calculateNextBillingDate(sub.billingCycle);

        await this.prisma.subscription.update({
            where: { id: sub.id },
            data: {
                status: 'ACTIVE',
                paystackAuthorizationCode: authorizationCode || sub.paystackAuthorizationCode,
                paystackCustomerCode: customerCode || sub.paystackCustomerCode,
                lastBilledAt: new Date(),
                nextBillingDate,
            },
        });

        // Create revenue share log
        const amountCharged = Number(transaction.amount);
        const partnerPercentage = Number(sub.revenueSharePercentage);
        const partnerAmount = (amountCharged * partnerPercentage) / 100;
        const platformAmount = amountCharged - partnerAmount;

        await this.prisma.revenueShareLog.create({
            data: {
                subscriptionId: sub.id,
                amountCharged,
                partnerPercentage,
                partnerAmount,
                platformAmount,
                billingDate: new Date(),
            },
        });

        this.logger.log(
            `✅ Payment processed for ${sub.tenant.name}: ₦${amountCharged} → ` +
            `Partner: ₦${partnerAmount.toFixed(2)} | Platform: ₦${platformAmount.toFixed(2)}`,
        );
    }

    /**
     * Handle payment success for Customer Food Orders
     */
    private async handleFoodOrderPayment(data: any) {
        const orderId = data.metadata.order_id || data.metadata.custom_fields?.find((f: any) => f.variable_name === 'order_id')?.value;
        if (!orderId) {
            this.logger.error('No order_id found in metadata for food_order payment');
            return;
        }

        const reference = data.reference;

        // Find payment
        const payment = await this.prisma.payment.findUnique({
            where: { reference },
            include: { order: { include: { items: true, restaurant: { include: { tenant: true } } } } }
        });

        if (!payment || payment.status === 'PAID') return;

        // 1. Mark as paid
        await this.prisma.payment.update({
            where: { id: payment.id },
            data: { status: 'PAID', paidAt: new Date(), providerResponse: data as any }
        });

        const order = payment.order;

        // 2. Update order status
        await this.prisma.order.update({
            where: { id: order.id },
            data: { status: OrderStatus.PAID, confirmedAt: new Date() }
        });

        // Update Google Sheets
        await this.googleSheets.updateOrderPaymentStatus(order.orderNumber, 'PAID');

        // 3. Send confirmation to customer via WhatsApp
        await this.whatsappService.sendMessage({
            to: order.customerPhone,
            message: `✅ Payment received! Your order #${order.orderNumber} has been sent to the kitchen. We will notify you when it's ready.`
        });

        // 4. Send interactive notification to staff admins
        const staffPhones = order.restaurant.tenant.adminPhone.split(',').map(p => p.trim());
        const itemsList = order.items.map(i => `${i.quantity}x ${i.itemName}`).join('\\n');

        const staffMessage = `🚨 *NEW ORDER* #${order.orderNumber} 🚨\n\n` +
            `*Items:*\n${itemsList}\n\n` +
            `*Total:* ₦${order.total}\n` +
            `*Delivery:* ${order.orderType === 'DELIVERY' ? order.deliveryAddress : 'Pickup'}\n` +
            `*Customer Phone:* ${order.customerPhone}\n` +
            `*Notes:* ${order.notes || 'None'}\n\n` +
            `Action required: Accept to notify Glovo/customer, Reject to cancel and refund.`;

        for (const phone of staffPhones) {
            await this.whatsappService.sendButtons(
                phone,
                staffMessage,
                [
                    { id: `accept_order_${order.id}`, title: 'Ready (Accept)' },
                    { id: `reject_order_${order.id}`, title: 'Reject Order' }
                ]
            );
        }

        this.logger.log(`Food order ${order.orderNumber} PAID and sent to kitchen.`);
    }

    /**
     * Run recurring billing for all active subscriptions that are due.
     * Called by a cron job.
     */
    async processRecurringBilling() {
        const now = new Date();

        const dueSubscriptions = await this.prisma.subscription.findMany({
            where: {
                status: 'ACTIVE',
                nextBillingDate: { lte: now },
                paystackAuthorizationCode: { not: null },
                isProcessingBilling: false, // Ignore locked records
            },
            include: { plan: true, tenant: true },
        });

        this.logger.log(`Processing ${dueSubscriptions.length} recurring charges`);

        for (const sub of dueSubscriptions) {
            // Lock the subscription to prevent double-charging race conditions
            await this.prisma.subscription.update({
                where: { id: sub.id },
                data: { isProcessingBilling: true },
            });

            try {
                await this.chargeSubscription(sub);
            } catch (error) {
                this.logger.error(`Failed to charge ${sub.tenant.name}: ${error.message}`);
            } finally {
                // Free the lock regardless of outcome
                await this.prisma.subscription.update({
                    where: { id: sub.id },
                    data: { isProcessingBilling: false },
                });
            }
        }
    }

    private async chargeSubscription(sub: any) {
        const price = sub.customPrice || sub.plan.defaultPrice;
        const amountInKobo = Math.round(Number(price) * 100);
        const reference = `REC_${sub.id}_${Date.now()}`;

        // Create transaction record first
        const transaction = await this.prisma.subscriptionTransaction.create({
            data: {
                subscriptionId: sub.id,
                amount: Number(price),
                status: 'PENDING',
                paystackRef: reference,
            },
        });

        try {
            const result = await this.paystack.chargeAuthorization({
                authorization_code: sub.paystackAuthorizationCode!,
                email: sub.paystackEmail!,
                amount: amountInKobo,
                reference,
                metadata: {
                    subscription_id: sub.id,
                    tenant_id: sub.tenantId,
                    billing_type: 'subscription_recurring',
                },
            });

            if (result.data.status === 'success') {
                // Webhook will handle the rest (status update, revenue share)
                this.logger.log(`Recurring charge sent for ${sub.tenant.name}`);
            }
        } catch (error) {
            // Mark transaction as failed and increment retry count
            await this.prisma.subscriptionTransaction.update({
                where: { id: transaction.id },
                data: {
                    status: 'FAILED',
                    failureReason: error.message,
                    retryCount: { increment: 1 },
                },
            });

            // Suspend subscription after 3 consecutive failures
            const recentFailures = await this.prisma.subscriptionTransaction.count({
                where: {
                    subscriptionId: sub.id,
                    status: 'FAILED',
                    createdAt: { gte: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000) },
                },
            });

            if (recentFailures >= 3) {
                await this.prisma.subscription.update({
                    where: { id: sub.id },
                    data: { status: 'SUSPENDED' },
                });
                this.logger.warn(`Subscription SUSPENDED for ${sub.tenant.name} after 3 failed attempts`);
            }
        }
    }

    // =========================================================================
    // SUBSCRIBER / SUBSCRIPTION QUERIES
    // =========================================================================

    async getSubscriptions(status?: SubscriptionStatus) {
        return this.prisma.subscription.findMany({
            where: status ? { status } : {},
            include: {
                tenant: true,
                plan: true,
                transactions: { orderBy: { createdAt: 'desc' }, take: 1 },
                _count: { select: { transactions: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
    }

    async getSubscription(subscriptionId: string) {
        const sub = await this.prisma.subscription.findUnique({
            where: { id: subscriptionId },
            include: {
                tenant: true,
                plan: true,
                transactions: { orderBy: { createdAt: 'desc' }, take: 20 },
                revenueShareLogs: { orderBy: { createdAt: 'desc' }, take: 20 },
            },
        });
        if (!sub) throw new NotFoundException('Subscription not found');
        return sub;
    }

    // =========================================================================
    // REVENUE & ANALYTICS
    // =========================================================================

    async getRevenueSummary() {
        const [
            totalRevenue,
            partnerRevenue,
            platformRevenue,
            activeSubscriptions,
            totalSubscribers,
            monthlyRevenue,
        ] = await Promise.all([
            this.prisma.revenueShareLog.aggregate({ _sum: { amountCharged: true } }),
            this.prisma.revenueShareLog.aggregate({ _sum: { partnerAmount: true } }),
            this.prisma.revenueShareLog.aggregate({ _sum: { platformAmount: true } }),
            this.prisma.subscription.count({ where: { status: 'ACTIVE' } }),
            this.prisma.subscription.count(),
            // Current month revenue
            this.prisma.revenueShareLog.aggregate({
                _sum: { amountCharged: true, partnerAmount: true, platformAmount: true },
                where: {
                    billingDate: {
                        gte: new Date(new Date().getFullYear(), new Date().getMonth(), 1),
                    },
                },
            }),
        ]);

        // Calculate MRR (Monthly Recurring Revenue)
        const activeSubs = await this.prisma.subscription.findMany({
            where: { status: 'ACTIVE' },
            include: { plan: true },
        });

        const mrr = activeSubs.reduce((sum, sub) => {
            const price = Number(sub.customPrice || sub.plan.defaultPrice);
            const monthlyMultiplier = {
                WEEKLY: 4.33,
                MONTHLY: 1,
                QUARTERLY: 1 / 3,
                YEARLY: 1 / 12,
            };
            return sum + price * (monthlyMultiplier[sub.billingCycle] || 1);
        }, 0);

        return {
            totalRevenue: Number(totalRevenue._sum.amountCharged || 0),
            partnerRevenue: Number(partnerRevenue._sum.partnerAmount || 0),
            platformRevenue: Number(platformRevenue._sum.platformAmount || 0),
            mrr: Math.round(mrr * 100) / 100,
            activeSubscriptions,
            totalSubscribers,
            currentMonth: {
                total: Number(monthlyRevenue._sum.amountCharged || 0),
                partner: Number(monthlyRevenue._sum.partnerAmount || 0),
                platform: Number(monthlyRevenue._sum.platformAmount || 0),
            },
        };
    }

    async getRevenueShareLogs(subscriptionId?: string) {
        return this.prisma.revenueShareLog.findMany({
            where: subscriptionId ? { subscriptionId } : {},
            include: { subscription: { include: { tenant: true, plan: true } } },
            orderBy: { createdAt: 'desc' },
        });
    }

    // =========================================================================
    // TENANT MANAGEMENT
    // =========================================================================

    async createTenant(data: {
        name: string;
        slug: string;
        adminPhone: string;
        email?: string;
        whatsappNumber?: string;
    }) {
        return this.prisma.tenant.create({ data });
    }

    async getTenants() {
        return this.prisma.tenant.findMany({
            include: {
                subscription: { include: { plan: true } },
                _count: { select: { restaurants: true, orders: true } },
            },
            orderBy: { createdAt: 'desc' },
        });
    }

    async getTenant(tenantId: string) {
        const tenant = await this.prisma.tenant.findUnique({
            where: { id: tenantId },
            include: {
                subscription: {
                    include: { plan: true, transactions: { orderBy: { createdAt: 'desc' }, take: 10 } },
                },
                restaurants: true,
                _count: { select: { orders: true, sessions: true } },
            },
        });
        if (!tenant) throw new NotFoundException('Tenant not found');
        return tenant;
    }

    // =========================================================================
    // HELPERS
    // =========================================================================

    private calculateNextBillingDate(cycle: BillingCycle): Date {
        const now = new Date();
        switch (cycle) {
            case 'WEEKLY': return new Date(now.setDate(now.getDate() + 7));
            case 'MONTHLY': return new Date(now.setMonth(now.getMonth() + 1));
            case 'QUARTERLY': return new Date(now.setMonth(now.getMonth() + 3));
            case 'YEARLY': return new Date(now.setFullYear(now.getFullYear() + 1));
            default: return new Date(now.setMonth(now.getMonth() + 1));
        }
    }

    public async logAudit(
        action: string,
        entityType: string,
        entityId: string,
        tenantId: string | null,
        changedBy: string,
        oldValue: any,
        newValue: any,
    ) {
        return this.prisma.auditLog.create({
            data: { action, entityType, entityId, tenantId, changedBy, oldValue, newValue },
        });
    }
}
