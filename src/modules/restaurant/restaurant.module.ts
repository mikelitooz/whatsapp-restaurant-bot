import { Module } from '@nestjs/common';
import { RestaurantController } from './restaurant.controller';
import { RestaurantService } from './restaurant.service';
import { GoogleSheetsService } from './google-sheets.service';

@Module({
    controllers: [RestaurantController],
    providers: [RestaurantService, GoogleSheetsService],
    exports: [RestaurantService, GoogleSheetsService],
})
export class RestaurantModule { }
