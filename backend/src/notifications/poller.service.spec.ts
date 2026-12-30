import 'reflect-metadata';
import { HttpException, HttpStatus } from '@nestjs/common';
import { NotificationsPoller } from './poller.service';
import { InMemoryNotificationStore } from './notification-store';
import { CycleSendBudget } from './web-push.service';
import { KulonAssignment } from '../kulon/kulon.service';
import { SiapJadwal } from '../siap/siap.service';
import { StaleUpstreamError } from '../upstream/stale-classification';
import type { CapturedSession } from '../session/session-contract';
const NOW = 1_756_000_000_000;
// Di luar jendela deadline 24 jam — dipakai test yang BUKAN tentang deadline
// agar findDueSoon tidak menambah push "Deadline 24 jam" ke f.sent.
const DUE_FAR_SEC = Math.floor(NOW / 1000) + 72 * 3600;
const SESSION_GEN = 'a'.repeat(32);

/** One live device record; the poller selects it through withFirstLive. */
function sessionFor(clientId: string, capturedAt = NOW): CapturedSession {
  return {
    identity: 'u1',
    clientId,
    ssoCookie: 'ci_session_sso=x',
    microsoftCookie: '',
    kulonCookie: 'MoodleSession=x',
    siapCookie: 'sia_app_session=x',
    capturedAt,
    sessionGeneration: SESSION_GEN,
  };
}

const A = (id: number, over: Partial<KulonAssignment> = {}): KulonAssignment => ({
  id,
  name: `Tugas ${id}`,
  module: 'assign',
  eventType: 'due',
  duedate: Math.floor(NOW / 1000) + 3600,
  overdue: false,
  course: 'PWL',
  courseId: 10,
  assignmentId: 100 + id,
  courseModuleId: 1000 + id,
  submissionStatus: 'not_submitted',
  ...over,
});

const J = (tanggal: string): SiapJadwal => ({
  kode: 'MIK1', hari: 'Senin', matakuliah: 'PM', ruang: 'A301', waktu: '09:40', sks: 3, tanggal,
});

function makeFakes(now: () => number = () => NOW) {
  const store = new InMemoryNotificationStore(now);
  // Background poller owns no JWT: withFirstLive resolves a per-device ref from
  // this store, then the poller calls the token-facing, ref-scoped APIs.
  const sessionStore = {
    sessions: [sessionFor('client-a')],
    listBySub: async (_sub: string): Promise<CapturedSession[]> =>
      sessionStore.sessions,
  };
  const kulon = { getAllAssignments: async (): Promise<KulonAssignment[]> => [] };
  const siap = { getJadwal: async (): Promise<SiapJadwal[]> => [] };
  const sent: Array<{ tokens: string[]; title: string }> = [];
  const fcm = {
    configured: true,
    sendEach: async (tokens: string[], msg: { title: string }) => {
      sent.push({ tokens, title: msg.title });
      return { invalidTokens: [] };
    },
  };
  const webSent: Array<{ subs: unknown[]; title: string }> = [];
  const webPush = {
    configured: false,
    publicKey: '',
    send: async (subs: unknown[], msg: { title: string }) => {
      webSent.push({ subs, title: msg.title });
      return { invalid: [] };
    },
  };
  const poller = new NotificationsPoller(
    sessionStore as any,
    store,
    kulon as any,
    siap as any,
    fcm as any,
    webPush as any,
    { get: () => undefined } as any, // ConfigService — tak dipakai runCycle
    {} as any,                       // SchedulerRegistry — tak dipakai runCycle
  );
  return { store, sessionStore, kulon, siap, sent, fcm, webSent, webPush, poller };
}

describe('NotificationsPoller.runCycle', () => {
  let mathRandom: jest.SpyInstance;
  beforeEach(() => {
    mathRandom = jest.spyOn(global.Math, 'random').mockReturnValue(0); // jitter 0
  });
  afterEach(() => mathRandom.mockRestore());

  it.each([
    [2, 60_000],
    [20, 60_000],
    [100, 12_000],
  ])('jeda untuk %i pelanggan paling lama %i ms', async (count, maxMs) => {
    const f = makeFakes();
    for (let i = 0; i < count; i += 1) await f.store.addDeviceToken(`u${i}`, `tok${i}`);
    mathRandom.mockReturnValue(1);
    const sleep = jest
      .spyOn(f.poller as unknown as { sleep: (ms: number) => Promise<void> }, 'sleep')
      .mockResolvedValue();

    await f.poller.runCycle(NOW);

    expect(sleep.mock.calls.map(([ms]) => ms)).toEqual(Array(count).fill(maxMs));
  });

  it('baseline pertama: tanpa push, snapshot tersimpan', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    f.siap.getJadwal = async () => [J('2026-08-17')];
    await f.store.addDeviceToken('u1', 'tok');

    const sum = await f.poller.runCycle(NOW);

    expect(sum.usersChecked).toBe(1);
    expect(sum.pushesSent).toBe(0);
    expect(f.sent).toHaveLength(0);
    expect(await f.store.getSnapshot('u1', 'assignments')).toHaveLength(1);
    expect(await f.store.getSnapshot('u1', 'jadwal')).toHaveLength(1);
  });

  it('tugas baru -> push new_task', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addDeviceToken('u1', 'tok');
    await f.poller.runCycle(NOW);

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    const sum = await f.poller.runCycle(NOW);

    expect(sum.pushesSent).toBe(1);
    expect(f.sent[0]).toMatchObject({ title: 'Tugas baru', tokens: ['tok'] });
  });

  it('sesi stale -> push re-login SEKALI; siklus berikut tidak dobel', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => {
      throw new HttpException({ message: 'expired' }, HttpStatus.UNAUTHORIZED);
    };
    await f.store.addDeviceToken('u1', 'tok');

    await f.poller.runCycle(NOW);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].title).toBe('Sesi berakhir');
    expect(await f.store.getReloginFlagged('u1')).toBe(true);

    await f.poller.runCycle(NOW);
    expect(f.sent).toHaveLength(1);
  });

  it('Kulon tetap mati -> diingatkan lagi setelah 3 hari, tidak sebelumnya', async () => {
    const CYCLE_MS = 15 * 60_000;
    let now = NOW;
    const f = makeFakes(() => now);
    f.kulon.getAllAssignments = () =>
      Promise.reject(new StaleUpstreamError('Kulon', 'redirect-loop'));
    await f.store.addDeviceToken('u1', 'tok');

    const remindedAt: number[] = [];
    for (; now <= NOW + 7 * 24 * 3600_000; now += CYCLE_MS) {
      const before = f.sent.length;
      await f.poller.runCycle(now);
      if (f.sent.length > before) remindedAt.push(now - NOW);
    }

    // Penanda habis TEPAT 3 hari setelah push, jadi siklus berikutnya mengirim.
    const every = 3 * 24 * 3600_000 + CYCLE_MS;
    expect(remindedAt).toEqual([0, every, 2 * every]);
    expect(f.sent.every((s) => s.title === 'Sesi berakhir')).toBe(true);
  });

  it('login ulang lalu mati lagi -> langsung diingatkan, tidak menunggu 3 hari', async () => {
    const f = makeFakes();
    const dead = () =>
      Promise.reject(new StaleUpstreamError('Kulon', 'redirect-loop'));
    await f.store.addDeviceToken('u1', 'tok');
    f.kulon.getAllAssignments = dead;
    await f.poller.runCycle(NOW);

    f.kulon.getAllAssignments = () => Promise.resolve([]);
    await f.poller.runCycle(NOW);
    f.kulon.getAllAssignments = dead;
    await f.poller.runCycle(NOW);

    expect(f.sent.map((s) => s.title)).toEqual([
      'Sesi berakhir',
      'Sesi berakhir',
    ]);
  });

  it('sesi pulih -> flag direset', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => {
      throw new HttpException({ message: 'expired' }, HttpStatus.UNAUTHORIZED);
    };
    await f.store.addDeviceToken('u1', 'tok');
    await f.poller.runCycle(NOW);

    f.kulon.getAllAssignments = async () => [A(1)];
    await f.poller.runCycle(NOW);

    expect(await f.store.getReloginFlagged('u1')).toBe(false);
  });

  it('upstream error non-stale -> skip diam, snapshot lama tak tersentuh', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addDeviceToken('u1', 'tok');
    await f.poller.runCycle(NOW);

    f.kulon.getAllAssignments = async () => {
      throw new HttpException({ message: 'boom' }, HttpStatus.BAD_GATEWAY);
    };
    const sum = await f.poller.runCycle(NOW);

    expect(sum.pushesSent).toBe(0);
    expect(f.sent).toHaveLength(0);
    expect(await f.store.getSnapshot('u1', 'assignments')).toEqual([A(1, { duedate: DUE_FAR_SEC })]);
  });

  it('upstream skip log is fixed and contains no subject or error details', async () => {
    const f = makeFakes();
    const subject = '12345678901234';
    const secret = new Error('cookie=sia_app_session=SECRET nim=12345678901234');
    const warn = jest
      .spyOn((f.poller as any).logger, 'warn')
      .mockImplementation(() => undefined);
    f.kulon.getAllAssignments = async () => {
      throw secret;
    };
    await f.store.addDeviceToken(subject, 'tok');

    await f.poller.runCycle(NOW);

    expect(warn).toHaveBeenCalledWith('[notification.poll] user_skipped');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(subject);
    expect(JSON.stringify(warn.mock.calls)).not.toContain('SECRET');
    expect(JSON.stringify(warn.mock.calls)).not.toContain(secret.message);
    warn.mockRestore();
  });

  it('reschedule -> push sekali; diff identik tak dikirim ulang', async () => {
    const f = makeFakes();
    f.siap.getJadwal = async () => [J('2026-08-17')];
    await f.store.addDeviceToken('u1', 'tok');
    await f.poller.runCycle(NOW);

    f.siap.getJadwal = async () => [J('2026-08-19')];
    await f.poller.runCycle(NOW);
    expect(f.sent.filter((s) => s.title === 'Jadwal berubah')).toHaveLength(1);

    await f.poller.runCycle(NOW); // snapshot kini sama dgn fetch
    expect(f.sent.filter((s) => s.title === 'Jadwal berubah')).toHaveLength(1);
  });

  it('deadline in-window dipush sekali lalu dedup', async () => {
    const f = makeFakes();
    const soon = Math.floor(NOW / 1000) + 3600;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: soon })];
    await f.store.addDeviceToken('u1', 'tok');

    await f.poller.runCycle(NOW); // baseline + deadline terdeteksi langsung
    expect(f.sent.filter((s) => s.title === 'Deadline 24 jam')).toHaveLength(1);

    await f.poller.runCycle(NOW);
    expect(f.sent.filter((s) => s.title === 'Deadline 24 jam')).toHaveLength(1);
  });

  it('user tanpa token dilewati; token invalid diprune', async () => {
    const f = makeFakes();
    f.kulon.getAllAssignments = async () => [A(1)];

    const none = await f.poller.runCycle(NOW); // belum ada subs
    expect(none.usersChecked).toBe(0);

    await f.store.addDeviceToken('u1', 'bad-tok');
    (f as any).fcm.sendEach = async () => ({ invalidTokens: ['bad-tok'] });
    await f.poller.runCycle(NOW);
    expect(await f.store.getDeviceTokens('u1')).toEqual([]);
    expect(await f.store.listSubsWithTokens()).toEqual([]);
  });

  it('running-flag mencegah overlap', async () => {
    const f = makeFakes();
    f.poller.running = true;
    const sum = await f.poller.runCycle(NOW);
    expect(sum.usersChecked).toBe(0);
    f.poller.running = false;
  });

  it('web-only user (0 FCM token, 1 web sub) TIDAK early-return -> webPush.send dipanggil', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = true;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addWebSubscription('u1', {
      endpoint: 'https://pusher/abc',
      p256dh: 'pk',
      auth: 'auth',
    });
    await f.poller.runCycle(NOW); // baseline

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    const sum = await f.poller.runCycle(NOW);

    expect(sum.usersChecked).toBe(1);
    expect(f.webSent).toHaveLength(1);
    expect(f.webSent[0].subs).toHaveLength(1);
    expect(f.webSent[0].title).toBe('Tugas baru');
    // FCM OK dipanggil namun template kosong (tidak ada token); real impl no-op.
    expect(f.sent[0].tokens).toEqual([]);
  });

  it('user dgn kedua token + web sub -> FCM & web sama-sama terkirim', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = true;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addDeviceToken('u1', 'tok');
    await f.store.addWebSubscription('u1', {
      endpoint: 'https://pusher/abc',
      p256dh: 'pk',
      auth: 'auth',
    });
    await f.poller.runCycle(NOW); // baseline

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    const sum = await f.poller.runCycle(NOW);

    expect(sum.pushesSent).toBe(1);
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0].tokens).toEqual(['tok']);
    expect(f.webSent).toHaveLength(1);
    expect(f.webSent[0].subs).toHaveLength(1);
  });

  it('invalid web sub (statusCode 410) -> removeWebSubscription dipanggil', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = true;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    const sub1 = { endpoint: 'https://pusher/bad', p256dh: 'pk', auth: 'auth' };
    const sub2 = { endpoint: 'https://pusher/ok', p256dh: 'pk', auth: 'auth' };
    await f.store.addWebSubscription('u1', sub1);
    await f.store.addWebSubscription('u1', sub2);
    await f.poller.runCycle(NOW); // baseline

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    (f as any).webPush.send = async () => ({ invalid: [sub1] });
    await f.poller.runCycle(NOW);

    expect(await f.store.getWebSubscriptions('u1')).toEqual([sub2]);
    expect(await f.store.listSubsWithWeb()).toEqual(['u1']);
  });

  it('web-only user tanpa webPush.configured -> web tidak dikirim (no-op)', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = false;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addWebSubscription('u1', {
      endpoint: 'https://pusher/abc',
      p256dh: 'pk',
      auth: 'auth',
    });
    await f.poller.runCycle(NOW);

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    const sum = await f.poller.runCycle(NOW);

    expect(sum.usersChecked).toBe(1);
    expect(f.webSent).toHaveLength(0);
  });

  it('runCycle owns ONE budget and passes the SAME instance to every web delivery', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = true;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    await f.store.addWebSubscription('u1', {
      endpoint: 'https://pusher/a', p256dh: 'pk', auth: 'auth',
    });
    await f.store.addWebSubscription('u2', {
      endpoint: 'https://pusher/b', p256dh: 'pk', auth: 'auth',
    });
    const seenBudgets: unknown[] = [];
    (f as any).webPush.send = async (
      _subs: unknown, _msg: unknown, budget: unknown,
    ) => {
      seenBudgets.push(budget);
      return { invalid: [] };
    };
    const override = new CycleSendBudget(50);
    await f.poller.runCycle(NOW, undefined, override); // baseline (no events)

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    await f.poller.runCycle(NOW, undefined, override); // one new-task event per user

    expect(seenBudgets.length).toBeGreaterThan(0);
    for (const b of seenBudgets) {
      expect(b).toBe(override); // same instance threaded through every deliver()
    }
  });

  it('exhausted cycle budget gates ONLY Web Push; FCM delivery is independent and pushesSent counts event deliveries', async () => {
    const f = makeFakes();
    (f as any).webPush.configured = true;
    f.kulon.getAllAssignments = async () => [A(1, { duedate: DUE_FAR_SEC })];
    // u1 has BOTH an FCM token and a web subscription; u2 has only a web sub —
    // so an exhausted budget must suppress u1's AND u2's web delivery while
    // u1's FCM (independent, multicast) still goes out.
    await f.store.addDeviceToken('u1', 'tok-u1');
    await f.store.addWebSubscription('u1', {
      endpoint: 'https://pusher/u1', p256dh: 'pk', auth: 'auth',
    });
    await f.store.addWebSubscription('u2', {
      endpoint: 'https://pusher/u2', p256dh: 'pk', auth: 'auth',
    });
    await f.poller.runCycle(NOW); // baseline snapshots

    f.kulon.getAllAssignments = async () => [
      A(1, { duedate: DUE_FAR_SEC }),
      A(2, { duedate: DUE_FAR_SEC }),
    ];
    const sum = await f.poller.runCycle(NOW, undefined, new CycleSendBudget(0)); // pre-exhausted

    expect(f.webSent).toHaveLength(0); // NO web delivery at all this cycle
    // FCM is independent of the web budget: u1's event still fans out to FCM
    // (the fake records u2's web-only event as an FCM batch with zero tokens —
    // deliver() always runs sendEach; the real FCM service no-ops on empty).
    expect(f.sent).toHaveLength(2);
    expect(f.sent[0]).toMatchObject({ title: 'Tugas baru', tokens: ['tok-u1'] });
    expect(f.sent[1]).toMatchObject({ title: 'Tugas baru', tokens: [] });
    // pushesSent = event deliveries (FCM multicast batches), NOT device/web
    // sends: TWO events were delivered this cycle (u1 FCM-only + u2 web-only
    // with the web batch budget-dropped), each counting 1.
    expect(sum.pushesSent).toBe(2);
  });

  it('slice Kulon stale tidak memblokir event SIAP; re-login tetap dikirim SEKALI', async () => {
    const f = makeFakes();
    f.siap.getJadwal = async () => [J('2026-08-17')];
    await f.store.addDeviceToken('u1', 'tok');
    await f.poller.runCycle(NOW); // baseline jadwal

    f.kulon.getAllAssignments = async () => {
      throw new StaleUpstreamError('Kulon', 'login-redirect');
    };
    f.siap.getJadwal = async () => [J('2026-08-19')];
    await f.poller.runCycle(NOW);

    // Slice SIAP tetap diproses walau Kulon stale ...
    expect(f.sent.filter((s) => s.title === 'Jadwal berubah')).toHaveLength(1);
    // ... dan re-login tetap dikirim untuk slice yang benar-benar mati.
    expect(f.sent.filter((s) => s.title === 'Sesi berakhir')).toHaveLength(1);

    // Episode yang sama tidak memicu push re-login kedua walau Kulon masih stale.
    await f.poller.runCycle(NOW);
    expect(f.sent.filter((s) => s.title === 'Sesi berakhir')).toHaveLength(1);
  });

  it('perangkat terbaru stale -> fallback ke perangkat live yang lebih lama', async () => {
    const f = makeFakes();
    f.sessionStore.sessions = [
      sessionFor('client-old', NOW - 1_000),
      sessionFor('client-new', NOW),
    ];
    const tried: string[] = [];
    (f.kulon as any).getAllAssignments = async (ref: { clientId: string }) => {
      tried.push(ref.clientId);
      if (ref.clientId === 'client-new') {
        throw new StaleUpstreamError('Kulon', 'login-redirect');
      }
      return [A(1, { duedate: DUE_FAR_SEC })];
    };
    await f.store.addDeviceToken('u1', 'tok');

    const sum = await f.poller.runCycle(NOW);

    expect(tried).toEqual(['client-new', 'client-old']);
    expect(sum.pushesSent).toBe(0); // device lama menghasilkan baseline, bukan error
    expect(await f.store.getSnapshot('u1', 'assignments')).toHaveLength(1);
    expect(f.sent.filter((s) => s.title === 'Sesi berakhir')).toHaveLength(0);
  });
});

describe('NotificationsPoller.onApplicationBootstrap', () => {
  function makeBootstrapPoller(opts: {
    fcmConfigured: boolean;
    webPushConfigured: boolean;
    sched?: { addCronJob: jest.Mock };
  }) {
    const f = makeFakes();
    (f as any).fcm.configured = opts.fcmConfigured;
    (f as any).webPush.configured = opts.webPushConfigured;
    const addCronJob = opts.sched?.addCronJob ?? jest.fn();
    const poller = new NotificationsPoller(
      f.sessionStore as any,
      f.store,
      f.kulon as any,
      f.siap as any,
      f.fcm as any,
      f.webPush as any,
      {
        get: (key: string) =>
          key === 'NOTIFICATIONS_ENABLED' ? true : undefined,
      } as any,
      { addCronJob } as any,
    );
    return { f, addCronJob, poller };
  }

  it('poller mati bila FCM & Web Push sama-sama belum configured', () => {
    const { addCronJob, poller } = makeBootstrapPoller({
      fcmConfigured: false,
      webPushConfigured: false,
    });
    poller.onApplicationBootstrap();
    expect(addCronJob).not.toHaveBeenCalled();
  });

  it('poller mulai bila webPush configured meski FCM tidak', () => {
    const { addCronJob, poller } = makeBootstrapPoller({
      fcmConfigured: false,
      webPushConfigured: true,
    });
    poller.onApplicationBootstrap();
    expect(addCronJob).toHaveBeenCalledTimes(1);
    // hentikan cron real supaya tak ada timer menggantung
    const job = addCronJob.mock.calls[0][1];
    job.stop();
  });

  it('poller mulai bila FCM configured (regresi) — cron dijadwalkan', () => {
    const { addCronJob, poller } = makeBootstrapPoller({
      fcmConfigured: true,
      webPushConfigured: false,
    });
    poller.onApplicationBootstrap();
    expect(addCronJob).toHaveBeenCalledTimes(1);
    const job = addCronJob.mock.calls[0][1];
    job.stop();
  });

  it('outer cycle failure log is fixed and contains no error details', async () => {
    const { addCronJob, poller, f } = makeBootstrapPoller({
      fcmConfigured: true,
      webPushConfigured: false,
    });
    const secret = new Error('cookie=sia_app_session=SECRET nim=12345678901234');
    const error = jest
      .spyOn((poller as any).logger, 'error')
      .mockImplementation(() => undefined);
    f.store.listSubsWithTokens = async () => {
      throw secret;
    };

    poller.onApplicationBootstrap();
    const job = addCronJob.mock.calls[0][1];
    job.stop();
    job.fireOnTick();
    await new Promise<void>((resolve) => setImmediate(resolve));

    expect(error).toHaveBeenCalledWith('[notification.poll] cycle_failed');
    expect(JSON.stringify(error.mock.calls)).not.toContain('SECRET');
    expect(JSON.stringify(error.mock.calls)).not.toContain('12345678901234');
    expect(JSON.stringify(error.mock.calls)).not.toContain(secret.message);
    error.mockRestore();
  });
});
