import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested, IsBase64 } from 'class-validator';

const PKG = /^[A-Za-z][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)+$/;

export class UsageEntryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string; // device-local date
  @Matches(PKG) packageName: string;
  @IsInt() @Min(0) @Max(86_400_000) foregroundMs: number;
  @IsInt() @Min(0) @Max(100_000) launchCount: number;
}
export class UsageBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => UsageEntryDto) entries: UsageEntryDto[];
}

export class DataEntryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @Matches(PKG) packageName: string;
  @IsInt() @Min(0) @Max(1_000_000_000_000) bytes: number;
}
export class DataBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => DataEntryDto) entries: DataEntryDto[];
}

export class AppEntryDto {
  @Matches(PKG) packageName: string;
  @IsString() @Length(1, 120) label: string;
  @IsOptional() @IsString() @MaxLength(40) categoryKey?: string;
  @IsOptional() @IsBoolean() isSystem?: boolean;
  @IsOptional() @IsBoolean() held?: boolean;
  @IsOptional() @Matches(/^[0-9a-f]{64}$/) iconHash?: string;
}
export class AppIconDto {
  /** A small PNG, base64. */
  @IsBase64() @MaxLength(28_000) png: string;
}
export class AppIconsDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => AppIconDto) icons: AppIconDto[];
}
export class AppsBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => AppEntryDto) apps: AppEntryDto[];
}

export class TimeRequestDto {
  @IsInt() @Min(1) @Max(240) requestedMinutes: number;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
  /** Who should decide: a guardian (default) or staff, for a child who cannot reach a parent. */
  @IsOptional() @IsIn(['PARENT', 'SUPPORT']) audience?: 'PARENT' | 'SUPPORT';
}

export class TimeDecisionDto {
  @IsBoolean() approve: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(240) grantedMinutes?: number;
}
