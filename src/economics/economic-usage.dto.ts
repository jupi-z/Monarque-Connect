import { IsDateString, Matches } from 'class-validator';

export class EconomicUsageQuery {
  @IsDateString({ strict: true })
  @Matches(/Z$/)
  from!: string;

  @IsDateString({ strict: true })
  @Matches(/Z$/)
  to!: string;
}
