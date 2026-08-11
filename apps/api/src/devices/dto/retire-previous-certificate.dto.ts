import { Equals, IsBoolean, Matches } from 'class-validator';

export class RetirePreviousCertificateDto {
  @IsBoolean()
  @Equals(true)
  confirm!: boolean;

  @Matches(/^[0-9a-fA-F]{64}$/)
  activeCertificateId!: string;

  @Matches(/^[0-9a-fA-F]{64}$/)
  previousCertificateId!: string;
}
