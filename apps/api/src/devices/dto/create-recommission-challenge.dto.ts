import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class CreateRecommissionChallengeDto {
  @IsString()
  @MinLength(3)
  @MaxLength(64)
  deviceId!: string;

  @Matches(/^[0-9A-Fa-f]{24}$/)
  hardwareUid!: string;
}
