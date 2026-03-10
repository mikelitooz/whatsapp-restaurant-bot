import { Controller, Get, Post, Query, Body, Res } from '@nestjs/common';
import { Response } from 'express';
import { WhatsappService } from './whatsapp.service';
import { ChatbotService } from './chatbot.service';

@Controller('webhook/whatsapp')
export class WhatsappController {
    constructor(
        private readonly whatsappService: WhatsappService,
        private readonly chatbotService: ChatbotService,
    ) { }

    /**
     * GET /webhook/whatsapp
     * Meta webhook verification
     */
    @Get()
    verifyWebhook(
        @Query('hub.mode') mode: string,
        @Query('hub.verify_token') token: string,
        @Query('hub.challenge') challenge: string,
        @Res() res: Response,
    ) {
        const verifyToken = process.env.WHATSAPP_VERIFY_TOKEN || 'restaurant_bot_verify';

        if (mode === 'subscribe' && token === verifyToken) {
            console.log('✅ Webhook verified');
            return res.status(200).send(challenge);
        }

        console.log('❌ Webhook verification failed');
        return res.status(403).send('Verification failed');
    }

    /**
     * POST /webhook/whatsapp
     * Receive incoming WhatsApp messages
     * This endpoint is called by n8n or directly by Meta
     */
    @Post()
    async receiveMessage(@Body() body: any) {
        // Extract message data from Meta webhook payload
        const entry = body.entry?.[0];
        const changes = entry?.changes?.[0];
        const value = changes?.value;

        if (!value?.messages?.[0]) {
            return { status: 'no_message' };
        }

        const message = value.messages[0];
        const contact = value.contacts?.[0];

        let text = '';
        let buttonId = '';
        let location = null;

        if (message.type === 'text') {
            text = message.text?.body || '';
        } else if (message.type === 'interactive') {
            const reply = message.interactive?.button_reply || message.interactive?.list_reply || {};
            text = reply.title || '';
            buttonId = reply.id || '';
        } else if (message.type === 'button') {
            text = message.button?.text || '';
        } else if (message.type === 'location') {
            location = {
                latitude: message.location?.latitude,
                longitude: message.location?.longitude,
                address: message.location?.address || '',
                name: message.location?.name || '',
            };
        }

        const messageData = {
            from: message.from, // Phone number
            name: contact?.profile?.name || 'Customer',
            type: message.type, // text, interactive, location
            text,
            buttonId,
            location,
            timestamp: message.timestamp,
            message_id: message.id,
        };

        // Forward to the internal nestjs chatbot service asynchronously
        this.chatbotService.handleIncomingMessage(messageData).catch((err) => {
            console.error('Chatbot error:', err.message);
        });

        return {
            status: 'received',
            message_id: messageData.message_id,
            from: messageData.from,
        };
    }
}
