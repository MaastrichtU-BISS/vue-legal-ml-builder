import { mount, flushPromises } from '@vue/test-utils'
import { defineComponent, h } from 'vue'
import { describe, expect, it, vi } from 'vitest'
import { useActiveLearning } from '../src/composables/useActiveLearning'
import { createTestAdapter } from './testAdapter'

const training = {
  active: true, strategy: 'prediction_entropy', seed_source: 'random', batch_size: 20, min_per_class: 5, model_id: null,
  round: { number: 1, status: 'training', strategy: 'prediction_entropy', model_id: null, job_id: null, labels_used: null, metrics: null, error: null, created_at: '', completed_at: null },
}

function host(adapter: ReturnType<typeof createTestAdapter>) {
  let loop!: ReturnType<typeof useActiveLearning>
  const wrapper = mount(defineComponent({ setup() { loop = useActiveLearning(adapter, 5); return () => h('div') } }))
  return { wrapper, loop: () => loop }
}

async function ticks() {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    await flushPromises()
  }
}

describe('useActiveLearning stop (BAIGLE #242)', () => {
  it('starts no polling from a read still on its way when stopped', async () => {
    let answer: (value: unknown) => void = () => {}
    const getActiveLearningState = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    const adapter = createTestAdapter({ getActiveLearningState: getActiveLearningState as never, getActiveLearningSettings: vi.fn().mockResolvedValue(null) })
    const { wrapper, loop } = host(adapter)

    const reading = loop().refresh('ds-1')
    loop().stop()
    answer(training)
    await reading
    await ticks()

    // A running round would be polled every 5 ms: stopped, only the first read went out.
    expect(getActiveLearningState).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it('starts no polling from a read still on its way when unmounted', async () => {
    let answer: (value: unknown) => void = () => {}
    const getActiveLearningState = vi.fn(() => new Promise((resolve) => (answer = resolve)))
    const adapter = createTestAdapter({ getActiveLearningState: getActiveLearningState as never, getActiveLearningSettings: vi.fn().mockResolvedValue(null) })
    const { wrapper, loop } = host(adapter)

    const reading = loop().refresh('ds-1')
    wrapper.unmount()
    answer(training)
    await reading
    await ticks()

    expect(getActiveLearningState).toHaveBeenCalledTimes(1)
  })
})
