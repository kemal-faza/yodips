import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class ConsumeDto {
  @IsString()
  @IsNotEmpty()
  code: string;

  /** Declared so ValidationPipe keeps it and consume can reject it. */
  @IsOptional()
  clientId?: unknown;
}
