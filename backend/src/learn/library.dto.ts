import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { LANGUAGES } from './tutor';
import { ALL_GRADES, SUBJECTS, Subject } from './lessons';

export const STATUSES = ['DRAFT', 'APPROVED', 'REJECTED', 'ARCHIVED'] as const;

export class MaterialInfoDto {
  @IsString() @Length(2, 60) country: string;
  @IsString() @Length(2, 120) curriculum: string;
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(2, 80) topic: string;
  @IsString() @Length(2, 160) source: string;
  @IsOptional() @IsString() @Length(0, 80) chapter?: string;
  @IsOptional() @IsString() @Length(0, 200) objective?: string;
}

export class AddMaterialDto extends MaterialInfoDto {
  /** Kept under the server's request size limit, also for Amharic text. Add a long book a chapter at a time. */
  @IsString() @Length(20, 30_000) text: string;
}

export class MaterialQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @IsIn(STATUSES as unknown as string[]) status?: string;
}

export class ReviewDto {
  @IsIn(['APPROVED', 'REJECTED', 'ARCHIVED']) status: 'APPROVED' | 'REJECTED' | 'ARCHIVED';
}

export class EditPassageDto {
  @IsString() @Length(20, 3000) text: string;
}

export const QUESTION_TYPES = ['MULTIPLE_CHOICE', 'TRUE_FALSE', 'MATCHING', 'SHORT_ANSWER', 'ESSAY'] as const;
export const DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;

export class QuestionDto {
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(2, 80) topic: string;
  @IsOptional() @IsString() @Length(0, 80) chapter?: string;
  @IsOptional() @IsString() @Length(0, 200) objective?: string;
  @IsIn(Object.keys(LANGUAGES)) language: string;
  @IsIn(DIFFICULTIES as unknown as string[]) difficulty: string;
  @IsIn(QUESTION_TYPES as unknown as string[]) type: (typeof QUESTION_TYPES)[number];
  @IsString() @Length(3, 600) text: string;
  @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @Length(1, 200, { each: true }) options: string[];
  @IsOptional() @IsInt() @Min(0) @Max(7) answerIndex?: number;
  @IsOptional() @IsString() @Length(0, 2000) answerText?: string;
  @IsString() @Length(2, 600) explanation: string;
  @IsOptional() @IsString() @Length(0, 200) source?: string;
}

export class GenerateDto {
  @IsUUID() passageId: string;
}

export class ReportReviewDto {
  @IsIn(['FIXED', 'DISMISSED']) status: 'FIXED' | 'DISMISSED';
}
