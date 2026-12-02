import { describe, expect, it, vi } from 'vitest'
import { useAnnotation } from '../src/composables/useAnnotation'
import { createTestAdapter } from './testAdapter'

const task = (id: string, item_index: number) => ({ id, dataset_id: 'ds-1', item_index, text: id, status: 'pending' as const, created_at: '', updated_at: '' })
const stats = { total: 10, annotated: 0, percentage: 0 }

describe('useAnnotation loadNext (BAIGLE #242)', () => {
  it('keeps the latest load: a reply asked for earlier and arriving late never puts an older item back', async () => {
    let answerOld: (value: unknown) => void = () => {}
    let calls = 0
    const adapter = createTestAdapter({
      getNextAnnotationTask: vi.fn(() => {
        calls += 1
        return calls === 1 ? new Promise((resolve) => (answerOld = resolve)) : Promise.resolve({ task: task('new', 9), stats })
      }) as never,
    })
    const annotation = useAnnotation(adapter)

    const old = annotation.loadNext('p1', 'ds-1') // before a rescore
    await annotation.loadNext('p1', 'ds-1') // after it: row 10 is first
    answerOld({ task: task('old', 0), stats })
    await old

    expect(annotation.task.value?.id).toBe('new')
    expect(annotation.isLoading.value).toBe(false)
  })

  it('takes an item it skipped off the screen when the next one fails to load, rather than leave it standing for the queue', async () => {
    let calls = 0
    const adapter = createTestAdapter({
      getNextAnnotationTask: vi.fn(() => {
        calls += 1
        return calls === 1 ? Promise.resolve({ task: task('a', 0), stats }) : Promise.reject(new Error('Network down'))
      }) as never,
      skipAnnotation: vi.fn().mockResolvedValue({}),
    })
    const annotation = useAnnotation(adapter)
    await annotation.loadNext('p1', 'ds-1')
    expect(annotation.task.value?.id).toBe('a')

    expect(await annotation.skip('p1', 'ds-1')).toBe(true)
    expect(annotation.task.value).toBeNull()
    expect(annotation.error.value).toBeTruthy()
  })
})
