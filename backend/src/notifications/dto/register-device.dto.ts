import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export const DEVICE_TOKEN_MAX_LENGTH = 4096;

export class RegisterDeviceDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(DEVICE_TOKEN_MAX_LENGTH)
  @Matches(/^[\x21-\x7e]+$/)
  token!: string;
}
