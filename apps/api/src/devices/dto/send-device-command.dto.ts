import { IsNotEmpty, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class SendDeviceCommandDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(47)
  @Matches(/^[A-Za-z0-9_.:-]+$/)
  type!: string;

  @IsOptional()
  value?: unknown;

  @IsString()
  @IsOptional()
  @MaxLength(95)
  @Matches(/^[A-Za-z0-9_.:-]+$/)
  commandId?: string;
}
