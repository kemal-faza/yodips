import { IsNotEmpty, IsString, Matches, MaxLength } from 'class-validator';

export const MARK_KEHADIRAN_TOKEN_MAX_LENGTH = 4096;

export class MarkKehadiranDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(MARK_KEHADIRAN_TOKEN_MAX_LENGTH)
  // QR payloads are printable ASCII/URL text; reject control chars (CR/LF/NUL).
  @Matches(/^[\x21-\x7e]+$/)
  token!: string;
}
