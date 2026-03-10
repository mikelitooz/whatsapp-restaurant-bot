import { Injectable, Logger } from '@nestjs/common';
import { google } from 'googleapis';

export interface SheetMenuItem {
    id: string; // We'll just use the item_name as ID or generate a slug
    name: string;
    category: string;
    price: number;
    description: string;
    imageUrl: string;
    stockAvailable: boolean;
    quantityAvailable: number;
}

export interface SheetOrder {
    order_id: string;
    timestamp: string;
    items: string;
    total: number;
    payment_status: string;
    delivery_address: string;
    customer_phone: string;
    restaurant_note: string;
    rider_note: string;
}

@Injectable()
export class GoogleSheetsService {
    private readonly logger = new Logger(GoogleSheetsService.name);
    private sheets: any;
    private readonly spreadsheetId: string;

    constructor() {
        this.spreadsheetId = process.env.GOOGLE_SHEETS_SPREADSHEET_ID || '';
        this.initGoogleSheets();
    }

    private initGoogleSheets() {
        try {
            if (!process.env.GOOGLE_SHEETS_CLIENT_EMAIL || !process.env.GOOGLE_SHEETS_PRIVATE_KEY) {
                this.logger.warn('Google Sheets API credentials missing. Integration disabled.');
                return;
            }

            const privateKey = process.env.GOOGLE_SHEETS_PRIVATE_KEY.includes('\\n')
                ? process.env.GOOGLE_SHEETS_PRIVATE_KEY.replace(/\\n/g, '\n')
                : process.env.GOOGLE_SHEETS_PRIVATE_KEY;

            const auth = new google.auth.GoogleAuth({
                credentials: {
                    client_email: process.env.GOOGLE_SHEETS_CLIENT_EMAIL,
                    private_key: privateKey,
                },
                scopes: ['https://www.googleapis.com/auth/spreadsheets'],
            });

            this.sheets = google.sheets({ version: 'v4', auth });
            this.logger.log('Google Sheets API initialized');
        } catch (error) {
            this.logger.error(`Failed to initialize Google Sheets API: ${error.message}`);
        }
    }

    /**
     * Get available menu items from 'menu_items' sheet
     */
    async getMenuItems(onlyAvailable = true): Promise<SheetMenuItem[]> {
        if (!this.sheets || !this.spreadsheetId) return [];

        try {
            const response = await this.sheets.spreadsheets.values.get({
                spreadsheetId: this.spreadsheetId,
                range: 'menu_items!A2:G1000', // Assuming row 1 is headers: item_name, category, price, description, image_url, stock_available, quantity_available
            });

            const rows = response.data.values || [];

            const items: SheetMenuItem[] = rows.map((row: any) => {
                const stockStr = (row[5] || '').toString().toLowerCase().trim();
                return {
                    id: (row[0] || '').toLowerCase().replace(/\\s+/g, '-'),
                    name: row[0] || '',
                    category: row[1] || 'Uncategorized',
                    price: parseFloat(row[2]) || 0,
                    description: row[3] || '',
                    imageUrl: row[4] || '',
                    stockAvailable: stockStr === 'true' || stockStr === 'yes' || stockStr === '1',
                    quantityAvailable: parseInt(row[6]) || 0,
                };
            });

            if (onlyAvailable) {
                return items.filter(item => item.stockAvailable && item.quantityAvailable > 0);
            }

            return items;
        } catch (error) {
            this.logger.error(`Error fetching menu from Sheets: ${error.message}`);
            return [];
        }
    }

    /**
     * Save order to 'orders' sheet
     */
    async saveOrder(order: SheetOrder): Promise<boolean> {
        if (!this.sheets || !this.spreadsheetId) return false;

        try {
            await this.sheets.spreadsheets.values.append({
                spreadsheetId: this.spreadsheetId,
                range: 'orders!A:I', // order_id, timestamp, items, total, payment_status, delivery_address, customer_phone, restaurant_note, rider_note
                valueInputOption: 'USER_ENTERED',
                requestBody: {
                    values: [
                        [
                            order.order_id,
                            order.timestamp,
                            order.items,
                            order.total,
                            order.payment_status,
                            order.delivery_address,
                            order.customer_phone,
                            order.restaurant_note || '',
                            order.rider_note || ''
                        ]
                    ]
                }
            });
            this.logger.log(`Order ${order.order_id} saved to Google Sheets`);
            return true;
        } catch (error) {
            this.logger.error(`Error saving order to Sheets: ${error.message}`);
            return false;
        }
    }

    /**
     * Update payment status for a specific order in the sheet
     */
    async updateOrderPaymentStatus(orderId: string, status: string): Promise<boolean> {
        if (!this.sheets || !this.spreadsheetId) return false;

        try {
            // First, find the row
            const response = await this.sheets.spreadsheets.values.get({
                spreadsheetId: this.spreadsheetId,
                range: 'orders!A:E', // We only need A through E to search and update E
            });

            const rows = response.data.values || [];
            const targetRowIndex = rows.findIndex((row: any) => row[0] === orderId);

            if (targetRowIndex === -1) {
                this.logger.warn(`Order ${orderId} not found in Sheets`);
                return false;
            }

            // Row index is 1-based in Sheets, but rows array is 0-based.
            const sheetRowNumber = targetRowIndex + 1;

            // Assuming column E (index 4) is payment_status
            await this.sheets.spreadsheets.values.update({
                spreadsheetId: this.spreadsheetId,
                range: `orders!E${sheetRowNumber}`,
                valueInputOption: 'USER_ENTERED',
                requestBody: {
                    values: [[status]]
                }
            });

            this.logger.log(`Order ${orderId} payment status updated to ${status} in Sheets`);
            return true;
        } catch (error) {
            this.logger.error(`Error updating order payment status in Sheets: ${error.message}`);
            return false;
        }
    }
}
