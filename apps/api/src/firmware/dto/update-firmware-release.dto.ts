import { Equals, IsBoolean } from 'class-validator';

export class UpdateFirmwareReleaseDto {
  @IsBoolean()
  @Equals(true)
  confirm!: boolean;

  @IsBoolean()
  cancelActiveJobs!: boolean;
}
