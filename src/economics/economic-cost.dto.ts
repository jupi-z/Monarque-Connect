import { IsDateString, IsEnum, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { Type } from 'class-transformer';
import { EconomicCostCategory } from '@prisma/client';

export enum EconomicCostAllocationScopeDto {
  DIRECT_ORG_PRODUCT = 'DIRECT_ORG_PRODUCT',
  SHARED_UNALLOCATED = 'SHARED_UNALLOCATED',
  PLATFORM_OVERHEAD = 'PLATFORM_OVERHEAD',
}

export class RecordEconomicCostDto {
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_.-]{0,63}$/)
  providerCode!: string;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  sourceKeySha256!: string;

  @IsDateString({ strict: true })
  @Matches(/Z$/)
  periodStart!: string;

  @IsDateString({ strict: true })
  @Matches(/Z$/)
  periodEnd!: string;

  @IsString()
  @Matches(/^-?(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/)
  amount!: string;

  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsEnum(EconomicCostAllocationScopeDto)
  allocationScope!: EconomicCostAllocationScopeDto;

  @ValidateIf((_object, value) => value !== undefined)
  @IsEnum(EconomicCostCategory)
  costCategory?: EconomicCostCategory;

  @IsOptional()
  @IsUUID()
  organizationId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{0,63}$/)
  productCode?: string;

  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  evidenceSha256!: string;

  @IsString()
  @MaxLength(200)
  @Matches(/\S/)
  evidenceReference!: string;
}

export class ReviewEconomicCostDto {
  @IsIn(['VERIFIED', 'REJECTED'])
  decision!: 'VERIFIED' | 'REJECTED';

  @IsString()
  @MaxLength(500)
  @Matches(/\S/)
  reason!: string;
}

export class EconomicCostRecordsQuery {
  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/Z$/)
  from?: string;

  @IsOptional()
  @IsDateString({ strict: true })
  @Matches(/Z$/)
  to?: string;

  @IsOptional()
  @IsIn(['PENDING_REVIEW', 'VERIFIED', 'REJECTED'])
  status?: 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';

  @IsOptional()
  @IsUUID()
  after?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}

export class RecordEconomicCostAllocationDto {
  @IsString()
  @Matches(/^(?=.*[1-9])(?:0|[1-9]\d{0,13})(?:\.\d{1,6})?$/)
  amount!: string;

  @IsUUID()
  organizationId!: string;

  @IsString()
  @Matches(/^[A-Z0-9][A-Z0-9_-]{0,63}$/)
  productCode!: string;

  @IsString()
  @MaxLength(500)
  @Matches(/\S/)
  rationale!: string;
}

export class EconomicCostAllocationsQuery {
  @IsOptional()
  @IsUUID()
  sourceCostRecordId?: string;

  @IsOptional()
  @IsIn(['PENDING_REVIEW', 'VERIFIED', 'REJECTED'])
  status?: 'PENDING_REVIEW' | 'VERIFIED' | 'REJECTED';

  @IsOptional()
  @IsUUID()
  after?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
