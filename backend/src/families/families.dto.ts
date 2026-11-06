import { IsInt, IsString, Length, Max, Min } from 'class-validator';

export class CreateChildDto {
  @IsString() @Length(1, 60) displayName: string;
  @IsInt() @Min(1990) @Max(2100) birthYear: number;
}
