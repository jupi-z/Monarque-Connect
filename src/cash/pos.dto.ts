import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { CashSessionStatus } from '@prisma/client';

const nonNegativeMoney = /^(0|[1-9][0-9]{0,14})(?:\.[0-9]{1,4})?$/;
const productCodePattern = /^[A-Z][A-Z0-9_]{1,63}$/;

export class PosTerminalListQuery {
  @IsUUID()
  establishmentId!: string;

  @IsString()
  @Matches(productCodePattern)
  productCode!: string;
}

export class PosCashAccountListQuery extends PosTerminalListQuery {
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

export class CreatePosTerminalDto {
  @IsString()
  @Matches(productCodePattern)
  productCode!: string;

  @IsUUID()
  establishmentId!: string;

  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{1,63}$/)
  code!: string;

  @IsString()
  @MaxLength(160)
  name!: string;
}

/** Explicit empty JSON body for terminal lifecycle commands. */
export class PosTerminalStatusCommandDto {}

export class PosSessionListQuery extends PosTerminalListQuery {
  @IsOptional()
  @IsEnum(['OPEN', 'CLOSED'])
  status?: CashSessionStatus;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class OpenPosCashSessionDto {
  @IsString()
  @Matches(productCodePattern)
  productCode!: string;

  @IsUUID()
  establishmentId!: string;

  @IsUUID()
  terminalId!: string;

  @IsUUID()
  cashAccountId!: string;

  @IsString()
  @Matches(nonNegativeMoney)
  openingCount!: string;
}

export class ClosePosCashSessionDto {
  @IsString()
  @Matches(nonNegativeMoney)
  countedAmount!: string;

  @IsOptional()
  @IsEnum(['BALANCED', 'CASH_VARIANCE', 'OPERATOR_HANDOFF', 'OTHER'])
  reasonCode?: 'BALANCED' | 'CASH_VARIANCE' | 'OPERATOR_HANDOFF' | 'OTHER';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
