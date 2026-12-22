import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import { buildRouter } from '../router';
import * as api from '../api/client';
import { clearCache } from '../api/cache';
import { resetUpstreamRecoveryState, upstreamRecoveryState } from '../lib/upstream-renewal';
import { useAuthStore } from '../stores/auth';
import DetailPanel from '../components/DetailPanel.vue';
import DashboardView from './DashboardView.vue';
import KulonCourseDetailView from './KulonCourseDetailView.vue';
import KulonCoursesView from './KulonCoursesView.vue';
import KulonDashboardView from './KulonDashboardView.vue';

vi.mock('../config/extension', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../config/extension')>()),
  EXTENSION_ID: 'test-extension-id',
}));
vi.mock('../stores/auth', () => ({ useAuthStore: vi.fn() }));
vi.mock('../api/client', () => ({
  getSiapProfile: vi.fn().mockResolvedValue({ nama: 'Mahasiswa Contoh' }),
  getSiapKhs: vi.fn().mockResolvedValue({ ipk: 3.5, semesters: [] }),
  getSiapIrs: vi.fn().mockResolvedValue({ semester: '', totalSks: 0, mataKuliah: [] }),
  getSiapJadwal: vi.fn().mockResolvedValue([]),
  getCourses: vi.fn(),
  getCourseList: vi.fn(),
  getDashboardCourses: vi.fn(),
  getAllAssignments: vi.fn(),
  getCourseContent: vi.fn(),
  getAssignmentDetail: vi.fn(),
}));

const assignment = {
  id: 1, name: 'Tugas 1', module: 'assign', eventType: 'due', duedate: 0, overdue: false,
  course: 'Matkul', courseId: 9, assignmentId: 1, courseModuleId: 77,
};
const screens = [
  { name: 'dashboard', view: DashboardView, path: '/' },
  { name: 'tugas Kulon', view: KulonDashboardView, path: '/kulon/dashboard' },
  { name: 'mata kuliah Kulon', view: KulonCoursesView, path: '/kulon/matakuliah' },
  { name: 'detail mata kuliah', view: KulonCourseDetailView, path: '/kulon/matakuliah/9' },
  { name: 'panel detail tugas', view: DetailPanel, path: '/kulon/dashboard', props: { assignment, open: true } },
];

/** What the API client rejects with once a refresh proved the YoDips session alive. */
const kulonEnded = { response: { status: 401, data: {} }, staleService: 'kulon' };

function failKulon(error: unknown) {
  for (const name of ['getCourses', 'getCourseList', 'getDashboardCourses', 'getAllAssignments', 'getCourseContent', 'getAssignmentDetail'] as const) {
    vi.mocked(api[name]).mockRejectedValue(error);
  }
}

function installExtension() {
  vi.stubGlobal('chrome', {
    runtime: { lastError: null, sendMessage: vi.fn((_id, _msg, reply) => reply({ status: 'ok', active: false })) },
  });
}

let store: any;
let unmount: (() => void) | undefined;

async function open(screen: (typeof screens)[number]) {
  const router = buildRouter(createMemoryHistory());
  await router.push(screen.path);
  const w = mount(screen.view as any, {
    props: screen.props,
    attachTo: document.body,
    global: { plugins: [router], stubs: { AcademicChartsAsync: true, MorphingText: true } },
  });
  unmount = () => w.unmount();
  await flushPromises();
  return router;
}

const buttons = (label: string) =>
  [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label);

describe('sesi Kulon berakhir', () => {
  beforeEach(() => {
    localStorage.clear();
    setActivePinia(createPinia());
    clearCache();
    resetUpstreamRecoveryState();
    store = {
      isAuthenticated: true,
      logout: vi.fn(async () => { store.isAuthenticated = false; }),
      fetchMe: vi.fn().mockResolvedValue('ok'),
    };
    vi.mocked(useAuthStore).mockReturnValue(store);
  });
  afterEach(() => {
    unmount?.();
    document.body.innerHTML = '';
    vi.unstubAllGlobals();
  });

  it.each(screens)('$name: tanpa extension menawarkan satu "Login ulang" yang sampai ke halaman login', async (screen) => {
    failKulon(kulonEnded);
    const router = await open(screen);

    expect(buttons('Login ulang')).toHaveLength(1);
    expect(buttons('Coba lagi')).toHaveLength(0);
    expect(document.body.textContent).toContain('Sesi Kulon berakhir');
    expect(document.body.textContent).not.toContain('Sesi kamu sudah berakhir');
    expect(document.body.textContent?.match(/login ulang/gi)).toHaveLength(2); // kalimat + tombol kartu ini saja

    buttons('Login ulang')[0].click();
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login')); // route lazy
    expect(store.logout).toHaveBeenCalledTimes(1);
  });

  it.each(screens)('$name: dengan extension tetap "Coba lagi"', async (screen) => {
    installExtension();
    failKulon(kulonEnded);
    await open(screen);
    expect(buttons('Login ulang')).toHaveLength(0);
    expect(buttons('Coba lagi')).toHaveLength(1);
  });

  it.each(screens)('$name: error sementara tetap "Coba lagi"', async (screen) => {
    failKulon({ response: { status: 502, data: {} } });
    await open(screen);
    expect(buttons('Login ulang')).toHaveLength(0);
    expect(buttons('Coba lagi')).toHaveLength(1);
  });

  it('401 yang belum terbukti dari Kulon tidak menawarkan logout', async () => {
    failKulon({ response: { status: 401, data: {} } });
    await open(screens[1]);
    expect(buttons('Login ulang')).toHaveLength(0);
  });

  it('tidak menambah ajakan kedua saat banner pemulihan sudah tampil', async () => {
    upstreamRecoveryState.kulon = true;
    failKulon(kulonEnded);
    await open(screens[1]);
    expect(buttons('Login ulang')).toHaveLength(0);
  });
});
