import { IsInt, IsString, Min } from 'class-validator';

export class CreateFirmwareDto {
  @IsString()
  version!: string;

  @IsString()
  fileName!: string;

  @IsInt()
  @Min(1)
  sizeBytes!: number;

  @IsString()
  checksum!: string;

  @IsString()
  s3Key!: string;
}
