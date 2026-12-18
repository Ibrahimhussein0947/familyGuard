import { Equals, IsBoolean, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

export class RingDto {
  /** How long the phone rings, even on silent. */
  @IsOptional() @IsInt() @Min(5) @Max(60) seconds?: number;
}

export class LostModeDto {
  @IsBoolean() enabled: boolean;
  /** Shown on the phone's screen so whoever finds it knows who to call. */
  @IsOptional() @IsString() @MaxLength(200) message?: string;
  @IsOptional() @Matches(/^\+[1-9]\d{6,14}$/, { message: 'contactPhone must be in international format, for example +201001234567' }) contactPhone?: string;
}

export class EraseDto {
  /** Must be literally true: erasing is not something a stray request should be able to do. */
  @Equals(true, { message: 'Set confirm to true to erase FamilyGuard data from this phone' }) confirm: boolean;
}
