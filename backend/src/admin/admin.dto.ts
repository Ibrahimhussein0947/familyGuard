import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min } from 'class-validator';

export class AdminLoginDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MaxLength(128) password: string;
  /** The 6-digit code from the authenticator app; only needed when ADMIN_TWO_STEP=on. */
  @IsOptional() @Matches(/^\d{6}$/) code?: string;
  /** Stay signed in for 12 hours instead of 30 minutes. */
  @IsOptional() @IsBoolean() remember?: boolean;
}

export class PageQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @IsString() @MaxLength(254) search?: string;
}

export class ReasonDto {
  /** Why staff did this; kept in the audit log. */
  @IsString() @Length(3, 300) reason: string;
}

export class PlanDto extends ReasonDto {
  @IsString() @Length(1, 30) planCode: string;
}

export class ReportQueryDto {
  @IsIn(['day', 'weekly', 'monthly']) kind: 'day' | 'weekly' | 'monthly';
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}

export class DomainDto extends ReasonDto {
  @IsString() @Length(3, 253) domain: string;
  /** NONE marks the site as safe. */
  @IsIn(['ADULT', 'GAMBLING', 'HARMFUL', 'DANGEROUS', 'NONE']) category: 'ADULT' | 'GAMBLING' | 'HARMFUL' | 'DANGEROUS' | 'NONE';
}
