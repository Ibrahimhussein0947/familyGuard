import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

class Page {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) take?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100_000) skip?: number;
}

export class UserListDto extends Page {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['PARENT', 'ADMIN', 'SUPPORT']) role?: 'PARENT' | 'ADMIN' | 'SUPPORT';
  @IsOptional() @IsIn(['ACTIVE', 'SUSPENDED', 'PENDING_DELETION']) status?: 'ACTIVE' | 'SUSPENDED' | 'PENDING_DELETION';
}

export class FamilyListDto extends Page {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(100) q?: string;
}

export class SuspendDto {
  @IsOptional() @Transform(trim) @IsString() @MaxLength(200) reason?: string;
}

export class SetFamilyPlanDto {
  @Matches(/^[A-Z_]{2,30}$/) planCode!: string;
}

export class PlanUpdateDto {
  @IsOptional() @IsInt() @Min(0) @Max(100_000) priceCents?: number;
  @IsOptional() @IsInt() @Min(1) @Max(1000) maxChildren?: number;
  @IsOptional() @IsBoolean() active?: boolean;
}

export class AuditQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) take?: number;
  @IsOptional() @Matches(/^[A-Z_]{1,40}$/) action?: string;
}
