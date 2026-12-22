import { computed, ref } from 'vue';
import { useAuthStore } from '../stores/auth';
import { recoverUpstreamSession, upstreamRecoveryState } from '../lib/upstream-renewal';
import { describeError } from '../lib/error-copy';
import { useExtension } from './useExtension';

/** Only Kulon's session ended: the API client proved the YoDips session is still alive. */
export function isKulonSessionEnded(e: unknown): boolean {
  return (e as { staleService?: string } | null)?.staleService === 'kulon';
}

export function useKulonSession() {
  const sessionExpired = ref(false);
  const error = ref<string | null>(null);
  const recovering = ref(false);
  const extensionMissing = ref(false);
  /** Nothing here can renew Kulon's cookie, so only a new login helps. Never next to the recovery banner. */
  const loginRequired = computed(
    () => sessionExpired.value && extensionMissing.value && !upstreamRecoveryState.kulon,
  );

  function extract(e: unknown): string {
    const anyE = e as { response?: { status?: number } };
    if (anyE.response?.status === 401) {
      sessionExpired.value = true;
      if (isKulonSessionEnded(e)) {
        void useExtension().readStatus().then((status) => { extensionMissing.value = status === null; });
      }
      return 'Sesi Kulon belum dapat digunakan. Coba pulihkan sesi.';
    }
    return describeError(e, { fallback: 'Terjadi kesalahan tidak diketahui. Coba lagi.' });
  }

  async function relogin(): Promise<void> {
    if (recovering.value) return;
    const auth = useAuthStore();
    recovering.value = true;
    try {
      const outcome = await recoverUpstreamSession('kulon');
      if (outcome === 'recovered' || outcome === 'conflict') {
        clear();
        await auth.fetchMe();
        auth.sessionVersion += 1;
      } else if (outcome === 'interaction-required') {
        error.value = 'Sesi Kulon memerlukan login SSO. Lanjutkan login di atas.';
      } else if (outcome !== 'cancelled') {
        error.value = 'Pemulihan Kulon belum berhasil. Periksa koneksi dan coba lagi.';
      }
    } finally {
      recovering.value = false;
    }
  }

  function clear(): void {
    sessionExpired.value = false;
    extensionMissing.value = false;
    error.value = null;
  }

  return { sessionExpired, loginRequired, error, recovering, extract, relogin, clear };
}
