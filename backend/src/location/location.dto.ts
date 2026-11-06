import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsISO8601, IsLatitude, IsLongitude, IsNumber, IsOptional, Max, Min, ValidateNested } from 'class-validator';

export class LocationFixDto {
  @IsLatitude() latitude: number;
  @IsLongitude() longitude: number;
  /** Metres, as reported by Android's Location.getAccuracy(). Omitted when the device did not have one. */
  @IsOptional() @IsNumber() @Min(0) @Max(200_000) accuracyM?: number;
  /** The device's own clock at the moment of the fix (ISO 8601). */
  @IsISO8601() capturedAt: string;
}

export class IngestLocationDto {
  /** The device catches up after being offline, so a small batch, not just the latest fix. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => LocationFixDto) fixes: LocationFixDto[];
}
