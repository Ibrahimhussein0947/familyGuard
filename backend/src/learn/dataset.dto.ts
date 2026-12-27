import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Matches, Max, Min } from 'class-validator';
import { KINDS } from './exam-parser';
import { ALL_GRADES } from './lessons';
import { DIFFICULTIES } from './library.dto';
import { LANGUAGES } from './tutor';

export const CATEGORIES = [
  'TEXTBOOK', 'LECTURE_NOTES', 'HANDOUT', 'COURSE_MATERIAL', 'CURRICULUM', 'EXERCISE', 'LAB', 'PROGRAMMING', 'RESEARCH', 'DATASET', 'QA_COLLECTION',
  'EXAM_PREVIOUS', 'EXAM_NATIONAL', 'EXAM_UNIVERSITY_ENTRANCE', 'EXAM_MODEL', 'ANSWER_KEY', 'MARKING_GUIDE', 'VIDEO', 'AUDIO', 'PICTURE',
] as const;
export const MEDIA_CATEGORIES: readonly string[] = ['VIDEO', 'AUDIO', 'PICTURE'];
export const RIGHTS = ['OWNED', 'LICENSED', 'OPEN_LICENSE', 'PUBLIC_DOMAIN', 'PERMISSION_PENDING', 'INTERNAL_ONLY'] as const;
/** Only these may reach students. */
export const SHAREABLE: readonly string[] = ['OWNED', 'LICENSED', 'OPEN_LICENSE', 'PUBLIC_DOMAIN'];
export const RESOURCE_STATUSES = ['UPLOADED', 'PROCESSING', 'NEEDS_REVIEW', 'APPROVED', 'REJECTED', 'PUBLISHED', 'ARCHIVED'] as const;
export const isExam = (category: string) => category.startsWith('EXAM_');

// form fields arrive as strings, and an empty box means "not given"
const blank = () => Transform(({ value }) => (value === '' || value === null ? undefined : value));
const number = () => Transform(({ value }) => (value === '' || value === null || value === undefined ? undefined : Number(value)));

export class ResourceInfoDto {
  @IsString() @Length(2, 160) title: string;
  @IsString() @Length(2, 60) country: string;
  @IsString() @Length(2, 120) curriculum: string;
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsString() @Length(2, 40) @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value)) subject: string;
  @IsIn(CATEGORIES as unknown as string[]) category: string;
  @IsIn(RIGHTS as unknown as string[]) rights: string;
  @IsIn(Object.keys(LANGUAGES)) language: string;
  @blank() @IsOptional() @IsString() @Length(1, 60) level?: string;
  @blank() @IsOptional() @IsString() @Length(1, 20) academicYear?: string;
  @blank() @IsOptional() @IsString() @Length(1, 120) institution?: string;
  @blank() @IsOptional() @IsString() @Length(1, 80) chapter?: string;
  @blank() @IsOptional() @IsString() @Length(1, 80) topic?: string;
  @number() @IsOptional() @IsInt() @Min(1950) @Max(2100) examYear?: number;
  @blank() @IsOptional() @IsString() @Length(1, 80) examType?: string;
  @number() @IsOptional() @IsInt() @Min(5) @Max(300) durationMinutes?: number;
  @blank() @IsOptional() @IsString() @Length(1, 160) publisher?: string;
  @blank() @IsOptional() @Matches(/^\d{4}(-\d{2}(-\d{2})?)?$/) publicationDate?: string;
  @blank() @IsOptional() @IsString() @Length(1, 500) rightsNote?: string;
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() trainingAllowed?: boolean;
  @blank() @IsOptional() @IsUUID() folderId?: string;
  @number() @IsOptional() @IsInt() @Min(0) @Max(999) position?: number;
  /** Description or transcript. Kept under the request size limit, also for Amharic text. */
  @blank() @IsOptional() @IsString() @Length(1, 30_000) notes?: string;
}

export class LinkDto extends ResourceInfoDto {
  @IsString() @Length(8, 1000) url: string;
}

export class FolderDto {
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsString() @Length(2, 60) name: string;
  @IsOptional() @IsString() @Length(0, 200) about?: string;
  @IsOptional() @IsInt() @Min(0) @Max(999) position?: number;
}

export class CopyFoldersDto {
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) from: number;
  @IsArray() @ArrayMaxSize(12) @IsIn(ALL_GRADES as unknown as number[], { each: true }) to: number[];
}

export class ResourceQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100000) page?: number;
  @IsOptional() @IsIn(RESOURCE_STATUSES as unknown as string[]) status?: string;
  @IsOptional() @IsIn(CATEGORIES as unknown as string[]) category?: string;
  /** Several categories at once, separated by commas: one shelf of the resources page. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value)) @IsArray() @ArrayMaxSize(20) @IsIn(CATEGORIES as unknown as string[], { each: true }) categories?: string[];
  @IsOptional() @IsIn(['pdf']) format?: 'pdf';
  /** One of the staff's own categories, which has a folder in each class that uses it. */
  @IsOptional() @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value)) @IsArray() @ArrayMaxSize(12) @IsUUID(undefined, { each: true }) folderIds?: string[];
  @IsOptional() @IsString() @Length(0, 100) search?: string;
  @IsOptional() @IsUUID() folderId?: string;
  @IsOptional() @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade?: number;
}

export class DecisionDto {
  @IsIn(['APPROVE', 'REJECT']) decision: 'APPROVE' | 'REJECT';
  @IsOptional() @IsString() @Length(0, 400) note?: string;
}

export class AnswerKeyDto {
  @IsOptional() @IsString() @Length(1, 30_000) text?: string;
  /** Or take the text of an uploaded answer key or marking guide. */
  @IsOptional() @IsUUID() fromResourceId?: string;
  /** True only for the examining body's own key; anything else counts as a teacher's answer. */
  @IsBoolean() official: boolean;
}

export class EduQuestionDto {
  @IsString() @Length(3, 3000) text: string;
  @IsIn(['MULTIPLE_CHOICE', 'TRUE_FALSE', 'SHORT_ANSWER', 'ESSAY']) type: string;
  @IsArray() @ArrayMaxSize(8) @IsString({ each: true }) @Length(1, 300, { each: true }) options: string[];
  @IsIn(['OFFICIAL', 'TEACHER', 'UNVERIFIED']) answerStatus: string;
  @IsOptional() @IsInt() @Min(0) @Max(7) answerIndex?: number;
  @IsOptional() @IsString() @Length(0, 2000) answerText?: string;
  @IsOptional() @IsString() @Length(0, 2000) explanation?: string;
  @IsString() @Length(1, 80) topic: string;
  @IsOptional() @IsString() @Length(0, 80) chapter?: string;
  @IsOptional() @IsString() @Length(0, 200) objective?: string;
  @IsIn(DIFFICULTIES as unknown as string[]) difficulty: string;
  @IsIn(KINDS as unknown as string[]) kind: string;
  @IsOptional() @IsString() @Length(0, 12) number?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) marks?: number;
  @IsBoolean() hasFigure: boolean;
}

export class QuestionIdsDto {
  @IsArray() @ArrayMaxSize(500) @IsUUID('all', { each: true }) ids: string[];
  @IsIn(['APPROVED', 'REJECTED']) status: 'APPROVED' | 'REJECTED';
}

export class AnalysisQueryDto {
  @IsOptional() @IsString() @Length(1, 40) subject?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(12) grade?: number;
  @IsOptional() @IsString() @Length(1, 80) examType?: string;
  @IsOptional() @IsString() @Length(1, 60) country?: string;
}

export class TestCaseDto {
  @Type(() => Number) @IsIn(ALL_GRADES as unknown as number[]) grade: number;
  @IsString() @Length(2, 40) subject: string;
  @IsIn(Object.keys(LANGUAGES)) language: string;
  @IsString() @Length(5, 1500) question: string;
  @IsOptional() @IsString() @Length(0, 500) expected?: string;
  @IsOptional() @IsString() @Length(0, 160) expectedSource?: string;
}

export class TestRunDto {
  @IsString() @Length(2, 160) label: string;
  /** Answer as the tutor would if this resource were published. */
  @IsOptional() @IsUUID() previewId?: string;
}

export class VerdictDto {
  @IsInt() @Min(0) @Max(100) index: number;
  @IsIn(['CORRECT', 'INCORRECT']) verdict: 'CORRECT' | 'INCORRECT';
  @IsOptional() @IsString() @Length(0, 500) note?: string;
}
