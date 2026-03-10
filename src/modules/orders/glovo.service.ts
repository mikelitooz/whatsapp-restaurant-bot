import { Injectable, Logger } from '@nestjs/common';
import axios from 'axios';
import * as jwt from 'jsonwebtoken';
import { v4 as uuidv4 } from 'uuid';

export interface GlovoOrderPayload {
    order_id: string;
    pickup_location: string;
    pickup_latitude?: number;
    pickup_longitude?: number;
    delivery_address: string;
    delivery_latitude?: number;
    delivery_longitude?: number;
    customer_phone: string;
    customer_name: string;
    rider_note?: string;
    restaurant_note?: string;
    items_description: string;
    amount?: number;
    credentials?: {
        clientId: string;
        keyId: string;
        privateKey: string;
        scope: string;
    };
}

interface DeliveryHeroTokenResponse {
    access_token: string;
    expires_in: number;
    token_type: string;
}

export interface GlovoDeliveryResult {
    success: boolean;
    trackingLink: string | null;
    glovoOrderId: string | null;
    estimatedPickupTime: string | null;
    estimatedDeliveryTime: string | null;
    error?: string;
}

@Injectable()
export class GlovoService {
    private readonly logger = new Logger(GlovoService.name);

    // PandaGo sandbox API — country code /sg/ as assigned by Delivery Hero support
    private readonly apiUrl = process.env.GLOVO_API_URL || 'https://pandago-api-sandbox.deliveryhero.io/sg/api/v1/orders';
    private readonly stsUrl = process.env.GLOVO_STS_URL || 'https://sts-st.deliveryhero.io/oauth2/token';

    // Token Caching per Client ID
    private tokenCache = new Map<string, { token: string; expiry: number }>();

    /**
     * Generate RS256 signed JWT for Client Assertion
     * Per Delivery Hero docs: aud must be "https://sts.deliveryhero.io" for both sandbox and production
     */
    private generateClientAssertion(clientId: string, keyId: string, privateKey: string): string {
        if (!clientId || !keyId || !privateKey) {
            throw new Error('Missing Glovo Delivery Hero credentials (GLOVO_CLIENT_ID, GLOVO_KEY_ID, GLOVO_PRIVATE_KEY)');
        }

        const payload = {
            iss: clientId,
            sub: clientId,
            jti: uuidv4(),
            exp: Math.floor(Date.now() / 1000) + (60 * 60), // Expires in 1 hour
            aud: 'https://sts.deliveryhero.io' // Required by Delivery Hero for both sandbox + production
        };

        return jwt.sign(payload, privateKey.replace(/\\n/g, '\n'), {
            algorithm: 'RS256',
            header: {
                alg: 'RS256',
                typ: 'JWT',
                kid: keyId
            }
        });
    }

    /**
     * Fetch OAuth2 Access Token from Delivery Hero STS
     */
    private async getAccessToken(credentials: NonNullable<GlovoOrderPayload['credentials']>): Promise<string> {
        const cacheEntry = this.tokenCache.get(credentials.clientId);
        // Return cached token if valid (tokens expire every 15 minutes per Delivery Hero docs)
        if (cacheEntry && Date.now() < cacheEntry.expiry) {
            this.logger.log('Using cached PandaGo token');
            return cacheEntry.token;
        }

        this.logger.log('Generating new PandaGo OAuth token...');
        const assertion = this.generateClientAssertion(credentials.clientId, credentials.keyId, credentials.privateKey);

        const params = new URLSearchParams({
            grant_type: 'client_credentials',
            client_id: credentials.clientId,
            client_assertion_type: 'urn:ietf:params:oauth:client-assertion-type:jwt-bearer',
            client_assertion: assertion,
            scope: credentials.scope
        });

        try {
            const response = await axios.post<DeliveryHeroTokenResponse>(this.stsUrl, params.toString(), {
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
            });

            const newToken = response.data.access_token;
            // Tokens expire every 15 min per Delivery Hero docs; cache with 60s safety buffer
            const expiresInMs = (response.data.expires_in || 900) - 60;
            const expiry = Date.now() + (expiresInMs * 1000);

            this.tokenCache.set(credentials.clientId, { token: newToken, expiry });

            this.logger.log(`Acquired new PandaGo OAuth Token (expires in ${response.data.expires_in}s)`);
            return newToken;
        } catch (error: any) {
            this.logger.error(`Failed to get PandaGo token: ${error.response?.data?.error_description || error.response?.data?.error || error.message}`);
            throw new Error(`PandaGo auth failed: ${error.response?.data?.error_description || error.message}`);
        }
    }

    /**
     * Generate a fresh bearer token — exposed for external callers (e.g. n8n /token endpoint)
     */
    async generateToken(): Promise<{ token: string; expiresIn: number }> {
        const credentials = {
            clientId: process.env.GLOVO_CLIENT_ID || '',
            keyId: process.env.GLOVO_KEY_ID || '',
            privateKey: process.env.GLOVO_PRIVATE_KEY || '',
            scope: process.env.GLOVO_SCOPE || 'pandago.api.sg.*'
        };

        const token = await this.getAccessToken(credentials);
        return { token, expiresIn: 900 };
    }

    /**
     * Create a delivery order via PandaGo API
     */
    async createDelivery(payload: GlovoOrderPayload): Promise<GlovoDeliveryResult> {
        // Fallback to env variables if credentials are not passed per-restaurant
        const resolvedCredentials = payload.credentials || {
            clientId: process.env.GLOVO_CLIENT_ID || '',
            keyId: process.env.GLOVO_KEY_ID || '',
            privateKey: process.env.GLOVO_PRIVATE_KEY || '',
            scope: process.env.GLOVO_SCOPE || 'pandago.api.sg.*'
        };

        if (!resolvedCredentials.clientId || !resolvedCredentials.privateKey || !resolvedCredentials.keyId) {
            this.logger.warn(`PandaGo API credentials missing for order ${payload.order_id}. Running in mock mode.`);
            return {
                success: true,
                trackingLink: `https://pandago.deliveryhero.io/tracking/${payload.order_id}-mock`,
                glovoOrderId: `MOCK-${payload.order_id}`,
                estimatedPickupTime: null,
                estimatedDeliveryTime: null,
            };
        }

        try {
            const token = await this.getAccessToken(resolvedCredentials);

            // PandaGo ODR (On Demand Rider) API payload
            const requestData: any = {
                sender: {
                    name: process.env.RESTAURANT_NAME || 'Fast Food Restaurant',
                    phone_number: process.env.RESTAURANT_CONTACT_PHONE || '+2348000000000',
                    location: {
                        address: payload.pickup_location,
                        ...(payload.pickup_latitude && payload.pickup_longitude ? {
                            latitude: payload.pickup_latitude,
                            longitude: payload.pickup_longitude,
                        } : {}),
                    },
                    notes: payload.restaurant_note || `Order #${payload.order_id} - Ready for pickup`,
                },
                recipient: {
                    name: payload.customer_name || 'Customer',
                    phone_number: payload.customer_phone.startsWith('+')
                        ? payload.customer_phone
                        : `+${payload.customer_phone}`,
                    location: {
                        address: payload.delivery_address,
                        ...(payload.delivery_latitude && payload.delivery_longitude ? {
                            latitude: payload.delivery_latitude,
                            longitude: payload.delivery_longitude,
                        } : {}),
                    },
                    notes: payload.rider_note || 'Please call upon arrival',
                },
                description: payload.items_description,
                payment_method: 'PAID',
                ...(payload.amount ? { amount: payload.amount } : {}),
            };

            this.logger.log(`Creating PandaGo delivery for order ${payload.order_id}...`);
            this.logger.debug(`PandaGo payload: ${JSON.stringify(requestData)}`);

            const response = await axios.post(
                this.apiUrl,
                requestData,
                {
                    headers: {
                        'Authorization': `Bearer ${token}`,
                        'Content-Type': 'application/json',
                    },
                    timeout: 30000,
                }
            );

            const glovoOrderId = response.data.order_id || response.data.id || '';
            const trackingUrl = response.data.tracking_url || response.data.trackingUrl || null;

            this.logger.log(`PandaGo delivery created for order ${payload.order_id} — PandaGo ID: ${glovoOrderId}`);

            return {
                success: true,
                trackingLink: trackingUrl,
                glovoOrderId,
                estimatedPickupTime: response.data.estimated_pickup_time || null,
                estimatedDeliveryTime: response.data.estimated_delivery_time || null,
            };
        } catch (error: any) {
            const errorDetail = error.response?.data?.message || error.response?.data?.error || error.message;
            this.logger.error(`Failed to create PandaGo delivery: ${errorDetail}`);
            this.logger.error(`Response status: ${error.response?.status}, data: ${JSON.stringify(error.response?.data)}`);

            return {
                success: false,
                trackingLink: null,
                glovoOrderId: null,
                estimatedPickupTime: null,
                estimatedDeliveryTime: null,
                error: errorDetail,
            };
        }
    }

    /**
     * Get order status from PandaGo
     */
    async getOrderStatus(glovoOrderId: string): Promise<any> {
        const credentials = {
            clientId: process.env.GLOVO_CLIENT_ID || '',
            keyId: process.env.GLOVO_KEY_ID || '',
            privateKey: process.env.GLOVO_PRIVATE_KEY || '',
            scope: process.env.GLOVO_SCOPE || 'pandago.api.sg.*'
        };

        if (!credentials.clientId) {
            return { status: 'MOCK', message: 'PandaGo credentials not configured' };
        }

        try {
            const token = await this.getAccessToken(credentials);
            const baseUrl = this.apiUrl.replace(/\/orders$/, '');

            const response = await axios.get(`${baseUrl}/orders/${glovoOrderId}`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
            });

            return response.data;
        } catch (error: any) {
            this.logger.error(`Failed to get PandaGo order status: ${error.message}`);
            return { error: error.message };
        }
    }

    /**
     * Cancel a PandaGo order
     */
    async cancelOrder(glovoOrderId: string): Promise<boolean> {
        const credentials = {
            clientId: process.env.GLOVO_CLIENT_ID || '',
            keyId: process.env.GLOVO_KEY_ID || '',
            privateKey: process.env.GLOVO_PRIVATE_KEY || '',
            scope: process.env.GLOVO_SCOPE || 'pandago.api.sg.*'
        };

        if (!credentials.clientId) return false;

        try {
            const token = await this.getAccessToken(credentials);
            const baseUrl = this.apiUrl.replace(/\/orders$/, '');

            await axios.delete(`${baseUrl}/orders/${glovoOrderId}`, {
                headers: {
                    'Authorization': `Bearer ${token}`,
                    'Content-Type': 'application/json',
                },
            });

            this.logger.log(`PandaGo order ${glovoOrderId} cancelled`);
            return true;
        } catch (error: any) {
            this.logger.error(`Failed to cancel PandaGo order: ${error.message}`);
            return false;
        }
    }
}
