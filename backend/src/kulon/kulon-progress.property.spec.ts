import { runInThisContext } from 'node:vm';
import { fc } from '../../test/fast-check';
import { parseSectionProgress } from './kulon-parse';

/**
 * Random courses for parseSectionProgress. The test builds each course from real
 * dates, so it knows the years that the titles leave out: the expected progress
 * is simply the share of sections whose last day is over in WIB.
 */
const DAY = 86_400_000;
const WIB = 7 * 3_600_000;
const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];
const title = (ms: number) =>
  `${new Date(ms).getUTCDate()} ${MONTHS[new Date(ms).getUTCMonth()]}`;

/** Jest gives specs a copy of `process.env`; only the real one moves the zone. */
const realEnv = (runInThisContext('process') as NodeJS.Process).env;
const originalZone = realEnv.TZ;
function setZone(zone: string | undefined) {
  if (zone === undefined) delete realEnv.TZ;
  else realEnv.TZ = zone;
}
afterEach(() => setZone(originalZone));

const course = fc
  .record({
    // Any day of 2024-2031, with half of the courses starting in September-December.
    year: fc.integer({ min: 2024, max: 2031 }),
    startDay: fc.oneof(
      fc.integer({ min: 0, max: 365 }),
      fc.integer({ min: 243, max: 364 }),
    ),
    // Up to 20 sections, at most two weeks apart, so the break after the course
    // is always the longest gap. Sections may overlap or share a start.
    sections: fc.array(
      fc.record({
        gapDays: fc.integer({ min: 0, max: 14 }),
        lengthDays: fc.integer({ min: 0, max: 13 }),
      }),
      { minLength: 1, maxLength: 20 },
    ),
    undated: fc.nat({ max: 2 }),
  })
  .map(({ year, startDay, sections, undated }) => {
    let start = Date.UTC(year, 0, 1) + startDay * DAY;
    const first = start;
    const dated = sections.map(({ gapDays, lengthDays }, index) => {
      if (index > 0) start += gapDays * DAY;
      return {
        dateRange: `${title(start)} - ${title(start + lengthDays * DAY)}`,
        lastDay: start + lengthDays * DAY,
      };
    });
    return {
      first,
      dated,
      undated,
      end: Math.max(...dated.map((s) => s.lastDay)) + DAY,
    };
  });

/** A moment from the first day up to the day after the course, often around midnight WIB. */
const moment = fc.record({
  position: fc.double({ min: 0, max: 1, noNaN: true }),
  minuteWib: fc.oneof(
    fc.constantFrom(0, 1, 419, 420, 1439),
    fc.integer({ min: 0, max: 1439 }),
  ),
});
type Course = typeof course extends fc.Arbitrary<infer T> ? T : never;
const at = (
  { first, end }: Course,
  { position, minuteWib }: { position: number; minuteWib: number },
) =>
  new Date(
    first +
      Math.round((position * (end - first)) / DAY) * DAY +
      minuteWib * 60_000 -
      WIB,
  );

const sectionsOf = ({ dated, undated }: Course) =>
  [
    ...dated.map((s) => s.dateRange),
    ...Array<undefined>(undated).fill(undefined),
  ].map((dateRange, id) => ({
    id,
    label: `P${id}`,
    dateRange,
    items: [],
  }));

describe('parseSectionProgress on random courses', () => {
  it('is the share of finished sections, over New Year, in any section order and process zone', () => {
    fc.assert(
      fc.property(
        course.chain((c) =>
          fc.tuple(
            fc.constant(c),
            fc.shuffledSubarray(sectionsOf(c), {
              minLength: c.dated.length + c.undated,
            }),
          ),
        ),
        moment,
        fc.constantFrom(
          'UTC',
          'Asia/Jakarta',
          'America/New_York',
          'Pacific/Kiritimati',
        ),
        ([c, shuffled], when, zone) => {
          setZone(zone);
          const now = at(c, when);
          const finished = c.dated.filter(
            (s) => s.lastDay + DAY - WIB <= now.getTime(),
          ).length;
          expect(parseSectionProgress(shuffled, now)).toBe(
            Math.round((finished / c.dated.length) * 100),
          );
        },
      ),
    );
  });

  it('stays within 0-100 and never falls while the course runs', () => {
    fc.assert(
      fc.property(course, moment, moment, (c, a, b) => {
        const [earlier, later] = [at(c, a), at(c, b)].sort(
          (x, y) => x.getTime() - y.getTime(),
        );
        const before = parseSectionProgress(sectionsOf(c), earlier)!;
        const after = parseSectionProgress(sectionsOf(c), later)!;
        expect(before).toBeGreaterThanOrEqual(0);
        expect(after).toBeGreaterThanOrEqual(before);
        expect(after).toBeLessThanOrEqual(100);
      }),
    );
  });

  it('really runs in the requested process zone', () => {
    const noon = Date.UTC(2026, 0, 1, 12);
    const hours = ['UTC', 'Asia/Jakarta', 'America/New_York'].map((zone) => {
      setZone(zone);
      return new Date(noon).getHours();
    });
    expect(hours).toEqual([12, 19, 7]);
  });
});
