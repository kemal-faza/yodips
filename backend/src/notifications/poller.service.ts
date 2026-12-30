import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  Inject,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import {
  detectNewAssignments,
  detectReschedules,
  findDueSoon,
  NotifEvent,
} from './detector';
import {
  isStaleUpstreamError,
  StaleUpstreamError,
} from '../upstream/upstream-fetch';
import { KulonService } from '../kulon/kulon.service';
import { eventToPush, PushCopy } from './push-copy';
import { NotificationStore, WebSubscriptionRecord } from './notification-store';
import { SiapService } from '../siap/siap.service';
import { FcmService } from './fcm.service';
import { KulonAssignment } from '../kulon/kulon.service';
import { SiapJadwal } from '../siap/siap.service';
import { SessionStore } from '../session/session-store';
import { withFirstLive } from '../session/with-session-selection';
import {
  CycleSendBudget,
  DEFAULT_CYCLE_BUDGET,
  WebPushService,
} from './web-push.service';

export interface CycleSummary {
  usersChecked: number;
  pushesSent: number;
}

const CHUNK_SIZE = 2;           // maks user paralel (spec §3.2)
const JITTER_MAX_MS = 60_000;   // jitter antar-user
// Total jeda maksimum dibagi rata antar-user. Rata-rata jeda satu siklus jadi
// sekitar sepertiganya (7 menit), sehingga siklus muat di jadwal 15 menit.
const JITTER_TOTAL_MS = 1_200_000;

/**
 * First rejection among the settled slices, preferring a NON-stale error: a
 * transient upstream outage must win the classification so runCycle skips the
 * user silently instead of sending a re-login push for a session that is fine.
 */
function firstFailure(
  ...results: Array<PromiseSettledResult<unknown>>
): unknown {
  const errors = results
    .filter(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )
    .map((result) => result.reason);
  return errors.find((error) => !isStaleUpstreamError(error)) ?? errors[0];
}

/**
 * Orkestrator polling 15-menit per spec §3.2: enumerate user ber-token ->
 * fetch upstream -> diff vs snapshot -> push FCM. Anti-overlap memakai lock
 * NotificationStore + flag in-process (deployment = satu web dyno).
 */
@Injectable()
export class NotificationsPoller implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationsPoller.name);
  running = false;

  constructor(
    @Inject(SessionStore) private readonly sessionStore: SessionStore,
    private readonly store: NotificationStore,
    private readonly kulon: KulonService,
    private readonly siap: SiapService,
    private readonly fcm: FcmService,
    private readonly webPush: WebPushService,
    private readonly config: ConfigService,
    private readonly schedulerRegistry: SchedulerRegistry,
  ) {}

  onApplicationBootstrap() {
    if (!this.config.get<boolean>('NOTIFICATIONS_ENABLED')) {
      this.logger.warn('NOTIFICATIONS_ENABLED false — poller mati');
      return;
    }
    if (!this.fcm.configured && !this.webPush.configured) {
      this.logger.warn('FCM & Web Push belum configured — poller mati');
      return;
    }
    const expr =
      this.config.get<string>('NOTIF_POLL_CRON') ?? '*/15 * * * *';
    const job = new CronJob(expr, () => {
      void this.runCycle().catch((e) =>
        this.logger.error('[notification.poll] cycle_failed'),
      );
    });
    this.schedulerRegistry.addCronJob('notifications-poll', job);
    job.start();
    this.logger.log(`Poller aktif (${expr})`);
  }

  async runCycle(
    nowMs: number = Date.now(),
    deadlineWindowMs?: number,
    budgetOverride?: CycleSendBudget,
  ): Promise<CycleSummary> {
    const summary: CycleSummary = { usersChecked: 0, pushesSent: 0 };
    if (this.running) return summary;
    const locked = await this.store.tryLockCycle();
    if (!locked) return summary;
    this.running = true;
    // Global web-push budget for THIS cycle: shared across every user/event so
    // aggregate fan-out can never exceed WEB_PUSH_CYCLE_BUDGET in one poll.
    // budgetOverride is a test seam (deterministic budget in specs). Over-budget
    // Web Push deliveries are best-effort dropped this cycle (NOT retried next
    // cycle — snapshots/sent-keys advance regardless); FCM is not budget-gated.
    const webBudget =
      budgetOverride ??
      new CycleSendBudget(
        this.config.get<number>('WEB_PUSH_CYCLE_BUDGET') ?? DEFAULT_CYCLE_BUDGET,
      );
    try {
      const fcmSubs = await this.store.listSubsWithTokens();
      const webSubs = await this.store.listSubsWithWeb();
      const subs = [...new Set([...fcmSubs, ...webSubs])];
      const jitterMaxMs = Math.min(JITTER_MAX_MS, JITTER_TOTAL_MS / subs.length);
      for (let i = 0; i < subs.length; i += CHUNK_SIZE) {
        await Promise.all(
          subs.slice(i, i + CHUNK_SIZE).map(async (sub) => {
            await this.sleep(Math.random() * jitterMaxMs);
            summary.usersChecked += 1;
            try {
              await this.processUser(sub, nowMs, summary, webBudget, deadlineWindowMs);
            } catch (e) {
              if (isStaleUpstreamError(e)) {
                await this.sendReloginOnce(sub, summary, webBudget);
              } else {
                // Upstream/network failure: skip diam — snapshot dipertahankan.
                this.logger.warn('[notification.poll] user_skipped');
              }
            }
          }),
        );
      }
      await this.store.unlockCycle();
    } finally {
      this.running = false;
    }
    return summary;
  }

  private async processUser(
    sub: string,
    nowMs: number,
    summary: CycleSummary,
    budget: CycleSendBudget,
    deadlineWindowMs?: number,
  ): Promise<void> {
    const tokens = await this.store.getDeviceTokens(sub);
    const webSubs = await this.store.getWebSubscriptions(sub);
    if (tokens.length === 0 && webSubs.length === 0) return;

    // Background (no JWT): each slice INDEPENDENTLY picks the newest live
    // device able to serve it (withFirstLive). Running both concurrently and
    // settling separately means a stale Kulon session no longer suppresses the
    // SIAP slice, and vice versa. No empty data is synthesized for a failed
    // slice: its snapshot/sent-keys stay untouched below.
    const [assignmentsResult, jadwalResult] = await Promise.allSettled([
      withFirstLive(
        this.sessionStore,
        sub,
        (ref) => this.kulon.getAllAssignments(ref),
        () =>
          new StaleUpstreamError(
            'Kulon',
            'no-cookie',
            'Kulon session belum ada. Silakan login ulang via SSO',
          ),
      ),
      withFirstLive(
        this.sessionStore,
        sub,
        (ref) => this.siap.getJadwal(ref),
        () =>
          new StaleUpstreamError(
            'Siap',
            'no-cookie',
            'SIAP session belum ada. Silakan login ulang via SSO',
          ),
      ),
    ]);
    const assignments =
      assignmentsResult.status === 'fulfilled' ? assignmentsResult.value : null;
    const jadwal =
      jadwalResult.status === 'fulfilled' ? jadwalResult.value : null;
    const failure = firstFailure(assignmentsResult, jadwalResult);

    // No slice produced data: keep the all-or-nothing contract (stale ->
    // re-login push, other -> silent skip) and leave the episode flag as-is.
    if (assignments === null && jadwal === null) {
      throw failure ?? new Error('notification slice failed');
    }

    // Sesi valid -> episode expired usai; reset agar episode BERIKUTNYA boleh
    // push lagi. A still-stale slice keeps the flag set — it is what dedupes
    // the re-login push to once per RELOGIN_TTL_MS.
    if (!failure || !isStaleUpstreamError(failure)) {
      if (await this.store.getReloginFlagged(sub)) {
        await this.store.setReloginFlagged(sub, false);
      }
    }

    const newEvents: NotifEvent[] = [];
    const dueEvents: NotifEvent[] = [];
    const reschedEvents: NotifEvent[] = [];
    let assignmentSnapshotValid = false;
    let deadlineKeys: string[] = [];
    if (assignments !== null) {
      const prevAssignments = await this.store.getSnapshot<KulonAssignment[]>(
        sub,
        'assignments',
      );
      const newRes = detectNewAssignments(prevAssignments, assignments);
      const sentDeadline = await this.store.getSentKeys(sub, 'deadline');
      const due = findDueSoon(assignments, nowMs, sentDeadline, deadlineWindowMs);
      newEvents.push(...newRes.events);
      dueEvents.push(...due.events);
      assignmentSnapshotValid = newRes.snapshotValid;
      deadlineKeys = due.newKeys;
    }

    let jadwalSnapshotValid = false;
    let reschedFingerprints: string[] = [];
    if (jadwal !== null) {
      const prevJadwal = await this.store.getSnapshot<SiapJadwal[]>(
        sub,
        'jadwal',
      );
      const seenPrints = await this.store.getSentKeys(sub, 'reschedule');
      const resched = detectReschedules(prevJadwal, jadwal, seenPrints);
      reschedEvents.push(...resched.events);
      jadwalSnapshotValid = resched.snapshotValid;
      reschedFingerprints = resched.fingerprints;
    }

    const events: NotifEvent[] = [...newEvents, ...reschedEvents, ...dueEvents];
    for (const ev of events) {
      await this.deliver(sub, tokens, webSubs, eventToPush(ev), summary, budget);
    }

    // Persist state — snapshot hanya saat fetch tampak sehat (guard detector),
    // dan hanya untuk slice yang benar-benar berhasil this cycle.
    if (assignments !== null) {
      if (assignmentSnapshotValid) {
        await this.store.setSnapshot(sub, 'assignments', assignments);
      }
      await this.store.setSentKeys(sub, 'deadline', deadlineKeys);
    }
    if (jadwal !== null) {
      if (jadwalSnapshotValid) {
        await this.store.setSnapshot(sub, 'jadwal', jadwal);
      }
      await this.store.setSentKeys(sub, 'reschedule', reschedFingerprints);
    }

    // Surface the failure AFTER the working slice's events were delivered.
    if (failure) throw failure;
  }

  /**
   * Deliver ONE event to a user: FCM multicast first (independent of the web
   * budget), then Web Push through the shared per-cycle `budget`. `budget` is
   * the SINGLE instance owned by runCycle and threaded through every event,
   * user and delivery, so the aggregate fan-out of one poll can never exceed
   * WEB_PUSH_CYCLE_BUDGET.
   *
   * Summary semantics: `pushesSent` counts EVENT deliveries (FCM multicast
   * batches), not individual device/web sends — an FCM batch may fan out to
   * many tokens and a web batch to many subscriptions under one count.
   *
   * Web Push over budget is best-effort DROPPED for this cycle (WebPushService
   * reports nothing invalid, so nothing is removed here). NOTE: the poller has
   * already advanced snapshot/sent-keys by this point, so an over-budget
   * new_task/reschedule web push is NOT retried next cycle — its upstream diff
   * is consumed. FCM is independent and always sent (its own server-side
   * multicast bound applies).
   */
  private async deliver(
    sub: string,
    tokens: string[],
    webSubs: WebSubscriptionRecord[],
    copy: PushCopy,
    summary: CycleSummary,
    budget: CycleSendBudget,
  ): Promise<void> {
    const { invalidTokens } = await this.fcm.sendEach(tokens, copy);
    summary.pushesSent += 1;
    for (const bad of invalidTokens) {
      await this.store.removeDeviceToken(sub, bad);
    }
    if (webSubs.length > 0 && this.webPush.configured && !budget.exhausted) {
      const { invalid } = await this.webPush.send(webSubs, copy, budget);
      for (const bad of invalid) {
        await this.store.removeWebSubscription(sub, bad);
      }
    }
  }

  /** Push "sesi berakhir" sekali per RELOGIN_TTL_MS; flag tidak diperpanjang per siklus. */
  private async sendReloginOnce(
    sub: string,
    summary: CycleSummary,
    budget: CycleSendBudget,
  ): Promise<void> {
    if (await this.store.getReloginFlagged(sub)) return;
    const tokens = await this.store.getDeviceTokens(sub);
    const webSubs = await this.store.getWebSubscriptions(sub);
    if (tokens.length === 0 && webSubs.length === 0) {
      await this.store.setReloginFlagged(sub, true);
      return;
    }
    await this.deliver(
      sub,
      tokens,
      webSubs,
      {
        title: 'Sesi berakhir',
        body: 'Login ulang lewat web atau extension supaya notifikasi tetap aktif.',
        collapseKey: 'session_expired',
        data: { type: 'session_expired', target: '', payload: '{}' },
      },
      summary,
      budget,
    );
    await this.store.setReloginFlagged(sub, true);
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}
