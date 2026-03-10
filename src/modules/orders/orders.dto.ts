import { IsString, IsOptional, IsEnum } from 'class-validator';
import { OrderType, OrderStatus } from '@prisma/client';

export class CreateOrderDto {
    @IsString()
    phoneNumber: string;

    @IsOptional()
    @IsEnum(OrderType)
    orderType?: OrderType;

    @IsOptional()
    @IsString()
    deliveryAddress?: string;

    @IsOptional()
    @IsString()
    customerName?: string;

    @IsOptional()
    @IsString()
    notes?: string;
}

export class UpdateOrderStatusDto {
    @IsEnum(OrderStatus)
    status: OrderStatus;
}
