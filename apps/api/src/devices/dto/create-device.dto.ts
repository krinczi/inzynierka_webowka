import { IsOptional, IsString, MinLength } from 'class-validator';

export class CreateDeviceDto {
  @IsString()
  @MinLength(3)
  deviceId!: string;

  @IsString()
  @MinLength(3)
  serialNumber!: string;

  @IsString()
  @MinLength(2)
  name!: string;

  @IsOptional()
  @IsString()
  awsThingName?: string;
}
