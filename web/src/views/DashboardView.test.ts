import { describe, expect, it, vi, beforeEach } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createMemoryHistory } from 'vue-router';
import { createPinia, setActivePinia } from 'pinia';
import { buildRouter } from '../router';
import DashboardView from './DashboardView.vue';
import * as api from '../api/client';
import { clearCache } from '../api/cache';
import { useAuthStore } from '../stores/auth';

const slicePayload = vi.hoisted(() => ({ current: null as any }));

vi.mock('../stores/auth', () => ({ useAuthStore: vi.fn() }));
vi.mock('../api/client', () => ({
  getSiapProfile: vi.fn(() => Promise.resolve(slicePayload.current?.profile ?? null)),
  getSiapKhs: vi.fn(() => Promise.resolve(slicePayload.current?.khs ?? null)),
  getSiapIrs: vi.fn(() => Promise.resolve(slicePayload.current?.irs ?? null)),
  getSiapJadwal: vi.fn(() => Promise.resolve(slicePayload.current?.jadwal ?? [])),
  getCourses: vi.fn(() => Promise.resolve(slicePayload.current?.courses ?? [])),
  getDashboardCourses: vi.fn(() => Promise.resolve(slicePayload.current?.courses ?? [])),
  getAllAssignments: vi.fn(() => Promise.resolve(slicePayload.current?.assignments ?? [])),
}));

const mockApi = api as unknown as Record<string, ReturnType<typeof vi.fn>>;

const stubs = {
  ChartIpTrend: true,
  ChartGradeDistribution: true,
  ChartSksCumulative: true,
  MorphingText: true,
};

// Shared fixture for the independent dashboard slices.
const payload = {
  profile: { nama: 'Anindita Rahmawati', nim: '24010122130001', prodi: 'S1 Informatika', fakultas: 'FSM', angkatan: '2022', ipk: 3.71, sksLulus: 108, status: 'AKTIF' },
  khs: { ipk: 3.71, semesters: [{ semester: 'Gasal 22/23', ip: 3.52, totalSks: 20, nilai: [] }] },
  irs: { semester: 'Ganjil 2025/2026', totalSks: 18, mataKuliah: [] },
  jadwal: [],
  courses: [{ id: 1, fullname: 'Kecerdasan Buatan', shortname: 'PAIK6402', idnumber: '', semester: 'Ganjil 2025/2026', timelineStatus: 'inprogress' }],
  assignments: [{ id: 1, name: 'Tugas 1', module: 'assign', eventType: '', duedate: 999999999, overdue: false, course: 'Kecerdasan Buatan', courseId: 1, submissionStatus: 'not_submitted' }],
  errors: {},
};

function healthyApi() {
  slicePayload.current = payload;
}

function setPayload(next: any) {
  slicePayload.current = next;
}

function mockStore() {
  const store = { isAuthenticated: true, logout: vi.fn(), user: null, checking: false, login: vi.fn().mockResolvedValue(undefined), hasSiap: true, fetchMe: vi.fn().mockResolvedValue('ok') };
  (useAuthStore as any).mockReturnValue(store);
  return store;
}

describe('DashboardView (academic dashboard)', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
    vi.clearAllMocks();
    setActivePinia(createPinia());
    clearCache();
    mockStore();
    healthyApi();
  });

  it('renders the academic dashboard after load', async () => {
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(w.text()).toContain('Anindita Rahmawati');
    expect(w.text()).toContain('!');
    expect(w.text()).toContain('3.71');       // IPK
    expect(w.text()).toContain('Tugas dengan Deadline Terdekat');
    expect(w.text()).not.toContain('Layanan');
  });

  it('offers a working login path when the SIAP profile never arrives', async () => {
    // Profile slice resolves null (no error): the old copy said "login ulang
    // via SSO" with no button, but production web has no SSO button — the
    // only way back in is the extension login on /login. The session alert
    // owns that path (logout, then /login) for Kulon, SIAP, and YoDips alike.
    setPayload({ ...payload, profile: null });
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(w.text()).toContain('Sesi SIAP berakhir');
    expect(w.text()).toContain('memuat data akademik');
    expect(w.text()).not.toContain('login ulang via SSO');
    const loginButton = w.findAll('button').find((b) => b.text().includes('Login ulang'));
    expect(loginButton).toBeDefined();
  });

  it('keeps core dashboard content visible while charts are loading', async () => {
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, {
      global: {
        plugins: [router],
        stubs: {
          ...stubs,
          AcademicChartsAsync: { template: '<section data-test="academic-charts-loading" />' },
        },
      },
    });
    await flushPromises();
    expect(w.find('[data-test="greeting"]').text()).toContain('Anindita Rahmawati');
    expect(w.find('[data-test="schedule-section"]').exists()).toBe(true);
    expect(w.find('[data-test="deadline-section"]').exists()).toBe(true);
    expect(w.find('[data-test="academic-charts-loading"]').exists()).toBe(true);
  });

  it('shows a SIAP error banner while keeping Kulon visible', async () => {
    // profile: null mirrors the old getSiapProfile rejection — the header
    // falls back to 'Pengguna' while the Kulon slices stay populated.
    setPayload({ ...payload, profile: null });
    mockApi.getSiapProfile.mockRejectedValueOnce({ response: { data: { message: 'SIAP down' } } });
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(w.text()).toContain('Gagal memuat profil SIAP');
    expect(w.text()).toContain('Pengguna'); // header fallback still renders
  });

  it('prefers KHS-computed IPK over the fragile profile IPK', async () => {
    setPayload({
      ...payload,
      profile: { nama: 'Aplin Nasution', nim: 'x', prodi: 'S1', fakultas: 'FSM', angkatan: '2024', ipk: 1, sksLulus: 108, status: 'AKTIF' },
      khs: { ipk: 3.78, semesters: [] },
    });
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(w.text()).toContain('3.78');
    expect(w.text()).not.toContain('1.00');
  });

  it('shows only "Perlu Dikerjakan" tasks with the new label', async () => {
    const base = { id: 0, name: '', module: 'assign', eventType: '', duedate: 0, overdue: false, course: '', courseId: 0, submissionStatus: 'not_submitted' as const };
    setPayload({
      ...payload,
      courses: [
        { id: 1, fullname: 'Kecerdasan Buatan', shortname: 'PAIK6402', idnumber: '', semester: 'Ganjil 2025/2026', timelineStatus: 'inprogress' },
        { id: 2, fullname: 'Aplikasi Web', shortname: 'LBWEB001', idnumber: '', semester: 'Ganjil 2024/2025', timelineStatus: 'past' },
      ],
      assignments: [
        { ...base, id: 1, name: 'Aktif Belum', duedate: 100, course: 'Kecerdasan Buatan', courseId: 1 },
        { ...base, id: 2, name: 'Sudah Dikerjakan', duedate: 200, course: 'Kecerdasan Buatan', courseId: 1, submissionStatus: 'submitted' },
        { ...base, id: 3, name: 'Terlambat', duedate: 300, overdue: true, course: 'Kecerdasan Buatan', courseId: 1 },
        { ...base, id: 4, name: 'Kursus Nonaktif', duedate: 400, course: 'Aplikasi Web', courseId: 2 },
        { ...base, id: 5, name: 'Lima', duedate: 400, course: 'Kecerdasan Buatan', courseId: 1 },
        { ...base, id: 6, name: 'Enam', duedate: 500, course: 'Kecerdasan Buatan', courseId: 1 },
        { ...base, id: 7, name: 'Tujuh', duedate: 200, course: 'Kecerdasan Buatan', courseId: 1 },
        { ...base, id: 8, name: 'Delapan', duedate: 300, course: 'Kecerdasan Buatan', courseId: 1 },
      ],
    });
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    expect(w.find('[data-test="deadline-section"]').text()).toContain('Tugas dengan Deadline Terdekat');
    const section = w.find('[data-test="deadline-section"]').find('.assignment-card');
    expect(section.exists()).toBe(true);
    expect(section.text()).toContain('Aktif Belum');
    expect(section.text()).not.toContain('Sudah Dikerjakan');
    expect(section.text()).not.toContain('Terlambat');
    expect(section.text()).not.toContain('Kursus Nonaktif');
    const cards = w.find('[data-test="deadline-section"]').findAll('.assignment-card');
    expect(cards.length).toBe(4);
    expect(cards.at(0)?.text()).toContain('Aktif Belum'); // nearest deadline (duedate 100)
    expect(cards.at(3)?.text()).toContain('Lima');        // 4th nearest (duedate 400)
    expect(w.find('[data-test="deadline-section"]').text()).not.toContain('Enam'); // 5th nearest → excluded
  });

  it('renders the empty state when no assignment matches the "need" predicate', async () => {
    const base = { id: 0, name: '', module: 'assign', eventType: '', duedate: 0, overdue: false, course: '', courseId: 0, submissionStatus: 'not_submitted' as const };
    setPayload({
      ...payload,
      courses: [
        { id: 1, fullname: 'Kecerdasan Buatan', shortname: 'PAIK6402', idnumber: '', semester: 'Ganjil 2025/2026', timelineStatus: 'inprogress' },
      ],
      assignments: [
        { ...base, id: 1, name: 'Sudah Dikerjakan', duedate: 100, course: 'Kecerdasan Buatan', courseId: 1, submissionStatus: 'submitted' },
      ],
    });
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    const section = w.find('[data-test="deadline-section"]');
    expect(section.text()).toContain('Tidak ada tugas yang perlu dikerjakan.');
    expect(section.findAll('.assignment-card').length).toBe(0);
  });

  it('clips horizontal overflow at the greeting row, not at the panel root', async () => {
    const router = buildRouter(createMemoryHistory());
    const w = mount(DashboardView, { global: { plugins: [router], stubs } });
    await flushPromises();
    const root = w.find('div.space-y-8');
    // `overflow-x: clip` memotong box-shadow di tepinya. Kalau dipasang di root,
    // bayangan setiap panel ikut terpotong lurus di kiri-kanan — jadi clip-nya
    // ada di baris greeting, sumber overflow MorphingText.
    expect(root.classes()).not.toContain('overflow-x-clip');
    const clipper = w.find('.overflow-x-clip');
    expect(clipper.exists()).toBe(true);
    expect(clipper.element.parentElement).toBe(root.element);
    const greeting = w.find('[data-test="greeting"]');
    expect(greeting.exists()).toBe(true);
    expect(greeting.text()).toContain('Anindita Rahmawati');
  });
});
