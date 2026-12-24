import { IsString, Length } from 'class-validator';

export class WishDto {
  @IsString() @Length(3, 200) wish: string;
}
