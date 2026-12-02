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

describe('useActiveLearning sessions (BAIGLE #242)', () => {
  const seededLoop = (status: string) => ({
    ...training,
    round: { ...training.round, number: 0, status: 'labelling' },
    seed: { status, job_id: 'job-1', total: 60, done: 20, error: null },
  })

  it("lets a late poll for Dataset A stop nothing of Dataset B's loop", async () => {
    let answerA: (value: unknown) => void = () => {}
    let aCalls = 0
    const getActiveLearningState = vi.fn((id: string) => {
      if (id === 'A') {
        aCalls += 1
        return aCalls === 1 ? Promise.resolve(training) : new Promise((resolve) => (answerA = resolve))
      }
      return Promise.resolve(training)
    })
    const adapter = createTestAdapter({ getActiveLearningState: getActiveLearningState as never, getActiveLearningSettings: vi.fn().mockResolvedValue(null) })
    const { wrapper, loop } = host(adapter)

    await loop().refresh('A')
    await ticks() // A's poll now waits on its reply
    await loop().refresh('B') // B trains too: its own poll starts
    answerA(training) // A's late reply lands
    await flushPromises()
    const before = getActiveLearningState.mock.calls.filter(([id]) => id === 'B').length
    await ticks()

    expect(getActiveLearningState.mock.calls.filter(([id]) => id === 'B').length).toBeGreaterThan(before)
    wrapper.unmount()
  })

  it('drops a reply from before a stop for the same Dataset', async () => {
    let answerOld: (value: unknown) => void = () => {}
    let calls = 0
    const idle = { ...training, round: { ...training.round, status: 'labelling' } }
    const getActiveLearningState = vi.fn(() => {
      calls += 1
      return calls === 1 ? new Promise((resolve) => (answerOld = resolve)) : Promise.resolve(idle)
    })
    const adapter = createTestAdapter({ getActiveLearningState: getActiveLearningState as never, getActiveLearningSettings: vi.fn().mockResolvedValue(null) })
    const { wrapper, loop } = host(adapter)

    const old = loop().refresh('ds-1')
    loop().stop()
    await loop().refresh('ds-1')
    answerOld(training) // the earlier, training reply arrives last
    await old
    await ticks()

    expect(loop().state.value).toEqual(idle)
    expect(getActiveLearningState).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('starts no check polling from a verify still on its way when unmounted', async () => {
    let answer: () => void = () => {}
    const getActiveLearningState = vi.fn().mockResolvedValue(training)
    const adapter = createTestAdapter({
      getActiveLearningState,
      getActiveLearningSettings: vi.fn().mockResolvedValue(null),
      verifyActiveLearning: vi.fn(() => new Promise<void>((resolve) => (answer = resolve))) as never,
    })
    const { wrapper, loop } = host(adapter)
    const checking = loop().verify('ds-1')
    wrapper.unmount()
    answer()
    await checking
    await ticks()

    expect(getActiveLearningState).not.toHaveBeenCalled()
  })

  it.each(['completed', 'provider_limited', 'budget_exhausted'])('reorders the queue when an LLM seed ends %s', async (status) => {
    let current: unknown = seededLoop('running')
    const adapter = createTestAdapter({
      getActiveLearningState: vi.fn(async () => current) as never,
      getActiveLearningSettings: vi.fn().mockResolvedValue(null),
    })
    const reordered = vi.fn()
    let loop!: ReturnType<typeof useActiveLearning>
    const wrapper = mount(defineComponent({ setup() { loop = useActiveLearning(adapter, 5, reordered); return () => h('div') } }))
    await loop.refresh('ds-1')
    current = seededLoop(status)
    await ticks()

    expect(reordered).toHaveBeenCalledTimes(1)
    wrapper.unmount()
  })

  it("shows nothing of a late failure for the Dataset left behind", async () => {
    let failA: (err: Error) => void = () => {}
    let answerB: (value: unknown) => void = () => {}
    const getActiveLearningState = vi.fn((id: string) =>
      id === 'A' ? new Promise((_resolve, reject) => (failA = reject)) : new Promise((resolve) => (answerB = resolve)),
    )
    const adapter = createTestAdapter({ getActiveLearningState: getActiveLearningState as never, getActiveLearningSettings: vi.fn().mockResolvedValue(null) })
    const { wrapper, loop } = host(adapter)

    const a = loop().refresh('A')
    const b = loop().refresh('B')
    failA(new Error('A went wrong'))
    await a
    expect(loop().error.value).toBeNull()
    expect(loop().isBusy.value).toBe(true) // B's read is still on its way
    answerB({ active: false })
    await b
    expect(loop().isBusy.value).toBe(false)
    wrapper.unmount()
  })
})

