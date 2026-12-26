import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsOptional, IsString, Length, Max, Min, ValidateNested } from 'class-validator';
import { TurnDto } from './learn.dto';
import { SUBJECTS, Subject } from './lessons';
import { COACH_MODES, CoachMode } from './skills';
import { LANGUAGES, Lang } from './tutor';

export class HomeworkDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
  @IsIn(['HINT', 'STEPS']) mode: 'HINT' | 'STEPS';
}

export class DocUploadDto {
  @IsString() @Length(1, 120) title: string;
}

export const DOC_MODES = ['ASK', 'SUMMARY', 'EXPLAIN', 'CONCEPTS', 'NOTES', 'VOCABULARY', 'QUESTIONS'] as const;

export class DocAskDto {
  @IsIn(DOC_MODES as unknown as string[]) mode: (typeof DOC_MODES)[number];
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
  @IsOptional() @IsString() @Length(2, 500) question?: string;
  @IsOptional() @IsInt() @Min(1) @Max(200) from?: number;
  @IsOptional() @IsInt() @Min(1) @Max(200) to?: number;
}

export class CoachDto {
  @IsIn(COACH_MODES as unknown as string[]) mode: CoachMode;
  @IsString() @Length(1, 1500) message: string;
  @IsIn(Object.keys(LANGUAGES)) language: Lang;
  /** language practice: the language being learned */
  @IsOptional() @IsIn(Object.keys(LANGUAGES)) target?: Lang;
  @IsOptional() @IsString() @Length(1, 20) track?: string;
  @IsOptional() @IsInt() @Min(0) @Max(9) step?: number;
  @IsOptional() @IsArray() @ArrayMaxSize(4) @ValidateNested({ each: true }) @Type(() => TurnDto) history?: TurnDto[];
}

/** A video from the pages of the pupil's own document; without a range, from its start. */
export class DocVideoDto {
  @IsOptional() @IsInt() @Min(1) @Max(200) from?: number;
  @IsOptional() @IsInt() @Min(1) @Max(200) to?: number;
}
