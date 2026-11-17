import { Transform } from 'class-transformer';
import { IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class PublicCatalogParams {
  @Matches(/^[A-Z][A-Z0-9_]{1,63}$/)
  productCode!: string;

  @IsUUID()
  organizationId!: string;

  @IsUUID()
  establishmentId!: string;
}

export class PublicCatalogOfferParams extends PublicCatalogParams {
  @IsUUID()
  offerId!: string;
}

export class PublicCatalogListQuery {
  @IsOptional()
  @IsString()
  @MaxLength(48)
  channelCode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1024)
  cursor?: string;

  @IsOptional()
  @Transform(({ value }: { value: unknown }) => value === undefined ? value : Number(value))
  @IsInt()
  @Min(1)
  @Max(50)
  limit = 20;
}

export class PublishCatalogOfferParams {
  @IsUUID()
  organizationId!: string;

  @IsUUID()
  offerId!: string;

  @IsUUID()
  establishmentId!: string;
}

export class PublishCatalogOfferDto {
  @IsInt()
  @Min(1)
  @Max(2_147_483_647)
  expectedOfferVersion!: number;
}
