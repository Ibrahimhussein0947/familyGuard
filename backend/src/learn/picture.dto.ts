import { IsArray, IsString, IsUUID, Length } from 'class-validator';

/** The steps themselves are checked by `checkSlides`. */
export class PictureEditDto {
  @IsString() @Length(3, 120) title: string;
  @IsArray() slides: unknown[];
}

export class PictureDto extends PictureEditDto {
  @IsUUID() passageId: string;
}
