import 'reflect-metadata';
import fs from 'fs';
import path from 'path';
import {
  deriveSectionLabel,
  extractCourseCode,
  extractFiles,
  extractFileType,
  mapCourseStateJson,
  parseAssignmentIndex,
  parseContentHtml,
  parseSectionProgress,
  parseSemester,
  parseSubmissionFromHtml,
  sanitizeKulonUrl,
} from './kulon-parse';

describe('parseAssignmentIndex', () => {
  const indexHtml =
    '<table class="generaltable"><tbody>' +
    '<tr><td class="cell c0">Pertemuan Kedua</td>' +
    '<td class="cell c1"><a href="https://kulon2.undip.ac.id/mod/assign/view.php?id=3317">Tugas Kelompok I. Galat</a></td>' +
    '<td class="cell c2">Tuesday, 18 March 2025, 12:00 AM</td>' +
    '<td class="cell c3">No submission</td><td class="cell c4 lastcol">-</td></tr>' +
    '<tr><td class="cell c1"><a href="/mod/assign/view.php?id=3342">Tugas Individu</a></td>' +
    '<td class="cell c2">Thursday, 7 May 2027, 11:50 PM</td>' +
    '<td class="cell c3">Submitted for grading</td></tr>' +
    '</tbody></table>';

  it('maps each linked row into an assignment with due/submission data', () => {
    const rows = parseAssignmentIndex(indexHtml, 9371, 'Struktur Diskret D');
    expect(rows).toHaveLength(2);
    const [notSub, submitted] = rows;
    expect(notSub).toMatchObject({
      name: 'Tugas Kelompok I. Galat',
      courseModuleId: 3317,
      assignmentId: 3317,
      courseId: 9371,
      course: 'Struktur Diskret D',
      submissionStatus: 'not_submitted',
      overdue: true, // March 2025 < now
    });
    expect(submitted.submissionStatus).toBe('submitted');
    expect(submitted.overdue).toBe(false); // May 2027 future
  });

  it('maps a graded row', () => {
    const gradedHtml =
      '<table class="generaltable"><tbody>' +
      '<tr><td class="cell c0">Pertemuan Kedua</td>' +
      '<td class="cell c1"><a href="https://kulon2.undip.ac.id/mod/assign/view.php?id=9999">Tugas Dinilai</a></td>' +
      '<td class="cell c2">Monday, 2 June 2025, 8:00 AM</td>' +
      '<td class="cell c3">Graded</td><td class="cell c4 lastcol">85.00</td></tr>' +
      '</tbody></table>';
    const rows = parseAssignmentIndex(gradedHtml, 9371, 'Struktur Diskret D');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ submissionStatus: 'graded', overdue: true });
  });

  it('returns empty when page has no assignment table', () => {
    expect(parseAssignmentIndex('<html>no table</html>', 1, 'C')).toEqual([]);
  });
});

describe('parseSubmissionFromHtml', () => {
  it('parses a graded submission with the "85.00 / 100.00" grade pair', () => {
    const html = `
      <div class="submissionstatustable"><table>
        <tr><th>Submission status</th><td>Submitted for grading</td></tr>
        <tr><th>Grading status</th><td>Graded</td></tr>
        <tr><th>Last modified</th><td>Thursday, 7 May 2026, 11:50 PM</td></tr>
        <tr><th>Grade</th><td>85.00 / 100.00</td></tr>
      </table></div>`;
    const out = parseSubmissionFromHtml(html);
    expect(out.status).toBe('graded');
    expect(out.grade).toBe(85);
    expect(out.maxGrade).toBe(100);
    // Moodle timestamps render in WIB (UTC+7): 2026-05-07 23:50 WIB -> epoch sec
    expect(out.submittedAt).toBe(1778172600);
  });

  it('falls back to unknown when the summary table is absent', () => {
    expect(parseSubmissionFromHtml('<html>nothing</html>')).toEqual({
      status: 'unknown',
      grade: null,
      maxGrade: null,
    });
  });
});

describe('parseSemester', () => {
  it('extracts semester from fullname', () => {
    expect(parseSemester('S1 2025/2026 Genap Keamanan dan Jaminan Informasi B')).toBe('2025/2026 Genap');
  });
  it('returns null when no pattern', () => {
    expect(parseSemester('Pemrograman Berorientasi Objek E')).toBeNull();
  });
  it('falls back to idnumber', () => {
    expect(parseSemester('KJI B', 'MIK1624601 S1 2025/2026 Genap')).toBe('2025/2026 Genap');
  });
  it('handles Ganjil and case-insensitive', () => {
    expect(parseSemester('S1 2024/2025 ganjil Algoritma')).toBe('2024/2025 Ganjil');
  });
});

describe('extractFileType', () => {
  it.each([
    ['https://kulon/pl/pluginfile.php/1.pdf', 'pdf'],
    ['https://kulon/theme/image.php/moove/core/1/f/pdf', 'pdf'],
    ['https://kulon/theme/image.php/moove/core/1/f/vnd.ms-powerpoint', 'pptx'],
    ['https://kulon/theme/image.php/moove/core/1/f/pptx', 'pptx'],
    ['https://kulon/theme/image.php/moove/core/1/f/edit-doc', 'doc'],
    ['https://kulon/mod/resource/view.php?id=5', 'other'],
    ['https://kulon/a/notes.pptx?forcedownload=1', 'pptx'],
    ['https://kulon/x.DOC', 'doc'],
    ['https://kulon/y.xlsx', 'xlsx'],
  ])('%s -> %s', (url, expected) => expect(extractFileType(url)).toBe(expected));
});

describe('deriveSectionLabel', () => {
  it('labels section 0 as General', () => {
    expect(deriveSectionLabel(0, 'General')).toEqual({ label: 'General' });
  });
  it('synthesizes Pertemuan N for a pure date-range title', () => {
    expect(deriveSectionLabel(1, '9 February - 15 February')).toEqual({
      label: 'Pertemuan 1',
      dateRange: '9 February - 15 February',
    });
  });
  it('keeps a custom name without dateRange', () => {
    expect(deriveSectionLabel(2, 'Pertemuan 11')).toEqual({ label: 'Pertemuan 11' });
  });
  it('strips surrounding whitespace', () => {
    expect(deriveSectionLabel(3, '  Bab 4  ')).toEqual({ label: 'Bab 4' });
  });
});

describe('extractCourseCode', () => {
  const RAW = '[SIAP] [55201] [K2024] [Reguler] [MIK1624105] S1 2024/2025 Ganjil Aljabar Linier D';

  it('extracts bracketed MIK-style code from shortname', () => {
    expect(extractCourseCode(RAW, 'S1 2024/2025 Ganjil Aljabar Linier D')).toBe('MIK1624105');
  });
  it('falls back to fullname when shortname has no bracketed code', () => {
    expect(extractCourseCode('CA', 'S1 [MIK1624503] Sistem Informasi')).toBe('MIK1624503');
  });
  it('ignores non-code bracket tokens and passes original shortname through', () => {
    // [SIAP]/[Reguler] letters-only, [55201] digits-only, [K2024] 1-letter+4-digits
    // -> no [A-Z]{2,3}\d{5,} token, so the helper returns the original shortname untouched.
    expect(extractCourseCode('[SIAP] [55201] [K2024] [Reguler] X', '')).toBe('[SIAP] [55201] [K2024] [Reguler] X');
  });
  it('returns original shortname when neither shortname nor fullname has a code', () => {
    expect(extractCourseCode('CA', 'Course A')).toBe('CA');
    expect(extractCourseCode('K', 'Kripto')).toBe('K');
  });
});

describe('parseSectionProgress', () => {
  const section = (label: string, dateRange?: string) => ({ id: 1, label, dateRange, items: [] });
  const now = new Date(2026, 1, 20); // 20 Feb 2026

  it('returns undefined when no dated sections', () => {
    expect(parseSectionProgress([section('General'), section('Bab 1')], now)).toBeUndefined();
  });
  it('counts a dated section as ended when its end date has passed', () => {
    expect(parseSectionProgress([section('P1', '1 February - 8 February')], now)).toBe(100);
  });
  it('does not count a dated section that has not ended yet', () => {
    expect(parseSectionProgress([section('P1', '15 March - 22 March')], now)).toBe(0);
  });
  it('computes a partial ratio (1 of 2 ended = 50)', () => {
    expect(parseSectionProgress([
      section('P1', '1 February - 5 February'),
      section('P2', '1 March - 5 March'),
    ], now)).toBe(50);
  });
  it('ignores sections with unparseable dateRange and uses only parseable ones', () => {
    expect(parseSectionProgress([
      section('P1', '1 February - 5 February'),
      section('P2', 'weird'),
    ], now)).toBe(100);
  });
  it('returns 100 for a PAST course even when its end-date month is ahead of now (year inference fails for past semesters)', () => {
    // A past-semester course (ended Dec 2024) whose section end month is "December":
    // with now = 20 Feb 2026, the old year-inference checked Dec 2026 & Dec 2027 (both
    // future) and misclassified it as not-ended -> 0%. A past course must be 100%.
    expect(parseSectionProgress(
      [section('P1', '1 December - 15 December')],
      now,
      { isPast: true },
    )).toBe(100);
  });
  it('keeps inprogress logic when isPast is false (a not-yet-ended section stays 0)', () => {
    expect(parseSectionProgress(
      [section('P1', '15 March - 22 March')],
      now,
      { isPast: false },
    )).toBe(0);
  });

  describe('year inference (titles carry no year)', () => {
    const DAY = 86_400_000;
    const MONTHS = [
      'January', 'February', 'March', 'April', 'May', 'June', 'July',
      'August', 'September', 'October', 'November', 'December',
    ];
    const title = (ms: number) =>
      `${new Date(ms).getUTCDate()} ${MONTHS[new Date(ms).getUTCMonth()]}`;
    const weekly = (start: number, weeks: number) =>
      Array.from({ length: weeks }, (_, w) =>
        section(`P${w + 1}`, `${title(start + w * 7 * DAY)} - ${title(start + (w * 7 + 6) * DAY)}`),
      );
    /** An instant given as a WIB wall clock, independent of the server zone. */
    const wib = (y: number, month: number, d: number, h = 12, min = 0) =>
      new Date(Date.UTC(y, month - 1, d, h - 7, min));

    const ganjil = weekly(Date.UTC(2026, 8, 7), 18); // 7 Sep 2026 - 10 Jan 2027
    const genap = weekly(Date.UTC(2027, 1, 8), 20); // 8 Feb - 27 Jun 2027

    it.each([
      ['before the first meeting', wib(2026, 8, 20), 0],
      ['on the first day', wib(2026, 9, 7), 0],
      ['after the first week', wib(2026, 9, 14), 6],
      ['on 31 December', wib(2026, 12, 31), 89],
      ['on 1 January', wib(2027, 1, 1), 89],
      ['on the last day', wib(2027, 1, 10), 94],
      ['the day after the last meeting', wib(2027, 1, 11), 100],
      ['a month after the last meeting', wib(2027, 2, 10), 100],
    ])('Ganjil September-January: %s', (_when, at, expected) => {
      expect(parseSectionProgress(ganjil, at)).toBe(expected);
    });

    it.each([
      ['opened on 1 January, before it starts', wib(2027, 1, 1), 0],
      ['on the first day', wib(2027, 2, 8), 0],
      ['halfway', wib(2027, 4, 19), 50],
      ['the day after the last meeting', wib(2027, 6, 28), 100],
      ['still in progress in November', wib(2027, 11, 15), 100],
    ])('Genap February-June: %s', (_when, at, expected) => {
      expect(parseSectionProgress(genap, at)).toBe(expected);
    });

    it('never falls while a semester runs over New Year', () => {
      const values = Array.from({ length: 150 }, (_, d) =>
        parseSectionProgress(ganjil, new Date(wib(2026, 9, 7).getTime() + d * DAY))!,
      );
      expect(values).toEqual([...values].sort((a, b) => a - b));
    });

    it('keeps a semester that ended in December at 100 in January', () => {
      expect(parseSectionProgress(weekly(Date.UTC(2026, 7, 24), 16), wib(2027, 1, 5))).toBe(100);
    });

    it.each([
      ['28 December - 3 January', wib(2026, 12, 31), 0],
      ['28 December - 3 January', wib(2027, 1, 3), 0],
      ['28 December - 3 January', wib(2027, 1, 4), 100],
      ['1 September - 31 January', wib(2026, 9, 10), 0],
      ['1 September - 31 January', wib(2027, 2, 1), 100],
      ['1 February - 31 August', wib(2027, 3, 1), 0],
    ])('single range %s at %s -> %d', (range, at, expected) => {
      expect(parseSectionProgress([section('P1', range)], at)).toBe(expected);
    });

    it('does not depend on section order, and skips undated sections', () => {
      const shuffled = [
        section('General'),
        ...ganjil.filter((_, i) => i % 2 === 1).reverse(),
        section('Materi Umum'),
        section('Rusak', '1 Xxx - 7 Xxx'),
        ...ganjil.filter((_, i) => i % 2 === 0),
      ];
      expect(parseSectionProgress(shuffled, wib(2027, 1, 1))).toBe(89);
      expect(parseSectionProgress(shuffled, wib(2026, 9, 7))).toBe(0);
    });

    it('handles overlapping and repeated ranges', () => {
      const sections = [
        section('P1', '7 September - 20 September'),
        section('P1b', '7 September - 20 September'),
        section('P2', '14 September - 27 September'),
        section('P3', '4 January - 10 January'),
      ];
      expect(parseSectionProgress(sections, wib(2026, 9, 21))).toBe(50);
      expect(parseSectionProgress(sections, wib(2027, 1, 1))).toBe(75);
    });

    it('counts 29 February as a day of its own', () => {
      const leap = [section('P1', '23 February - 29 February')];
      expect(parseSectionProgress(leap, wib(2028, 2, 29))).toBe(0);
      expect(parseSectionProgress(leap, wib(2028, 3, 1))).toBe(100);
    });

    it('returns undefined when no range is parseable, and 100 for a past course', () => {
      expect(parseSectionProgress([section('P1', '1 Xxx - 7 Xxx')], wib(2027, 1, 1))).toBeUndefined();
      expect(parseSectionProgress(genap, wib(2027, 1, 1), { isPast: true })).toBe(100);
    });

    it('ends a section at midnight WIB, whatever the server zone', () => {
      const one = [section('P1', '9 February - 15 February')];
      expect(parseSectionProgress(one, wib(2026, 2, 15, 23, 59))).toBe(0);
      // 16 Feb 00:00 WIB is still 15 Feb 17:00 on a UTC server.
      expect(parseSectionProgress(one, wib(2026, 2, 16, 0, 0))).toBe(100);
    });
  });
});

describe('Kulon URL allowlist', () => {
  it('only accepts https Kulon URLs or single-slash relative paths', () => {
    expect(sanitizeKulonUrl('https://kulon2.undip.ac.id/pluginfile.php/1/a.pdf')).toBe(
      'https://kulon2.undip.ac.id/pluginfile.php/1/a.pdf',
    );
    expect(sanitizeKulonUrl('/mod/assign/view.php?id=1')).toBe(
      'https://kulon2.undip.ac.id/mod/assign/view.php?id=1',
    );
    expect(sanitizeKulonUrl('javascript:alert(1)//pluginfile.php/x')).toBeNull();
    expect(sanitizeKulonUrl('https://evil.example/pluginfile.php/x')).toBeNull();
    expect(sanitizeKulonUrl('http://kulon2.undip.ac.id/x')).toBeNull();
    expect(sanitizeKulonUrl('//evil.example/x')).toBeNull();
  });

  it('extractFiles drops malicious or off-host hrefs', () => {
    const html =
      '<a href="https://kulon2.undip.ac.id/pluginfile.php/1/ok.pdf">ok.pdf</a>' +
      '<a href="javascript:alert(1)//pluginfile.php/1/x.pdf">evil.pdf</a>' +
      '<a href="https://evil.example/pluginfile.php/1/y.pdf">evil2.pdf</a>';
    expect(extractFiles(html)).toEqual([
      { name: 'ok.pdf', url: 'https://kulon2.undip.ac.id/pluginfile.php/1/ok.pdf' },
    ]);
  });

  it('parseContentHtml drops items with non-Kulon links', () => {
    const html =
      '<li id="section-1" data-sectionname="Week 1">' +
      '<div class="activity-item" data-activityname="Safe"><a href="/mod/resource/view.php?id=42"></a></div>' +
      '<div class="activity-item" data-activityname="Evil"><a href="javascript:alert(1)//mod/page/view.php?id=43"></a></div>' +
      '</ul>';
    const content = parseContentHtml(html, 7);
    expect(content.sections[0].items).toHaveLength(1);
    expect(content.sections[0].items[0]).toMatchObject({
      name: 'Safe',
      url: 'https://kulon2.undip.ac.id/mod/resource/view.php?id=42',
    });
  });

  it('mapCourseStateJson blanks unsafe item URLs but keeps the item', () => {
    const content = mapCourseStateJson(
      {
        section: [{ number: 0, title: 'General' }],
        cm: [
          { id: 1, module: 'url', name: 'Evil', url: 'javascript:alert(1)', sectionnumber: 0, uservisible: true },
          { id: 2, module: 'url', name: 'Safe', url: 'https://kulon2.undip.ac.id/mod/url/view.php?id=2', sectionnumber: 0, uservisible: true },
        ],
      },
      7,
    );
    const items = content.sections[0].items;
    expect(items.find((i) => i.name === 'Evil')?.url).toBe('');
    expect(items.find((i) => i.name === 'Safe')?.url).toBe(
      'https://kulon2.undip.ac.id/mod/url/view.php?id=2',
    );
  });
});

describe('mapCourseStateJson', () => {
  it('maps the captured core_courseformat_get_state payload into sections/items', () => {
    const state = JSON.parse(
      fs.readFileSync(
        path.join(__dirname, '../../test/fixtures/kulon/courseformat-state.json'),
        'utf8',
      ),
    );
    // The parser owns the mapping contract; the JSON-string decoding contract is
    // covered at the service boundary (getCourseContent).
    const content = mapCourseStateJson(state, 15452);
    expect(content.courseId).toBe(15452);
    // Section 0 = General (forum Announcements + file kontrak).
    const gen = content.sections.find((s) => s.id === 0);
    expect(gen?.label).toBe('General');
    expect(gen?.items.map((i) => i.kind)).toEqual(['forum', 'file']);
    // Section ordinal 1: date-range title -> Pertemuan 1 + dateRange; file + quiz.
    const s1 = content.sections.find((s) => s.id === 1);
    expect(s1?.label).toBe('Pertemuan 1');
    expect(s1?.dateRange).toBe('9 February - 15 February');
    const fileItem = s1?.items.find((i) => i.kind === 'file');
    expect(fileItem?.fileType).toBe('other'); // no f/<type> or extension in fixture url
    expect(s1?.items.map((i) => i.kind).sort()).toEqual(['file', 'quiz']);
    // Section 12: custom title preserved; assign kept.
    const s12 = content.sections.find((s) => s.id === 12);
    expect(s12?.label).toBe('Pertemuan 11 - Branch and Bound');
    const assignItem = s12?.items.find((i) => i.kind === 'assign');
    expect(assignItem?.name).toBe('Tugas BnB');
    expect(assignItem?.cmid).toBe(128341);
    // Stealth + uservisible:false resource cm (128338) is excluded by the inclusion
    // rule (uservisible:false, module=resource). 126796 is also absent, but that is
    // because its sectionnumber 11 has no matching section in the fixture (dropped by
    // the owner lookup) — the uservisible rule is genuinely exercised by 128338.
    const allCmid = content.sections.flatMap((s) => s.items.map((i) => i.cmid));
    expect(allCmid).not.toContain(126796);
    expect(allCmid).not.toContain(128338);
    expect(allCmid).toContain(105222); // quiz, kept via module exception
  });
});
