import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min, ValidateNested } from 'class-validator';
import { SUBJECTS, Subject } from './lessons';
import { DIFFICULTIES } from './library.dto';
import { LANGUAGES, Lang } from './tutor';

export class CardsQueryDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
}

export class CardReviewDto {
  @IsBoolean() knew: boolean;
}

export class StartExamDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsOptional() @IsString() @Length(1, 80) topic?: string;
  @IsOptional() @IsIn(DIFFICULTIES as unknown as string[]) difficulty?: string;
  @IsIn([5, 10, 20]) length: number;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
}

export class GivenDto {
  @IsOptional() @IsInt() @Min(0) @Max(7) choice?: number;
  @IsOptional() @IsString() @Length(0, 3000) text?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @Length(0, 200, { each: true }) pairs?: string[];
}

export class StartPaperDto {
  /** PRACTICE has no time limit that matters; MOCK is timed like the real examination. */
  @IsIn(['PRACTICE', 'MOCK']) mode: 'PRACTICE' | 'MOCK';
}

export class SubmitExamDto {
  @IsArray() @ArrayMaxSize(200) @ValidateNested({ each: true }) @Type(() => GivenDto) answers: GivenDto[];
}

export class ExamDateDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
}

export class PlanDto {
  @IsInt() @Min(15) @Max(120) minutesPerDay: number;
  @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => ExamDateDto) exams: ExamDateDto[];
}

export class StartCheckDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
}

export class PathQueryDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
}

export class LessonQueryDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 80) topic: string;
}

export class StudiedDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 80) topic: string;
  @IsIn(['LESSON', 'VIDEO']) method: 'LESSON' | 'VIDEO';
}
