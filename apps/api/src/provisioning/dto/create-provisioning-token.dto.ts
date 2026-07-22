import { IsInt, IsString, Max, MaxLength, Min } from 'class-validator';

export class CreateProvisioningTokenDto {
  @IsString()
  @MaxLength(64)
  deviceId!: string;

  @IsInt()
  @Min(5)
  @Max(60)
  expiresInMinutes!: number;
}
