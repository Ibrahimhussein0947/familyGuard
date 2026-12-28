import { IsIn, IsArray, IsBoolean, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ArrayMaxSize, ValidateIf } from 'class-validator';

export class PhoneFreeDto {
  /** Both times, or both null to switch it off. */
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(1439) startMinute: number | null;
  @ValidateIf((_, v) => v !== null) @IsInt() @Min(0) @Max(1439) endMinute: number | null;
}

export class PledgeDto {
  @IsBoolean() kept: boolean;
}

export class ChildExtrasDto {
  @IsOptional() @IsBoolean() quizEnabled?: boolean;
  @IsOptional() @IsBoolean() learnEnabled?: boolean;
  @IsOptional() @IsBoolean() uploadsEnabled?: boolean;
  @IsOptional() @IsBoolean() gamesEnabled?: boolean;
  @IsOptional() @IsIn([5, 10, 15, 30, 45]) gamesMinutes?: number;
  @IsOptional() @IsBoolean() approveNewApps?: boolean;
  /** Daily mobile data limit in MB (1 MB = 1,000,000 bytes); null removes it. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsInt() @Min(10) @Max(100_000) dataLimitMb?: number | null;
  /** null switches the text message off. */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\+?[0-9]{7,15}$/, { message: 'Enter a phone number with digits only, for example +251911234567.' }) sosSmsPhone?: string | null;
}

export class QuizAnswersDto {
  @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) answers: number[];
}

export class ContactAskDto {
  @IsString() @Length(1, 60) name: string;
  @Matches(/^\+[1-9][0-9]{6,14}$/, { message: 'Use the full number, for example +251911234567.' }) phone: string;
}

export class ContactDecisionDto {
  @IsBoolean() approve: boolean;
}
