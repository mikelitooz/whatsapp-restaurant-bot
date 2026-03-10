import { Module, forwardRef } from '@nestjs/common';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { GlovoService } from './glovo.service';
import { OrdersCronService } from './orders-cron.service';
import { InvoiceService } from './invoice.service';
import { SessionModule } from '../session/session.module';
import { RestaurantModule } from '../restaurant/restaurant.module';
import { WhatsappModule } from '../whatsapp/whatsapp.module';
import { BillingModule } from '../billing/billing.module';

@Module({
    imports: [
        SessionModule,
        RestaurantModule,
        forwardRef(() => WhatsappModule),
        forwardRef(() => BillingModule)
    ],
    controllers: [OrdersController],
    providers: [OrdersService, GlovoService, OrdersCronService, InvoiceService],
    exports: [OrdersService],
})
export class OrdersModule { }
