<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

withDefaults(defineProps<{ session?: 'Kulon' | 'SIAP' | 'YoDips' }>(), { session: 'Kulon' });

const auth = useAuthStore();
const router = useRouter();
const leaving = ref(false);

/** Logout first: /login redirects a signed-in user back to the dashboard. */
async function login() {
  // The dead token was already wiped, so a different one is a newer login from another tab.
  const storedToken = localStorage.getItem('sso_token');
  if (auth.sessionEnded && storedToken && storedToken !== auth.token) {
    auth.finishHandoff(storedToken);
    return;
  }
  leaving.value = true;
  await auth.logout();
  await router.push('/login');
}
</script>

<template>
  <Alert class="gap-2 border-gold/40 bg-gold/20 p-6 text-center" data-test="kulon-login-alert">
    <AlertTitle class="font-semibold text-foreground">Sesi {{ session }} berakhir</AlertTitle>
    <AlertDescription class="text-sm text-muted-foreground">
      Login ulang untuk {{ session === 'Kulon' ? 'memuat tugas dan mata kuliah' : session === 'SIAP' ? 'memuat data akademik' : 'melanjutkan' }}.
    </AlertDescription>
    <Button class="mt-4 justify-self-center cursor-pointer" :disabled="leaving" @click="login">
      {{ leaving ? 'Mengalihkan…' : 'Login ulang' }}
    </Button>
  </Alert>
</template>
