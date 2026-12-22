import 'reflect-metadata';
import { fc } from '../../test/fast-check';
import { StaleUpstreamError } from '../upstream/stale-classification';
import { InMemoryNotificationStore } from './notification-store';
import { NotificationsPoller } from './poller.service';

const START = 1_756_000_000_000;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const REMIND_EVERY = 3 * DAY;

type Upstream = 'ok' | 'dead' | 'down';

/** Upstream slice that answers according to the state picked for this cycle. */
function slice(state: () => Upstream, service: 'Kulon' | 'Siap') {
  return () =>
    state() === 'ok'
      ? Promise.resolve([])
      : Promise.reject(
          new StaleUpstreamError(
            service,
            state() === 'dead' ? 'login-redirect' : 'fetch-threw',
          ),
        );
}

const upstream = fc.constantFrom<Upstream>('ok', 'dead', 'dead', 'down');
const cycle = fc.record({
  // Ordinary 15-minute cycles, plus gaps that land around the 3-day limit.
  waitMs: fc.oneof(
    fc.constant(15 * MINUTE),
    fc.integer({ min: 1, max: 4 * DAY }),
    fc.integer({ min: REMIND_EVERY - 2, max: REMIND_EVERY + 2 }),
  ),
  kulon: upstream,
  siap: upstream,
});

describe('re-login reminder (random cycles)', () => {
  beforeEach(() => jest.spyOn(Math, 'random').mockReturnValue(0)); // no jitter
  afterEach(() => jest.restoreAllMocks());

  it('reminds at most once per 3 days while a session is dead, and again after a recovery', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(cycle, { minLength: 1, maxLength: 30 }),
        async (cycles) => {
          let now = START;
          let current = cycles[0];
          let pushes = 0;
          const store = new InMemoryNotificationStore(() => now);
          await store.addDeviceToken('u1', 'tok');
          const poller = new NotificationsPoller(
            {
              listBySub: () =>
                Promise.resolve([
                  {
                    clientId: 'c',
                    sessionGeneration: 'a'.repeat(32),
                    capturedAt: START,
                  },
                ]),
            } as never,
            store,
            { getAllAssignments: slice(() => current.kulon, 'Kulon') } as never,
            { getJadwal: slice(() => current.siap, 'Siap') } as never,
            {
              sendEach: () => {
                pushes += 1;
                return Promise.resolve({ invalidTokens: [] });
              },
            } as never,
            { configured: false } as never,
            { get: () => undefined } as never,
            {} as never,
          );

          // Model: the time of the last reminder, forgotten once the user recovers.
          let remindedAt: number | null = null;
          for (current of cycles) {
            now += current.waitMs;
            const states = [current.kulon, current.siap];
            const before = pushes;
            await poller.runCycle(now);

            const due: boolean =
              states.includes('dead') &&
              !states.includes('down') &&
              (remindedAt === null || now - remindedAt > REMIND_EVERY);
            expect(pushes - before).toBe(due ? 1 : 0);

            if (due) remindedAt = now;
            else if (states.includes('ok') && !states.includes('dead'))
              remindedAt = null;
          }
        },
      ),
    );
  });
});
