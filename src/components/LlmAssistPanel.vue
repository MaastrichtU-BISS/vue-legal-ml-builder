<script setup lang="ts">
import { computed, inject, onMounted, ref, watch } from 'vue'
import { count } from '../annotation/annotationState'
import { checkedCount, definitionsToFill, readPendingDescriptions, writePendingDescriptions } from '../annotation/guide'
import { SUGGEST_BATCH_SIZE, batchSummary, percent, providerLimitWarning, providerWaitLine, queueOrder, tokens } from '../annotation/llmAssist'
import { useLlmAssist } from '../composables/useLlmAssist'
import type { Id, LlmAgreement, LlmStatus, LlmSuggestion, MLAdapter } from '../types'
import Icon from './shared/Icon.vue'

const props = defineProps<{
  adapter: MLAdapter
  projectId: Id
  datasetId: Id
  /** The Dataset's labels, which the prompt defines. */
  labels: string[]
  /** The item on screen, the batch when the adapter cannot list items. */
  currentTaskId?: Id | null
  /** Bumped by the host after each saved label, to refresh what is waiting. */
  labelsVersion: number
  /** Inside the guide: no card or title of its own, the guide's step has them. */
  embedded?: boolean
}>()
const emit = defineEmits<{
  (e: 'suggestions', suggestions: LlmSuggestion[]): void
  /** Suggestions became labels without the workspace, so its queue is stale. */
  (e: 'labelled'): void
  /** The access and the agreement check as last read, for the guide's step. */
  (e: 'state', state: { status: LlmStatus | null; agreement: LlmAgreement | null }): void
}>()

const {
  status, suggestions, agreement, prompt, promptError, error, errorCode, notice, isBusy, budgetExhausted, hasAccess, ready,
  estimate, job,
  refresh, refreshProgress, saveKey, deleteKey, acknowledge, suggest, bulkAccept, loadPrompt, savePrompt,
  estimateJob, clearEstimate, startJob,
} = useLlmAssist(props.adapter, inject<number>('vmlb:pollInterval', 3000))

const canLabelMany = computed(
  () => !!props.adapter.estimateLlmAnnotation && !!props.adapter.startLlmAnnotation && !!props.adapter.getLlmJob,
)
// Choosing items needs the list of pending items; without it, the whole Dataset.
const scope = ref<'next' | 'all'>(props.adapter.listAnnotationTasks ? 'next' : 'all')
const jobSize = ref(50)
watch([scope, jobSize], clearEstimate)

/** A batch bigger than the free model's daily allowance: a warning, never a block. */
const overProvider = computed(() => (estimate.value ? providerLimitWarning(estimate.value) : ''))
const providerWait = computed(() => providerWaitLine(job.value))

const jobRunning = computed(() => job.value?.status === 'queued' || job.value?.status === 'running')
const jobSummary = computed(() => {
  const value = job.value
  // The provider's limit stopped it: the server's reason shows below, with what was kept here.
  if (value?.status === 'provider_limited') {
    const created = value.created ?? value.done
    const stopped = `Stopped after ${value.done} of ${count(value.total, 'text instance')}.`
    // Nothing made: nothing to say is kept.
    if (created === 0) return stopped
    return `${stopped} The ${count(created, 'suggestion')} made ${created === 1 ? 'is' : 'are'} kept.`
  }
  if (value?.status !== 'completed') return ''
  const created = value.created ?? 0
  const invalid = value.invalid ?? 0
  return `Done. ${batchSummary({ created, invalid, skipped: Math.max(value.done - created - invalid, 0) })}`
})

async function jobIds(): Promise<Id[] | undefined> {
  if (scope.value === 'all' || !props.adapter.listAnnotationTasks) return undefined
  const pending = await props.adapter.listAnnotationTasks(props.projectId, { status: 'pending', datasetId: props.datasetId })
  return queueOrder(pending).slice(0, Math.max(1, jobSize.value)).map((task) => task.id)
}

// The edit in progress. It stays as typed when the backend refuses it.
const template = ref('')
const definitions = ref<Record<string, string>>({})

watch(prompt, (value) => {
  if (!value) return
  template.value = value.template
  definitions.value = Object.fromEntries(props.labels.map((label) => [label, value.definitions[label] ?? '']))
})

function onPromptToggle(event: Event) {
  if ((event.target as HTMLDetailsElement).open && !prompt.value) loadPrompt(props.datasetId)
}

function onSavePrompt() {
  const filled = Object.entries(definitions.value)
    .map(([label, text]) => [label, text.trim()] as const)
    .filter(([, text]) => text)
  savePrompt(props.datasetId, { template: template.value, definitions: Object.fromEntries(filled) })
}

async function onBulkAccept() {
  if (await bulkAccept(props.datasetId)) emit('labelled')
}

/** The next pending items the queue would serve, as many as one request takes. */
async function batchIds(): Promise<Id[]> {
  if (!props.adapter.listAnnotationTasks) return props.currentTaskId ? [props.currentTaskId] : []
  const pending = await props.adapter.listAnnotationTasks(props.projectId, { status: 'pending', datasetId: props.datasetId })
  return queueOrder(pending)
    .slice(0, status.value?.max_sync_tasks ?? SUGGEST_BATCH_SIZE)
    .map((task) => task.id)
}

/** The base URL the key in the form was sent to by Save. A kept key must not
 * then go to another address the user switches to (BAIGLE #263). */
let keySentTo: string | null = null
/** The provider refused the model just saved: marked until it is edited. */
const modelRefused = ref(false)

/** The key is read from the form when sent. It leaves the form once saved,
 * when the provider rejects it, or when the Base URL changes after a Save;
 * any other refusal keeps it, so a model the provider doesn't list is fixed
 * without pasting the key again. */
async function onSaveKey(event: Event) {
  const form = event.target as HTMLFormElement
  const fields = new FormData(form)
  const key = {
    base_url: String(fields.get('base_url') ?? '').trim(),
    model: String(fields.get('model') ?? '').trim(),
    api_key: String(fields.get('api_key') ?? '').trim(),
  }
  keySentTo = key.base_url
  await saveKey(props.datasetId, key)
  if (!error.value || errorCode.value === 'key_rejected') keySentTo = null
  if (!error.value) form.reset()
  else if (errorCode.value === 'key_rejected') (form.elements.namedItem('api_key') as HTMLInputElement).value = ''
  modelRefused.value = !!error.value && errorCode.value === 'model_unknown'
  if (modelRefused.value) (form.elements.namedItem('model') as HTMLInputElement).focus()
}

/** A key Save sent to one base URL is pasted again for another, never sent on. */
function onBaseUrlInput(event: Event) {
  const input = event.target as HTMLInputElement
  if (keySentTo === null || input.value.trim() === keySentTo) return
  const keyField = input.form?.elements.namedItem('api_key') as HTMLInputElement | null
  if (keyField) keyField.value = ''
  keySentTo = null
}

/** Label sentences named in the guide wait in browser storage until the
 * Project allows sending text. With the guide hidden, this panel is where that
 * happens, so it saves them as a new prompt version once it is allowed,
 * filling only definitions that are still empty. Inside the guide, the guide
 * does this itself. */
async function saveWaitingSentences() {
  const datasetId = props.datasetId
  const waiting = readPendingDescriptions(datasetId)
  if (props.embedded || !waiting || !props.adapter.getLlmPrompt || !props.adapter.updateLlmPrompt) return
  await loadPrompt(datasetId)
  const loaded = prompt.value
  if (datasetId !== props.datasetId || promptError.value || !loaded) return
  const defined = loaded.definitions ?? {}
  const fill = definitionsToFill(defined, waiting, false)
  if (Object.keys(fill).length) {
    await savePrompt(datasetId, { template: loaded.template, definitions: { ...defined, ...fill } })
    if (promptError.value) return
    // Saved on the student's behalf: "Saved as version N" is for their own edits.
    notice.value = ''
  }
  writePendingDescriptions(datasetId, null)
}

onMounted(() => refresh(props.datasetId))
watch(ready, (value) => {
  if (value) void saveWaitingSentences()
})
watch(() => props.datasetId, (id) => refresh(id))
watch(() => props.labelsVersion, () => refreshProgress(props.datasetId))
watch(suggestions, (value) => emit('suggestions', value))
watch([status, agreement], ([nextStatus, nextAgreement]) => emit('state', { status: nextStatus, agreement: nextAgreement }))
</script>

<template>
  <section class="vmlb-llm" :class="embedded ? 'vmlb-llm-embedded' : 'vmlb-card'" aria-label="LLM suggestions">
    <h2 v-if="!embedded" class="vmlb-llm-title">LLM suggestions</h2>
    <div v-if="error" class="vmlb-alert-error" role="alert"><Icon name="alert" /> {{ error }}</div>
    <p v-if="notice" class="vmlb-muted" role="status">{{ notice }}</p>

    <template v-if="status">
      <p v-if="status.mode === 'shared' && status.shared_key_available === false" class="vmlb-llm-status">
        {{ status.shared_key_unavailable_reason ?? 'The shared LLM key is unavailable right now. Your own API key would still work.' }}
      </p>
      <p v-else-if="status.mode === 'shared'" class="vmlb-llm-status">
        Suggestions use the shared key. Text is sent to <strong>{{ status.destination }}</strong>.
        <span v-if="status.remaining_tokens !== null && !status.free_model" class="vmlb-muted vmlb-num">{{ tokens(status.remaining_tokens) }} tokens left this month.</span>
      </p>
      <p v-else-if="status.mode === 'byok'" class="vmlb-llm-status">
        Suggestions use your own key. Text is sent to <strong>{{ status.destination }}</strong>.
      </p>
      <p v-else-if="status.key" class="vmlb-llm-status">Your own key can't be used right now. Delete it and add it again with a public https base URL.</p>
      <p v-else-if="status.shared_key_configured === false" class="vmlb-llm-status">This platform has no shared LLM key. Add your own API key to use LLM suggestions.</p>
      <p v-else class="vmlb-llm-status">LLM suggestions are not available for your account. Add your own API key to use them.</p>

      <!-- A stopped job's reason stays when sending must be allowed again (its provider changed). -->
      <div v-if="!ready && job?.status === 'failed' && job.error" class="vmlb-alert-error" role="alert"><Icon name="alert" /> {{ job.error }}</div>
      <div v-if="hasAccess && !ready" class="vmlb-llm-ack">
        <p>
          Before anything is sent, confirm that text from this Project may be sent to {{ status.destination }}.
          You are asked again if this changes.
        </p>
        <button class="vmlb-btn-primary" :disabled="isBusy" @click="acknowledge(datasetId)">Allow sending to {{ status.destination }}</button>
      </div>

      <p v-if="budgetExhausted && status.mode === 'shared' && status.shared_key_available !== false && !error" class="vmlb-llm-warning" role="status">
        <Icon name="alert" /> You've used this month's limit on the shared key. Add your own API key to continue.
      </p>

      <div v-if="ready" class="vmlb-llm-actions">
        <button class="vmlb-btn-primary" :disabled="isBusy || budgetExhausted" @click="suggest(datasetId, batchIds)">
          <Icon name="spark" /> Suggest labels for this batch
        </button>
        <span class="vmlb-muted">
          Each suggestion shows on its text instance. It is not a label until you accept it.
          <template v-if="suggestions.length">{{ suggestions.length }} waiting.</template>
        </span>
      </div>

      <div v-if="ready && agreement" class="vmlb-llm-agreement">
        <div class="vmlb-llm-agreement-head">
          <span class="vmlb-label">Agreement check</span>
          <span class="vmlb-muted vmlb-num">{{ checkedCount(agreement) }}</span>
        </div>
        <div
          class="vmlb-llm-bar"
          role="progressbar"
          aria-label="Agreement check"
          :aria-valuenow="Math.min(agreement.checked, agreement.min_sample)"
          aria-valuemin="0"
          :aria-valuemax="agreement.min_sample"
        >
          <div class="vmlb-llm-bar-fill" :style="{ transform: `scaleX(${Math.min(agreement.checked / agreement.min_sample, 1)})` }" />
        </div>
        <p v-if="agreement.checked && agreement.rate !== null">
          You agreed with the AI on {{ agreement.agreed }} of {{ agreement.checked }} ({{ percent(agreement.rate) }}).
        </p>
        <p v-else class="vmlb-muted">Accept or correct suggestions, or label their text instances yourself, to see whether the AI labels the way you would.</p>
        <p class="vmlb-muted">
          Bulk accept unlocks at {{ count(agreement.min_sample, 'checked text instance') }} with at least {{ percent(agreement.threshold) }} agreement.
          A new prompt or model starts the check again.
        </p>
        <button class="vmlb-btn-secondary" :disabled="isBusy || !agreement.unlocked" @click="onBulkAccept">Accept all waiting suggestions</button>
      </div>

      <details v-if="ready && canLabelMany" class="vmlb-llm-more vmlb-llm-standalone" :open="!!job || !!estimate">
        <summary>Label many text instances at once</summary>
        <p class="vmlb-muted">
          The LLM suggests a label for each text instance while you work. Suggestions wait for you to accept them, as above.
        </p>
        <fieldset class="vmlb-llm-scope" :disabled="jobRunning">
          <label v-if="adapter.listAnnotationTasks">
            <input v-model="scope" type="radio" name="vmlb-llm-scope" value="next" />
            The next <input v-model.number="jobSize" name="count" type="number" min="1" aria-label="Number of text instances" /> text instances in the queue
          </label>
          <label><input v-model="scope" type="radio" name="vmlb-llm-scope" value="all" /> Every pending text instance in the Dataset</label>
        </fieldset>
        <button class="vmlb-btn-secondary" :disabled="isBusy || jobRunning || budgetExhausted" @click="estimateJob(datasetId, jobIds)">
          Estimate the cost
        </button>

        <div v-if="estimate" class="vmlb-llm-estimate">
          <p>
            {{ count(estimate.tasks, 'text instance') }}, about {{ tokens(estimate.estimated_tokens) }} tokens. Text is sent to
            {{ estimate.destination }}.
            <template v-if="estimate.remaining_tokens !== null && !estimate.free_model">{{ tokens(estimate.remaining_tokens) }} tokens left this month.</template>
          </p>
          <p v-if="!estimate.within_budget" class="vmlb-llm-warning" role="status">
            <Icon name="alert" /> This is more than your remaining monthly limit. Label fewer text instances, or add your own API key.
          </p>
          <p v-else-if="overProvider" class="vmlb-llm-warning" role="status"><Icon name="alert" /> {{ overProvider }}</p>
          <button class="vmlb-btn-primary" :disabled="isBusy || !estimate.within_budget || !estimate.tasks" @click="startJob(datasetId)">
            Start labelling {{ count(estimate.tasks, 'text instance') }}
          </button>
        </div>

        <div v-if="job" class="vmlb-llm-job">
          <div class="vmlb-llm-agreement-head">
            <span class="vmlb-label">{{ job.status === 'queued' ? 'Waiting for the worker' : 'Labelling' }}</span>
            <span class="vmlb-muted vmlb-num">{{ job.done }} of {{ count(job.total, 'text instance') }} done</span>
          </div>
          <div
            class="vmlb-llm-bar"
            role="progressbar"
            aria-label="Labelling progress"
            :aria-valuenow="job.done"
            aria-valuemin="0"
            :aria-valuemax="job.total"
          >
            <div class="vmlb-llm-bar-fill" :style="{ transform: `scaleX(${job.total ? job.done / job.total : 0})` }" />
          </div>
          <p v-if="providerWait" class="vmlb-muted vmlb-num">{{ providerWait }}</p>
          <p v-if="jobSummary" role="status">{{ jobSummary }}</p>
          <div v-if="job.error" class="vmlb-alert-error"><Icon name="alert" /> {{ job.error }}</div>
        </div>
      </details>

      <details v-if="ready" class="vmlb-llm-more vmlb-llm-prompt" @toggle="onPromptToggle">
        <summary>Advanced: the prompt</summary>
        <div v-if="promptError" class="vmlb-alert-error"><Icon name="alert" /> {{ promptError }}</div>
        <form v-if="prompt" class="vmlb-llm-prompt-form" @submit.prevent="onSavePrompt">
          <p class="vmlb-muted">
            {{ prompt.version === 0 ? 'Version 0, the default' : `Version ${prompt.version}` }}.
            Each saved edit is checked, then kept as a new version.
          </p>
          <div v-for="label in labels" :key="label" class="vmlb-field">
            <label :for="`vmlb-llm-def-${label}`">Definition of {{ label }}</label>
            <textarea :id="`vmlb-llm-def-${label}`" v-model="definitions[label]" :name="`definition-${label}`" rows="2" maxlength="500" />
          </div>
          <div class="vmlb-field">
            <label for="vmlb-llm-template">Template</label>
            <textarea id="vmlb-llm-template" v-model="template" name="template" rows="8" maxlength="4000" />
          </div>
          <p class="vmlb-muted">
            Keep <code>{labels}</code> and <code>{text}</code> in the template, once each. <code>{examples}</code> adds up to
            five text instances you labelled.
          </p>
          <button class="vmlb-btn-secondary" type="submit" :disabled="isBusy || budgetExhausted">Save as a new version</button>
        </form>
      </details>

      <div v-if="status.key" class="vmlb-llm-own vmlb-muted">
        <span>Your own key: {{ status.key.model }} at {{ status.key.base_url }}</span>
        <button class="vmlb-btn-tertiary" :disabled="isBusy" @click="deleteKey(datasetId)">Delete your key</button>
      </div>
      <details v-else class="vmlb-llm-more vmlb-llm-add-key" :open="!hasAccess || budgetExhausted">
        <summary>Add your own API key</summary>
        <form class="vmlb-llm-key" autocomplete="off" @submit.prevent="onSaveKey">
          <p class="vmlb-muted">Any OpenAI-compatible service works. The key is stored encrypted and never shown again.</p>
          <div class="vmlb-field">
            <label for="vmlb-llm-base-url">Base URL</label>
            <input id="vmlb-llm-base-url" name="base_url" type="url" required placeholder="https://api.example.com/v1" @input="onBaseUrlInput" />
          </div>
          <div class="vmlb-field">
            <label for="vmlb-llm-model">Model</label>
            <input id="vmlb-llm-model" name="model" type="text" required :aria-invalid="modelRefused && errorCode === 'model_unknown' ? 'true' : undefined" @input="modelRefused = false" />
          </div>
          <div class="vmlb-field">
            <label for="vmlb-llm-api-key">API key</label>
            <input id="vmlb-llm-api-key" name="api_key" type="password" required autocomplete="off" @input="keySentTo = null" />
          </div>
          <button class="vmlb-btn-secondary" type="submit" :disabled="isBusy">Save key</button>
        </form>
      </details>
    </template>
  </section>
</template>

<style scoped>
.vmlb-llm { margin-bottom: 1.25rem; padding: 1.25rem 1.5rem; font-size: var(--vmlb-font-size-md); }
.vmlb-llm-embedded { margin: 0; padding: 0; }
.vmlb-llm-title { margin: 0 0 0.35rem; font-size: var(--vmlb-font-size-base); font-weight: 600; }
.vmlb-llm-status { margin: 0.35rem 0; }
.vmlb-llm-ack { margin: 0.75rem 0; padding: 0.75rem 0.85rem; border-radius: var(--vmlb-radius-md); background: var(--vmlb-accent-soft); }
.vmlb-llm-ack p { margin: 0 0 0.5rem; }
.vmlb-llm-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem 0.85rem; margin: 0.75rem 0; }
.vmlb-llm-warning { display: flex; align-items: flex-start; gap: 0.5rem; margin: 0.75rem 0 0; padding: 0.65rem 0.85rem; border-radius: var(--vmlb-radius-md); background: var(--vmlb-warning-soft); color: var(--vmlb-text); }
.vmlb-llm-agreement { margin: 1rem 0; }
.vmlb-llm-agreement p { margin: 0.4rem 0; }
.vmlb-llm-agreement-head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; margin-bottom: 0.35rem; }
.vmlb-llm-bar { width: 100%; height: 0.4rem; overflow: hidden; background: var(--vmlb-surface-sunken); border: 1px solid var(--vmlb-border); border-radius: 999px; }
.vmlb-llm-bar-fill { width: 100%; height: 100%; background: var(--vmlb-accent); transform-origin: left center; transition: transform 0.35s var(--vmlb-ease); }
.vmlb-llm-prompt-form { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem; }
.vmlb-llm-prompt-form textarea { font-family: var(--vmlb-font-mono, monospace); font-size: var(--vmlb-font-size-sm); }
.vmlb-llm-scope { display: flex; flex-direction: column; gap: 0.35rem; margin: 0.5rem 0 0.75rem; padding: 0; border: 0; }
.vmlb-llm-scope input[type='number'] { width: 4.5rem; padding: 0.15rem 0.3rem; font: inherit; }
.vmlb-llm-estimate, .vmlb-llm-job { margin-top: 0.75rem; }
.vmlb-llm-estimate p, .vmlb-llm-job p { margin: 0.4rem 0; }
.vmlb-llm-own { display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; font-size: var(--vmlb-font-size-sm); }
.vmlb-llm-more { margin-top: 0.75rem; }
.vmlb-llm-more summary { cursor: pointer; font-weight: 600; }
.vmlb-llm-key { display: flex; flex-direction: column; gap: 0.5rem; margin-top: 0.5rem; max-width: 28rem; }
</style>
