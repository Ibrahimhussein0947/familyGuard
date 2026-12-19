import { Equals, IsBoolean, IsEmail, IsOptional, IsString, Length, MaxLength, MinLength } from 'class-validator';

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
  /** Receive an evening summary of the day (off by default). */
  @IsOptional() @IsBoolean() dailySummary?: boolean;
  /** Receive the monthly report on the 1st. */
  @IsOptional() @IsBoolean() monthlySummary?: boolean;
}

export class DeleteAccountDto {
  @IsString() @MaxLength(128) password: string;
}
