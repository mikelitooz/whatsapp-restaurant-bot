import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../lib/prisma.service';
import { GoogleSheetsService } from './google-sheets.service';

@Injectable()
export class RestaurantService {
    constructor(
        private readonly prisma: PrismaService,
        private readonly googleSheets: GoogleSheetsService,
    ) { }

    /**
     * Get restaurant info for AI context
     */
    async getRestaurant() {
        const restaurant = await this.prisma.restaurant.findFirst({
            select: {
                id: true,
                name: true,
                description: true,
                phone: true,
                email: true,
                address: true,
                operatingHours: true,
                deliveryAreas: true,
                deliveryFee: true,
                minimumOrder: true,
                requiresPrepayment: true,
                acceptsCash: true,
                acceptsCard: true,
                acceptsTransfer: true,
            },
        });

        if (!restaurant) {
            throw new NotFoundException('Restaurant not found');
        }

        return restaurant;
    }

    /**
     * Get full menu with categories for AI context (from Google Sheets)
     */
    async getMenu() {
        // Fetch from Google Sheets instead of Prisma
        const items = await this.googleSheets.getMenuItems(true);

        // Group by category for easier AI consumption
        const menuByCategory = items.reduce(
            (acc, item) => {
                if (!acc[item.category]) {
                    acc[item.category] = [];
                }
                acc[item.category].push(item);
                return acc;
            },
            {} as Record<string, typeof items>,
        );

        return {
            items,
            byCategory: menuByCategory,
            categories: Object.keys(menuByCategory),
        };
    }

    /**
     * Get menu by category (from Google Sheets)
     */
    async getMenuByCategory(category: string) {
        const items = await this.googleSheets.getMenuItems(true);
        return items.filter(item =>
            item.category.toLowerCase() === category.toLowerCase()
        );
    }

    /**
     * Find menu item by name (fuzzy matching for AI) - from Google Sheets
     */
    async findMenuItem(name: string) {
        const items = await this.googleSheets.getMenuItems(true);
        const searchName = name.toLowerCase();

        return items.find(item =>
            item.name.toLowerCase() === searchName ||
            item.name.toLowerCase().includes(searchName) ||
            searchName.includes(item.name.toLowerCase())
        );
    }

    /**
     * Get upsell items (drinks and desserts) - from Google Sheets
     */
    async getUpsellItems() {
        const items = await this.googleSheets.getMenuItems(true);
        return items.filter(item =>
            item.category.toLowerCase() === 'drinks' ||
            item.category.toLowerCase() === 'desserts' ||
            item.category.toLowerCase() === 'sides'
        );
    }
}
