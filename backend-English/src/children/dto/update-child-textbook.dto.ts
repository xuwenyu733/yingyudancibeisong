import { IsInt, IsString, Max, Min, ValidateIf } from 'class-validator';

export class UpdateChildTextbookDto {
  @IsString()
  textbookId!: string;

  @ValidateIf((dto: UpdateChildTextbookDto) => dto.promoteFromGrade !== undefined || dto.expectedTextbookId !== undefined)
  @IsInt() @Min(1) @Max(8)
  promoteFromGrade?: number;

  @ValidateIf((dto: UpdateChildTextbookDto) => dto.promoteFromGrade !== undefined || dto.expectedTextbookId !== undefined)
  @IsString()
  expectedTextbookId?: string;
}
