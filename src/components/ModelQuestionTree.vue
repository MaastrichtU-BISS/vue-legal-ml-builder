<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { allModelInfo } from './modelCatalogData'
import Icon from './shared/Icon.vue'
import { adviseFor, decisionTreeFor } from '../lens/modelGuide'
import type { GuideOption } from '../lens/modelGuide'
import type { ModelTypeInfo } from '../types'

const props = defineProps<{
  taskType: string
  currentModelType?: string
  autoApply?: boolean
  /** What is known about the Dataset, which fits the advice to it. */
  rowCount?: number
  labelCounts?: Record<string, number> | null
  /** What the backend offers for each Model, and the Models the Dataset can use. */
  catalogue?: Record<string, ModelTypeInfo>
  availableModels?: string[]
}>()
// `select` applies the recommended model and the settings that come with it.
// Emitted automatically once a leaf is reached (when `autoApply`), and again if
// the Dataset's facts change the advice, and by the explicit "Use …" button otherwise.
const emit = defineEmits<{ select: [modelType: string, parameters?: Record<string, unknown>] }>()

const currentNodeId = ref<string>('')
const history = ref<Array<{ question: string; answer: string; nodeId: string }>>([])
// The answer that reached a recommendation.
const answered = ref<GuideOption | null>(null)

const tree = computed(() => decisionTreeFor(props.taskType))
const currentNode = computed(() => (tree.value ? tree.value.nodes[currentNodeId.value] ?? null : null))
const advice = computed(() =>
  answered.value
    ? adviseFor(answered.value, { rowCount: props.rowCount, labelCounts: props.labelCounts }, { catalogue: props.catalogue, available: props.availableModels })
    : null,
)
const recommendation = computed(() => advice.value?.modelType ?? '')
const recommendedInfo = computed(() => (recommendation.value ? allModelInfo[recommendation.value] : null))

function reset() {
  currentNodeId.value = tree.value?.root ?? ''
  history.value = []
  answered.value = null
}

watch(() => props.taskType, reset, { immediate: true })

const apply = () => advice.value && emit('select', advice.value.modelType, advice.value.parameters)

// The overview can arrive after the answer, and change what fits the Dataset.
// Only a change to what is applied re-applies it: a new basis sentence alone must
// not reset settings the user has already edited.
watch(() => (advice.value ? JSON.stringify([advice.value.modelType, advice.value.parameters]) : 'null'), (now, before) => {
  if (props.autoApply && advice.value && before !== 'null' && now !== before) apply()
})

// The answer button goes away once chosen, so focus moves to what replaces it:
// the next question, or the recommendation.
const nextQuestion = ref<HTMLElement | null>(null)
const result = ref<HTMLElement | null>(null)

// Start over goes away once pressed, so focus moves to the first question.
function restart() {
  reset()
  nextTick(() => nextQuestion.value?.focus())
}

function choose(option: GuideOption) {
  if (!currentNode.value) return
  history.value = [...history.value, { question: currentNode.value.question, answer: option.label, nodeId: currentNodeId.value }]
  if (option.recommend) {
    answered.value = option
    if (props.autoApply) apply()
  } else if (option.next) {
    currentNodeId.value = option.next
  }
  nextTick(() => (option.recommend ? result.value : nextQuestion.value)?.focus())
}
</script>

<template>
  <div v-if="tree" class="vmlb-guide-tree" role="group" aria-label="Help me choose a model">
    <div class="vmlb-guide-top">
      <p class="vmlb-guide-heading"><Icon name="spark" class="vmlb-guide-icon" /><span class="vmlb-guide-title">Help me choose a model</span></p>
      <button v-if="history.length || recommendation" type="button" class="vmlb-guide-restart" @click="restart">Start over</button>
    </div>
    <p class="vmlb-guide-subtitle">Answer a question or two and we pick a model for you.</p>

    <ol v-if="history.length" class="vmlb-guide-trail">
      <li v-for="(step, i) in history" :key="`${step.nodeId}-${i}`">
        <span class="vmlb-guide-q">{{ step.question }}</span>
        <span class="vmlb-guide-a">{{ step.answer }}</span>
      </li>
    </ol>

    <div v-if="recommendedInfo" ref="result" class="vmlb-guide-result" tabindex="-1">
      <p class="vmlb-guide-rec-label">Recommended model</p>
      <p class="vmlb-guide-rec-name">{{ recommendedInfo.label }}</p>
      <p v-if="advice?.why" class="vmlb-guide-rec-desc">{{ advice.why }}</p>
      <p v-if="advice?.basis" class="vmlb-guide-rec-basis">{{ advice.basis }}</p>
      <p v-if="currentModelType === recommendation" class="vmlb-guide-rec-current">
        <Icon name="check" class="vmlb-guide-rec-check" />
        {{ autoApply ? 'Applied — adjust below if needed' : 'Currently selected' }}
      </p>
      <button
        v-else
        type="button"
        class="vmlb-btn-primary vmlb-guide-use"
        @click="apply"
      >
        Use {{ recommendedInfo.label }}
      </button>
    </div>

    <div v-else-if="currentNode" class="vmlb-guide-question">
      <p ref="nextQuestion" class="vmlb-guide-current-q" tabindex="-1">{{ currentNode.question }}</p>
      <p v-if="currentNode.help" class="vmlb-guide-help">{{ currentNode.help }}</p>
      <div class="vmlb-guide-options">
        <button
          v-for="option in currentNode.options"
          :key="option.label"
          type="button"
          class="vmlb-guide-option"
          @click="choose(option)"
        >
          <span class="vmlb-guide-option-text">
            <span class="vmlb-guide-option-label">{{ option.label }}</span>
            <span v-if="option.note" class="vmlb-guide-option-note">{{ option.note }}</span>
          </span>
          <span class="vmlb-guide-option-arrow" aria-hidden="true">→</span>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.vmlb-guide-tree {
  border: 1px dashed var(--vmlb-border-strong);
  border-radius: var(--vmlb-radius-md);
  background: var(--vmlb-surface-sunken);
  padding: 1rem;
  margin-bottom: 1rem;
}
.vmlb-guide-top { display: flex; align-items: baseline; justify-content: space-between; gap: 0.75rem; }
.vmlb-guide-heading { margin: 0; display: flex; align-items: center; gap: 0.375rem; color: var(--vmlb-accent-strong); }
.vmlb-guide-icon { flex-shrink: 0; }
.vmlb-guide-subtitle { margin: 0.125rem 0 0; font-size: var(--vmlb-font-size-xs); color: var(--vmlb-text-muted); }
.vmlb-guide-title { font-family: var(--vmlb-font-display); font-weight: 600; font-size: var(--vmlb-font-size-base); color: var(--vmlb-accent-strong); }
.vmlb-guide-restart { background: none; border: none; color: var(--vmlb-text-muted); font-size: var(--vmlb-font-size-xs); cursor: pointer; text-decoration: underline; text-underline-offset: 2px; padding: 0; }
.vmlb-guide-trail { list-style: none; padding: 0; margin: 0.75rem 0 0; display: flex; flex-direction: column; gap: 0.25rem; }
.vmlb-guide-trail li { display: flex; gap: 0.5rem; font-size: var(--vmlb-font-size-xs); }
.vmlb-guide-q { color: var(--vmlb-text-muted); }
.vmlb-guide-a { color: var(--vmlb-accent-strong); font-weight: 600; }
.vmlb-guide-q::after { content: '→'; color: var(--vmlb-border-strong); margin-left: 0.35rem; }
.vmlb-guide-question { margin-top: 0.75rem; }
.vmlb-guide-current-q { font-size: var(--vmlb-font-size-base); font-weight: 600; color: var(--vmlb-text); }
.vmlb-guide-help { font-size: var(--vmlb-font-size-xs); color: var(--vmlb-text-muted); margin-top: 0.125rem; }
.vmlb-guide-options { display: grid; grid-template-columns: 1fr 1fr; gap: 0.5rem; margin-top: 0.625rem; }
.vmlb-guide-option {
  display: flex; align-items: center; justify-content: space-between; gap: 0.5rem; text-align: left;
  border: 1px solid var(--vmlb-border); border-radius: var(--vmlb-radius-md);
  background: transparent; padding: 0.5rem 0.625rem; cursor: pointer;
  transition: border-color var(--vmlb-duration) var(--vmlb-ease),
    background-color var(--vmlb-duration) var(--vmlb-ease);
}
.vmlb-guide-option:hover { border-color: var(--vmlb-accent); background: var(--vmlb-surface); }
.vmlb-guide-option:focus-visible { outline: 2px solid var(--vmlb-accent); outline-offset: 2px; }
.vmlb-guide-option-text { display: flex; flex-direction: column; gap: 0.125rem; }
.vmlb-guide-option-arrow { flex-shrink: 0; color: var(--vmlb-accent-strong); transition: transform var(--vmlb-duration) var(--vmlb-ease); }
.vmlb-guide-option:hover .vmlb-guide-option-arrow { transform: translateX(2px); }
.vmlb-guide-option-label { font-size: var(--vmlb-font-size-sm); font-weight: 500; color: var(--vmlb-text); }
.vmlb-guide-option-note { font-size: var(--vmlb-font-size-2xs); color: var(--vmlb-text-muted); }
.vmlb-guide-result:focus, .vmlb-guide-current-q:focus { outline: none; }
.vmlb-guide-result:focus-visible, .vmlb-guide-current-q:focus-visible { outline: 2px solid var(--vmlb-accent); outline-offset: 2px; }
.vmlb-guide-result { margin-top: 0.75rem; border-top: 1px solid var(--vmlb-border); padding-top: 0.75rem; }
.vmlb-guide-rec-label { margin: 0; font-size: var(--vmlb-font-size-2xs); font-weight: 600; text-transform: var(--vmlb-label-case); letter-spacing: var(--vmlb-label-tracking); color: var(--vmlb-text-muted); }
.vmlb-guide-rec-name { font-family: var(--vmlb-font-display); font-size: var(--vmlb-font-size-lg); font-weight: 600; color: var(--vmlb-text); margin-top: 0.125rem; }
.vmlb-guide-rec-desc { font-size: var(--vmlb-font-size-sm); color: var(--vmlb-text-muted); margin-top: 0.125rem; }
.vmlb-guide-rec-basis { font-size: var(--vmlb-font-size-xs); color: var(--vmlb-text-muted); margin-top: 0.25rem; }
.vmlb-guide-rec-current { display: flex; align-items: center; gap: 0.25rem; margin-top: 0.5rem; font-size: var(--vmlb-font-size-xs); font-weight: 600; color: var(--vmlb-text); }
.vmlb-guide-rec-check { color: var(--vmlb-success); }
.vmlb-guide-use { margin-top: 0.5rem; }
</style>
