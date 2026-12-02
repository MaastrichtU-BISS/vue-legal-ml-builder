import { ref } from 'vue'
import type { Assignment } from 'legal-annotation-kit'
import type { AnnotationStats, AnnotationTask, Id, MLAdapter } from '../types'

export function useAnnotation(adapter: MLAdapter) {
  const task = ref<AnnotationTask | null>(null)
  const stats = ref<AnnotationStats | null>(null)
  const isLoading = ref(false)
  const isSubmitting = ref(false)
  const error = ref<string | null>(null)
  /** Labelling held-back items, which the queue only serves when asked. */
  const holdout = ref(false)
  const skippedToReview = ref<AnnotationTask[]>([])

  function fail(err: unknown, fallback: string) {
    error.value = err instanceof Error ? err.message : fallback
  }

  async function fetchNext(projectId: Id, datasetId?: Id) {
    return holdout.value
      ? adapter.getNextAnnotationTask(projectId, datasetId, { holdout: true })
      : adapter.getNextAnnotationTask(projectId, datasetId)
  }

  /** Only the latest load sets the item: a reply arriving late (asked before a
   * rescore) never puts an older item back. */
  let loads = 0
  /** Resolves false when this load failed and no later one has begun. */
  async function loadNext(projectId: Id, datasetId?: Id): Promise<boolean> {
    const asked = ++loads
    isLoading.value = true
    error.value = null
    try {
      let result = await fetchNext(projectId, datasetId)
      if (asked !== loads) return true
      if (!result.task && holdout.value) {
        holdout.value = false
        result = await fetchNext(projectId, datasetId)
        if (asked !== loads) return true
      }
      const next = result.task ?? skippedToReview.value[0] ?? null
      skippedToReview.value = skippedToReview.value.filter((item) => item.id !== next?.id)
      task.value = next
      stats.value = result.stats
      return true
    } catch (err) {
      if (asked !== loads) return true
      fail(err, 'Failed to load annotation task')
      return false
    } finally {
      if (asked === loads) isLoading.value = false
    }
  }

  /** The queue only hands out pending items, so skipped ones are fetched here
   * and worked through once it has run out. */
  async function reviewSkipped(projectId: Id, datasetId?: Id) {
    error.value = null
    try {
      skippedToReview.value = (await adapter.listAnnotationTasks?.(projectId, { status: 'skipped', datasetId })) ?? []
      await loadNext(projectId, datasetId)
    } catch (err) {
      fail(err, 'Failed to load skipped items')
    }
  }

  async function submit(action: () => Promise<unknown>, projectId: Id, datasetId: Id | undefined, fallback: string) {
    if (!task.value || isSubmitting.value) return false
    isSubmitting.value = true
    error.value = null
    try {
      await action()
      // Saved or skipped, the item is done: if the next didn't load, it goes
      // from the screen rather than stand in for the queue's first.
      if (!(await loadNext(projectId, datasetId))) task.value = null
      return true
    } catch (err) {
      // The item stays on screen, so the work is not lost.
      fail(err, fallback)
      return false
    } finally {
      isSubmitting.value = false
    }
  }

  /** Save the kit's Assignment for the item on screen, then load the next. */
  function saveAssignment(assignment: Assignment, projectId: Id, datasetId?: Id) {
    return submit(
      () => adapter.saveAnnotationAssignment(task.value!.id, assignment),
      projectId,
      datasetId,
      'Failed to save annotation',
    )
  }

  function skip(projectId: Id, datasetId?: Id) {
    return submit(() => adapter.skipAnnotation(task.value!.id), projectId, datasetId, 'Failed to skip item')
  }

  /** Accepts an LLM suggestion for the item on screen, or corrects it with `label`. */
  function confirmSuggestion(suggestionId: Id, label: string | undefined, projectId: Id, datasetId?: Id) {
    const confirm = () =>
      label === undefined ? adapter.confirmLlmSuggestion!(suggestionId) : adapter.confirmLlmSuggestion!(suggestionId, label)
    return submit(confirm, projectId, datasetId, 'Failed to save the suggestion')
  }

  function setHoldout(value: boolean, projectId: Id, datasetId?: Id) {
    holdout.value = value
    return loadNext(projectId, datasetId)
  }

  return { task, stats, isLoading, isSubmitting, error, holdout, loadNext, saveAssignment, skip, confirmSuggestion, reviewSkipped, setHoldout }
}
