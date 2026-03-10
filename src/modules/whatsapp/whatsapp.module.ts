import { Module, forwardRef } from '@nestjs/common';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';
import { ChatbotService } from './chatbot.service';
import { OrdersModule } from '../orders/orders.module';
import { BillingModule } from '../billing/billing.module';
import { PrismaService } from '../../lib/prisma.service';

@Module({
    imports: [
        forwardRef(() => OrdersModule),
        forwardRef(() => BillingModule),
    ],
    controllers: [WhatsappController],
    providers: [WhatsappService, ChatbotService, PrismaService],
    exports: [WhatsappService, ChatbotService],
})
export class WhatsappModule { }

