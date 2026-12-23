import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { LimitScope, ScheduleType, WebsiteRuleMode } from '@prisma/client';

const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;
const DOMAIN = /^(?=.{3,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/;

export class LimitDto {
  @IsEnum(LimitScope) scope: LimitScope;
  @IsOptional() @IsString() @MaxLength(40) categoryKey?: string;
  @IsOptional() @Matches(PKG) packageName?: string;
  @IsInt() @Min(0) @Max(1440) weekdayMinutes: number;
  @IsInt() @Min(0) @Max(1440) weekendMinutes: number;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
export class SetLimitsDto {
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => LimitDto) limits: LimitDto[];
}

export class ScheduleDto {
  @IsEnum(ScheduleType) type: ScheduleType;
  @IsOptional() @IsString() @MaxLength(60) name?: string;
  @IsInt() @Min(1) @Max(127) daysMask: number;
  @IsInt() @Min(0) @Max(1439) startMinute: number;
  @IsInt() @Min(0) @Max(1439) endMinute: number;
  @IsString() @Length(1, 64) timezone: string;
  @IsOptional() @IsBoolean() enabled?: boolean;
}
export class SetSchedulesDto {
  @IsArray() @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => ScheduleDto) schedules: ScheduleDto[];
}

export class WebsiteRuleDto {
  @IsEnum(WebsiteRuleMode) mode: WebsiteRuleMode;
  /** Bare domain only, e.g. "example.com". Filtering is domain-level (see documented limits). */
  @Matches(DOMAIN, { message: 'domain must be a bare lowercase domain like example.com' }) domain: string;
}
export class SetRemovalPinDto {
  /** 6 to 8 digits. Hashed at once; never stored or logged. */
  @Matches(/^\d{6,8}$/, { message: 'The removal password must be 6 to 8 digits.' }) pin: string;
}

export class SetWebsitesDto {
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WebsiteRuleDto) rules: WebsiteRuleDto[];
}

export class SetLocationSharingDto {
  @IsBoolean() enabled: boolean;
}

export class UnlockDto {
  @IsIn([15, 30, 60]) minutes: number;
}

export class AppActionDto {
  @Matches(PKG) packageName: string;
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}
