import 'reflect-metadata';
import { InMemoryDataCache } from '../cache/in-memory-data.cache';
import { KulonService } from './kulon.service';
import { KulonUpstreamSession } from './kulon-upstream.session';
import type { SessionStore } from '../session/session-store';

const GEN = 'a'.repeat(32);
const ref = { sub: 'u1', clientId: 'client-a', sessionGeneration: GEN };

/** Empty enrolment: the cold path completes without per-course page fetches. */
function timelineAjax(): Promise<unknown> {
  return Promise.resolve({ courses: [] });
}

describe('KulonService lazy session resolution on cache hit', () => {
  let store: { getIfGeneration: jest.Mock };
  let seam: KulonUpstreamSession;
  let svc: KulonService;
  let resolveSesskey: jest.SpyInstance;

  beforeEach(() => {
    store = {
      getIfGeneration: jest.fn().mockResolvedValue({
        identity: 'u1',
        clientId: 'client-a',
        kulonCookie: 'MoodleSession=AAA',
        siapCookie: '',
        ssoCookie: '',
        microsoftCookie: '',
        capturedAt: Date.now(),
        sessionGeneration: GEN,
      }),
    };
    const cache = new InMemoryDataCache(60_000);
    seam = new KulonUpstreamSession(store as unknown as SessionStore, cache);
    resolveSesskey = jest
      .spyOn(
        seam as unknown as { resolveSesskey: () => Promise<string> },
        'resolveSesskey',
      )
      .mockResolvedValue('sk');
    jest.spyOn(seam, 'ajax').mockImplementation(timelineAjax);
    jest
      .spyOn(global, 'fetch')
      .mockRejectedValue(new Error('no network in test'));
    svc = new KulonService(
      store as unknown as SessionStore,
      cache,
      undefined,
      seam,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['getCourseSummary', (s: KulonService) => s.getCourseSummary(ref)],
    ['getAllAssignments', (s: KulonService) => s.getAllAssignments(ref)],
    ['getCourses', (s: KulonService) => s.getCourses(ref)],
  ])(
    '%s: a fresh cache hit never reads the session or resolves the sesskey',
    async (_name, call) => {
      await call(svc); // cold: populates the cache
      expect(resolveSesskey).toHaveBeenCalledTimes(1);

      resolveSesskey.mockClear();
      store.getIfGeneration.mockClear();
      await call(svc); // fresh hit

      expect(resolveSesskey).not.toHaveBeenCalled();
      expect(store.getIfGeneration).not.toHaveBeenCalled();
    },
  );
});
