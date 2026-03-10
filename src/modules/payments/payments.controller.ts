import { Controller, Post, Get, Param, Body, Headers, RawBodyRequest, Req } from '@nestjs/common';
import { Request } from 'express';
import { PaymentsService } from './payments.service';

@Controller('payments')
export class PaymentsController {
    constructor(private readonly paymentsService: PaymentsService) { }

    /**
     * POST /payments/initiate
     * Initialize payment for an order
     */
    @Post('initiate')
    async initiatePayment(@Body() body: { orderId: string }) {
        return this.paymentsService.initiatePayment(body.orderId);
    }

    /**
     * GET /payments/:orderId/status
     * Get payment status for an order
     */
    @Get(':orderId/status')
    async getPaymentStatus(@Param('orderId') orderId: string) {
        return this.paymentsService.getPaymentStatus(orderId);
    }

    /**
     * POST /payments/webhook
     * Handle Paystack webhook
     */
    @Post('webhook')
    async handleWebhook(
        @Headers('x-paystack-signature') signature: string,
        @Req() req: RawBodyRequest<Request>,
    ) {
        return this.paymentsService.handleWebhook(signature, req.rawBody);
    }
}
