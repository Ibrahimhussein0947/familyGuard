import { Type } from 'class-transformer';
import { AppActionDto, SetLimitsDto, SetSchedulesDto, SetWebsitesDto } from '../restrictions/restrictions.dto';
import { SetWebProtectionDto } from '../web-protection/web-protection.dto';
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

/** Staff must say why they changed a family's settings; the parent sees it. */
export class HelpLimitsDto extends SetLimitsDto { @IsString() @Length(3, 300) why: string; }
export class HelpSchedulesDto extends SetSchedulesDto { @IsString() @Length(3, 300) why: string; }
export class HelpWebsitesDto extends SetWebsitesDto { @IsString() @Length(3, 300) why: string; }
export class HelpWebProtectionDto extends SetWebProtectionDto { @IsString() @Length(3, 300) why: string; }
export class HelpAppDto extends AppActionDto { @IsString() @Length(3, 300) why: string; }

export class BreakDecisionDto {
  @IsBoolean() approve: boolean;
  /** How long the break lasts, when approved. Staff can give at most 2 hours at a time. */
  @IsOptional() @IsInt() @Min(5) @Max(120) minutes?: number;
  /** Why staff decided this; kept in the audit log. */
  @IsString() @Length(3, 300) reason: string;
}

export class ReleaseDto {
  /** The parent's email address the request came from. */
  @IsEmail() @MaxLength(254) requesterEmail: string;
  /** How the admin checked it is really them. */
  @IsString() @Length(10, 300) checked: string;
}
