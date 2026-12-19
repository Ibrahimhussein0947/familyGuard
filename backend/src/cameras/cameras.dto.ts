import { IsBoolean, IsOptional, IsString, Length, MaxLength } from 'class-validator';

export class CreateCameraDto {
  @IsString() @Length(1, 80) name: string;
  @IsOptional() @IsString() @MaxLength(80) location?: string;
  @IsOptional() @IsBoolean() aiMonitoringEnabled?: boolean;
}

export class UpdateCameraDto {
  @IsOptional() @IsString() @Length(1, 80) name?: string;
  @IsOptional() @IsString() @MaxLength(80) location?: string;
  @IsOptional() @IsBoolean() aiMonitoringEnabled?: boolean;
}

export class CameraRefreshDto {
  @IsString() @MaxLength(200) refreshToken: string;
}
