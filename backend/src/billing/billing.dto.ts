import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min } from 'class-validator';
import { ReasonDto } from '../admin/admin.dto';

export const METHODS = ['CASH', 'BANK', 'MOBILE_MONEY', 'CARD', 'OTHER'] as const;

export class PaymentDto {
  @IsString() @Length(1, 30) planCode: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0.01) @Max(1_000_000) amount: number;
  @IsInt() @Min(1) @Max(36) months: number;
  @IsIn(METHODS) method: (typeof METHODS)[number];
  /** Receipt or transaction number. */
  @IsString() @Length(2, 120) reference: string;
}

export class PlanEditDto extends ReasonDto {
  @Matches(/^[A-Z][A-Z0-9_]{1,29}$/) code: string;
  @IsString() @Length(2, 60) name: string;
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(1_000_000) price: number;
  @Matches(/^[A-Z]{3}$/) currency: string;
  @IsInt() @Min(1) @Max(1000) maxChildren: number;
  @IsBoolean() active: boolean;
  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100_000) inviteReward?: number;
}

export class RewardPaidDto {
  @IsString() @Length(3, 60) reference: string;
}

export const KINDS = ['TELEBIRR', 'CBE', 'BANK', 'OTHER'] as const;

export class PaymentMethodDto {
  @IsOptional() @IsUUID() id?: string;
  @IsIn(KINDS) kind: (typeof KINDS)[number];
  @IsString() @Length(2, 60) name: string;
  @IsString() @Length(2, 80) accountName: string;
  @Matches(/^[0-9A-Za-z+ -]{4,40}$/, { message: 'Enter the account or phone number' }) accountNumber: string;
  @IsOptional() @IsString() @MaxLength(300) instructions?: string;
  @IsBoolean() active: boolean;
}

/** Sent as a form with the receipt file, so numbers arrive as text. */
export class ClaimDto {
  @IsString() @Length(1, 30) planCode: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(12) months: number;
  @IsUUID() methodId: string;
  @Matches(/^[0-9A-Za-z -]{6,40}$/, { message: 'Enter the transaction number from your receipt' }) transactionNo: string;
}
