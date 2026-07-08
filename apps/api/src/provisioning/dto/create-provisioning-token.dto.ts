import { IsInt, IsString, Max, Min } from 'class-validator';

export class CreateProvisioningTokenDto {
  @IsString()
  deviceId!: string;

  @IsInt()
  @Min(5)
  @Max(1440)
  expiresInMinutes!: number;
}
