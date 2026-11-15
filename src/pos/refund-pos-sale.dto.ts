import { ArrayMaxSize, ArrayUnique, IsArray, IsString, IsUUID, Length, MaxLength } from 'class-validator';

export class RefundPosSaleDto {
  @IsUUID()
  cashSessionId!: string;

  @IsString()
  @Length(3, 500)
  reason!: string;

  /** Stocked lines omitted here are explicitly recorded as returned but not restocked. */
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  restockSaleLineIds!: string[];
}
