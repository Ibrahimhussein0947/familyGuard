import { IsBoolean, IsIn, IsOptional, IsString, Length } from 'class-validator';

export const CATEGORIES = ['SAFETY', 'APP_PROBLEM', 'ACCOUNT', 'OTHER'] as const;

export class ComplaintDto {
  @IsIn(CATEGORIES) category: (typeof CATEGORIES)[number];
  @IsString() @Length(3, 1000) message: string;
}

export class AnswerDto {
  @IsString() @Length(2, 1000) reply: string;
  @IsOptional() @IsBoolean() resolve?: boolean;
}
