import { IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { CLIENT_ID_RE } from '../../session/session-contract';

const COOKIE_MAX_LENGTH = 8192;
// Cookie headers must never contain control characters (including CR/LF).
const COOKIE_CHARS_RE = /^[\x20-\x7e]*$/;

export class HandoffDto {
  @IsString()
  @MinLength(1)
  @MaxLength(COOKIE_MAX_LENGTH)
  @Matches(COOKIE_CHARS_RE)
  kulonCookie: string;

  @IsOptional()
  @IsString()
  @MaxLength(COOKIE_MAX_LENGTH)
  @Matches(COOKIE_CHARS_RE)
  ssoCookie?: string;

  @IsOptional()
  @IsString()
  @MaxLength(COOKIE_MAX_LENGTH)
  @Matches(COOKIE_CHARS_RE)
  microsoftCookie?: string;

  @IsOptional()
  @IsString()
  @MaxLength(COOKIE_MAX_LENGTH)
  @Matches(COOKIE_CHARS_RE)
  siapCookie?: string;

  /** Installation/surface ID. Optional during P1 (legacy fallback). */
  @IsOptional()
  @Matches(CLIENT_ID_RE)
  clientId?: string;
}
