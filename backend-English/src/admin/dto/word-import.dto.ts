import { IsBoolean,IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class WordImportDto {
  @IsOptional()
  @IsBoolean()
  checkedExamples?:boolean;
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  unitId!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(48_000)
  rows!: string;

  @IsOptional()
  @IsString()
  @Matches(/^[0-9a-f]{64}$/)
  previewId?: string;
}
