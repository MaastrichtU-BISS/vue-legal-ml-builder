<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { READY_WARN_BELOW, SHOW_PER_LABEL, SHOW_TOTAL, readTipsDismissed, writeTipsDismissed } from '../annotation/guide'

const props = withDefaults(
  defineProps<{
    /** The guided AI help is offered here (single-label task types), so its targets apply. */
    aiHelp?: boolean
    /** Named entities: the student marks spans of text rather than choosing one label. */
    entities?: boolean
  }>(),
  { aiHelp: false, entities: false },
)

// How much to label and how to label well: open on a browser's first visit,
// dismissed with "Got it", and opened again from "Labelling tips". The numbers
// are the guide's own, so they match what Show it how and Ready to train ask.

const open = ref(!readTipsDismissed())
const toggle = ref<HTMLButtonElement | null>(null)
const panel = ref<HTMLElement | null>(null)

async function dismiss() {
  writeTipsDismissed()
  open.value = false
  await nextTick()
  toggle.value?.focus()
}

async function onToggle() {
  if (open.value) return dismiss()
  open.value = true
  await nextTick()
  panel.value?.focus()
}
</script>

<template>
  <div class="vmlb-tips-wrap">
    <p class="vmlb-tips-bar">
      <button
        ref="toggle"
        type="button"
        class="vmlb-btn-tertiary vmlb-tips-toggle"
        :aria-expanded="open"
        aria-controls="vmlb-labelling-tips"
        @click="onToggle"
      >
        Labelling tips
      </button>
    </p>
    <section
      v-show="open"
      id="vmlb-labelling-tips"
      ref="panel"
      class="vmlb-tips"
      aria-labelledby="vmlb-labelling-tips-title"
      tabindex="-1"
    >
      <h2 id="vmlb-labelling-tips-title" class="vmlb-tips-title">Labelling tips</h2>

      <h3 class="vmlb-tips-subtitle">How many to label</h3>
      <ul class="vmlb-tips-list">
        <li v-if="props.aiHelp">
          In Label with AI help, label at least {{ SHOW_PER_LABEL }} text instances of each label, and {{ SHOW_TOTAL }}
          in total (fewer if your Dataset has fewer left). The AI learns what you mean from these.
        </li>
        <li>
          To train a first Model, every label needs examples. Aim for about {{ READY_WARN_BELOW }} of each label: with
          fewer, the Model may miss that label.
        </li>
      </ul>

      <h3 class="vmlb-tips-subtitle">How to label well</h3>
      <ul class="vmlb-tips-list">
        <li v-if="props.entities">Read the whole text, and mark every part that fits a label, not only the first.</li>
        <li v-else>Read the whole text before you choose a label.</li>
        <li v-if="props.aiHelp">Follow your label descriptions, and label the same way every time.</li>
        <li v-else>Decide what each label covers, and label the same way every time.</li>
        <li>Not sure? Skip it (<kbd>S</kbd>) and come back later, rather than guess.</li>
        <li>You can change any label later in Review labels.</li>
      </ul>

      <button type="button" class="vmlb-btn-secondary vmlb-tips-dismiss" @click="dismiss">Got it</button>
    </section>
  </div>
</template>

<style scoped>
.vmlb-tips-bar { display: flex; justify-content: flex-end; margin: 0 0 var(--vmlb-space-xs); }
.vmlb-tips-toggle { min-height: 2.75rem; }
/* The guide's callout: a light accent tint, a soft accent border, the large radius. */
.vmlb-tips {
  margin-bottom: var(--vmlb-space-lg);
  padding: var(--vmlb-space-md) var(--vmlb-space-lg);
  border: 1px solid color-mix(in srgb, var(--vmlb-accent) 22%, var(--vmlb-surface));
  border-radius: var(--vmlb-radius-lg);
  background: color-mix(in srgb, var(--vmlb-accent-soft) 60%, var(--vmlb-surface));
  color: var(--vmlb-text);
  font-size: var(--vmlb-font-size-md);
}
.vmlb-tips:focus { outline: none; }
.vmlb-tips:focus-visible, .vmlb-tips :focus-visible, .vmlb-tips-toggle:focus-visible { outline: 2px solid var(--vmlb-accent); outline-offset: 2px; }
.vmlb-tips-title { margin: 0; font-size: var(--vmlb-font-size-lg); font-weight: 600; }
.vmlb-tips-subtitle { margin: var(--vmlb-space-sm) 0 var(--vmlb-space-2xs); font-size: var(--vmlb-font-size-base); font-weight: 600; }
.vmlb-tips-list { margin: 0; padding-left: 1.25rem; list-style-type: disc; }
.vmlb-tips-list li + li { margin-top: var(--vmlb-space-2xs); }
.vmlb-tips kbd { padding: 0 var(--vmlb-space-2xs); border: 1px solid var(--vmlb-border-strong); border-radius: var(--vmlb-radius-sm); font-family: var(--vmlb-font-mono, monospace); }
.vmlb-tips-dismiss { min-height: 2.75rem; margin-top: var(--vmlb-space-md); }
</style>
