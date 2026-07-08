import { IsString, MinLength } from 'class-validator';

export class ActivateDeviceDto {
  @IsString()
  @MinLength(8)
  token!: string;

  @IsString()
  @MinLength(3)
  serialNumber!: string;
}
