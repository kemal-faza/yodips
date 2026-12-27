import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { HandoffDto } from './handoff.dto';

function errorsFor(input: Record<string, unknown>) {
  const dto = plainToInstance(HandoffDto, input);
  return validateSync(dto, { whitelist: true });
}

describe('HandoffDto', () => {
  it('accepts bounded printable cookie headers and strips unknown identity', () => {
    const dto = plainToInstance(HandoffDto, {
      kulonCookie: 'MoodleSession=abc',
      ssoCookie: 'ci_session_sso=def',
      siapCookie: '',
      identity: 'spoofed',
    });
    expect(validateSync(dto, { whitelist: true })).toHaveLength(0);
    expect((dto as any).identity).toBeUndefined();
  });

  it('rejects oversized cookies and CR/LF injection', () => {
    expect(errorsFor({ kulonCookie: 'a'.repeat(8193) })).not.toHaveLength(0);
    expect(errorsFor({ kulonCookie: 'MoodleSession=ok\r\nX-Evil: 1' })).not.toHaveLength(0);
    expect(errorsFor({ kulonCookie: '' })).not.toHaveLength(0);
    expect(
      errorsFor({ kulonCookie: 'MoodleSession=ok', siapCookie: 'x'.repeat(8193) }),
    ).not.toHaveLength(0);
  });
});
