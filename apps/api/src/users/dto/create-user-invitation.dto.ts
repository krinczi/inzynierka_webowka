import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class CreateUserInvitationDto {
  @IsEmail()
  email!: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;
}
