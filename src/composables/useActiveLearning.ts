import { computed, onUnmounted, ref } from 'vue'
import type {
  ActiveLearningSettings,
  ActiveLearningStartOptions,
  ActiveLearningState,
  Id,
  LlmRefusalError,
  MLAdapter,
} from '../types'
import { createPollLoop, type PollLoop } from '../utils/polling'

const VERIFY_POLLS = 40

/** A dataset's loop state, polled while a round trains or rescores. */
export function useActiveLearning(adapter: MLAdapter, pollIntervalMs = 3000, onReordered?: () => void) {
  const state = ref<ActiveLearningState | { active: false } | null>(null)
  const settings = ref<ActiveLearningSettings | null>(null)
  const error = ref<string | null>(null)
  /** The last refusal, for its `code` and `destination`. */
  const refusal = ref<LlmRefusalError | null>(null)
  const isBusy = ref(false)
  const supported = !!adapter.getActiveLearningState
  let loop: PollLoop | null = null
  /** The Dataset on screen. A reply about any other is dropped. */
  let currentId: Id | null = null
  /** Bumped by a new Dataset and by `stop`: a reply or a poll from an earlier
   * session is dropped, even for the same Dataset, and starts no polling. */
  let session = 0

  const activeLoop = computed(() => (state.value?.active ? state.value : null))

  function stopPolling() {
    loop?.stop()
    loop = null
  }

  /** Follows `datasetId`, in a new session when it is another Dataset. */
  function adopt(datasetId: Id): number {
    if (datasetId !== currentId) {
      stopPolling()
      currentId = datasetId
      session += 1
    }
    return session
  }

  /** A poll that stops only itself: a late tick never stops a newer loop. */
  function poll(mine: number, tick: (own: PollLoop) => Promise<void>) {
    const own: PollLoop = createPollLoop(async () => {
      if (mine !== session || loop !== own) return own.stop()
      await tick(own)
    }, pollIntervalMs)
    loop = own
    own.start()
  }

  function finish(own: PollLoop) {
    own.stop()
    if (loop === own) loop = null
  }

  function seeding(value: typeof state.value) {
    return !!value?.active && ['queued', 'running'].includes(value.seed?.status ?? '')
  }

  function isRunning(value: typeof state.value) {
    return !!value?.active && (['training', 'scoring'].includes(value.round.status) || seeding(value))
  }

  /** A seed that stopped still put what it labelled at the front of the queue. */
  const SEED_REORDERED = ['completed', 'provider_limited', 'budget_exhausted']

  function pollIfRunning(datasetId: Id, mine: number) {
    if (mine !== session || !isRunning(state.value) || loop) return
    const roundBefore = (state.value as ActiveLearningState).round.number
    const seededBefore = seeding(state.value)
    poll(mine, async (own) => {
      const next = await adapter.getActiveLearningState!(datasetId)
      if (mine !== session || loop !== own) return own.stop()
      state.value = next
      if (isRunning(next)) return
      finish(own)
      // A finished seed reorders the queue as a new round does.
      if (next.active && (next.round.number > roundBefore || (seededBefore && SEED_REORDERED.includes(next.seed?.status ?? '')))) {
        onReordered?.()
      }
    })
  }

  /** Runs an action of session `mine`: once a later session has begun, its
   * failure or its end no longer shows (another Dataset's request may be on its way). */
  async function run(mine: number, action: () => Promise<void>, fallback: string) {
    isBusy.value = true
    error.value = null
    refusal.value = null
    try {
      await action()
    } catch (err) {
      if (mine !== session) return
      error.value = err instanceof Error ? err.message : fallback
      refusal.value = err instanceof Error ? (err as LlmRefusalError) : null
    } finally {
      if (mine === session) isBusy.value = false
    }
  }

  async function refresh(datasetId: Id) {
    if (!supported) return
    const mine = adopt(datasetId)
    await run(mine, async () => {
      const next = await adapter.getActiveLearningState!(datasetId)
      if (mine !== session) return
      state.value = next
      settings.value ??= (await adapter.getActiveLearningSettings?.()) ?? null
      pollIfRunning(datasetId, mine)
    }, 'Failed to load active learning')
  }

  /** After a saved label. A running poll already reads the state, and without a
   * loop there are no counts to update. */
  function refreshCounts(datasetId: Id) {
    if (!activeLoop.value || loop) return
    return refresh(datasetId)
  }

  function start(datasetId: Id, options: ActiveLearningStartOptions) {
    const mine = adopt(datasetId)
    return run(mine, async () => {
      const next = await adapter.startActiveLearning!(datasetId, options)
      if (mine !== session) return
      state.value = next
      pollIfRunning(datasetId, mine)
    }, 'Failed to start active learning')
  }

  function setStrategy(datasetId: Id, strategy: string) {
    const mine = adopt(datasetId)
    return run(mine, async () => {
      const next = await adapter.setActiveLearningStrategy!(datasetId, strategy)
      if (mine === session) state.value = next
    }, 'Failed to change how text instances are chosen')
  }

  function correctLabel(datasetId: Id, from: string, to: string) {
    const mine = adopt(datasetId)
    return run(mine, async () => {
      const next = await adapter.correctActiveLearningLabel!(datasetId, from, to)
      if (mine === session) state.value = next
    }, 'Failed to correct the label')
  }

  function retrain(datasetId: Id) {
    const mine = adopt(datasetId)
    return run(mine, async () => {
      await adapter.retrainActiveLearning!(datasetId)
      if (mine !== session) return
      const next = await adapter.getActiveLearningState!(datasetId)
      if (mine !== session) return
      state.value = next
      pollIfRunning(datasetId, mine)
    }, 'Failed to start training')
  }

  /** The check runs on the worker, so its result arrives through the state. */
  function verify(datasetId: Id) {
    const mine = adopt(datasetId)
    return run(mine, async () => {
      await adapter.verifyActiveLearning!(datasetId)
      if (mine !== session) return
      stopPolling()
      let ticks = 0
      poll(mine, async (own) => {
        const next = await adapter.getActiveLearningState!(datasetId)
        if (mine !== session || loop !== own) return own.stop()
        state.value = next
        ticks += 1
        const done = next.active && next.holdout.verification === 'holdout'
        if (!done && ticks < VERIFY_POLLS) return
        finish(own)
        if (!done) error.value = 'The score could not be checked. Try again.'
      })
    }, 'Failed to check the score')
  }

  /** Stops following the loop: a reply or a poll still on its way is dropped
   * and starts no polling. */
  function stop() {
    currentId = null
    session += 1
    isBusy.value = false
    stopPolling()
  }

  onUnmounted(stop)

  return { state, activeLoop, settings, error, refusal, isBusy, supported, refresh, refreshCounts, start, setStrategy, correctLabel, retrain, verify, stop }
}
