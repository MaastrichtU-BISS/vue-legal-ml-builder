<script setup lang="ts">
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { AnnotatorView } from 'legal-annotation-kit'
import type { Assignment, Proposal } from 'legal-annotation-kit'
import 'legal-annotation-kit/style.css'
import type { AnnotationAssignment, AnnotationTask, Dataset, Id, LlmSuggestion, MLAdapter } from '../types'
import {
  ANNOTATION_STATE,
  annotationControls,
  annotationState,
  count,
  labelledRows,
  nothingToAnnotateReason,
} from '../annotation/annotationState'
import { kitLabelset } from '../annotation/labelColours'
import {
  isSingleLabelTask,
  readGuidePreference,
  readPendingDescriptions,
  writeGuidePreference,
  type GuidePreference,
  type GuideStepKey,
} from '../annotation/guide'
import { useActiveLearning } from '../composables/useActiveLearning'
import { useAnnotation } from '../composables/useAnnotation'
import { taskTypeLabel } from './modelCatalogData'
import ActiveLearningPanel from './ActiveLearningPanel.vue'
import LlmAssistPanel from './LlmAssistPanel.vue'
import LabellingGuide from './LabellingGuide.vue'
import LabellingTips from './LabellingTips.vue'
import LabelReview from './LabelReview.vue'
import Icon from './shared/Icon.vue'

const DEFAULT_ENTITY_TYPES = ['Person', 'Organization', 'Location', 'Date', 'Misc']

const props = withDefaults(defineProps<{
  adapter?: MLAdapter
  projectId: string
  datasetId?: string
  /** Label names. Left out, they come from the Dataset. */
  labels?: string[]
  taskType?: string
  /** How the host names `taskType`. Left out, the package's own wording. */
  taskTypeName?: string
  projectName?: string
  guidelines?: string
  /** Rows of the Dataset, and those without a label, as the host counts them. */
  rowCount?: number
  unlabelledRows?: number
  /** Where the end states link to. Left out, those links are not shown. */
  backHref?: string
  createModelHref?: string
  /** Hide this view and skip every annotation operation (hosts with their own
   * annotation, e.g. Legal Blocks). Defaults to the plugin's `hideAnnotation`. */
  hideAnnotation?: boolean
  /** The "Label with AI help" guide. `auto` shows it unless the student hid it
   * for this Dataset; `hidden` opens the screen without it for this visit (a
   * host's "Label by hand"); `shown` opens it for this visit whatever was stored
   * (a host's "Label with AI help"). Neither `hidden` nor `shown` is stored. */
  guide?: 'auto' | 'hidden' | 'shown'
}>(), { hideAnnotation: undefined, taskType: 'classification', rowCount: 0, unlabelledRows: 0, guide: 'auto' })

const injectedAdapter = inject<MLAdapter | null>('vmlb:adapter', null)
const injectedHide = inject<boolean>('vmlb:hideAnnotation', false)
const adapter = computed(() => props.adapter ?? injectedAdapter)
const hidden = computed(() => props.hideAnnotation ?? injectedHide)
const {
  task, stats, isLoading, isSubmitting, loadFailed, error, holdout,
  loadNext, saveAssignment, skip, confirmSuggestion, reviewSkipped, setHoldout,
} = useAnnotation(adapter.value as MLAdapter)

const datasetLabels = ref<string[]>([])
const usedLabels = ref<string[]>([])
/** Labels typed this session on a Dataset that names none; saved with an item. */
const sessionLabels = ref<string[]>([])
const newLabel = ref('')
const showGuidelines = ref(true)
const notice = ref('')
const labelsVersion = ref(0)
/** LLM suggestions waiting for a person, from LlmAssistPanel. */
const suggestions = ref<LlmSuggestion[]>([])
/** The item on screen as legal-annotation-kit opens it. */
const opened = ref<AnnotationAssignment | null>(null)
/** An answer to a suggestion whose save failed, but may still have reached
 * the server (a lost reply). What waits is read again: a suggestion answered
 * there is dropped, so the item has its label and the next one loads. */
const unsure = ref<{ taskId: Id; suggestionId: Id } | null>(null)

const controls = computed(() => annotationControls(props.taskType))
/** The labels an LLM may choose from: legal-ml-core needs the Dataset to name two. */
const namedLabels = computed(() => (props.labels?.length ? props.labels : datasetLabels.value))
/** A Dataset that names no labels takes labels typed here. */
const typedLabels = computed(() => !!controls.value && !namedLabels.value.length)
const offeredLabels = computed(() => {
  const base = namedLabels.value.length
    ? namedLabels.value
    : opened.value?.labels.length
      ? opened.value.labels
      : controls.value === 'entities'
        ? DEFAULT_ENTITY_TYPES
        : usedLabels.value
  return [...base, ...sessionLabels.value]
})
const labelset = computed(() => kitLabelset(offeredLabels.value))
const annotationLevel = computed(
  () => opened.value?.annotationLevel ?? (controls.value === 'entities' ? 'word' : 'document'),
)
const total = computed(() => stats.value?.total ?? 0)
const annotated = computed(() => stats.value?.annotated ?? 0)
const holdoutRemaining = computed(() => stats.value?.holdout_remaining ?? 0)
const position = computed(() => ({ current: Math.min(annotated.value + 1, Math.max(total.value, 1)), total: Math.max(total.value, 1) }))
const screenState = computed(() =>
  annotationState({
    taskType: props.taskType,
    hasItem: !!task.value,
    total: total.value,
    annotated: annotated.value,
    unlabelledRows: props.unlabelledRows,
    holdoutRemaining: holdoutRemaining.value,
  }),
)
const share = computed(() =>
  labelledRows({ rowCount: props.rowCount, total: total.value, annotated: annotated.value }),
)
const skippedCount = computed(() => total.value - annotated.value - holdoutRemaining.value)
const showLoop = computed(
  () => controls.value === 'single' && !!props.datasetId && !!adapter.value?.getActiveLearningState,
)
const showLlm = computed(
  () => controls.value === 'single' && !!props.datasetId && !!adapter.value?.getLlmStatus && namedLabels.value.length >= 2,
)

// The guided "Label with AI help" mode, for single-label task types only.
const guideAvailable = computed(
  () => controls.value === 'single' && isSingleLabelTask(props.taskType) && !!props.datasetId && !!adapter.value?.getLlmStatus,
)
/** Other task types, where a host offers LLM help, are told it isn't there yet. */
const aiUnavailable = computed(
  () => !isSingleLabelTask(props.taskType) && !!props.datasetId && !!adapter.value?.getLlmStatus,
)
const guidePreference = ref<GuidePreference>(null)
/** The guide's step. In Try it the guide shows the suggestion, so the item doesn't too. */
const guideStepKey = ref<GuideStepKey | null>(null)
const guideOpen = ref(false)
const showGuide = computed(() => guideAvailable.value && guideOpen.value)

// With the guide shown, the loop panel (and its watch on the Model's rounds) is
// hidden, but a round still reorders the queue: follow it here and load the
// queue's first item when it lands, so the item on screen is the first of Do
// the rest's next N items (BAIGLE #242).
const guideLoop = adapter.value?.getActiveLearningState
  ? useActiveLearning(adapter.value, inject<number>('vmlb:pollInterval', 3000), () => {
      // The loop is followed only while the guide shows (see below); never when hidden.
      // Not over a skipped item under review: a reload would drop it unanswered.
      if (!hidden.value && task.value?.status !== 'skipped') void reload()
    })
  : null
const followedLoop = computed(() => (!hidden.value && showGuide.value && showLoop.value && props.datasetId ? props.datasetId : null))
watch(followedLoop, (id) => {
  if (id) void guideLoop?.refresh(id)
  else guideLoop?.stop()
}, { immediate: true })
// A saved label can set a round off: read the loop again, as the panel does.
watch(labelsVersion, () => {
  if (followedLoop.value) void guideLoop?.refreshCounts(followedLoop.value)
})
/** Each label's sentence, shown beside the labels while labelling. */
const labelDescriptions = ref<Record<string, string>>({})
const describedLabels = computed(() =>
  offeredLabels.value.filter((label) => labelDescriptions.value[label]?.trim()).map((label) => ({ label, text: labelDescriptions.value[label] })),
)
/** Labels already on an item, which the guide keeps read-only. */
const labelsInUse = computed(() => [...new Set([...usedLabels.value, ...(typedLabels.value ? opened.value?.labels ?? [] : [])])])

watch(
  () => props.datasetId,
  (id) => {
    guidePreference.value = id ? readGuidePreference(id) : null
    guideOpen.value = props.guide === 'shown' || (guidePreference.value !== 'hidden' && props.guide !== 'hidden')
    labelDescriptions.value = (id && readPendingDescriptions(id)) || {}
  },
  { immediate: true },
)

/** With nothing stored, a Dataset that already has LLM suggestions, or a
 * Model-led loop running, opens on today's panels so their controls stay; one
 * without keeps the guide, remembered from now on. */
function onGuideLoaded({ hasSuggestions, loopRunning }: { hasSuggestions: boolean; loopRunning: boolean }) {
  if (guidePreference.value !== null || props.guide === 'shown' || !props.datasetId) return
  if (hasSuggestions || loopRunning) {
    guideOpen.value = false
    return
  }
  writeGuidePreference(props.datasetId, false)
  guidePreference.value = 'shown'
}

function setGuide(open: boolean) {
  // The other view's list of what waits is not the re-read `unsure` waits for.
  unsure.value = null
  guideOpen.value = open
  if (!props.datasetId) return
  writeGuidePreference(props.datasetId, !open)
  guidePreference.value = open ? 'shown' : 'hidden'
}

function onGuideLabels({ dataset, labels }: { dataset: Dataset; labels: string[] }) {
  datasetLabels.value = dataset?.labels?.length ? dataset.labels : labels
}
const suggestion = computed(() =>
  showLlm.value && task.value ? suggestions.value.find((s) => s.task_id === task.value!.id && s.status === 'pending') ?? null : null,
)

/** The waiting suggestion as a kit proposal: never a label until accepted (BAIGLE ADR 0003). */
const proposals = computed<Proposal[]>(() =>
  suggestion.value && !(showGuide.value && guideStepKey.value === 'try')
    ? [{
        id: suggestion.value.id,
        kind: 'document',
        label: suggestion.value.label,
        rationale: suggestion.value.rationale,
        source: `${suggestion.value.model} · prompt v${suggestion.value.prompt_version}`,
      }]
    : [],
)

// Review of the labels the Dataset already has: file labels included (#148).
const reviewing = ref(false)
/** The guide's "Check 10 at random first": the AI's labels the review goes through. */
const reviewCheck = ref<LlmSuggestion[] | null>(null)
/** A new check starts the review screen afresh, even when one is already open. */
const reviewSession = ref(0)
const guideRef = ref<{ focusHeading: () => void } | null>(null)
const canReview = computed(
  () => !!adapter.value?.pageAnnotationTasks && !!props.datasetId && !!controls.value && annotated.value > 0,
)
async function closeReview() {
  const fromGuide = !!reviewCheck.value
  reviewing.value = false
  reviewCheck.value = null
  await reload()
  // Back where the check was opened: the guide's step, with its Accept.
  if (fromGuide) {
    await nextTick()
    guideRef.value?.focusHeading()
  }
}

function onGuideCheck(list: LlmSuggestion[]) {
  if (!list.length) return
  reviewCheck.value = list
  reviewSession.value += 1
  reviewing.value = true
}

async function reload() {
  await loadNext(props.projectId, props.datasetId)
}

async function loadDatasetLabels() {
  if (!props.datasetId || props.labels?.length) return
  try {
    const dataset = await adapter.value?.getDataset(props.datasetId)
    datasetLabels.value = dataset?.labels ?? []
  } catch {
    // The label names are a convenience: typed labels still work without them.
    datasetLabels.value = []
  }
}

/** Open the item on screen as an Assignment; the kit is shown once it has one. */
async function openItem(item: AnnotationTask | null) {
  opened.value = null
  if (!item) return
  try {
    const result = await adapter.value!.getAnnotationAssignment(item.id)
    if (task.value?.id === item.id) opened.value = result
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to open this text instance'
  }
}

onMounted(() => {
  if (hidden.value) return
  loadDatasetLabels()
  reload()
  window.addEventListener('keydown', onKeydown)
})

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))

watch(task, openItem)
watch(task, (next) => {
  if (next?.id !== unsure.value?.taskId) unsure.value = null
})
// The re-read lists what waits: without the suggestion answered, the server has the label.
watch(suggestions, (list) => {
  const lost = unsure.value
  if (!lost || task.value?.id !== lost.taskId || list.some((s) => s.id === lost.suggestionId)) return
  unsure.value = null
  notice.value = 'Your answer was saved'
  void reload()
})

/** The kit's Save. Throwing keeps the item and the work in the kit, which shows why. */
async function onKitSave(assignment: Assignment) {
  const tags = assignment.document_annotations
  if (controls.value !== 'entities' && !tags.length) throw new Error('Choose a label for this text instance.')
  // A new answer: an earlier one's lost reply no longer decides the item.
  unsure.value = null
  // A label chosen over a waiting suggestion confirms or corrects it, so the agreement counts it.
  const answering = suggestion.value
  const saved = answering
    ? await confirmSuggestion(answering.id, tags[0].label, props.projectId, props.datasetId)
    : await saveAssignment(assignment, props.projectId, props.datasetId)
  if (!saved) {
    if (answering) {
      // The guide reads again what waits (see `unsure`).
      unsure.value = { taskId: answering.task_id, suggestionId: answering.id }
      labelsVersion.value += 1
    }
    const reason = error.value ?? 'Failed to save annotation'
    error.value = null
    throw new Error(reason)
  }
  notice.value = 'Annotation saved'
  labelsVersion.value += 1
}

function addLabel() {
  const label = newLabel.value.trim()
  if (label && !offeredLabels.value.includes(label)) sessionLabels.value = [...sessionLabels.value, label]
  newLabel.value = ''
}

/** Bulk accept labelled items behind the queue's back. */
async function onLlmLabelled() {
  labelsVersion.value += 1
  await reload()
}

/** Accepting confirms the suggestion; choosing another label for it corrects it. */
async function onProposalAnswered(event: { proposal: Proposal; annotation: { label: string } }, corrected: boolean) {
  const label = corrected ? event.annotation.label : undefined
  unsure.value = null
  if (await confirmSuggestion(String(event.proposal.id), label, props.projectId, props.datasetId)) {
    notice.value = corrected ? 'Suggestion corrected' : 'Suggestion accepted'
    labelsVersion.value += 1
  }
}

/** Try it in the guide: Accept confirms the suggestion; picking another label corrects it. */
async function onGuideAnswer({ suggestionId, label }: { suggestionId: string; label?: string }) {
  if (isSubmitting.value) return
  unsure.value = null
  const answered = suggestions.value.find((s) => s.id === suggestionId)
  if (await confirmSuggestion(suggestionId, label, props.projectId, props.datasetId)) {
    notice.value = label === undefined ? 'Suggestion accepted' : 'Suggestion corrected'
  } else if (answered) {
    unsure.value = { taskId: answered.task_id, suggestionId: answered.id }
  }
  // Saved, or failed but perhaps still reached the server (a lost reply):
  // either way the guide reads again what waits.
  labelsVersion.value += 1
}

async function onRejectSuggestion() {
  const rejected = suggestion.value
  if (!rejected || isSubmitting.value) return
  // Rejecting drops the suggestion from the list: that is not the server
  // saying an earlier answer reached it.
  unsure.value = null
  error.value = null
  try {
    await adapter.value!.rejectLlmSuggestion!(rejected.id)
    suggestions.value = suggestions.value.filter((s) => s.id !== rejected.id)
    notice.value = 'Suggestion rejected. Choose a label yourself.'
    // The guide reads again what waits, so Do the rest's count and its check
    // no longer offer the rejected label.
    labelsVersion.value += 1
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Failed to reject the suggestion'
  }
}

async function onSkip() {
  if (!(await skip(props.projectId, props.datasetId))) return
  notice.value = 'Text instance skipped'
  // A skipped item can't be checked in Try it: the guide reads the counts
  // and the check again, so its counter doesn't promise what is gone (BAIGLE #267).
  labelsVersion.value += 1
}

async function onReviewSkipped() {
  await reviewSkipped(props.projectId, props.datasetId)
}

// S skips. Saving is the kit's own button; its label keys are its own too.
function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null
  if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return
  if (event.ctrlKey || event.metaKey || event.altKey) return
  if (!task.value || isSubmitting.value || holdout.value) return
  if (event.key.toLowerCase() === 's') onSkip()
}

async function onLabelHoldout() {
  await setHoldout(true, props.projectId, props.datasetId)
  await nextTick()
}
</script>

<template>
  <div v-if="!hidden" class="vmlb-annotate">
    <header v-if="projectName" class="vmlb-annotate-head">
      <h1>{{ projectName }}</h1>
      <span class="vmlb-badge">{{ taskTypeName ?? taskTypeLabel(taskType) }}</span>
    </header>

    <div v-if="stats && (rowCount || stats.total)" class="vmlb-progress">
      <div class="vmlb-progress-head">
        <span class="vmlb-label">Annotation progress</span>
        <span v-if="rowCount" class="vmlb-muted vmlb-num">{{ share.labelled }} / {{ count(share.rows, 'row') }} · {{ share.percentage }}%</span>
        <span v-else class="vmlb-muted vmlb-num">{{ stats.annotated }} / {{ stats.total }} · {{ stats.percentage }}%</span>
      </div>
      <div class="vmlb-progress-bar">
        <div class="vmlb-progress-fill" :style="{ transform: `scaleX(${(rowCount ? share.percentage : stats.percentage) / 100})` }" />
      </div>
    </div>

    <!-- How much to label and how to label well: open on a first visit. -->
    <LabellingTips v-if="controls" :ai-help="guideAvailable" :entities="controls === 'entities'" />

    <!-- The guide is the one next action while it shows; ordering by the Model
         stays in the hidden-guide (expert) view. -->
    <ActiveLearningPanel
      v-if="showLoop && !showGuide && adapter && datasetId"
      :adapter="adapter"
      :dataset-id="datasetId"
      :can-start="!!task"
      :labels-version="labelsVersion"
      :labelling-holdout="holdout"
      @started="reload"
      @reordered="reload"
      @label-holdout="onLabelHoldout"
      @labels="usedLabels = $event"
    />

    <LabellingGuide
      v-if="showGuide && adapter && datasetId"
      :key="datasetId"
      ref="guideRef"
      :adapter="adapter"
      :project-id="projectId"
      :dataset-id="datasetId"
      :labels="namedLabels"
      :in-use="labelsInUse"
      :stats="stats"
      :stats-loading="isLoading"
      :labels-version="labelsVersion"
      :current-task-id="task?.id ?? null"
      :current-holdout="holdout || !!task?.is_holdout"
      :busy="isSubmitting || isLoading"
      :create-model-href="createModelHref"
      @hide="setGuide(false)"
      @loaded="onGuideLoaded"
      @labels-saved="onGuideLabels"
      @descriptions="labelDescriptions = $event"
      @suggestions="suggestions = $event"
      @labelled="onLlmLabelled"
      @requeue="reload"
      @step="guideStepKey = $event"
      @answer="onGuideAnswer"
      @skip="onSkip"
      @check="onGuideCheck"
    />
    <p v-else-if="guideAvailable" class="vmlb-guide-show">
      <button type="button" class="vmlb-guide-show-link" @click="setGuide(true)">Show guide</button>
    </p>
    <p v-if="aiUnavailable" class="vmlb-muted vmlb-ai-unavailable" role="note">AI help isn't available for this kind of task yet.</p>

    <LlmAssistPanel
      v-if="!showGuide && showLlm && adapter && datasetId"
      :adapter="adapter"
      :project-id="projectId"
      :dataset-id="datasetId"
      :labels="namedLabels"
      :current-task-id="task?.id ?? null"
      :labels-version="labelsVersion"
      @suggestions="suggestions = $event"
      @labelled="onLlmLabelled"
    />

    <div v-if="error" class="vmlb-alert-error">
      <Icon name="alert" /> {{ error }}
    </div>
    <div v-if="canReview && !reviewing" class="vmlb-annotate-modes">
      <button class="vmlb-btn-secondary" @click="reviewing = true">Review labels</button>
      <span class="vmlb-muted">Go through the {{ count(annotated, 'label') }} this Dataset has, and change any.</span>
    </div>
    <LabelReview
      v-if="reviewing && adapter && datasetId"
      :key="reviewSession"
      :adapter="adapter"
      :project-id="projectId"
      :dataset-id="datasetId"
      :labels="offeredLabels"
      :document-label-mode="controls === 'multi' ? 'multi' : 'single'"
      :check="reviewCheck ?? undefined"
      @saved="labelsVersion += 1"
      @close="closeReview"
    />
    <div v-else-if="isLoading && !task" class="vmlb-annotation-skeleton">
      <div class="vmlb-skeleton vmlb-skeleton-line" style="width: 90%" />
      <div class="vmlb-skeleton vmlb-skeleton-line" style="width: 75%" />
      <div class="vmlb-skeleton vmlb-skeleton-tile" />
    </div>

    <template v-else-if="task">
      <div v-if="holdout" class="vmlb-annotate-holdout">
        <span>You are labelling held-back text instances. They check the Model and are never trained on.</span>
        <button class="vmlb-btn-tertiary" @click="setHoldout(false, projectId, datasetId)">Back to the queue</button>
      </div>

      <details class="vmlb-card vmlb-guidelines" :open="showGuidelines" @toggle="showGuidelines = ($event.target as HTMLDetailsElement).open">
        <summary>Guidelines</summary>
        <p v-if="guidelines" class="vmlb-guidelines-text">{{ guidelines }}</p>
        <p v-else class="vmlb-muted">No guidelines provided for this Project.</p>
      </details>

      <p class="vmlb-muted vmlb-row-note">Row {{ task.item_index + 1 }} of the Dataset</p>
      <p v-if="opened?.hint" class="vmlb-hint" role="note">The file lists: {{ opened.hint }}</p>

      <div class="vmlb-kit">
        <AnnotatorView
          v-if="opened"
          :key="task.id"
          :document="opened.document"
          :assignment="opened.assignment"
          :labelset="labelset"
          :annotation-level="annotationLevel"
          :position="position"
          :navigation="false"
          :draft="false"
          :show-relations="false"
          :show-confidence="false"
          :show-metadata="false"
          :document-label-mode="controls === 'multi' ? 'multi' : 'single'"
          :allow-overlap="controls !== 'entities'"
          :on-save="onKitSave"
          :proposals="proposals"
          @proposal-accepted="onProposalAnswered($event, false)"
          @proposal-corrected="onProposalAnswered($event, true)"
          @proposal-rejected="onRejectSuggestion"
        >
          <template #header-actions>
            <button v-if="!holdout" class="vmlb-btn-secondary vmlb-skip" :disabled="isSubmitting" title="Skip this text instance (S key)" @click="onSkip">
              Skip
            </button>
          </template>
          <template v-if="typedLabels || describedLabels.length" #sidebar-top>
            <dl v-if="describedLabels.length" class="vmlb-label-notes" aria-label="What your labels mean">
              <div v-for="note in describedLabels" :key="note.label">
                <dt>{{ note.label }}</dt>
                <dd>{{ note.text }}</dd>
              </div>
            </dl>
            <form v-if="typedLabels" class="vmlb-new-label" @submit.prevent="addLabel">
              <input v-model="newLabel" type="text" placeholder="New label" aria-label="New label" />
              <button type="submit" class="vmlb-btn-tertiary" :disabled="!newLabel.trim()">Add</button>
            </form>
          </template>
        </AnnotatorView>
        <div v-else class="vmlb-skeleton vmlb-skeleton-tile" />
      </div>
      <p class="vmlb-muted vmlb-keys">
        <template v-if="!holdout">Press <kbd>S</kbd> to skip · </template>Choose a label, then Save
        <span v-if="notice" role="status" class="vmlb-notice">{{ notice }}</span>
      </p>
    </template>

    <!-- Before the empty states: their counts are from before the failed load. -->
    <div v-else-if="loadFailed" class="vmlb-empty">
      <p>The next text instance didn't load.</p>
      <button class="vmlb-btn-primary" @click="reload">Try again</button>
      <button v-if="holdout" class="vmlb-btn-tertiary" @click="setHoldout(false, projectId, datasetId)">Back to the queue</button>
    </div>
    <div v-else-if="screenState === ANNOTATION_STATE.FINISHED" class="vmlb-empty">
      <Icon name="check" size="2rem" class="vmlb-empty-icon" />
      <p class="vmlb-empty-title">Every text instance has a label</p>
      <p>{{ annotated }} of {{ count(total, 'text instance') }} {{ annotated === 1 ? 'is' : 'are' }} labelled. Review labels to change any of them.</p>
      <a v-if="backHref" :href="backHref" class="vmlb-btn-primary">Back to Project</a>
    </div>

    <div v-else-if="screenState === ANNOTATION_STATE.SKIPPED_REMAINING" class="vmlb-empty">
      <p class="vmlb-empty-title">{{ count(skippedCount, 'skipped text instance') }} left</p>
      <p>You annotated {{ annotated }} of {{ count(total, 'text instance') }}. Skipped text instances do not count as labelled.</p>
      <button v-if="adapter?.listAnnotationTasks" class="vmlb-btn-primary" @click="onReviewSkipped">Review skipped text instances</button>
      <a v-if="backHref" :href="backHref" class="vmlb-btn-secondary">Back to Project</a>
    </div>

    <div v-else-if="screenState === ANNOTATION_STATE.HOLDOUT_REMAINING" class="vmlb-empty">
      <p class="vmlb-empty-title">{{ count(holdoutRemaining, 'held-back text instance') }} left</p>
      <p>The queue is finished. Held-back text instances check the Model and are labelled only if you choose to.</p>
      <button class="vmlb-btn-primary" @click="onLabelHoldout">Label held-back text instances</button>
      <a v-if="backHref" :href="backHref" class="vmlb-btn-secondary">Back to Project</a>
    </div>

    <div v-else-if="screenState === ANNOTATION_STATE.QUEUE_UNAVAILABLE" class="vmlb-empty">
      <p class="vmlb-empty-title">This Dataset could not be opened for annotation</p>
      <p>{{ count(unlabelledRows, 'row still needs', 'rows still need') }} a label, but none could be added to the annotation queue.</p>
      <a v-if="backHref" :href="backHref" class="vmlb-btn-primary">Back to Project</a>
    </div>

    <div v-else class="vmlb-empty">
      <p class="vmlb-empty-title">Nothing to annotate</p>
      <p>{{ nothingToAnnotateReason(taskType) }}</p>
      <a v-if="taskType === 'summarization' && backHref" :href="backHref" class="vmlb-btn-primary">Back to Project</a>
      <a v-else-if="taskType !== 'summarization' && createModelHref" :href="createModelHref" class="vmlb-btn-primary">Create a Model</a>
    </div>

  </div>
</template>

<style scoped>
/* The kit lays an item out in three columns (labels, text, annotations), so the
   workspace is wider than a reading column. */
.vmlb-annotate { max-width: 72rem; margin: 0 auto; }
.vmlb-annotate-head { display: flex; flex-wrap: wrap; align-items: center; gap: 0.6rem; margin-bottom: 1rem; }
.vmlb-annotate-head h1 { margin: 0; font-family: var(--vmlb-font-display); font-size: var(--vmlb-font-size-2xl); font-weight: 600; }
.vmlb-progress { margin-bottom: 1.25rem; }
.vmlb-progress-head { display: flex; align-items: baseline; justify-content: space-between; gap: 1rem; margin-bottom: 0.4rem; }
.vmlb-progress-bar {
  width: 100%; height: 0.5rem; overflow: hidden;
  background: var(--vmlb-surface-sunken);
  border-radius: 999px;
  border: 1px solid var(--vmlb-border);
}
.vmlb-progress-fill {
  width: 100%; height: 100%;
  background: var(--vmlb-accent);
  transform-origin: left center;
  transition: transform 0.35s var(--vmlb-ease);
}
.vmlb-annotation-skeleton { display: flex; flex-direction: column; gap: 0.75rem; }
.vmlb-guidelines { margin-bottom: 1.25rem; padding: 0.75rem 1rem; font-size: var(--vmlb-font-size-md); }
.vmlb-guidelines summary { cursor: pointer; font-weight: 600; }
.vmlb-guidelines-text { white-space: pre-wrap; line-height: 1.6; }
.vmlb-annotate-holdout { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.5rem; margin-bottom: 1rem; font-size: var(--vmlb-font-size-md); }
.vmlb-row-note { margin: 0 0 0.5rem; font-size: var(--vmlb-font-size-xs); }
.vmlb-annotate-modes { display: flex; flex-wrap: wrap; align-items: center; gap: 0.75rem; margin-bottom: 1rem; font-size: var(--vmlb-font-size-md); }
.vmlb-hint {
  margin: 0 0 0.5rem; padding: 0.4rem 0.6rem; border-left: 3px solid var(--vmlb-accent);
  background: var(--vmlb-accent-soft); font-size: var(--vmlb-font-size-sm);
}

.vmlb-guide-show { margin: 0 0 var(--vmlb-space-sm); }
.vmlb-guide-show-link {
  min-height: 2.75rem; padding: 0 var(--vmlb-space-2xs);
  border: 0; background: none; color: var(--vmlb-accent-strong);
  font: inherit; font-size: var(--vmlb-font-size-sm);
  text-decoration: underline; text-underline-offset: 3px; cursor: pointer;
}
.vmlb-guide-show-link:focus-visible { outline: 2px solid var(--vmlb-accent); outline-offset: 2px; }
.vmlb-ai-unavailable { margin: 0 0 var(--vmlb-space-md); font-size: var(--vmlb-font-size-sm); }
.vmlb-label-notes { margin: 0 0 0.6rem; font-size: var(--vmlb-font-size-xs); }
.vmlb-label-notes div + div { margin-top: var(--vmlb-space-xs); }
.vmlb-label-notes dt { font-weight: 600; }
.vmlb-label-notes dd { margin: 0; color: var(--vmlb-text-muted); }
.vmlb-new-label { display: flex; gap: 0.35rem; margin-bottom: 0.6rem; }
.vmlb-new-label input {
  flex: 1; min-width: 0;
  padding: 0.35rem 0.5rem;
  border: 1px solid var(--vmlb-border-strong);
  border-radius: var(--vmlb-radius-sm);
  background: var(--vmlb-surface); color: var(--vmlb-text);
  font-family: inherit; font-size: var(--vmlb-font-size-sm);
}
.vmlb-new-label input:focus { outline: none; border-color: var(--vmlb-accent); box-shadow: 0 0 0 3px var(--vmlb-accent-soft); }
.vmlb-keys { margin: 0.75rem 0 0; font-size: var(--vmlb-font-size-xs); text-align: center; }
.vmlb-keys kbd { padding: 0.05rem 0.3rem; border: 1px solid var(--vmlb-border-strong); border-radius: 0.2rem; font-family: var(--vmlb-font-mono, monospace); }
.vmlb-notice { margin-left: 0.5rem; color: var(--vmlb-accent-strong); font-weight: 600; }
</style>
