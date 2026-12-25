import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDefined, IsIn, IsInt, IsNotEmptyObject, IsOptional, IsString, IsUUID, Length, Matches, Max, Min, ValidateIf, ValidateNested } from 'class-validator';
import { ALL_GRADES, SUBJECTS, Subject } from './lessons';

/** English is required; Amharic and Afaan Oromo are written by people when they are ready. */
export class LocalTextDto {
  @IsString() @Length(2, 300) en: string;
  @IsOptional() @IsString() @Length(0, 300) am?: string;
  @IsOptional() @IsString() @Length(0, 300) om?: string;
}

const Local = () => (target: object, key: string) => {
  IsDefined()(target, key);
  IsNotEmptyObject()(target, key);
  ValidateNested()(target, key);
  Type(() => LocalTextDto)(target, key);
};

const CODE = /^[A-Za-z0-9.-]{1,12}$/;

export class SkillDto {
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(2, 80) topic: string;
  @Matches(CODE) code: string;
  @Local() name: LocalTextDto;
  @IsOptional() @IsInt() @Min(0) @Max(999) position?: number;
  /** The skills a pupil needs first. */
  @IsArray() @ArrayMaxSize(8) @IsUUID('all', { each: true }) needs: string[];
}

export class MistakeDto {
  @Matches(CODE) code: string;
  @Local() description: LocalTextDto;
  @Local() pupilHint: LocalTextDto;
  @Local() parentAdvice: LocalTextDto;
}

export class LabelsDto {
  /** null takes the question out of its skill. */
  @ValidateIf((_, v) => v !== null) @IsUUID() skillId: string | null;
  /** One per option, in order: a mistake id, or empty. */
  @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @Length(0, 36, { each: true }) optionMistakes: string[];
}
