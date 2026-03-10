import { Injectable } from '@nestjs/common';
import axios from 'axios';

interface SendMessageOptions {
    to: string;
    message: string;
    previewUrl?: boolean;
}

@Injectable()
export class WhatsappService {
    private readonly phoneNumberId = process.env.WHATSAPP_PHONE_ID;
    private readonly accessToken = process.env.WHATSAPP_ACCESS_TOKEN;
    private readonly apiVersion = 'v18.0';
    private readonly baseUrl = `https://graph.facebook.com/${this.apiVersion}`;

    /**
     * Send text message via WhatsApp
     */
    async sendMessage(options: SendMessageOptions): Promise<any> {
        const { to, message, previewUrl = false } = options;

        try {
            const response = await axios.post(
                `${this.baseUrl}/${this.phoneNumberId}/messages`,
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to,
                    type: 'text',
                    text: {
                        preview_url: previewUrl,
                        body: message,
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.accessToken}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            return {
                success: true,
                message_id: response.data.messages?.[0]?.id,
            };
        } catch (error: any) {
            console.error('WhatsApp send error:', error.response?.data || error.message);
            return {
                success: false,
                error: error.response?.data?.error?.message || error.message,
            };
        }
    }

    /**
     * Send interactive button message
     */
    async sendButtons(
        to: string,
        bodyText: string,
        buttons: Array<{ id: string; title: string }>,
    ): Promise<any> {
        try {
            const response = await axios.post(
                `${this.baseUrl}/${this.phoneNumberId}/messages`,
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to,
                    type: 'interactive',
                    interactive: {
                        type: 'button',
                        body: { text: bodyText },
                        action: {
                            buttons: buttons.slice(0, 3).map((btn) => ({
                                type: 'reply',
                                reply: {
                                    id: btn.id,
                                    title: btn.title.substring(0, 20), // Max 20 chars
                                },
                            })),
                        },
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.accessToken}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            return {
                success: true,
                message_id: response.data.messages?.[0]?.id,
            };
        } catch (error: any) {
            console.error('WhatsApp button error:', error.response?.data || error.message);
            // Fallback to text message
            return this.sendMessage({ to, message: bodyText });
        }
    }

    /**
     * Send list message (for menu display)
     */
    async sendList(
        to: string,
        headerText: string,
        bodyText: string,
        buttonText: string,
        sections: Array<{
            title: string;
            rows: Array<{ id: string; title: string; description?: string }>;
        }>,
    ): Promise<any> {
        try {
            const response = await axios.post(
                `${this.baseUrl}/${this.phoneNumberId}/messages`,
                {
                    messaging_product: 'whatsapp',
                    recipient_type: 'individual',
                    to,
                    type: 'interactive',
                    interactive: {
                        type: 'list',
                        header: { type: 'text', text: headerText },
                        body: { text: bodyText },
                        action: {
                            button: buttonText,
                            sections: sections.map((section) => ({
                                title: section.title,
                                rows: section.rows.slice(0, 10).map((row) => ({
                                    id: row.id,
                                    title: row.title.substring(0, 24),
                                    description: row.description?.substring(0, 72),
                                })),
                            })),
                        },
                    },
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.accessToken}`,
                        'Content-Type': 'application/json',
                    },
                },
            );

            return {
                success: true,
                message_id: response.data.messages?.[0]?.id,
            };
        } catch (error: any) {
            console.error('WhatsApp list error:', error.response?.data || error.message);
            // Fallback to text message
            return this.sendMessage({ to, message: bodyText });
        }
    }

    /**
     * Mark message as read
     */
    async markAsRead(messageId: string): Promise<void> {
        try {
            await axios.post(
                `${this.baseUrl}/${this.phoneNumberId}/messages`,
                {
                    messaging_product: 'whatsapp',
                    status: 'read',
                    message_id: messageId,
                },
                {
                    headers: {
                        Authorization: `Bearer ${this.accessToken}`,
                        'Content-Type': 'application/json',
                    },
                },
            );
        } catch (error) {
            // Silent fail for read receipts
        }
    }
}
