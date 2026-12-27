import { IsIn, IsString, Length, Matches } from 'class-validator';
import { SUBJECTS, Subject } from './lessons';

export class WishDto {
  @IsString() @Length(3, 200) wish: string;
}

export class TargetDto {
  @IsIn(SUBJECTS as unknown as string[]) subject: Subject;
  @IsString() @Length(1, 80) topic: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) by: string;
}
