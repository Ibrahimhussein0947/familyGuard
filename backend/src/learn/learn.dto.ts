import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { ALL_GRADES, SUBJECTS, Subject } from './lessons';
import { LANGUAGES, Lang, LEVELS, Level, MODES, Mode, STYLES, Style } from './tutor';

export class GradeDto {
  @IsIn(ALL_GRADES as unknown as number[]) grade: number;
}

export class PracticeDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 80) topic: string;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
}

export class TurnDto {
  @IsString() @Length(1, 500) question: string;
  @IsString() @Length(1, 4000) answer: string;
}

export class AskDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 500) question: string; // one letter can be the answer to the tutor's own question
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
  @IsOptional() @IsIn(Object.keys(LEVELS)) level?: Level;
  @IsOptional() @IsIn(Object.keys(STYLES)) style?: Style;
  @IsOptional() @IsIn(Object.keys(MODES)) mode?: Mode;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => TurnDto) history?: TurnDto[];
}

export class ReportDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 500) question: string;
  @IsString() @Length(2, 4000) answer: string;
}

export class PracticeAnswersDto {
  @IsArray() @ArrayMaxSize(10) @IsInt({ each: true }) answers: number[];
}

export class GoalDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsInt() @Min(0) @Max(14) setsPerWeek: number; // 0 removes the goal
}

export class AgreeDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
}

export class CheerDto {
  @IsString() @Length(0, 120) message: string;
}

export class RewardDto {
  @IsIn([0, 10, 15, 30, 60]) minutes: number;
  @IsOptional() @IsString() @Length(0, 80) note?: string;
}

export class DashboardQueryDto {
  @IsOptional() @IsIn(['week', 'month']) period?: 'week' | 'month';
}
