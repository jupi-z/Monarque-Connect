import { IsString, IsUUID, MaxLength, MinLength } from 'class-validator';

export class CreateOwnerTransferDto {
  @IsUUID('4')
  targetMembershipId!: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class OwnerTransferIdParam {
  @IsUUID('4')
  organizationId!: string;

  @IsUUID('4')
  transferId!: string;
}
