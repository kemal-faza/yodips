import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PairingController } from './pairing.controller';
import { PairingService } from './pairing.service';
import { ConsumeDto } from './dto/pair.dto';
import { JwtAuthGuard } from '../auth/jwt-auth.guard';
import { SessionStore } from '../session/session-store';

/** Mock ExecutionContext minimal utk JwtAuthGuard. */
function ctxWith(req: any): any {
  return { switchToHttp: () => ({ getRequest: () => req }) };
}

describe('PairingController', () => {
  let controller: PairingController;
  const pairing = { requestPairing: jest.fn(), consume: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module = await Test.createTestingModule({
      controllers: [PairingController],
      providers: [{ provide: PairingService, useValue: pairing }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();
    controller = module.get(PairingController);
  });

  it('pair/request meneruskan sub+clientId+generation dari JWT guard', async () => {
    pairing.requestPairing.mockResolvedValue({ code: 'ABCD1234', qrUrl: 'u', expiresAt: 1 });
    const gen = 'a'.repeat(32);
    const res = await controller.request({
      user: { sub: 'NIM1', clientId: 'client-a', sessionGeneration: gen },
    } as any);
    expect(pairing.requestPairing).toHaveBeenCalledWith({
      sub: 'NIM1',
      clientId: 'client-a',
      sessionGeneration: gen,
    });
    expect(res.code).toBe('ABCD1234');
  });

  it('pair/request tanpa generation → 401 SESSION_DEAD (tidak diteruskan)', async () => {
    await expect(controller.request({ user: { sub: 'NIM1' } } as any)).rejects.toMatchObject({
      status: 401,
      response: { code: 'SESSION_DEAD' },
    });
    expect(pairing.requestPairing).not.toHaveBeenCalled();
  });

  it('pair/request tanpa clientId → 401 SESSION_DEAD (tidak diteruskan)', async () => {
    const gen = 'a'.repeat(32);
    await expect(
      controller.request({ user: { sub: 'NIM1', sessionGeneration: gen } } as any),
    ).rejects.toMatchObject({
      status: 401,
      response: { code: 'SESSION_DEAD' },
    });
    expect(pairing.requestPairing).not.toHaveBeenCalled();
  });

  it('pair/consume meneruskan dto.code + clientId ke service', async () => {
    pairing.consume.mockResolvedValue({ accessToken: 'j', hasKulon: true, hasSiap: true });
    const res = await controller.consume({ code: 'abcd1234' } as any);
    expect(pairing.consume).toHaveBeenCalledWith('abcd1234', undefined);
    expect(res.accessToken).toBe('j');
  });

  it('pair/consume meneruskan clientId perangkat baru bila DTO menyertakannya', async () => {
    pairing.consume.mockResolvedValue({ accessToken: 'j', hasKulon: true, hasSiap: true });
    await controller.consume({ code: 'abcd1234', clientId: 'pair-client' } as any);
    expect(pairing.consume).toHaveBeenCalledWith('abcd1234', 'pair-client');
  });

  it('pair/status meneruskan sub + code ke service (JWT-guarded)', async () => {
    pairing.statusFor = jest
      .fn()
      .mockResolvedValue({ status: 'pending', expiresAt: 123 });
    const res = await controller.status(
      { user: { sub: 'NIM1' } } as any,
      'abcd1234',
    );
    expect(pairing.statusFor).toHaveBeenCalledWith('NIM1', 'abcd1234');
    expect(res.status).toBe('pending');
  });

  it('pair/status tanpa query code → invalid, bukan 500', async () => {
    pairing.statusFor = jest.fn().mockResolvedValue({ status: 'invalid' });
    await expect(
      controller.status({ user: { sub: 'NIM1' } } as any, undefined),
    ).resolves.toEqual({ status: 'invalid' });
    expect(pairing.statusFor).toHaveBeenCalledWith('NIM1', '');
  });

  it('pair/status dengan query array (?code=a&code=b) tidak error 500', async () => {
    pairing.statusFor = jest.fn().mockResolvedValue({ status: 'invalid' });
    await expect(
      controller.status({ user: { sub: 'NIM1' } } as any, ['a', 'b']),
    ).resolves.toEqual({ status: 'invalid' });
    expect(pairing.statusFor).toHaveBeenCalledWith('NIM1', '');
  });

  it('consume dibatasi 10 percobaan per menit', () => {
    // @nestjs/throttler v6 tidak mengekspor THROTTLER_LIMIT dari entrypoint;
    // decorator menyimpan metadata di descriptor.value (fungsi method).
    const limit = Reflect.getMetadata(
      'THROTTLER:LIMITdefault',
      PairingController.prototype.consume,
    );
    expect(limit).toBe(10);
  });

  it('DTO tanpa code ditolak ValidationPipe (400, bukan 500)', async () => {
    const pipe = new ValidationPipe({ whitelist: true });
    await expect(
      pipe.transform({} as any, {
        type: 'body',
        metatype: ConsumeDto,
      }),
    ).rejects.toThrow();
  });

  it('round-trip: JWT via=pair (clientId + sessionGeneration) dari JwtModule ter-pin LOLOS JwtAuthGuard asli — SessionStore DI resolves', async () => {
    const SECRET = 's'.repeat(32);
    const gen = '9'.repeat(32);
    const records = new Map<string, any>([
      [
        'X:client-a',
        {
          identity: 'X',
          clientId: 'client-a',
          ssoCookie: '',
          microsoftCookie: '',
          kulonCookie: 'K',
          siapCookie: '',
          capturedAt: Date.now(),
          sessionGeneration: gen,
        },
      ],
    ]);
    const fakeStore = {
      set: async (session: any) => {
        records.set(`${session.identity}:${session.clientId}`, session);
      },
      getIfGeneration: async (ref: {
        sub: string;
        clientId: string;
        sessionGeneration: string;
      }) => {
        const rec = records.get(`${ref.sub}:${ref.clientId}`) ?? null;
        if (!rec || rec.sessionGeneration !== ref.sessionGeneration) return null;
        return rec;
      },
      replaceIfUnchanged: async () => 'dead',
      clearIfGeneration: async () => true,
      listBySub: async (sub: string) =>
        [...records.values()].filter((s) => s.identity === sub),
      clearAllForSub: async (sub: string) => {
        let cleared = 0;
        for (const [key, s] of records) {
          if (s.identity !== sub) continue;
          records.delete(key);
          cleared += 1;
        }
        return cleared;
      },
      all: async () => [...records.values()],
      migrateLegacyKeys: async () => ({ scanned: 0, migrated: 0 }),
    };
    const module = await Test.createTestingModule({
      controllers: [PairingController],
      imports: [
        // Pin identik bentuk AuthModule (iss/aud/alg) — register() sinkron agar
        // tidak butuh resolusi ConfigService lintas dynamic-module di test.
        JwtModule.register({
          secret: SECRET,
          signOptions: { expiresIn: '1h', algorithm: 'HS256', issuer: 'yodips', audience: 'yodips-web' },
        }),
      ],
      providers: [
        JwtAuthGuard,
        { provide: PairingService, useValue: pairing },
        { provide: SessionStore, useValue: fakeStore },
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) => {
              if (k === 'JWT_SECRET') return SECRET;
              if (k === 'SESSION_LEGACY_CLIENT_ENABLED') return true;
              return undefined;
            },
          },
        },
      ],
    }).compile();

    const jwt = module.get(JwtService);
    const guard = module.get(JwtAuthGuard);
    // The token carries the device's clientId; the guard resolves the exact
    // `X:client-a` record and its generation.
    const token = await jwt.signAsync({
      sub: 'X',
      clientId: 'client-a',
      via: 'pair',
      sessionGeneration: gen,
    });
    const req: any = { headers: { authorization: `Bearer ${token}` } };
    await expect(guard.canActivate(ctxWith(req))).resolves.toBe(true);
    expect(req.user.clientId).toBe('client-a');
  });
});
