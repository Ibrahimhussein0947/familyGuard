import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsString, Length } from 'class-validator';

const trimmed = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class AnnouncementDto {
  @trimmed() @IsString() @Length(2, 120) title: string;
  @trimmed() @IsString() @Length(2, 400) body: string;
  @IsIn(['PARENTS', 'CHILDREN', 'EVERYONE']) audience: 'PARENTS' | 'CHILDREN' | 'EVERYONE';
  @IsBoolean() byApp: boolean;
  @IsBoolean() byEmail: boolean;
}
