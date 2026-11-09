import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @IsString()
  @MinLength(2)
  name!: string;

  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  @Matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/, {
    message: 'Hasło musi zawierać małą i wielką literę, cyfrę oraz znak specjalny.'
  })
  password!: string;

  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(128)
  invitationToken?: string;
}
