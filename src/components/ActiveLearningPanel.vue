<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from 'vue'
import { STRATEGY_COPY, holdoutClassText, retrainPrompt, trainingWarning, verificationText } from '../annotation/activeLearning'
import { count } from '../annotation/annotationState'
import { tokens } from '../annotation/llmAssist'
import { useActiveLearning } from '../composables/useActiveLearning'
import type { Id, LlmEstimate, MLAdapter } from '../types'
import Icon from './shared/Icon.vue'

const props = defineProps<{
  adapter: MLAdapter
  datasetId: Id
  /** Items are on offer, so a loop has something to start on. */
  canStart: boolean
  /** Bumped by the host after each saved label, to refresh the counts. */
  labelsVersion: number
  /** The workspace is on held-back items. */
  labellingHoldout: boolean
}>()
const emit = defineEmits<{
  (e: 'started'): void
  (e: 'reordered'): void
  (e: 'label-holdout'): void
  (e: 'labels', labels: string[]): void
}>()

const pollInterval = inject<number>('vmlb:pollInterval', 3000)
const { state, activeLoop, settings, error, refusal, isBusy, refresh, refreshCounts, start, setStrategy, correctLabel, retrain, verify } = useActiveLearning(
  props.adapter,
  pollInterval,
  () => emit('reordered'),
)

const strategy = ref('')
const holdoutOn = ref(true)
const holdoutPercent = ref(20)
const batchSize = ref(20)
const minPerClass = ref(5)
const seedSource = ref<'random' | 'llm'>('random')
/** Shown before an LLM seed starts: what it sends, where, and what it costs. */
const seedEstimate = ref<LlmEstimate | null>(null)
const correctFrom = ref('')
const correctTo = ref('')

const llmSeedOffered = computed(() => !!settings.value?.seed_sources.llm && !!props.adapter.estimateActiveLearningSeed)
const seed = computed(() => activeLoop.value?.seed ?? null)
const seedRunning = computed(() => ['queued', 'running'].includes(seed.value?.status ?? ''))
/** The seed stopped: it failed, or ran out of budget or of the provider's allowance. */
const seedFailed = computed(() => ['failed', 'budget_exhausted', 'provider_limited'].includes(seed.value?.status ?? ''))
/** The Project has not allowed its text to go to this destination. */
const destinationToAllow = computed(() =>
  refusal.value?.code === 'acknowledgement_required' ? (refusal.value.destination ?? null) : null,
)

const prompt = computed(() => (activeLoop.value ? retrainPrompt(activeLoop.value) : null))
const warning = computed(() => (activeLoop.value ? trainingWarning(activeLoop.value) : ''))
const holdoutClasses = computed(() => (activeLoop.value ? holdoutClassText(activeLoop.value) : ''))
const verification = computed(() => (activeLoop.value ? verificationText(activeLoop.value) : ''))
const holdoutMissing = computed(() => {
  const holdout = activeLoop.value?.holdout
  return holdout ? Math.max(holdout.needed - holdout.labelled, 0) : 0
})
const holdoutToLabel = computed(() => {
  const holdout = activeLoop.value?.holdout
  return holdout ? holdout.size - holdout.labelled : 0
})
const canCheck = computed(() => {
  const loop = activeLoop.value
  return !!loop?.model_id && loop.holdout.size > 0 && !holdoutMissing.value && loop.holdout.verification !== 'holdout'
})

/** Labels that hold retraining back, which a typo always does. */
const correctable = computed(() => {
  const loop = activeLoop.value
  return loop?.typed_labels && props.adapter.correctActiveLearningLabel ? Object.keys(loop.retrain.classes_short) : []
})

watch(correctable, (names) => {
  if (!names.includes(correctFrom.value)) correctFrom.value = names[0] ?? ''
}, { immediate: true })

watch(settings, (value) => {
  if (!value) return
  strategy.value = value.default_strategy
  holdoutPercent.value = value.default_holdout_percent
  batchSize.value = value.default_batch_size
  minPerClass.value = value.min_per_class
})

watch(activeLoop, (value) => {
  if (value) emit('labels', Object.keys(value.label_counts))
})

onMounted(() => refresh(props.datasetId))
watch(() => props.labelsVersion, () => refreshCounts(props.datasetId))
watch(() => props.datasetId, (id) => refresh(id))

async function onCorrect() {
  await correctLabel(props.datasetId, correctFrom.value, correctTo.value.trim())
  correctTo.value = ''
}

function startOptions() {
  return {
    strategy: strategy.value,
    batch_size: batchSize.value,
    min_per_class: minPerClass.value,
    holdout_percent: holdoutOn.value ? holdoutPercent.value : 0,
  }
}

async function onStart() {
  if (seedSource.value === 'llm') {
    const { batch_size, holdout_percent } = startOptions()
    error.value = null
    try {
      seedEstimate.value = await props.adapter.estimateActiveLearningSeed!(props.datasetId, { batch_size, holdout_percent })
    } catch (err) {
      error.value = err instanceof Error ? err.message : 'Could not price the LLM batch.'
    }
    return
  }
  await start(props.datasetId, { ...startOptions(), seed_source: 'random' })
  if (activeLoop.value) emit('started')
}

async function onStartWithLlm() {
  await start(props.datasetId, { ...startOptions(), seed_source: 'llm', confirm_estimate: true })
  if (activeLoop.value) {
    seedEstimate.value = null
    emit('started')
  }
}

async function onAllowDestination(destination: string) {
  await props.adapter.acknowledgeLlmDestination!(props.datasetId, destination)
  await onStartWithLlm()
}
</script>

<template>
  <section class="vmlb-card vmlb-al" aria-label="Active learning">
    <div v-if="error" class="vmlb-alert-error"><Icon name="alert" /> {{ error }}</div>

    <template v-if="state && !state.active && settings && canStart">
      <h2 class="vmlb-al-title">Let the Model choose what to label next</h2>
      <p class="vmlb-muted">
        Label a first batch in random order. After that, retrain when you are ready and the text instances that help most come
        first.
      </p>
      <details class="vmlb-al-advanced">
        <summary>Advanced</summary>
        <fieldset>
          <legend class="vmlb-label">First batch</legend>
          <label><input v-model="seedSource" type="radio" name="vmlb-seed" value="random" /> Random</label>
          <label v-if="llmSeedOffered">
            <input v-model="seedSource" type="radio" name="vmlb-seed" value="llm" /> Suggested by an LLM
            <span class="vmlb-muted">so every label is in it, even a rare one</span>
          </label>
          <label v-else class="vmlb-muted">
            <input type="radio" name="vmlb-seed" value="llm" disabled /> Suggested by an LLM (not available yet)
          </label>
        </fieldset>
        <fieldset>
          <legend class="vmlb-label">After the first batch</legend>
          <label v-for="name in settings.strategies" :key="name">
            <input v-model="strategy" type="radio" name="vmlb-strategy" :value="name" />
            {{ STRATEGY_COPY[name]?.label ?? name }}
            <span class="vmlb-muted">{{ STRATEGY_COPY[name]?.description }}</span>
          </label>
        </fieldset>
        <fieldset>
          <legend class="vmlb-label">Checking the Model</legend>
          <label><input v-model="holdoutOn" type="checkbox" /> Hold back text instances to check the Model</label>
          <label v-if="holdoutOn">
            Share held back
            <input v-model.number="holdoutPercent" type="number" min="1" :max="settings.max_holdout_percent" /> %
          </label>
          <p v-else class="vmlb-muted">Without held-back text instances, the Model reads "Not independently verified".</p>
        </fieldset>
        <fieldset>
          <legend class="vmlb-label">Pace</legend>
          <label>New labels before the retrain prompt <input v-model.number="batchSize" type="number" min="1" /></label>
          <label>
            Minimum examples of each label
            <input v-model.number="minPerClass" type="number" :min="settings.min_per_class" />
          </label>
        </fieldset>
      </details>
      <div v-if="seedEstimate" class="vmlb-al-prompt" role="status">
        <span>
          The LLM labels {{ count(seedEstimate.tasks, 'text instance') }} to choose a first batch with every label in it. About
          {{ tokens(seedEstimate.estimated_tokens) }} tokens, sent to {{ seedEstimate.destination }}.
          <template v-if="!seedEstimate.within_budget">
            That is more than you have left this month. Add your own API key under LLM suggestions to go ahead.
          </template>
        </span>
        <button v-if="seedEstimate.within_budget" class="vmlb-btn-primary" :disabled="isBusy" @click="onStartWithLlm">
          Start with the LLM
        </button>
        <button class="vmlb-btn-secondary" :disabled="isBusy" @click="seedEstimate = null">Cancel</button>
      </div>
      <button
        v-if="destinationToAllow && adapter.acknowledgeLlmDestination"
        class="vmlb-btn-primary"
        :disabled="isBusy"
        @click="onAllowDestination(destinationToAllow)"
      >
        Allow sending text to {{ destinationToAllow }}
      </button>
      <button v-if="!seedEstimate" class="vmlb-btn-primary" :disabled="isBusy" @click="onStart">Start</button>
    </template>

    <template v-else-if="activeLoop">
      <div class="vmlb-al-head">
        <h2 class="vmlb-al-title">
          {{ activeLoop.round.number === 0 ? 'First batch' : `Round ${activeLoop.round.number}` }}
        </h2>
        <label class="vmlb-al-strategy vmlb-muted">
          Next retrain:
          <select :value="activeLoop.strategy" :disabled="isBusy" @change="setStrategy(datasetId, ($event.target as HTMLSelectElement).value)">
            <option v-for="name in settings?.strategies ?? [activeLoop.strategy]" :key="name" :value="name">
              {{ STRATEGY_COPY[name]?.label ?? name }}
            </option>
          </select>
        </label>
      </div>

      <p v-if="seedRunning" class="vmlb-al-prompt" role="status">
        The LLM is choosing the first batch: {{ seed?.done ?? 0 }} of {{ seed?.total ?? '…' }}. You can label meanwhile.
      </p>
      <div v-else-if="seedFailed" class="vmlb-alert-error">
        <Icon name="alert" /> {{ seed?.error }} The first batch stays in random order.
      </div>
      <div v-if="activeLoop.round.error" class="vmlb-alert-error"><Icon name="alert" /> {{ activeLoop.round.error }}</div>

      <div v-if="prompt?.message" class="vmlb-al-prompt" :class="{ 'vmlb-al-prompt-ask': prompt.emphasised }">
        <span>{{ prompt.message }}</span>
        <button v-if="prompt.canRetrain" :class="prompt.emphasised ? 'vmlb-btn-primary' : 'vmlb-btn-secondary'" :disabled="isBusy" @click="retrain(datasetId)">
          Retrain
        </button>
      </div>

      <p v-if="warning" class="vmlb-al-warning" role="status"><Icon name="alert" /> {{ warning }}</p>

      <form v-if="correctable.length" class="vmlb-al-correct vmlb-muted" @submit.prevent="onCorrect">
        <label>
          Typed a label wrong? Change
          <select v-model="correctFrom" :disabled="isBusy">
            <option v-for="name in correctable" :key="name" :value="name">{{ name }}</option>
          </select>
        </label>
        <label>
          to
          <input v-model="correctTo" type="text" :disabled="isBusy" list="vmlb-al-labels" />
        </label>
        <datalist id="vmlb-al-labels">
          <option v-for="name in Object.keys(activeLoop.label_counts)" :key="name" :value="name" />
        </datalist>
        <button class="vmlb-btn-secondary" type="submit" :disabled="isBusy || !correctTo.trim()">Correct</button>
      </form>

      <div class="vmlb-al-holdout">
        <span v-if="verification" class="vmlb-badge" :class="{ 'vmlb-al-unverified': activeLoop.holdout.verification !== 'holdout' }">{{ verification }}</span>
        <span v-if="activeLoop.holdout.size" class="vmlb-muted">
          {{ activeLoop.holdout.labelled }} of {{ count(activeLoop.holdout.size, 'held-back text instance') }} labelled
        </span>
        <span v-else class="vmlb-muted">No text instances are held back.</span>
        <span v-if="holdoutClasses" class="vmlb-muted">{{ holdoutClasses }}</span>
        <button v-if="holdoutToLabel && !labellingHoldout" class="vmlb-btn-tertiary" @click="emit('label-holdout')">
          Label held-back text instances
        </button>
        <button v-if="canCheck" class="vmlb-btn-secondary" :disabled="isBusy" @click="verify(datasetId)">Check the score</button>
      </div>
    </template>
  </section>
</template>

<style scoped>
.vmlb-al { margin-bottom: 1.25rem; padding: 1.25rem 1.5rem; }
.vmlb-al-title { margin: 0 0 0.35rem; font-size: var(--vmlb-font-size-base); font-weight: 600; }
.vmlb-al-head { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 0.5rem 1rem; }
.vmlb-al-strategy { font-size: var(--vmlb-font-size-sm); }
.vmlb-al-strategy select { font: inherit; color: var(--vmlb-text); background: var(--vmlb-surface); border: 1px solid var(--vmlb-border-strong); border-radius: var(--vmlb-radius-sm); padding: 0.1rem 0.25rem; }
.vmlb-al-prompt { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.75rem; margin-top: 0.75rem; font-size: var(--vmlb-font-size-md); }
.vmlb-al-prompt-ask { padding: 0.65rem 0.85rem; border-radius: var(--vmlb-radius-md); background: var(--vmlb-accent-soft); font-weight: 600; }
.vmlb-al-warning { display: flex; align-items: flex-start; gap: 0.5rem; margin: 0.75rem 0 0; padding: 0.65rem 0.85rem; border-radius: var(--vmlb-radius-md); background: var(--vmlb-warning-soft); color: var(--vmlb-text); font-size: var(--vmlb-font-size-md); }
.vmlb-al-correct { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.75rem; margin-top: 0.75rem; font-size: var(--vmlb-font-size-sm); }
.vmlb-al-correct select,
.vmlb-al-correct input { font: inherit; color: var(--vmlb-text); background: var(--vmlb-surface); border: 1px solid var(--vmlb-border-strong); border-radius: var(--vmlb-radius-sm); padding: 0.1rem 0.25rem; }
.vmlb-al-holdout { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.85rem; margin-top: 0.75rem; font-size: var(--vmlb-font-size-sm); }
.vmlb-al-unverified { background: var(--vmlb-surface-sunken); color: var(--vmlb-text); }
.vmlb-al-advanced { margin: 0.75rem 0; font-size: var(--vmlb-font-size-md); }
.vmlb-al-advanced summary { cursor: pointer; font-weight: 600; }
.vmlb-al-advanced fieldset { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.75rem 0 0; padding: 0; border: 0; }
.vmlb-al-advanced input[type='number'] { width: 4.5rem; padding: 0.15rem 0.3rem; font: inherit; }
</style>
