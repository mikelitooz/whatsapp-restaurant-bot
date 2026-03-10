import { Module, forwardRef } from '@nestjs/common';
import { PaymentsController } from './payments.controller';
import { PaymentsService } from './payments.service';
import { OrdersModule } from '../orders/orders.module';
import { PrismaService } from '../../lib/prisma.service';

@Module({
    imports: [forwardRef(() => OrdersModule)],
    controllers: [PaymentsController],
    providers: [PaymentsService, PrismaService],
    exports: [PaymentsService],
})
export class PaymentsModule { }

