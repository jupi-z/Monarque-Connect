import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsOptional, IsString, IsUUID, Matches, ValidateNested } from 'class-validator';
import { PRODUCT_CODES } from '../products/product-code.js';

const moneyPattern = /^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?$/;

export class ConfirmPosSaleLineDto {
  @IsUUID()
  pricingQuoteId!: string;

  @IsOptional()
  @IsUUID()
  warehouseId?: string;
}

export class ConfirmPosSaleTenderDto {
  @IsUUID()
  cashAccountId!: string;

  @IsString()
  @Matches(moneyPattern)
  amountTendered!: string;
}

export class ConfirmPosSaleDto {
  @IsIn(PRODUCT_CODES)
  productCode!: string;

  @IsUUID()
  establishmentId!: string;

  @IsUUID()
  terminalId!: string;

  @IsUUID()
  cashSessionId!: string;

  @IsOptional()
  @IsUUID()
  partyId?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => ConfirmPosSaleLineDto)
  lines!: ConfirmPosSaleLineDto[];

  @ValidateNested()
  @Type(() => ConfirmPosSaleTenderDto)
  tender!: ConfirmPosSaleTenderDto;
}
