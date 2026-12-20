import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, Matches, Max, Min } from 'class-validator';

export class SetRemoteCameraDto {
  @IsBoolean() enabled: boolean;
  /** The longest video this child's phone will record for a request. */
  @IsOptional() @IsInt() @Min(5) @Max(60) maxVideoSeconds?: number;
  /** How long received files are kept before they are deleted automatically. */
  @IsOptional() @IsInt() @Min(1) @Max(90) retentionDays?: number;
}

export class CaptureDto {
  @IsIn(['PHOTO', 'VIDEO']) kind: 'PHOTO' | 'VIDEO';
  @IsIn(['FRONT', 'BACK']) facing: 'FRONT' | 'BACK';
  @IsOptional() @IsInt() @Min(3) @Max(60) seconds?: number;
}

/** What the phone says about the file it uploads, in the query string (the body is the file itself). */
export class UploadMetaDto {
  @Matches(/^[0-9a-f]{64}$/, { message: 'sha256 must be the 64-character hex SHA-256 of the file' }) sha256: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(120_000) durationMs?: number;
}
