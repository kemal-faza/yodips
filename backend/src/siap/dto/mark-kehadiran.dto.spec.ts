import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { MarkKehadiranDto } from './mark-kehadiran.dto';

function errorsFor(input: unknown) {
  return validateSync(plainToInstance(MarkKehadiranDto, input), { whitelist: true });
}

describe('MarkKehadiranDto', () => {
  it('accepts a normal QR token', () => {
    expect(errorsFor({ token: 'qrcode123' })).toHaveLength(0);
  });

  it('rejects missing, non-string, control-char and oversized tokens', () => {
    expect(errorsFor({})).not.toHaveLength(0);
    expect(errorsFor({ token: 123 })).not.toHaveLength(0);
    expect(errorsFor({ token: { x: 1 } })).not.toHaveLength(0);
    expect(errorsFor({ token: 'abc\r\ndef' })).not.toHaveLength(0);
    expect(errorsFor({ token: 'x'.repeat(4097) })).not.toHaveLength(0);
  });
});
