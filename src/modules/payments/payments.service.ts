import { Injectable, Inject, forwardRef, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { PaymentStatus, OrderStatus } from '@prisma/client';
import * as crypto from 'crypto';
import axios from 'axios';
import { OrdersService } from '../orders/orders.service';

@Injectable()
export class PaymentsService {
    private readonly paystackSecretKey = process.env.PAYSTACK_SECRET_KEY;
    private readonly paystackBaseUrl = 'https://api.paystack.co';

    constructor(
        private readonly prisma: PrismaService,
        @Inject(forwardRef(() => OrdersService))
        private readonly ordersService: OrdersService,
    ) { }

    /**
     * Initialize payment for an order
     */
    async initiatePayment(orderId: string) {
        const order = await this.prisma.order.findUnique({
            where: { id: orderId },
            include: { payment: true },
        });

        if (!order) {
            throw new NotFoundException('Order not found');
        }

        // Check if payment already exists and is valid
        if (order.payment?.status === PaymentStatus.PAID) {
            return {
                success: false,
                message: 'Order already paid',
                payment_status: 'paid',
            };
        }

        // Generate reference
        const reference = `PAY-${order.orderNumber}-${Date.now()}`;

        try {
            // Initialize Paystack transaction
            const response = await axios.post(
                `${this.paystackBaseUrl}/transaction/initialize`,
                {
                    email: 'customer@restaurant.com', // In production, get from customer
                    amount: Number(order.total) * 100, // Paystack uses kobo
                    reference,
                    callback_url: `${process.env.APP_URL || 'http://localhost:3000'}/payments/callback`,
                    metadata: {
                        order_id: order.id,
                        order_number: order.orderNumber,
                        customer_phone: order.customerPhone,
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.paystackSecretKey}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            const { authorization_url, access_code } = response.data.data;

            // Save/update payment record
            const payment = await this.prisma.payment.upsert({
                where: { orderId: order.id },
                update: {
                    reference,
                    authorizationUrl: authorization_url,
                    status: PaymentStatus.PENDING,
                    expiresAt: new Date(Date.now() + 30 * 60 * 1000), // 30 minutes
                },
                create: {
                    orderId: order.id,
                    reference,
                    authorizationUrl: authorization_url,
                    amount: order.total,
                    status: PaymentStatus.PENDING,
                    expiresAt: new Date(Date.now() + 30 * 60 * 1000),
                },
            });

            return {
                success: true,
                payment_url: authorization_url,
                reference,
                expires_at: payment.expiresAt,
                message: `Please pay ₦${order.total} using this link`,
            };
        } catch (error: any) {
            console.error('Paystack error:', error.response?.data || error.message);
            throw new BadRequestException('Failed to initialize payment');
        }
    }

    /**
     * Get payment status
     */
    async getPaymentStatus(orderId: string) {
        const payment = await this.prisma.payment.findUnique({
            where: { orderId },
            include: {
                order: {
                    select: {
                        orderNumber: true,
                        total: true,
                        status: true,
                    },
                },
            },
        });

        if (!payment) {
            return {
                payment_status: 'not_initiated',
                message: 'No payment found for this order',
            };
        }

        // Check if expired
        if (payment.status === PaymentStatus.PENDING && payment.expiresAt && new Date() > payment.expiresAt) {
            await this.prisma.payment.update({
                where: { id: payment.id },
                data: { status: PaymentStatus.EXPIRED },
            });

            return {
                payment_status: 'expired',
                message: 'Payment link has expired. Would you like a new one?',
                can_regenerate: true,
            };
        }

        return {
            payment_status: payment.status.toLowerCase(),
            payment_url: payment.authorizationUrl,
            reference: payment.reference,
            amount: Number(payment.amount),
            order_number: payment.order.orderNumber,
            paid_at: payment.paidAt,
        };
    }

    /**
     * Handle Paystack webhook
     */
    async handleWebhook(signature: string, rawBody: Buffer | undefined) {
        if (!rawBody) {
            throw new BadRequestException('Missing request body');
        }

        // Verify webhook signature
        const hash = crypto
            .createHmac('sha512', this.paystackSecretKey || '')
            .update(rawBody)
            .digest('hex');

        if (hash !== signature) {
            throw new BadRequestException('Invalid webhook signature');
        }

        const event = JSON.parse(rawBody.toString());

        if (event.event === 'charge.success') {
            const { reference, metadata } = event.data;

            // Find payment by reference
            const payment = await this.prisma.payment.findUnique({
                where: { reference },
            });

            if (payment) {
                // Update payment status
                await this.prisma.payment.update({
                    where: { id: payment.id },
                    data: {
                        status: PaymentStatus.PAID,
                        paidAt: new Date(),
                        providerResponse: event.data,
                    },
                });

                // Send staff notification with Accept/Reject buttons
                // This also updates order status to PAID
                try {
                    await this.ordersService.sendStaffOrderNotification(payment.orderId);
                } catch (err: any) {
                    console.error('Failed to send staff notification:', err.message);
                    // Fallback: just update the order status directly
                    await this.prisma.order.update({
                        where: { id: payment.orderId },
                        data: { status: OrderStatus.PAID },
                    });
                }
            }
        }

        if (event.event === 'charge.failed') {
            const { reference } = event.data;

            const payment = await this.prisma.payment.findUnique({
                where: { reference },
            });

            if (payment) {
                await this.prisma.payment.update({
                    where: { id: payment.id },
                    data: {
                        status: PaymentStatus.FAILED,
                        failedAt: new Date(),
                        providerResponse: event.data,
                    },
                });
            }
        }

        return { received: true };
    }

    /**
     * Regenerate expired payment link
     */
    async regeneratePayment(orderId: string) {
        const payment = await this.prisma.payment.findUnique({
            where: { orderId },
        });

        if (payment?.status === PaymentStatus.PAID) {
            throw new BadRequestException('Order already paid');
        }

        return this.initiatePayment(orderId);
    }
}
