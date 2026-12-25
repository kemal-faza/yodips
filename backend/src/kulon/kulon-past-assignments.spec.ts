import 'reflect-metadata';
import { InMemoryDataCache } from '../cache/in-memory-data.cache';
import { markCacheStorageFailure } from '../cache/data-cache';
import type { SessionStore } from '../session/session-store';
import { KulonService } from './kulon.service';
import type { KulonUpstreamSession } from './kulon-upstream.session';

const ref = {
  sub: 'u1',
  clientId: 'client-a',
  sessionGeneration: 'a'.repeat(32),
};
const HOUR = 3_600_000;
const START = Date.UTC(2026, 11, 1, 3); // 1 December 2026, 10:00 WIB
const ACTIVE = 1;
const PAST = 2;

function assignPage(cmid: number, due: string, submission: string): string {
  return `<tr><td class="cell c1"><a href="https://kulon2.undip.ac.id/mod/assign/view.php?id=${cmid}">Tugas ${cmid}</a></td>
    <td class="cell c2">${due}</td><td class="cell c3">${submission}</td></tr>`;
}

describe('KulonService assignments of past courses', () => {
  let clock: number;
  let pages: Record<string, string | Error>;
  let inprogress: number[];
  let fetched: string[];
  let cache: InMemoryDataCache;
  let service: KulonService;

  /** Course ids whose assignment index was requested since the last call. */
  const refresh = async (afterMs: number) => {
    clock += afterMs;
    fetched = [];
    const rows = await service.getAllAssignments(ref);
    return { rows, assignFetches: fetched.filter((u) => u.includes('assign')) };
  };

  beforeEach(() => {
    clock = START;
    fetched = [];
    inprogress = [ACTIVE];
    pages = {
      [`assign/index.php?id=${ACTIVE}`]: assignPage(11, '20 November 2026, 23:59', 'Submitted for grading'),
      [`assign/index.php?id=${PAST}`]: assignPage(22, '20 May 2026, 23:59', 'Submitted for grading'),
    };
    jest.spyOn(Date, 'now').mockImplementation(() => clock);
    jest.spyOn(global, 'fetch').mockImplementation((input) => {
      const url = String(input).split('/mod/')[1];
      fetched.push(url);
      const page = pages[url] ?? '';
      if (page instanceof Error) return Promise.reject(page);
      return Promise.resolve({
        ok: true,
        status: 200,
        url: String(input),
        text: () => Promise.resolve(page),
      } as Response);
    });
    const course = (id: number) => ({ id, fullname: `Course ${id}`, shortname: `C${id}` });
    const upstream = {
      getContextForSession: () => Promise.resolve({ cookie: 'c', sesskey: 'sk' }),
      ajax: (_c: string, _s: string, _m: string, args: { classification: string }) =>
        Promise.resolve({
          courses: { all: [ACTIVE, PAST], inprogress, hidden: [] }[args.classification]?.map(course),
        }),
    };
    cache = new InMemoryDataCache(60_000, {
      sink: { record: () => undefined },
      wallNowMs: () => clock,
      monotonicNowNs: () => 0n,
    });
    service = new KulonService(
      {} as SessionStore,
      cache,
      undefined,
      upstream as unknown as KulonUpstreamSession,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const ids = (rows: Array<{ id: number }>) => rows.map((r) => r.id).sort();
  const activeUrl = `assign/index.php?id=${ACTIVE}`;
  const pastUrl = `assign/index.php?id=${PAST}`;

  it('refreshes only active courses, and the past ones within the hour', async () => {
    const cold = await refresh(0);
    expect(ids(cold.rows)).toEqual([11, 22]);
    expect(fetched).toHaveLength(4);

    const later = await refresh(HOUR / 2);
    expect(fetched.sort()).toEqual([activeUrl, `quiz/index.php?id=${ACTIVE}`]);
    expect(ids(later.rows)).toEqual([11, 22]);

    expect((await refresh(HOUR / 2)).assignFetches.sort()).toEqual([activeUrl, pastUrl]);
  });

  it('keeps refreshing a past course while a deadline is open', async () => {
    pages[pastUrl] = assignPage(22, '1 December 2026, 11:00', 'No submission');
    await refresh(0);

    pages[pastUrl] = assignPage(22, '1 December 2026, 11:00', 'Submitted for grading');
    const submitted = (await refresh(HOUR / 2)).rows.find((r) => r.id === 22);
    expect(submitted).toMatchObject({ submissionStatus: 'submitted', overdue: false });

    const closed = await refresh(HOUR);
    expect(closed.rows.find((r) => r.id === 22)?.overdue).toBe(true);
  });

  it('stores the page read after the deadline closed', async () => {
    pages[pastUrl] = assignPage(22, '1 December 2026, 10:10', 'No submission');
    await refresh(0);
    expect((await refresh(HOUR / 4)).assignFetches).toContain(pastUrl);
    const next = await refresh(HOUR / 4);
    expect(next.assignFetches).toEqual([activeUrl]);
    expect(next.rows.find((r) => r.id === 22)?.overdue).toBe(true);
  });

  it('rejects instead of dropping rows when the cache fails', async () => {
    await refresh(0);
    const getStale = cache.getStale.bind(cache);
    const failure = new Error('redis down');
    markCacheStorageFailure(failure);
    jest.spyOn(cache, 'getStale').mockImplementation((key, load, opts) =>
      key.includes(':past:') ? Promise.reject(failure) : getStale(key, load, opts),
    );
    await expect(refresh(HOUR / 2)).rejects.toBe(failure);
  });

  it('keeps every assignment when a course leaves or enters the active list', async () => {
    await refresh(0);
    inprogress = [];
    expect(ids((await refresh(HOUR / 2)).rows)).toEqual([11, 22]);
    inprogress = [PAST];
    const back = await refresh(HOUR / 2);
    expect(ids(back.rows)).toEqual([11, 22]);
    expect(back.assignFetches).toContain(pastUrl);
  });

  it('does not keep the empty fallback of a page that could not be read', async () => {
    const readable = pages[pastUrl];
    jest.mocked(global.fetch).mockImplementationOnce(() =>
      Promise.resolve({ ok: false, status: 404, url: '' } as Response),
    );
    inprogress = [];
    expect((await refresh(0)).rows).toHaveLength(1);
    pages[pastUrl] = readable;
    expect(ids((await refresh(HOUR / 2)).rows)).toEqual([11, 22]);
  });
});
