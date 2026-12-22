<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth';
import { Button } from '@/components/ui/button';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';

const auth = useAuthStore();
const router = useRouter();
const leaving = ref(false);

/** Logout first: /login redirects a signed-in user back to the dashboard. */
async function login() {
  leaving.value = true;
  await auth.logout();
  await router.push('/login');
}
</script>

<template>
  <Alert class="gap-2 border-gold/40 bg-gold/20 p-6 text-center" data-test="kulon-login-alert">
    <AlertTitle class="font-semibold text-foreground">Sesi Kulon berakhir</AlertTitle>
    <AlertDescription class="text-sm text-muted-foreground">
      Login ulang untuk memuat tugas dan mata kuliah.
    </AlertDescription>
    <Button class="mt-4 justify-self-center cursor-pointer" :disabled="leaving" @click="login">
      {{ leaving ? 'Mengalihkan…' : 'Login ulang' }}
    </Button>
  </Alert>
</template>
