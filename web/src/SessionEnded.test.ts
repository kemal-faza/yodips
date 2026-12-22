import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { AxiosError, type AxiosAdapter } from 'axios';
import { createPinia, setActivePinia } from 'pinia';
import { createMemoryHistory } from 'vue-router';
import App from './App.vue';
import { apiClient, me } from './api/client';
import { clearCache } from './api/cache';
import { resetUpstreamRecoveryState, upstreamRecoveryState } from './lib/upstream-renewal';
import { buildRouter } from './router';
import { useAuthStore } from './stores/auth';

vi.mock('./config/extension', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./config/extension')>()),
  EXTENSION_ID: 'test-extension-id',
}));

const TOKEN_KEY = 'sso_token';
const paths = ['/', '/profile', '/perangkat', '/kulon/dashboard', '/kulon/matakuliah', '/kulon/matakuliah/9'];

/** Fake server: only `liveToken` is accepted; every other bearer gets a 401. */
let liveToken: string | null;
let refreshStatus: number;
let calls: string[];

const adapter: AxiosAdapter = async (config) => {
  const url = config.url ?? '';
  calls.push(url);
  const respond = (status: number, data: unknown) => {
    const response = { status, data, statusText: '', headers: {}, config };
    if (status >= 400) throw new AxiosError(`HTTP ${status}`, undefined, config, null, response);
    return response;
  };
  if (url === '/api/auth/pair/consume') {
    liveToken = 'jwt-login';
    return respond(200, { accessToken: liveToken, hasKulon: true, hasSiap: true });
  }
  if (liveToken && config.headers.Authorization === `Bearer ${liveToken}`) {
    if (url === '/api/auth/me') return respond(200, { sub: 'M1', complete: true, hasSiap: true, hasKulon: true });
    if (url === '/api/siap/notifications') return respond(200, { count: 0, items: [] });
    if (url === '/api/siap/khs') return respond(200, { ipk: 3.5, semesters: [] });
    if (url === '/api/siap/irs') return respond(200, { semester: '', totalSks: 0, mataKuliah: [] });
    if (url === '/api/siap/profile') return respond(200, { nama: 'Mahasiswa Contoh', nim: 'M1' });
    return respond(200, []);
  }
  if (url === '/api/auth/refresh') return respond(refreshStatus, refreshStatus === 401 ? { code: 'SESSION_DEAD' } : {});
  return respond(401, { message: 'Unauthorized' });
};

function installExtension(handoff: unknown) {
  const sendMessage = vi.fn((_id: string, msg: { action: string }, reply: (r: unknown) => void) =>
    reply(msg.action === 'handoff' ? handoff : { status: 'ok', active: false }));
  vi.stubGlobal('chrome', { runtime: { lastError: null, sendMessage } });
  return sendMessage;
}

const originalAdapter = apiClient.defaults.adapter;
let unmount: (() => void) | undefined;

async function open(path: string) {
  const pinia = createPinia();
  setActivePinia(pinia);
  const router = buildRouter(createMemoryHistory());
  const w = mount(App, {
    attachTo: document.body,
    global: { plugins: [router, pinia], stubs: { AcademicChartsAsync: true, MorphingText: true } },
  });
  unmount = () => w.unmount();
  await router.push(path);
  await flushPromises();
  return router;
}

const text = () => document.body.textContent ?? '';
const buttons = (label: string) =>
  [...document.body.querySelectorAll('button')].filter((b) => b.textContent?.trim() === label);

describe('sesi YoDips berakhir', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem(TOKEN_KEY, 'jwt-dead');
    clearCache();
    resetUpstreamRecoveryState();
    liveToken = null;
    refreshStatus = 401;
    calls = [];
    apiClient.defaults.adapter = adapter;
  });
  afterEach(() => {
    unmount?.();
    document.body.innerHTML = '';
    apiClient.defaults.adapter = originalAdapter;
    vi.unstubAllGlobals();
  });

  function expectOnePrompt() {
    expect(buttons('Login ulang')).toHaveLength(1);
    expect(text()).toContain('Sesi YoDips berakhir');
    expect(text()).not.toContain('Sesi Kulon');
    expect(text().match(/login ulang/gi)).toHaveLength(2); // kalimat + tombol kartu ini saja
    expect(buttons('Coba lagi')).toHaveLength(0);
  }

  it('sesi yang sudah mati saat halaman dibuka menampilkan satu "Login ulang"', async () => {
    await open('/');
    await vi.waitFor(expectOnePrompt);
  });

  it.each(paths)('%s: sesi yang mati di tengah pemakaian sampai ke halaman login', async (path) => {
    liveToken = 'jwt-dead';
    const router = await open(path);
    expect(router.currentRoute.value.path).toBe(path);
    expect(buttons('Login ulang')).toHaveLength(0);

    liveToken = null;
    await expect(me()).rejects.toThrow();
    await vi.waitFor(expectOnePrompt);
    expect(router.currentRoute.value.path).toBe(path);

    calls = [];
    buttons('Login ulang')[0].click();
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'));
    expect(calls).toEqual(['/api/auth/logout']); // halaman tidak dimuat ulang di tengah logout
    expect(useAuthStore().token).toBeNull();
  });

  it('login berikutnya membuka dashboard tanpa kartu', async () => {
    const router = await open('/');
    await vi.waitFor(() => expect(buttons('Login ulang')).toHaveLength(1));
    buttons('Login ulang')[0].click();
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'));

    expect(await useAuthStore().loginWithPairCode('ABCD2345')).toBe('ok');
    await router.push('/');
    await flushPromises();
    expect(router.currentRoute.value.name).toBe('dashboard');
    expect(text()).toContain('Mahasiswa Contoh');
    expect(text()).not.toContain('Sesi YoDips berakhir');
  });

  it('memakai login baru dari tab lain, bukan mencabutnya', async () => {
    await open('/');
    await vi.waitFor(() => expect(buttons('Login ulang')).toHaveLength(1));
    liveToken = 'jwt-other-tab';
    localStorage.setItem(TOKEN_KEY, liveToken);

    buttons('Login ulang')[0].click();
    await vi.waitFor(() => expect(text()).toContain('Mahasiswa Contoh'));
    expect(text()).not.toContain('Sesi YoDips berakhir');
    expect(calls).not.toContain('/api/auth/logout');
    expect(localStorage.getItem(TOKEN_KEY)).toBe('jwt-other-tab');
  });

  it('banner pemulihan Kulon tidak menjadi ajakan kedua', async () => {
    upstreamRecoveryState.kulon = true;
    await open('/');
    await vi.waitFor(() => expect(buttons('Login ulang')).toHaveLength(1));
    expect(buttons('Lanjutkan login')).toHaveLength(0);
  });

  it.each(['503', 'jaringan'])('refresh gagal sementara (%s) mempertahankan sesi', async (cause) => {
    refreshStatus = 503;
    if (cause === 'jaringan') {
      apiClient.defaults.adapter = async (config) => {
        if (config.url === '/api/auth/refresh') throw new AxiosError('Network Error', 'ERR_NETWORK', config);
        return adapter(config);
      };
    }
    await open('/');
    await vi.waitFor(() => expect(buttons('Coba lagi').length).toBeGreaterThan(0));
    expect(text()).not.toMatch(/login ulang/i);
    expect(localStorage.getItem(TOKEN_KEY)).toBe('jwt-dead');
  });

  it('extension memulihkan sesi tanpa kartu', async () => {
    liveToken = 'jwt-extension';
    installExtension({ status: 'ok', accessToken: liveToken });
    await open('/');
    await vi.waitFor(() => expect(text()).toContain('Mahasiswa Contoh'));
    expect(text()).not.toContain('Sesi YoDips berakhir');
  });

  it('kartu menunggu sampai pemulihan extension selesai', async () => {
    installExtension({ status: 'started', mode: 'auto' });
    await open('/');
    await vi.waitFor(() => expect(useAuthStore().reauthing).toBe(true));
    await flushPromises();
    expect(text()).not.toContain('Sesi YoDips berakhir');
  });

  it('pemulihan extension yang gagal tetap memberi jalan login', async () => {
    const sendMessage = installExtension({ status: 'error', message: 'Login via extension gagal.' });
    await open('/');
    await vi.waitFor(() => expect(buttons('Login ulang')).toHaveLength(1));
    expect(sendMessage.mock.calls.filter(([, msg]) => msg.action === 'handoff')).toHaveLength(1);
  });

  it('token mati yang dikembalikan extension tidak mengunci tombol', async () => {
    installExtension({ status: 'ok', accessToken: 'jwt-dead' });
    const router = await open('/');
    await vi.waitFor(() => expect(buttons('Login ulang')).toHaveLength(1));
    buttons('Login ulang')[0].click();
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('login'));
  });
});
