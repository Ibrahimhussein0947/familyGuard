import { Equals, IsBoolean, IsEmail, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

export class RegisterDto {
  @IsEmail() @MaxLength(254) email: string;
  @IsString() @MinLength(10) @MaxLength(128) password: string;
  @IsString() @Length(1, 80) displayName: string;
  /** Parent/guardian declaration, required (recorded with a timestamp). */
  @Equals(true, { message: 'You must confirm you are the parent or legal guardian' }) guardianConfirmed: boolean;
}

export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MaxLength(128) password: string;
}

export class RefreshDto {
  @IsString() @MaxLength(200) refreshToken: string;
}

export class UpdateProfileDto {
  /** IANA timezone, e.g. Africa/Cairo. Defines "today" for reports and grants. */
  @IsOptional() @IsString() @Length(1, 64) timezone?: string;
  @IsOptional() @IsString() @Length(2, 10) locale?: string;
  /** Receive the Monday weekly summary notification. */
  @IsOptional() @IsBoolean() weeklySummary?: boolean;
  /** Quiet hours for phone alerts: minutes of the day. Send both, or both null to turn them off. Urgent alerts still come through. */
  @IsOptional() @ValidateIf((o: UpdateProfileDto) => o.quietFromMinute !== null) @IsInt() @Min(0) @Max(1439) quietFromMinute?: number | null;
  @IsOptional() @ValidateIf((o: UpdateProfileDto) => o.quietToMinute !== null) @IsInt() @Min(0) @Max(1439) quietToMinute?: number | null;
  /** Receive an evening summary of the day (off by default). */
  @IsOptional() @IsBoolean() dailySummary?: boolean;
  /** Receive the monthly report on the 1st. */
  @IsOptional() @IsBoolean() monthlySummary?: boolean;
}

export class DeleteAccountDto {
  @IsString() @MaxLength(128) password: string;
}
