import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const productCodePattern = /^[A-Z][A-Z0-9_]{1,63}$/;

export class PosSaleListQuery {
  @IsString()
  @Matches(productCodePattern)
  productCode!: string;

  @IsOptional()
  @IsUUID()
  establishmentId?: string;

  @IsOptional()
  @IsEnum(['ELIGIBLE', 'REFUNDED'])
  refundStatus?: 'ELIGIBLE' | 'REFUNDED';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  @Matches(/^[A-Za-z0-9._\-/ ]+$/)
  q?: string;

  @IsOptional()
  @IsString()
  cursor?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
