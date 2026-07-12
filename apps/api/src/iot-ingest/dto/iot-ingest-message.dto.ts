import { IsNotEmpty, IsObject, IsOptional, IsString } from 'class-validator';

export class IotIngestMessageDto {
  @IsString()
  @IsNotEmpty()
  topic!: string;

  @IsObject()
  payload!: Record<string, unknown>;

  @IsString()
  @IsOptional()
  receivedAt?: string;
}
