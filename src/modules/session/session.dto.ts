import { IsString, IsOptional, IsEnum, IsBoolean, IsArray, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { OrderType } from '@prisma/client';

export class CartItemDto {
    @IsString()
    itemId: string;

    @IsOptional()
    @IsString()
    name?: string;

    @IsOptional()
    quantity?: number;

    @IsOptional()
    @IsString()
    notes?: string;
}

export class UpdateSessionDto {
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

    @IsOptional()
    @IsBoolean()
    upsellOffered?: boolean;
}

export class CartActionDto {
    @IsString()
    action: 'add' | 'update' | 'remove' | 'clear';

    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => CartItemDto)
    items?: CartItemDto[];
}
