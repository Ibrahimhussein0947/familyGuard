import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsEnum, IsInt, IsLatitude, IsLongitude, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { ZoneKind } from '@prisma/client';

const DOMAIN = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const E164 = /^\+[1-9]\d{6,14}$/;

export class CreateZoneDto {
  @IsString() @Length(1, 60) name: string;
  @IsOptional() @IsEnum(ZoneKind) kind?: ZoneKind;
  @IsLatitude() latitude: number;
  @IsLongitude() longitude: number;
  /** Metres. Under 50 m is smaller than a phone's usual GPS error, over 5 km is no longer "a place". */
  @IsInt() @Min(50) @Max(5000) radiusM: number;
}

export class SosDto {
  @IsOptional() @IsLatitude() latitude?: number;
  @IsOptional() @IsLongitude() longitude?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(200_000) accuracyM?: number;
  @IsOptional() @IsString() @MaxLength(200) message?: string;
}

class WebUsageEntryDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  /** Bare domain only: the phone must strip paths, queries and subpage titles before sending. */
  @Matches(DOMAIN, { message: 'domain must be a bare lowercase domain like example.com' }) domain: string;
  @Matches(/^[a-z_]{2,40}$/, { message: 'category must be a short lowercase key such as social or education' }) category: string;
  @IsInt() @Min(1) @Max(100_000) visits: number;
}
export class WebUsageBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => WebUsageEntryDto) entries: WebUsageEntryDto[];
}

export class TrustedContactDto {
  @IsString() @Length(1, 60) name: string;
  @Matches(E164, { message: 'phone must be in international format, for example +201001234567' }) phone: string;
}
export class SetTrustedContactsDto {
  /** On: the child's phone only calls and texts the numbers below (emergency numbers always work). */
  @IsBoolean() enabled: boolean;
  @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => TrustedContactDto) contacts: TrustedContactDto[];
}
