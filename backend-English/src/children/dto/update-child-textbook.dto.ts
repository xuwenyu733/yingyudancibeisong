import { IsBoolean, IsOptional, IsInt, IsString, Max, Min, ValidateIf } from 'class-validator';

export class UpdateChildTextbookDto {
  @IsString()
  textbookId!: string;

  @IsOptional() @IsString() fromTextbookId?:string;
  @IsOptional() @IsBoolean() undoPromotion?:boolean;

  @ValidateIf((dto: UpdateChildTextbookDto) => dto.promoteFromGrade !== undefined || dto.expectedTextbookId !== undefined)
  @IsInt() @Min(1) @Max(8)
  promoteFromGrade?: number;

  @ValidateIf((dto: UpdateChildTextbookDto) => dto.promoteFromGrade !== undefined || dto.expectedTextbookId !== undefined)
  @IsString()
  expectedTextbookId?: string;
}
