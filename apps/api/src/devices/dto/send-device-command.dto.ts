import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class SendDeviceCommandDto {
  @IsString()
  @IsNotEmpty()
  type!: string;

  @IsOptional()
  value?: unknown;

  @IsString()
  @IsOptional()
  commandId?: string;
}
