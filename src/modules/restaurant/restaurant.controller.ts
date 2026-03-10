import { Controller, Get, Param } from '@nestjs/common';
import { RestaurantService } from './restaurant.service';

@Controller()
export class RestaurantController {
    constructor(private readonly restaurantService: RestaurantService) { }

    /**
     * GET /restaurant
     * Returns restaurant info (hours, fees, delivery areas)
     */
    @Get('restaurant')
    async getRestaurant() {
        return this.restaurantService.getRestaurant();
    }

    /**
     * GET /menu
     * Returns full menu with categories
     */
    @Get('menu')
    async getMenu() {
        return this.restaurantService.getMenu();
    }

    /**
     * GET /menu/:category
     * Returns menu items for a specific category
     */
    @Get('menu/:category')
    async getMenuByCategory(@Param('category') category: string) {
        return this.restaurantService.getMenuByCategory(category);
    }
}
