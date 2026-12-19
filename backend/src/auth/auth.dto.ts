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
  /** Needed for an account with a password. */
  @IsOptional() @IsString() @MaxLength(128) password?: string;
  /** Needed instead for an account that only signs in with Google: a fresh Google ID token proves it is the owner. */
  @IsOptional() @IsString() @MaxLength(4096) idToken?: string;
}

export class GoogleLoginDto {
  /** The ID token from "Sign in with Google" in the app. */
  @IsString() @Length(20, 4096) idToken: string;
  /** Needed only the first time (creating the account): the parent or guardian declaration. */
  @IsOptional() @IsBoolean() guardianConfirmed?: boolean;
  @IsOptional() @IsString() @Length(1, 80) displayName?: string;
}

export class GoogleLinkDto {
  @IsString() @Length(20, 4096) idToken: string;
}
