import { IsInt, IsObject, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

export class StudyCheckpointDto {
  @IsUUID()
  sessionId!: string;

  @IsInt() @Min(0) @Max(2147483646)
  version!: number;

  @IsString() @Matches(/^[a-z0-9_-]{4,80}$/i)
  editId!: string;

  @IsString() @MaxLength(5500)
  route!: string;

  @IsObject()
  state!: Record<string, unknown>;
}
