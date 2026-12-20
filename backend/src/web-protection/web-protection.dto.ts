import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsString, Max, Min, ValidateNested } from 'class-validator';
import { WEB_CATEGORIES } from './web-rules';

export class SetWebProtectionDto {
  @IsBoolean() blockAdult: boolean;
  @IsBoolean() blockGambling: boolean;
  @IsBoolean() blockHarmful: boolean;
  @IsBoolean() blockDangerous: boolean;
  @IsBoolean() safeSearch: boolean;
  /** Opt-in. Unknown domain names (never URLs or content) are sent for an AI safety check. */
  @IsBoolean() aiCheck: boolean;
}

export class ClassifyDto {
  /** Bare registrable domains the phone does not know yet. Checked and normalised again on the server. */
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsString({ each: true }) domains: string[];
}

export class BlockedEntryDto {
  @IsString() domain: string;
  @IsIn([...WEB_CATEGORIES]) category: (typeof WEB_CATEGORIES)[number];
  @IsInt() @Min(1) @Max(100_000) count: number;
}
export class BlockedBatchDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => BlockedEntryDto) entries: BlockedEntryDto[];
}
