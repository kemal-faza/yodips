import fc from 'fast-check';

/**
 * fast-check with the settings shared by every `*.property.spec.ts`. A failure
 * prints its seed: `FC_SEED=<seed> npx jest <file>` replays it. For a longer
 * local search, set `FC_RUNS` and raise Jest's `--testTimeout`.
 */
const { FC_RUNS, FC_SEED } = process.env;

fc.configureGlobal({
  numRuns: Number(FC_RUNS ?? 500),
  seed: FC_SEED ? Number(FC_SEED) : undefined,
  // Stop before Jest's own 5 s timeout, which would hide the seed.
  interruptAfterTimeLimit: FC_RUNS ? undefined : 4_000,
});

export { fc };
