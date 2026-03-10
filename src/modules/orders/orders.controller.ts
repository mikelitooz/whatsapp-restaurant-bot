import { Controller, Get, Post, Patch, Param, Body, Query, Res } from '@nestjs/common';
import { OrdersService } from './orders.service';
import { GlovoService } from './glovo.service';
import { InvoiceService } from './invoice.service';
import { CreateOrderDto, UpdateOrderStatusDto } from './orders.dto';
import { Response } from 'express';
import * as path from 'path';
import * as fs from 'fs';

@Controller('orders')
export class OrdersController {
    constructor(
        private readonly ordersService: OrdersService,
        private readonly glovo: GlovoService,
        private readonly invoiceService: InvoiceService
    ) { }

    /**
     * GET /orders/glovo/token
     * Returns a fresh PandaGo bearer token.
     * Called by n8n "Get Fresh Glovo Token" node — replaces the old Railway endpoint.
     */
    @Get('glovo/token')
    async getGlovoToken() {
        return this.glovo.generateToken();
    }

    /**
     * GET /orders
     * List all orders with filters (for dashboard)
     */
    @Get()
    async getAllOrders(
        @Query('status') status?: string,
        @Query('dateFrom') dateFrom?: string,
        @Query('dateTo') dateTo?: string,
        @Query('page') page?: string,
        @Query('limit') limit?: string,
    ) {
        return this.ordersService.getAllOrders({
            status,
            dateFrom,
            dateTo,
            page: page ? parseInt(page) : undefined,
            limit: limit ? parseInt(limit) : undefined,
        });
    }

    /**
     * GET /orders/stats
     * Get analytics data (for dashboard)
     */
    @Get('stats')
    async getAnalytics(
        @Query('dateFrom') dateFrom?: string,
        @Query('dateTo') dateTo?: string,
    ) {
        return this.ordersService.getAnalytics(dateFrom, dateTo);
    }

    /**
     * POST /orders
     * Create order from session cart
     */
    @Post()
    async createOrder(@Body() createDto: CreateOrderDto) {
        return this.ordersService.createOrderFromCart(createDto);
    }

    /**
     * POST /orders/place/:phone
     * Place order from session (used by n8n bot)
     */
    @Post('place/:phone')
    async placeOrder(@Param('phone') phone: string) {
        return this.ordersService.placeOrderFromSession(phone);
    }

    /**
     * GET /orders/download-invoice/:filename
     * Download a generated PDF invoice
     */
    @Get('download-invoice/:filename')
    downloadInvoice(@Param('filename') filename: string, @Res() res: Response) {
        const filePath = path.join(process.cwd(), 'invoices', filename);
        if (fs.existsSync(filePath)) {
            return res.sendFile(filePath);
        } else {
            return res.status(404).send('Invoice not found');
        }
    }

    /**
     * GET /orders/:id
     * Get order details
     */
    @Get(':id')
    async getOrder(@Param('id') id: string) {
        return this.ordersService.getOrder(id);
    }

    /**
     * GET /orders/phone/:phone
     * Get orders by phone number
     */
    @Get('phone/:phone')
    async getOrdersByPhone(@Param('phone') phone: string) {
        return this.ordersService.getOrdersByPhone(phone);
    }

    /**
     * PATCH /orders/:id/status
     * Update order status (triggers Telegram notification)
     */
    @Patch(':id/status')
    async updateOrderStatus(
        @Param('id') id: string,
        @Body() updateDto: UpdateOrderStatusDto,
    ) {
        return this.ordersService.updateOrderStatus(id, updateDto.status);
    }

    /**
     * POST /orders/:id/action
     * Handle staff accept/reject actions from interactive buttons
     */
    @Post(':id/action')
    async handleStaffAction(
        @Param('id') id: string,
        @Body() actionDto: { action: 'accept' | 'reject' }
    ) {
        if (actionDto.action === 'accept') {
            return this.ordersService.updateOrderStatus(id, 'READY');
        } else {
            return this.ordersService.updateOrderStatus(id, 'CANCELLED');
        }
    }

    /**
     * POST /orders/invoice
     * Generate PDF invoice from JSON data
     */
    @Post('invoice')
    async generateInvoice(@Body() invoiceData: any) {
        try {
            const result = await this.invoiceService.generateInvoice(invoiceData);
            return {
                success: true,
                invoiceId: result.invoiceId,
                downloadUrl: `${process.env.API_URL || 'http://localhost:3000'}/api/orders/download-invoice/${result.invoiceId}.pdf`
            };
        } catch (error) {
            return { success: false, error: 'Failed to generate invoice' };
        }
    }
}
