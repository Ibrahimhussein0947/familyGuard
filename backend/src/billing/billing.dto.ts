import { IsBoolean, IsIn, IsInt, IsNumber, IsString, Length, Matches, Max, Min } from 'class-validator';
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
}
