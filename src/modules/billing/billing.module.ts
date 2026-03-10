import { Module, forwardRef } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { JwtModule } from '@nestjs/jwt';
import { BillingController } from './billing.controller';
import { WebhookController } from './webhook.controller';
import { BillingService } from './billing.service';
import { PaystackService } from './paystack.service';
import { BillingCronService } from './billing-cron.service';
import { OrdersModule } from '../orders/orders.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { RestaurantModule } from '../restaurant/restaurant.module';

@Module({
    imports: [
        ScheduleModule.forRoot(),
        JwtModule.register({
            secret: process.env.ADMIN_API_KEY || 'supersecretkey2026',
            signOptions: { expiresIn: '1d' },
        }),
        forwardRef(() => OrdersModule),
        forwardRef(() => WhatsappModule),
        RestaurantModule
    ],
    controllers: [BillingController, WebhookController],
    providers: [BillingService, PaystackService, BillingCronService],
    exports: [BillingService, PaystackService],
})
export class BillingModule { }
