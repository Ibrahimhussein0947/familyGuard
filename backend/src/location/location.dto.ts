import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsISO8601, IsLatitude, IsLongitude, IsNumber, IsOptional, Max, Min, ValidateIf, ValidateNested } from 'class-validator';

export class LocationFixDto {
  @IsLatitude() latitude: number;
  @IsLongitude() longitude: number;
  /** Metres, as reported by Android's Location.getAccuracy(). Omitted when the device did not have one. */
  @IsOptional() @IsNumber() @Min(0) @Max(200_000) accuracyM?: number;
  /** Battery level when the fix was taken. Tells a parent how stale a "last known" position is likely to be. */
  @IsOptional() @IsInt() @Min(0) @Max(100) batteryPercent?: number;
  /** Why the phone sent it. LOW_BATTERY and SHUTDOWN are the phone's last words before it goes off (battery nearly empty, or switched off). */
  @IsOptional() @IsIn(['ROUTINE', 'LOW_BATTERY', 'LOCATE', 'LOST_MODE', 'SHUTDOWN']) reason?: 'ROUTINE' | 'LOW_BATTERY' | 'LOCATE' | 'LOST_MODE' | 'SHUTDOWN';
  /** The device's own clock at the moment of the fix (ISO 8601). */
  @IsISO8601() capturedAt: string;
}

export class IngestLocationDto {
  /** The device catches up after being offline, so a small batch, not just the latest fix. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => LocationFixDto) fixes: LocationFixDto[];
}

/** How often a guardian can ask to be told where the phone last was, in minutes. null turns the check-ins off. */
export const CHECKIN_CHOICES = [60, 120, 180, 240, 360, 720] as const;

export class SetLocationCheckinsDto {
  @ValidateIf((o: SetLocationCheckinsDto) => o.minutes !== null) @IsIn([...CHECKIN_CHOICES]) minutes: number | null;
  /** Minute of the family-local day the check-ins may start and stop (0-1439). Both are needed together. */
  @IsOptional() @IsInt() @Min(0) @Max(1439) fromMinute?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1439) toMinute?: number;
}
