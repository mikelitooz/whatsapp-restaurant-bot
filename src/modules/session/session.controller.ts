import { Controller, Get, Put, Delete, Param, Body, Post } from '@nestjs/common';
import { SessionService } from './session.service';
import { UpdateSessionDto, CartActionDto } from './session.dto';

@Controller('sessions')
export class SessionController {
    constructor(private readonly sessionService: SessionService) { }

    /**
     * GET /sessions/:phone
     * Get or create session by phone number
     */
    @Get(':phone')
    async getSession(@Param('phone') phone: string) {
        return this.sessionService.getOrCreateSession(phone);
    }

    /**
     * PUT /sessions/:phone
     * Update session data (order type, address, etc.)
     */
    @Put(':phone')
    async updateSession(
        @Param('phone') phone: string,
        @Body() updateDto: UpdateSessionDto,
    ) {
        return this.sessionService.updateSession(phone, updateDto);
    }

    /**
     * POST /sessions/:phone/cart
     * Perform cart action (add, update, remove, clear)
     */
    @Post(':phone/cart')
    async cartAction(
        @Param('phone') phone: string,
        @Body() cartAction: CartActionDto,
    ) {
        return this.sessionService.handleCartAction(phone, cartAction);
    }

    /**
     * GET /sessions/:phone/cart
     * Get current cart with totals
     */
    @Get(':phone/cart')
    async getCart(@Param('phone') phone: string) {
        return this.sessionService.getCartWithTotals(phone);
    }

    /**
     * DELETE /sessions/:phone/cart
     * Clear the cart
     */
    @Delete(':phone/cart')
    async clearCart(@Param('phone') phone: string) {
        return this.sessionService.clearCart(phone);
    }

    /**
     * POST /sessions/:phone/conversation
     * Add a message to conversation history
     */
    @Post(':phone/conversation')
    async addConversationMessage(
        @Param('phone') phone: string,
        @Body() body: { role: 'user' | 'assistant'; content: string },
    ) {
        await this.sessionService.addConversationMessage(phone, body.role, body.content);
        return { success: true };
    }

    /**
     * DELETE /sessions/:phone/conversation
     * Clear conversation history
     */
    @Delete(':phone/conversation')
    async clearConversation(@Param('phone') phone: string) {
        await this.sessionService.clearConversationHistory(phone);
        return { success: true, message: 'Conversation history cleared' };
    }

    /**
     * POST /sessions/:phone/process-response
     * Process AI response: save message + update cart + update session in one call
     */
    @Post(':phone/process-response')
    async processAIResponse(
        @Param('phone') phone: string,
        @Body() body: {
            message: string;
            cart_actions?: Array<{ item_name: string; quantity: number }>;
            order_type?: string;
        },
    ) {
        console.log('📥 [process-response] phone:', phone);
        console.log('📥 [process-response] body:', JSON.stringify(body, null, 2));
        console.log('📥 [process-response] cart_actions:', body.cart_actions);
        console.log('📥 [process-response] order_type:', body.order_type);
        const result = await this.sessionService.processAIResponse(
            phone,
            body.message,
            body.cart_actions,
            body.order_type,
        );
        console.log('✅ [process-response] done');
        return result;
    }
}
