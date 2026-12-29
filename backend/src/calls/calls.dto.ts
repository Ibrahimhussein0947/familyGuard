import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { E164, MAX_BLOCKED, MAX_CONTACTS, SAVED_PHONE } from './calls-rules';

export class NumberDto {
  @IsString() @Length(1, 60) name: string;
  @Matches(E164, { message: 'phone must be in international format, for example +201001234567' }) phone: string;
}

export class SavedNumberDto {
  @IsString() @Length(1, 60) name: string;
  @Matches(SAVED_PHONE, { message: 'phone must be 7 to 15 digits, with an optional leading +' }) phone: string;
}

export class SetBlockedDto {
  @IsArray() @ArrayMaxSize(MAX_BLOCKED) @ValidateNested({ each: true }) @Type(() => SavedNumberDto) numbers: SavedNumberDto[];
}

export class ShareContactsDto {
  @IsBoolean() share: boolean;
  @IsOptional() @IsArray() @ArrayMaxSize(MAX_CONTACTS) @ValidateNested({ each: true }) @Type(() => SavedNumberDto) contacts?: SavedNumberDto[];
}

export class SetCallControlsDto {
  @IsOptional() @IsBoolean() logEnabled?: boolean;
  @IsOptional() @IsBoolean() unknownAlertEnabled?: boolean;
  @IsOptional() @IsInt() @Min(2) @Max(10) unknownAlertThreshold?: number;
  @IsOptional() @IsBoolean() quietEnabled?: boolean;
  /** Monday = 1, Sunday = 64, like the schedules. */
  @IsOptional() @IsInt() @Min(1) @Max(127) quietDaysMask?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1439) quietStartMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1439) quietEndMinute?: number;
  @IsOptional() @IsString() @Length(1, 64) quietTimezone?: string;
  @IsOptional() @IsBoolean() quietDuringBedtime?: boolean;
  @IsOptional() @IsBoolean() quietDuringSchool?: boolean;
}

export class CallMeDto {
  /** Who to call back. A name for the child's screen and the number the dialer opens with. */
  @IsString() @Length(1, 60) name: string;
  @Matches(E164, { message: 'phone must be in international format, for example +201001234567' }) phone: string;
  @IsOptional() @IsString() @Length(1, 120) note?: string;
}

export class CallEntryDto {
  @IsString() @Length(1, 32) phone: string;
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsString() @Matches(/^(INCOMING|OUTGOING|MISSED|REJECTED|BLOCKED)$/) direction: 'INCOMING' | 'OUTGOING' | 'MISSED' | 'REJECTED' | 'BLOCKED';
  @IsInt() @Min(0) startedAtMs: number;
  @IsInt() @Min(0) @Max(86_400) durationSec: number;
  @IsOptional() @IsString() @Matches(/^[A-Z_]{2,40}$/) reason?: string;
}

export class CallBatchDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => CallEntryDto) entries: CallEntryDto[];
}
