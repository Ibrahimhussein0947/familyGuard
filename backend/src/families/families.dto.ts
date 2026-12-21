import { IsInt, IsString, Length, Max, Min, IsBoolean } from 'class-validator';

export class SupportAccessDto {
  @IsBoolean() enabled: boolean;
}

export class CreateChildDto {
  @IsString() @Length(1, 60) displayName: string;
  @IsInt() @Min(1990) @Max(2100) birthYear: number;
}
