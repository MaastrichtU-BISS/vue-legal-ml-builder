import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import AnnotationWorkspace from '../src/components/AnnotationWorkspace.vue'
import LabellingGuide from '../src/components/LabellingGuide.vue'
import { AnnotatorView } from 'legal-annotation-kit'
import type { AnnotationStats, AnnotationTask, LlmEstimate, LlmJob, LlmSuggestion, MLAdapter } from '../src/types'
import { queueOrder } from '../src/annotation/llmAssist'
import { createTestAdapter } from './testAdapter'
import { llmAgreement, llmMethods, llmStatus, llmSuggestion, refusal } from './fixtures/llm'

// Steps 5 and 6 of the guide, "Do the rest" and "Ready to train" (BAIGLE #196),
// inside AnnotationWorkspace, driven by what the fake adapter reports.

beforeAll(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
  document.body.innerHTML = ''
})

const item = { id: 't1', dataset_id: 'ds-1', item_index: 0, text: 'Clause one.', status: 'pending' as const, created_at: '', updated_at: '' }
const pendingTask = (i: number): AnnotationTask => ({ ...item, id: `p${i}`, item_index: i, text: `Clause ${i}.` })

/** The check passed for the model and prompt in use. */
const passed = llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 30, agreed: 27, rate: 0.9, unlocked: true })
const estimate = (overrides: Partial<LlmEstimate> = {}): LlmEstimate => ({
  tasks: 28, estimated_tokens: 42000, remaining_tokens: 158000, within_budget: true, destination: 'openrouter.ai', ...overrides,
})
const aiLabel = (i: number) => llmSuggestion({ id: `s${i}`, task_id: `p${i}`, label: i % 2 ? 'Civil' : 'Criminal' })
const ids = (from: number, to: number) => Array.from({ length: to - from }, (_, i) => `p${from + i}`)

/** The server's suggestion list: every status, or only the one asked for. */
const suggestionList = (all: () => LlmSuggestion[]) =>
  vi.fn(async (_datasetId: string, status?: string) => (status ? all().filter((s) => s.status === status) : all()))

interface Setup {
  counts?: Record<string, number>
  stats?: AnnotationStats
  overrides?: Partial<MLAdapter>
  props?: Record<string, unknown>
}

/** Enough shown and the check passed, with 28 items still to label: the guide is on Do the rest. */
async function mounted({
  counts = { Civil: 6, Criminal: 6 },
  stats = { total: 40, annotated: 12, percentage: 30 },
  overrides = {},
  props = {},
}: Setup = {}) {
  const adapter = createTestAdapter({
    getNextAnnotationTask: vi.fn().mockResolvedValue({ task: item, stats }),
    getDataset: vi.fn().mockResolvedValue({ id: 'ds-1', labels: ['Civil', 'Criminal'] }),
    pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
      filter.label !== undefined ? { tasks: [], total: counts[filter.label] ?? 0 } : { tasks: [], total: 0 },
    ),
    listAnnotationTasks: vi.fn().mockResolvedValue(Array.from({ length: 28 }, (_, i) => pendingTask(i))),
    ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
    ...overrides,
  })
  const wrapper = mount(AnnotationWorkspace, {
    props: { adapter, projectId: 'p1', datasetId: 'ds-1', guide: 'shown', ...props },
    attachTo: document.body,
    global: { provide: { 'vmlb:pollInterval': 5 } },
  })
  await flushPromises()
  return { adapter, wrapper }
}

type Wrapper = Awaited<ReturnType<typeof mounted>>['wrapper']

const guide = (wrapper: Wrapper) => wrapper.find('section[aria-labelledby="vmlb-guide-title"]')
const currentStep = (wrapper: Wrapper) => wrapper.find('nav li[aria-current="step"]')
const stepHeading = (wrapper: Wrapper) => guide(wrapper).find('h3')
const liveRegion = (wrapper: Wrapper) => guide(wrapper).find('[aria-live="polite"]')
const alerts = (wrapper: Wrapper) => wrapper.findAll('[role="alert"]').map((a) => a.text())
const button = (wrapper: Wrapper, text: string) => wrapper.findAll('button').find((b) => b.text() === text)

async function click(wrapper: Wrapper, text: string) {
  const found = button(wrapper, text)
  if (!found) throw new Error(`no button "${text}"`)
  await found.trigger('click')
  await flushPromises()
}

/** Lets the job's polling run a few times. */
async function poll() {
  for (let i = 0; i < 4; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
    await flushPromises()
  }
}

describe('step 5, Do the rest: the estimate', () => {
  it('defaults to every item still to label, with only the next N items as an option', async () => {
    const { wrapper } = await mounted()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    const every = wrapper.find('input[type="radio"][value="all"]')
    const next = wrapper.find('input[type="radio"][value="next"]')
    expect((every.element as HTMLInputElement).checked).toBe(true)
    expect(every.element.closest('label')!.textContent).toContain('Every text instance still to label (28)')
    expect((next.element as HTMLInputElement).checked).toBe(false)
    expect(next.element.closest('label')!.textContent).toContain('Only the next N text instances')
    // Not today's panel: the step has its own controls.
    expect(guide(wrapper).find('section[aria-label="LLM suggestions"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows "Working out the cost…" on the button, then reads the estimate in tokens and what is left this month', async () => {
    let answer: (value: LlmEstimate) => void = () => undefined
    const estimateLlmAnnotation = vi.fn(() => new Promise<LlmEstimate>((resolve) => { answer = resolve }))
    const { adapter, wrapper } = await mounted({ overrides: { estimateLlmAnnotation } })

    await click(wrapper, 'Work out the cost')
    const busy = button(wrapper, 'Working out the cost…')
    expect(busy).toBeDefined()
    expect(busy!.attributes('disabled')).toBeDefined()

    answer(estimate())
    await flushPromises()

    // Every item the AI can label, named, so the server counts only those.
    expect(adapter.estimateLlmAnnotation).toHaveBeenCalledWith('ds-1', ids(0, 28))
    expect(guide(wrapper).text()).toContain('About 42,000 tokens. You have 158,000 left this month.')
    expect(guide(wrapper).text()).not.toContain('provider charges')
    expect(button(wrapper, 'Start labelling 28 text instances')).toBeDefined()
    expect(adapter.startLlmAnnotation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('moves focus to Start once the estimate replaces the button pressed', async () => {
    const { wrapper } = await mounted({ overrides: { estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()) } })

    const work = button(wrapper, 'Work out the cost')!
    ;(work.element as HTMLButtonElement).focus()
    await click(wrapper, 'Work out the cost')

    expect(document.activeElement).toBe(button(wrapper, 'Start labelling 28 text instances')!.element)
    wrapper.unmount()
  })

  it('estimates only the next N items in queue order when chosen', async () => {
    const { adapter, wrapper } = await mounted({ overrides: { estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 5 })) } })

    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(5)
    await click(wrapper, 'Work out the cost')

    expect(adapter.listAnnotationTasks).toHaveBeenCalledWith('p1', { status: 'pending', datasetId: 'ds-1' })
    expect(adapter.estimateLlmAnnotation).toHaveBeenCalledWith('ds-1', ['p0', 'p1', 'p2', 'p3', 'p4'])
    expect(button(wrapper, 'Start labelling 5 text instances')).toBeDefined()
    wrapper.unmount()
  })

  it('notes that the provider charges when the student uses their own key', async () => {
    const own = llmStatus({ mode: 'byok', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' } })
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn().mockResolvedValue(own),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ remaining_tokens: null })),
      },
    })

    await click(wrapper, 'Work out the cost')

    expect(guide(wrapper).text()).toContain('About 42,000 tokens.')
    expect(guide(wrapper).text()).not.toContain('left this month')
    expect(guide(wrapper).text()).toContain('This uses your own key, so your AI provider charges you for these tokens.')
    wrapper.unmount()
  })

  it('says nothing of a charge for a free model on the student\'s own key (BAIGLE #225 council)', async () => {
    const own = llmStatus({ mode: 'byok', remaining_tokens: null, free_model: true, key: { base_url: 'https://openrouter.ai/api/v1', model: 'meta-llama/llama-3.3-70b-instruct:free' } })
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn().mockResolvedValue(own),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ remaining_tokens: null, free_model: true, provider_daily_limit: null })),
      },
    })

    await click(wrapper, 'Work out the cost')

    expect(guide(wrapper).text()).toContain('About 42,000 tokens.')
    expect(guide(wrapper).text()).not.toContain('charges you')
    wrapper.unmount()
  })

  it('does not start a job larger than what is left this month', async () => {
    const { wrapper } = await mounted({ overrides: { estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ within_budget: false, remaining_tokens: 1000 })) } })

    await click(wrapper, 'Work out the cost')

    expect(alerts(wrapper)).toContain("That's more than you have left this month. Choose fewer text instances, or add your own key.")
    expect(button(wrapper, 'Start labelling 28 text instances')).toBeUndefined()
    wrapper.unmount()
  })
})

describe("step 5, Do the rest: a free model's daily allowance (BAIGLE #225)", () => {
  it('warns when the batch is bigger than the free model allows in a day, and still lets the student start', async () => {
    const over = estimate({ free_model: true, provider_daily_limit: 50, over_provider_limit: true, tasks: 80, remaining_tokens: null })
    const { adapter, wrapper } = await mounted({
      overrides: {
        estimateLlmAnnotation: vi.fn().mockResolvedValue(over),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: over }),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'running', total: 80, done: 0 }),
      },
    })

    await click(wrapper, 'Work out the cost')

    expect(guide(wrapper).text()).toContain(
      "This free model allows about 50 requests a day on OpenRouter, and this batch has 80 text instances. The job will stop when the allowance runs out; what's done is kept.",
    )
    const start = button(wrapper, 'Start labelling 80 text instances')
    expect(start).toBeDefined()
    expect(start!.attributes('disabled')).toBeUndefined()
    await click(wrapper, 'Start labelling 80 text instances')
    expect(adapter.startLlmAnnotation).toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not warn when the batch fits in the day', async () => {
    const { wrapper } = await mounted({
      overrides: { estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ free_model: true, provider_daily_limit: 50, over_provider_limit: false })) },
    })
    await click(wrapper, 'Work out the cost')
    expect(guide(wrapper).text()).not.toContain('This free model allows')
    wrapper.unmount()
  })

  it("says the job is waiting out the provider's per-minute limit", async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const { wrapper } = await mounted({
      overrides: { getLlmJob: vi.fn().mockResolvedValue({ status: 'running', total: 28, done: 12, created: 12, waiting_seconds: 35 }) },
    })
    expect(guide(wrapper).text()).toContain("Waiting up to 35s for the provider's per-minute limit…")
    wrapper.unmount()
  })

  it("says the provider stopped the job, keeps the count done, and doesn't send the student back to Connect AI", async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const made = Array.from({ length: 20 }, (_, i) => aiLabel(i))
    const error = 'This free model allows 50 requests a day on OpenRouter. That is used up for today.'
    const { wrapper } = await mounted({
      overrides: {
        getLlmJob: vi.fn().mockResolvedValue({ status: 'provider_limited', total: 28, done: 20, created: 20, error, retry_after: 7200, daily: true }),
        listLlmSuggestions: suggestionList(() => made),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 8 })),
      },
    })

    const said = alerts(wrapper).join(' ')
    expect(said).toContain(error)
    expect(said).toContain('Labelling stopped after 20 of 28. Those 20 are kept.')
    expect(currentStep(wrapper).text()).toContain('Do the rest')
    // Not the shared key's monthly allowance.
    expect(said).not.toContain("This month's shared AI allowance is used up.")
    expect(button(wrapper, 'Carry on')).toBeDefined()
    wrapper.unmount()
  })

  it('says nothing is kept when the provider stopped the job before it made anything (BAIGLE #225 council)', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const error = 'This free model allows 50 requests a day on OpenRouter. That is used up for today.'
    const { wrapper } = await mounted({
      overrides: {
        getLlmJob: vi.fn().mockResolvedValue({ status: 'provider_limited', total: 28, done: 0, created: 0, error, retry_after: 7200, daily: true }),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 28 })),
      },
    })

    const said = alerts(wrapper).join(' ')
    expect(said).toContain(error)
    expect(said).toContain('Labelling stopped after 0 of 28.')
    expect(said).not.toContain('kept')
    wrapper.unmount()
  })

  it('says the one label a stopped job made is kept, in the singular (BAIGLE #225 council)', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const { wrapper } = await mounted({
      overrides: {
        getLlmJob: vi.fn().mockResolvedValue({ status: 'provider_limited', total: 28, done: 1, created: 1, error: 'Used up.', daily: true }),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 27 })),
      },
    })

    expect(alerts(wrapper).join(' ')).toContain('Labelling stopped after 1 of 28. That 1 is kept.')
    wrapper.unmount()
  })

  it('offers the AI labels the stopped job kept, to accept or check, beside Carry on (BAIGLE #225 council)', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const made = Array.from({ length: 20 }, (_, i) => aiLabel(i))
    const error = 'This free model allows 50 requests a day on OpenRouter. That is used up for today.'
    const getLlmJob = vi.fn().mockResolvedValue({ status: 'provider_limited', total: 28, done: 20, created: 20, error, daily: true })
    const { wrapper } = await mounted({ overrides: { getLlmJob, listLlmSuggestions: suggestionList(() => made) } })

    expect(button(wrapper, 'Carry on')).toBeDefined()
    await click(wrapper, 'Review the 20 AI labels')

    expect(button(wrapper, 'Accept 20 AI labels')).toBeDefined()
    expect(button(wrapper, 'Check 10 at random first')).toBeDefined()
    expect(button(wrapper, 'Carry on')).toBeUndefined()
    expect(localStorage.getItem('vmlb-guide-job:ds-1')).toBeNull()
    wrapper.unmount()
  })
})

describe('step 5, Do the rest: a free model on the shared key (BAIGLE #225 council)', () => {
  it('is never sent back to Connect AI with no tokens left: the free model is metered, not capped', async () => {
    const free = llmStatus({ remaining_tokens: 0, free_model: true })
    const { adapter, wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn().mockResolvedValue(free),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ free_model: true, remaining_tokens: 0, provider_daily_limit: 50 })),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'running', total: 28, done: 0 }),
      },
    })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain("This month's shared AI allowance is used up.")
    await click(wrapper, 'Work out the cost')
    expect(guide(wrapper).text()).toContain('About 42,000 tokens.')
    expect(guide(wrapper).text()).not.toContain('left this month')
    await click(wrapper, 'Start labelling 28 text instances')
    expect(adapter.startLlmAnnotation).toHaveBeenCalled()
    wrapper.unmount()
  })
})

describe('step 5, Do the rest: the next N items are the next N the queue serves (BAIGLE #242)', () => {
  // Row order p0..p3, but the queue serves the best score first: p1, p3, p2, p0.
  const scored = [0.1, 0.9, 0.5, 0.7].map((score, i) => ({ ...pendingTask(i), score }))
  const served = queueOrder(scored).map((t) => t.id)
  /** An answer the AI already gave from the model and prompt in use, then rejected. */
  const answered = (id: string) => llmSuggestion({ id: `s-${id}`, task_id: id, status: 'rejected' })

  async function nextN(n: number, overrides: Partial<MLAdapter>) {
    const mountedGuide = await mounted({
      stats: { total: 16, annotated: 12, percentage: 75 },
      overrides: {
        listAnnotationTasks: vi.fn().mockResolvedValue(scored),
        estimateLlmAnnotation: vi.fn(async (_datasetId: string, taskIds?: string[]) => estimate({ tasks: taskIds?.length ?? 4 })),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate({ tasks: 1 }) }),
        ...overrides,
      },
    })
    await mountedGuide.wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await mountedGuide.wrapper.find('input[type="number"]').setValue(n)
    await click(mountedGuide.wrapper, 'Work out the cost')
    return mountedGuide
  }

  it('sends the first N items in the order the queue serves them', async () => {
    expect(served).toEqual(['p1', 'p3', 'p2', 'p0'])
    const { adapter, wrapper } = await nextN(2, {})

    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', served.slice(0, 2))
    wrapper.unmount()
  })

  it('leaves out of the estimate and the job the items of those N the AI already answered, never the items after them', async () => {
    const { adapter, wrapper } = await nextN(2, { listLlmSuggestions: suggestionList(() => [answered('p1')]) })

    // N counts the items served, answered or not: up to all 4 still to label.
    expect(wrapper.find('input[type="number"]').attributes('max')).toBe('4')
    // The next 2 served are p1 and p3; p1 already has the AI's answer.
    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', ['p3'])
    await click(wrapper, 'Start labelling 1 text instance')
    // The queue's next 2 go along as the estimate took them, answered one included (BAIGLE #258).
    expect(adapter.startLlmAnnotation).toHaveBeenCalledWith('ds-1', ['p3'], ['p1', 'p3'], 2)
    wrapper.unmount()
  })

  it("shows the server's refusal when the next items changed after Start checked them, and asks for the cost again (BAIGLE #258)", async () => {
    // legal-ml-core's POST /llm/datasets/<id>/annotate: 409 queue_changed.
    const startLlmAnnotation = vi.fn().mockRejectedValue(
      refusal('The text instances still to label changed since the cost was worked out. Work it out again.', 'queue_changed', { status: 409 }),
    )
    const { adapter, wrapper } = await nextN(2, { startLlmAnnotation })
    await click(wrapper, 'Start labelling 2 text instances')

    expect(startLlmAnnotation).toHaveBeenCalledWith('ds-1', ['p1', 'p3'], ['p1', 'p3'], 2)
    expect(alerts(wrapper)).toEqual(['The text instances still to label changed since the cost was worked out. Work it out again.'])
    // The estimate is gone: no Start on it, the cost is worked out again.
    expect(wrapper.findAll('button').some((b) => b.text().startsWith('Start labelling'))).toBe(false)
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    expect(adapter.getLlmJob).not.toHaveBeenCalled()
    expect(localStorage.getItem('vmlb-guide-job:ds-1')).toBeNull()
    wrapper.unmount()
  })

  it('asks for no estimate when the AI already answered on all of the next N, and says so', async () => {
    const { adapter, wrapper } = await nextN(2, { listLlmSuggestions: suggestionList(() => [answered('p1'), answered('p3')]) })

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain("The next 2 text instances already have the AI's answer, so it won't label them again. Choose more text instances.")
    // Still choosing: the items after them can still go to the AI.
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('drops the error about the last choice once the choice changes', async () => {
    const { wrapper } = await nextN(2, { listLlmSuggestions: suggestionList(() => [answered('p1'), answered('p3')]) })
    expect(alerts(wrapper).join(' ')).toContain('Choose more text instances')

    await wrapper.find('input[type="number"]').setValue(3)
    expect(alerts(wrapper).join(' ')).not.toContain('Choose more text instances')
    wrapper.unmount()
  })

  it('sends nothing on Start when the next items changed since the cost was worked out, and asks for it again', async () => {
    const listAnnotationTasks = vi.fn().mockResolvedValue(scored)
    const { adapter, wrapper } = await nextN(2, { listAnnotationTasks })
    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', ['p1', 'p3'])

    // p1 left the queue meanwhile (accepted in Check, labelled or skipped).
    listAnnotationTasks.mockResolvedValue(scored.filter((t) => t.id !== 'p1'))
    await click(wrapper, 'Start labelling 2 text instances')

    expect(adapter.startLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain('The text instances still to label changed since the cost was worked out. Work it out again.')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('says it in the singular for the next 1 item', async () => {
    const { adapter, wrapper } = await nextN(1, { listLlmSuggestions: suggestionList(() => [answered('p1')]) })

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain("The next text instance already has the AI's answer, so it won't label it again. Choose more text instances.")
    wrapper.unmount()
  })

  it('asks for no estimate, rather than one for every item, when the items left cannot be read', async () => {
    const { adapter, wrapper } = await mounted({
      overrides: {
        listAnnotationTasks: vi.fn().mockRejectedValue(new Error('Network down')),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
      },
    })
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await click(wrapper, 'Work out the cost')

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain("Couldn't read the text instances still to label. Try again.")
    wrapper.unmount()
  })

  it('asks for no estimate on the last list read when reading it again fails', async () => {
    const listAnnotationTasks = vi.fn().mockResolvedValue(scored)
    const { adapter, wrapper } = await mounted({
      stats: { total: 16, annotated: 12, percentage: 75 },
      overrides: { listAnnotationTasks, estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()) },
    })
    listAnnotationTasks.mockRejectedValue(new Error('Network down'))
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await click(wrapper, 'Work out the cost')

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain("Couldn't read the text instances still to label. Try again.")
    wrapper.unmount()
  })
})

describe('step 5, Do the rest: the running job', () => {
  it('starts the job on the items estimated and shows its progress in the polite live region', async () => {
    const running: LlmJob = { status: 'running', total: 28, done: 12, created: 12 }
    const { adapter, wrapper } = await mounted({
      overrides: {
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn().mockResolvedValue(running),
      },
    })

    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    await poll()

    // Every item: no queue prefix for the server to check (BAIGLE #258).
    // Every item: no queue prefix and no N.
    expect(adapter.startLlmAnnotation).toHaveBeenCalledWith('ds-1', ids(0, 28), undefined, undefined)
    expect(adapter.getLlmJob).toHaveBeenCalledWith('job-1')
    expect(guide(wrapper).text()).toContain('12 of 28 text instances done')
    expect(guide(wrapper).find('[role="progressbar"]').attributes('aria-valuenow')).toBe('12')
    expect(liveRegion(wrapper).text()).toBe('Labelling: 12 of 28 done.')
    // One live region for the whole guide.
    expect(guide(wrapper).findAll('[aria-live="polite"]')).toHaveLength(1)
    expect(guide(wrapper).text()).toContain('You can leave this page.')
    wrapper.unmount()
  })

  it('picks a job left running up again from the server when the student comes back', async () => {
    const getLlmJob = vi.fn().mockResolvedValue({ status: 'running', total: 28, done: 20, created: 20 })
    const { adapter, wrapper } = await mounted({ overrides: { getLlmJob } })
    expect(guide(wrapper).text()).not.toContain('text instances done')
    wrapper.unmount()

    // The first visit started it; only its id was kept in the browser.
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const again = await mounted({ overrides: { getLlmJob } })

    expect(getLlmJob).toHaveBeenCalledWith('job-1')
    expect(guide(again.wrapper).text()).toContain('20 of 28 text instances done')
    expect(liveRegion(again.wrapper).text()).toBe('Labelling: 20 of 28 done.')
    expect(adapter.startLlmAnnotation).not.toHaveBeenCalled()
    again.wrapper.unmount()
  })

  it('forgets a job the server no longer knows', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-gone')
    const getLlmJob = vi.fn().mockRejectedValue(refusal('Job not found', undefined, { status: 404 }))
    const { wrapper } = await mounted({ overrides: { getLlmJob } })

    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
    // Not asked about again on the next visit.
    getLlmJob.mockClear()
    const again = await mounted({ overrides: { getLlmJob } })
    expect(getLlmJob).not.toHaveBeenCalled()
    again.wrapper.unmount()
  })

  it('keeps following a job when reading it failed on the network, not because the server lost it', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const getLlmJob = vi.fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValue({ status: 'running', total: 28, done: 20, created: 20 })
    const { wrapper } = await mounted({ overrides: { getLlmJob } })
    await poll()

    expect(guide(wrapper).text()).toContain('20 of 28 text instances done')
    wrapper.unmount()
  })

  it('announces the start, then only each quarter passed, while the bar has the exact count', async () => {
    let job: LlmJob = { status: 'running', total: 28, done: 1, created: 1 }
    const { wrapper } = await mounted({
      overrides: {
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn(async () => job),
      },
    })

    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    await poll()
    expect(liveRegion(wrapper).text()).toBe('Labelling: 1 of 28 done.')

    job = { ...job, done: 5, created: 5 }
    await poll()
    expect(guide(wrapper).find('[role="progressbar"]').attributes('aria-valuenow')).toBe('5')
    expect(liveRegion(wrapper).text()).toBe('Labelling: 1 of 28 done.')

    job = { ...job, done: 7, created: 7 }
    await poll()
    expect(liveRegion(wrapper).text()).toBe('Labelling: 7 of 28 done.')

    job = { status: 'completed', total: 28, done: 28, created: 28 }
    await poll()
    expect(liveRegion(wrapper).text()).not.toContain('Labelling:')
    wrapper.unmount()
  })
})

describe('step 5, Do the rest: a failed job', () => {
  it('says how many were kept and carries on with a new estimate for the items still without an AI label', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    // Before it stopped, the job worked through 10 items: 8 AI labels made, 2 answers that weren't a label.
    const made = Array.from({ length: 8 }, (_, i) => aiLabel(i))
    const getLlmJob = vi.fn().mockResolvedValue({ status: 'failed', total: 28, done: 10, created: 8, invalid: 2, error: 'The LLM service returned an error.' })
    const { adapter, wrapper } = await mounted({
      overrides: {
        getLlmJob,
        listLlmSuggestions: suggestionList(() => made),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 20 })),
      },
    })

    expect(alerts(wrapper)).toContain('The LLM service returned an error. Labelling stopped after 10 of 28. Those 8 are kept.')
    // Not a key failure: the guide stays on Do the rest.
    expect(currentStep(wrapper).text()).toContain('Do the rest')

    await click(wrapper, 'Carry on')

    // The 8 waiting are left out. The 2 answers that weren't a label left nothing behind, so those are asked again.
    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', ids(8, 28))
    expect(alerts(wrapper)).not.toContain('The LLM service returned an error. Labelling stopped after 10 of 28. Those 8 are kept.')
    expect(guide(wrapper).text()).toContain('8 AI labels are already waiting. They are kept, and you accept them with the rest.')
    expect(button(wrapper, 'Start labelling 20 text instances')).toBeDefined()
    expect(button(wrapper, 'Accept 8 AI labels')).toBeUndefined()
    wrapper.unmount()

    // The stopped job isn't picked up again on the next visit.
    getLlmJob.mockClear()
    const again = await mounted({ overrides: { getLlmJob, listLlmSuggestions: suggestionList(() => made) } })
    expect(getLlmJob).not.toHaveBeenCalled()
    again.wrapper.unmount()
  })
})

describe('step 5, Do the rest: a job stopped because the AI provider changed (BAIGLE #233)', () => {
  const words = "The AI provider changed since this job started. Confirm that this project's text may be sent to api.openai.com, then start the job again."
  const stopped = { status: 'failed', total: 28, done: 9, created: 9, error: words, code: 'destination_changed', destination: 'api.openai.com' }

  it('says why it stopped when the new provider is already allowed', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const { wrapper } = await mounted({ overrides: { getLlmJob: vi.fn().mockResolvedValue(stopped) } })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper)).toContain(`${words} Labelling stopped after 9 of 28. Those 9 are kept.`)
    wrapper.unmount()
  })

  it('says why it stopped on Connect AI when sending to the new provider must be allowed first', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const changed = llmStatus({ mode: 'byok', destination: 'api.openai.com', acknowledged: false, remaining_tokens: null, key: { base_url: 'https://api.openai.com/v1', model: 'gpt-x' } })
    const { wrapper } = await mounted({
      overrides: { getLlmStatus: vi.fn().mockResolvedValue(changed), getLlmJob: vi.fn().mockResolvedValue(stopped) },
    })

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(button(wrapper, 'Allow sending to api.openai.com')).toBeDefined()
    expect(alerts(wrapper).join(' ')).toContain(words)
    wrapper.unmount()
  })

  it('says why it stopped when the job ends on a new model, instead of clearing it unseen', async () => {
    const old = llmStatus()
    const changed = llmStatus({ destination: 'api.openai.com', model: 'gpt-x' })
    const getLlmStatus = vi.fn().mockResolvedValue(old)
    let job: LlmJob = { status: 'running', total: 28, done: 3, created: 3 }
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus,
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn(async () => job),
      },
    })
    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    await poll()

    getLlmStatus.mockResolvedValue(changed)
    job = stopped as LlmJob
    await poll()

    expect(alerts(wrapper).join(' ')).toContain(words)
    wrapper.unmount()
  })

  // The same model id on the old and the new provider: nothing else clears the job.
  const byok = llmStatus({ mode: 'byok', destination: 'api.openai.com', acknowledged: false, remaining_tokens: null, key: { base_url: 'https://api.openai.com/v1', model: 'mistral-small' } })

  it('asks once: allowing the new provider puts the stopped job aside, so Do the rest asks for nothing again', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const getLlmStatus = vi.fn().mockResolvedValue(byok)
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus,
        getLlmJob: vi.fn().mockResolvedValue(stopped),
        acknowledgeLlmDestination: vi.fn().mockResolvedValue({ destination: 'api.openai.com', created_at: '' }),
      },
    })
    expect(currentStep(wrapper).text()).toContain('Connect AI')

    getLlmStatus.mockResolvedValue({ ...byok, acknowledged: true })
    await click(wrapper, 'Allow sending to api.openai.com')

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(wrapper.text()).not.toContain('Confirm that')
    expect(wrapper.text()).not.toContain('Labelling stopped after 9 of 28')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it("shows the words on the step the guide lands on (Try it), and drops them once the student moves on", async () => {
    const getLlmStatus = vi.fn().mockResolvedValue(llmStatus())
    let job: LlmJob = { status: 'running', total: 28, done: 3, created: 3 }
    let refuse: (err: Error) => void = () => undefined
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus,
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn(async () => job),
        createLlmSuggestions: vi.fn(() => new Promise<never>((_resolve, reject) => { refuse = reject })),
      },
    })
    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    await poll()

    // A new model with no check passed yet: the guide lands on Try it.
    getLlmStatus.mockResolvedValue(llmStatus({ destination: 'api.openai.com', model: 'gpt-x' }))
    job = stopped as LlmJob
    await poll()
    expect(currentStep(wrapper).text()).toContain('Try it')
    expect(alerts(wrapper).join(' ')).toContain(words)

    // The key fails while trying: the guide moves on to Connect AI, without the old words.
    refuse(refusal('The AI key was revoked.', 'credential_unusable'))
    await flushPromises()
    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).not.toContain(words)
    wrapper.unmount()
  })

  /** A job running on mistral-small ends stopped while the status names a new model: the job is put aside, its words kept. */
  async function stoppedOnNewModel(next: ReturnType<typeof llmStatus>, overrides: Partial<MLAdapter> = {}, whenStopped = () => {}) {
    const getLlmStatus = vi.fn().mockResolvedValue(llmStatus())
    let job: LlmJob = { status: 'running', total: 28, done: 3, created: 3 }
    const mountedWith = await mounted({
      overrides: {
        getLlmStatus,
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn(async () => job),
        ...overrides,
      },
    })
    await click(mountedWith.wrapper, 'Work out the cost')
    await click(mountedWith.wrapper, 'Start labelling 28 text instances')
    await poll()
    getLlmStatus.mockResolvedValue(next)
    job = stopped as LlmJob
    whenStopped()
    await poll()
    return { ...mountedWith, getLlmStatus }
  }

  it('drops the words once a key for a provider already allowed is saved', async () => {
    // The shared AI moved to a new provider and model, not allowed yet.
    const { wrapper, getLlmStatus } = await stoppedOnNewModel(llmStatus({ destination: 'api.openai.com', model: 'gpt-x', acknowledged: false }))
    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain(words)
    await click(wrapper, 'Use my own key instead')

    getLlmStatus.mockResolvedValue(llmStatus({ mode: 'byok', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' } }))
    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain(words)
    // The stopped job is put aside too: Do the rest asks for no consent again.
    expect(currentStep(wrapper).text()).not.toContain('Confirm that')
    expect(currentStep(wrapper).text()).not.toContain('Labelling stopped')
    wrapper.unmount()
  })

  it('drops the words once the AI labels are accepted', async () => {
    let waiting: LlmSuggestion[] = []
    const getLlmAgreement = vi.fn(async () => (waiting.length ? { ...passed, model: 'gpt-x' } : passed))
    const { wrapper } = await stoppedOnNewModel(llmStatus({ destination: 'api.openai.com', model: 'gpt-x' }), {
      getLlmAgreement,
      listLlmSuggestions: suggestionList(() => waiting),
      bulkAcceptLlmSuggestions: vi.fn().mockResolvedValue({ accepted: 12 }),
    }, () => { waiting = Array.from({ length: 12 }, (_, i) => ({ ...aiLabel(i), model: 'gpt-x' })) })
    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).toContain(words)

    await click(wrapper, 'Accept 12 AI labels')
    expect(alerts(wrapper).join(' ')).not.toContain(words)
    wrapper.unmount()
  })

  it('keeps the stopped job and its words when a key is saved for a provider not allowed yet, until sending is allowed (council round 3)', async () => {
    const { wrapper, getLlmStatus } = await stoppedOnNewModel(llmStatus({ destination: 'api.openai.com', model: 'gpt-x', acknowledged: false }), {
      acknowledgeLlmDestination: vi.fn().mockResolvedValue({ destination: 'api.example.com', created_at: '' }),
    })
    expect(currentStep(wrapper).text()).toContain('Connect AI')
    await click(wrapper, 'Use my own key instead')

    const own = llmStatus({ mode: 'byok', destination: 'api.example.com', acknowledged: false, remaining_tokens: null, key: { base_url: 'https://api.example.com/v1', model: 'mistral-small' } })
    getLlmStatus.mockResolvedValue(own)
    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain(words)

    getLlmStatus.mockResolvedValue({ ...own, acknowledged: true })
    await click(wrapper, 'Allow sending to api.example.com')

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(wrapper.text()).not.toContain('Confirm that')
    expect(wrapper.text()).not.toContain('Labelling stopped')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('shows the words once on the step the guide settles on when the stopped job is picked up before the counts load (council round 3)', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    let answer: (value: { task: typeof item; stats: AnnotationStats }) => void = () => undefined
    const { wrapper } = await mounted({
      overrides: {
        getNextAnnotationTask: vi.fn(() => new Promise((resolve) => { answer = resolve })),
        // A new model with no check passed yet: while the counts load, the guide would be on Try it.
        getLlmStatus: vi.fn().mockResolvedValue(llmStatus({ destination: 'api.openai.com', model: 'gpt-x' })),
        getLlmJob: vi.fn().mockResolvedValue(stopped),
      },
    })
    expect(guide(wrapper).find('.vmlb-guide-skeleton').exists()).toBe(true)

    // Nothing is left to label: the guide settles on Ready to train.
    answer({ task: item, stats: { total: 40, annotated: 40, percentage: 100 } })
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(alerts(wrapper).filter((a) => a.includes(words))).toHaveLength(1)
    wrapper.unmount()
  })

  it('leaves no stale words on Ready to train once the student finishes by hand after a stopped job (council round 3)', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const getNextAnnotationTask = vi.fn().mockResolvedValue({ task: item, stats: { total: 13, annotated: 12, percentage: 92 } })
    let job: LlmJob = { status: 'running', total: 1, done: 0, created: 0 }
    const { wrapper } = await mounted({
      overrides: {
        getNextAnnotationTask,
        listAnnotationTasks: vi.fn().mockResolvedValue([pendingTask(0)]),
        getLlmJob: vi.fn(async () => job),
      },
    })
    expect(currentStep(wrapper).text()).toContain('Do the rest')

    // It stops on Do the rest, which says why itself.
    job = { ...stopped, total: 1, done: 0, created: 0 } as LlmJob
    await poll()
    expect(alerts(wrapper).filter((a) => a.includes(words))).toHaveLength(1)

    // The student labels the last item by hand.
    getNextAnnotationTask.mockResolvedValue({ task: null, stats: { total: 13, annotated: 13, percentage: 100 } })
    const onSave = wrapper.findComponent(AnnotatorView).props('onSave') as (a: unknown) => Promise<void>
    await onSave({ document_annotations: [{ label: 'Civil' }], span_annotations: [] })
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(wrapper.text()).not.toContain(words)
    wrapper.unmount()
  })
})

describe('step 5, Do the rest: when the AI has finished', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => aiLabel(i))

  it("arriving from Try it with its suggestion for the item on screen, still chooses the items and sees the cost first", async () => {
    const leftover = llmSuggestion({ id: 'left', task_id: item.id, label: 'Civil' })
    const { wrapper } = await mounted({
      overrides: {
        listLlmSuggestions: vi.fn().mockResolvedValue([leftover]),
        listAnnotationTasks: vi.fn().mockResolvedValue([item, ...Array.from({ length: 27 }, (_, i) => pendingTask(i + 1))]),
      },
    })

    expect(guide(wrapper).text()).toContain('1 AI label is already waiting. It is kept, and you accept it with the rest.')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    expect(button(wrapper, 'Accept 1 AI label')).toBeUndefined()
    wrapper.unmount()
  })

  it('when the item on screen is the only one left, offers its AI label to accept instead of another estimate', async () => {
    const leftover = llmSuggestion({ id: 'left', task_id: item.id, label: 'Civil' })
    const { wrapper } = await mounted({
      counts: { Civil: 1, Criminal: 12 },
      stats: { total: 14, annotated: 13, percentage: 93 },
      overrides: { listLlmSuggestions: vi.fn().mockResolvedValue([leftover]), listAnnotationTasks: vi.fn().mockResolvedValue([item]) },
    })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(button(wrapper, 'Accept 1 AI label')).toBeDefined()
    expect(button(wrapper, 'Work out the cost')).toBeUndefined()
    wrapper.unmount()
  })

  it('says plainly what is left for the student when the AI already answered on every item left', async () => {
    // Rejected in "Check 10 at random": the server won't ask the AI about these again.
    // Civil is still one short of the two Ready to train needs, and only one item is left.
    const rejected = [llmSuggestion({ id: 'r0', task_id: 'p0', status: 'rejected' })]
    const { adapter, wrapper } = await mounted({
      counts: { Civil: 1, Criminal: 11 },
      stats: { total: 13, annotated: 12, percentage: 92 },
      overrides: { listLlmSuggestions: suggestionList(() => rejected), listAnnotationTasks: vi.fn().mockResolvedValue([pendingTask(0)]) },
    })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(guide(wrapper).text()).toContain('1 text instance is left for you to label.')
    expect(guide(wrapper).text()).toContain('Label it yourself in the text instance below.')
    expect(button(wrapper, 'Work out the cost')).toBeUndefined()
    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('accepts the AI labels only on the explicit button', async () => {
    const bulkAcceptLlmSuggestions = vi.fn().mockResolvedValue({ accepted: 12, agreement: passed })
    const { adapter, wrapper } = await mounted({
      overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve), bulkAcceptLlmSuggestions },
    })

    expect(guide(wrapper).text()).toContain('The AI labelled 12 text instances.')
    expect(adapter.bulkAcceptLlmSuggestions).not.toHaveBeenCalled()
    expect(adapter.confirmLlmSuggestion).not.toHaveBeenCalled()

    await click(wrapper, 'Accept 12 AI labels')

    expect(bulkAcceptLlmSuggestions).toHaveBeenCalledWith('ds-1')
    expect(liveRegion(wrapper).text()).toBe('12 AI labels accepted.')
    wrapper.unmount()
  })

  it('announces how many the server accepted', async () => {
    const bulkAcceptLlmSuggestions = vi.fn().mockResolvedValue({ accepted: 11, agreement: passed })
    const { wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve), bulkAcceptLlmSuggestions } })

    await click(wrapper, 'Accept 12 AI labels')

    expect(liveRegion(wrapper).text()).toBe('11 AI labels accepted.')
    wrapper.unmount()
  })

  it('lets the AI label more first, estimating only the items without its label', async () => {
    const { adapter, wrapper } = await mounted({
      overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve), estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 16 })) },
    })

    await click(wrapper, 'Let the AI label more first')
    expect(wrapper.find('input[type="radio"][value="all"]').element.closest('label')!.textContent).toContain('Every text instance still to label (16)')
    await click(wrapper, 'Work out the cost')

    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', ids(12, 28))
    expect(button(wrapper, 'Start labelling 16 text instances')).toBeDefined()
    expect(button(wrapper, 'Accept 12 AI labels')).toBeUndefined()

    // The next 15 are the next 15 the queue serves: the AI labels only the 3
    // of them it hasn't labelled, not 15 items further on (BAIGLE #242).
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(15)
    await click(wrapper, 'Work out the cost')
    expect(adapter.estimateLlmAnnotation).toHaveBeenLastCalledWith('ds-1', ids(12, 15))
    wrapper.unmount()
  })

  it("tells the workspace only of the item's AI label from the prompt version and model in use", async () => {
    const current = llmSuggestion({ id: 'now', task_id: 'p1', label: 'Civil' })
    const older = llmSuggestion({ id: 'old', task_id: item.id, prompt_version: -1 })
    const otherModel = llmSuggestion({ id: 'other', task_id: item.id, model: 'gpt-x' })
    const { wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue([current, older, otherModel]) } })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    const emitted = wrapper.findComponent(LabellingGuide).emitted('suggestions') as unknown[][]
    expect((emitted.at(-1)![0] as LlmSuggestion[]).map((s) => s.id)).toEqual(['now'])
    wrapper.unmount()
  })

  it('counts only the AI labels from the model and prompt the passed check is for', async () => {
    const older = llmSuggestion({ id: 'old', task_id: 'p99', prompt_version: -1 })
    const otherModel = llmSuggestion({ id: 'other', task_id: 'p98', model: 'gpt-x' })
    // Its item was labelled outside the guide: the server accepts only labels for items still to label.
    const labelledElsewhere = llmSuggestion({ id: 'gone', task_id: 'done-1' })
    const { wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue([...twelve, older, otherModel, labelledElsewhere]) } })

    expect(button(wrapper, 'Accept 12 AI labels')).toBeDefined()
    wrapper.unmount()
  })

  it('says which reason when accepting is refused, and accepts nothing', async () => {
    const bulkAcceptLlmSuggestions = vi.fn().mockRejectedValue(refusal('Bulk accept needs 30 checked items at 80% agreement.', 'agreement_not_met'))
    const { wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve), bulkAcceptLlmSuggestions } })

    await click(wrapper, 'Accept 12 AI labels')

    expect(alerts(wrapper)).toContain('Bulk accept needs 30 checked items at 80% agreement.')
    wrapper.unmount()
  })

  it('offers Ready to train once every label has two confirmed, while the AI could still label more', async () => {
    const { wrapper } = await mounted({ props: { createModelHref: '/models/create?project=p1' } })

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    await click(wrapper, 'Go to Ready to train')

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(guide(wrapper).text()).toContain('28 text instances are still unlabelled. You can train now, or label them later.')
    expect(guide(wrapper).find('a[href="/models/create?project=p1"]').text()).toBe('Create model')
    wrapper.unmount()
  })

  it('does not offer Ready to train while a label has fewer than two confirmed', async () => {
    const { wrapper } = await mounted({ counts: { Civil: 1, Criminal: 11 } })

    expect(button(wrapper, 'Go to Ready to train')).toBeUndefined()
    wrapper.unmount()
  })

  it("reads what waits again when the AI's label on the item below is rejected, so it isn't counted or offered", async () => {
    const onScreen = llmSuggestion({ id: 'onscreen', task_id: item.id, label: 'Civil' })
    let waiting = [...twelve, onScreen]
    const listLlmSuggestions = suggestionList(() => waiting)
    const rejectLlmSuggestion = vi.fn(async (id: string) => {
      waiting = waiting.filter((s) => s.id !== id)
      return {}
    })
    const { wrapper } = await mounted({
      overrides: {
        listLlmSuggestions,
        rejectLlmSuggestion: rejectLlmSuggestion as MLAdapter['rejectLlmSuggestion'],
        listAnnotationTasks: vi.fn().mockResolvedValue([item, ...Array.from({ length: 28 }, (_, i) => pendingTask(i))]),
      },
    })
    expect(button(wrapper, 'Accept 13 AI labels')).toBeDefined()

    wrapper.findComponent(AnnotatorView).vm.$emit('proposal-rejected', { proposal: { id: 'onscreen' } })
    await flushPromises()

    expect(rejectLlmSuggestion).toHaveBeenCalledWith('onscreen')
    expect(button(wrapper, 'Accept 12 AI labels')).toBeDefined()
    expect(button(wrapper, 'Accept 13 AI labels')).toBeUndefined()
    wrapper.unmount()
  })

  it('starts the review screen afresh when Check 10 at random is pressed again while it is open', async () => {
    const { adapter, wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve) } })
    const opened = () => vi.mocked(adapter.getAnnotationAssignment).mock.calls.map(([id]) => id).at(-1)
    const checks = () => wrapper.findComponent(LabellingGuide).emitted('check') as LlmSuggestion[][][]

    await click(wrapper, 'Check 10 at random first')
    const review = () => wrapper.find('section[aria-label="Check the AI\'s labels"]')
    await review().findAll('button').find((b) => b.text() === 'Accept')!.trigger('click')
    await flushPromises()

    await click(wrapper, 'Check 10 at random first')
    const latest = checks().at(-1)![0]
    expect(opened()).toBe(latest[0].task_id)
    expect(review().find('h2').text()).toBe("Check 10 of the AI's labels")
    expect(document.activeElement).toBe(review().find('h2').element)
    wrapper.unmount()
  })

  it('opens the review screen on 10 of the AI labels picked at random, where each must be accepted', async () => {
    const { adapter, wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue(twelve) } })

    await click(wrapper, 'Check 10 at random first')

    const review = wrapper.find('section[aria-label="Check the AI\'s labels"]')
    expect(review.exists()).toBe(true)
    expect(review.find('h2').text()).toBe("Check 10 of the AI's labels")
    expect(document.activeElement).toBe(review.find('h2').element)
    expect(review.text()).toContain("The AI's label, not accepted yet")
    // The first item opened is one of the twelve.
    const opened = vi.mocked(adapter.getAnnotationAssignment).mock.calls.map(([id]) => id)
    expect(twelve.map((s) => s.task_id)).toContain(opened[opened.length - 1])
    expect(adapter.confirmLlmSuggestion).not.toHaveBeenCalled()
    // The notice's live region is there before anything is put in it, so what it says is announced.
    const status = review.find('[role="status"]')
    expect(status.exists()).toBe(true)
    expect(status.text()).toBe('')

    const accept = review.findAll('button').find((b) => b.text() === 'Accept')
    await accept!.trigger('click')
    await flushPromises()
    expect(review.find('[role="status"]').element).toBe(status.element)
    expect(status.text()).not.toBe('')

    expect(adapter.confirmLlmSuggestion).toHaveBeenCalledTimes(1)
    const [confirmedId] = vi.mocked(adapter.confirmLlmSuggestion!).mock.calls[0]
    expect(twelve.map((s) => s.id)).toContain(confirmedId)
    expect(adapter.bulkAcceptLlmSuggestions).not.toHaveBeenCalled()

    await click(wrapper, 'Back to the guide')
    expect(wrapper.find('section[aria-label="Check the AI\'s labels"]').exists()).toBe(false)
    expect(document.activeElement).toBe(stepHeading(wrapper).element)
    wrapper.unmount()
  })
})

describe('out of tokens or a failed key: back to Connect AI', () => {
  it('returns to Connect AI with the reason when the shared allowance runs out mid-job, keeping what was made', async () => {
    const { wrapper } = await mounted({
      overrides: {
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate() }),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'budget_exhausted', total: 28, done: 9, created: 9 }),
      },
    })

    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    await poll()

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain("This month's shared AI allowance is used up. The suggestions already made are kept.")
    expect(guide(wrapper).find('input[type="password"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('returns to Connect AI when starting is refused for the allowance', async () => {
    const { wrapper } = await mounted({
      overrides: {
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockRejectedValue(refusal("You've reached the monthly limit. Add your own API key to continue.", 'budget_exhausted')),
      },
    })

    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain("This month's shared AI allowance is used up.")
    wrapper.unmount()
  })

  it('returns to Connect AI with the reason when the provider refuses the key during the job', async () => {
    const own = llmStatus({ mode: 'byok', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' } })
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const { adapter, wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn().mockResolvedValue(own),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service rejected the API key.' }),
      },
    })

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain('The AI key stopped working: The LLM service rejected the API key. The labels the AI already made are kept.')
    expect(guide(wrapper).find('input[type="password"]').exists()).toBe(true)
    // Nothing the AI made was thrown away.
    expect(adapter.rejectLlmSuggestion).not.toHaveBeenCalled()

    // A key saved again brings the guide back to where it was, with the stopped job to carry on.
    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()
    expect(adapter.saveLlmKey).toHaveBeenCalled()
    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper)).toContain('The LLM service rejected the API key. Labelling stopped after 9 of 28. Those 9 are kept.')
    wrapper.unmount()
  })

  it('does not send the student back to Connect AI on the next visit once a new key is saved', async () => {
    const own = llmStatus({ mode: 'byok', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' } })
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const overrides = {
      getLlmStatus: vi.fn().mockResolvedValue(own),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service rejected the API key.' }),
    }
    const first = await mounted({ overrides })
    expect(currentStep(first.wrapper).text()).toContain('Connect AI')
    await first.wrapper.find('input[type="password"]').setValue('sk-new')
    await first.wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()
    expect(currentStep(first.wrapper).text()).toContain('Do the rest')
    first.wrapper.unmount()

    const again = await mounted({ overrides })

    expect(currentStep(again.wrapper).text()).toContain('Do the rest')
    expect(guide(again.wrapper).find('input[type="password"]').exists()).toBe(false)
    expect(button(again.wrapper, 'Work out the cost')).toBeDefined()
    again.wrapper.unmount()
  })

  it('returns to Connect AI from Try it when the provider refuses the key', async () => {
    const { wrapper } = await mounted({
      overrides: {
        getLlmAgreement: vi.fn().mockResolvedValue(llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 3, agreed: 3, rate: 1 })),
        createLlmSuggestions: vi.fn().mockRejectedValue(refusal('The LLM service rejected the API key.', 'llm_failed')),
      },
    })

    expect(currentStep(wrapper).text()).toContain('Connect AI')
    expect(alerts(wrapper).join(' ')).toContain('The AI key stopped working: The LLM service rejected the API key.')
    wrapper.unmount()
  })

  it('asks the AI again about the item on screen once a new key is saved after the provider refused the old one', async () => {
    const createLlmSuggestions = vi.fn()
      .mockRejectedValueOnce(refusal('The LLM service rejected the API key.', 'llm_failed'))
      .mockResolvedValue({ suggestions: [llmSuggestion({ id: 'fresh', task_id: item.id })], skipped: 0, invalid: 0 })
    const { wrapper } = await mounted({
      overrides: {
        getLlmAgreement: vi.fn().mockResolvedValue(llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 3, agreed: 3, rate: 1 })),
        createLlmSuggestions,
      },
    })
    expect(currentStep(wrapper).text()).toContain('Connect AI')

    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Try it')
    expect(createLlmSuggestions).toHaveBeenCalledTimes(2)
    expect(guide(wrapper).text()).not.toContain("The AI didn't answer")
    wrapper.unmount()
  })

  it('forgets a stored job only when the server says the job is not found, not another not-found refusal', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const getLlmJob = vi.fn().mockRejectedValue(new Error('Dataset not found'))
    const { wrapper } = await mounted({ overrides: { getLlmJob } })

    expect(getLlmJob).toHaveBeenCalled()
    expect(localStorage.getItem('vmlb-guide-job:ds-1')).toBe('job-1')
    wrapper.unmount()
    localStorage.removeItem('vmlb-guide-job:ds-1')
  })

  it('works the cost out again for the new key after the allowance ran out at Start, instead of the old estimate', async () => {
    let saved = false
    const own = llmStatus({ mode: 'byok', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' } })
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn(async () => (saved ? own : llmStatus())),
        saveLlmKey: vi.fn(async () => {
          saved = true
          return { base_url: 'https://openrouter.ai/api/v1', model: 'mistral-small' }
        }),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
        startLlmAnnotation: vi.fn().mockRejectedValue(refusal("You've reached the monthly limit. Add your own API key to continue.", 'budget_exhausted')),
      },
    })
    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 28 text instances')
    expect(currentStep(wrapper).text()).toContain('Connect AI')

    await wrapper.find('input[type="password"]').setValue('sk-own')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    expect(button(wrapper, 'Start labelling 28 text instances')).toBeUndefined()
    wrapper.unmount()
  })

  it("starts Do the rest afresh, not on the old model's stopped job, once a key for another model passes its check", async () => {
    let saved = false
    const own = (model: string) => llmStatus({ mode: 'byok', model, remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model } })
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn(async () => (saved ? own('gpt-x') : own('mistral-small'))),
        saveLlmKey: vi.fn(async () => {
          saved = true
          return { base_url: 'https://openrouter.ai/api/v1', model: 'gpt-x' }
        }),
        getLlmAgreement: vi.fn(async () => (saved ? llmAgreement({ ...passed, model: 'gpt-x' }) : passed)),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service rejected the API key.' }),
      },
    })
    expect(currentStep(wrapper).text()).toContain('Connect AI')

    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain('Labelling stopped after 9 of 28')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('stays in Try it when the AI only failed to answer', async () => {
    const { wrapper } = await mounted({
      overrides: {
        getLlmAgreement: vi.fn().mockResolvedValue(llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 3, agreed: 3, rate: 1 })),
        createLlmSuggestions: vi.fn().mockRejectedValue(refusal('The LLM service is rate limiting this key. Try again later.', 'llm_failed')),
      },
    })

    expect(currentStep(wrapper).text()).toContain('Try it')
    wrapper.unmount()
  })
})

describe('step 6, Ready to train', () => {
  const done = { total: 72, annotated: 72, percentage: 100 }

  it('shows the counts per label and opens Create model, with no warning when each label has 50 or more', async () => {
    const { wrapper } = await mounted({ counts: { Civil: 60, Criminal: 52 }, stats: { total: 112, annotated: 112, percentage: 100 }, props: { createModelHref: '/models/create?project=p1' } })

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    const counts = guide(wrapper).find('ul[aria-label="Examples per label"]')
    expect(counts.text()).toContain('Civil 60')
    expect(counts.text()).toContain('Criminal 52')
    expect(guide(wrapper).text()).not.toContain('Only ')
    const create = guide(wrapper).find('a[href="/models/create?project=p1"]')
    expect(create.text()).toBe('Create model')
    expect(create.classes()).toContain('vmlb-btn-primary')
    wrapper.unmount()
  })

  it('names any label under 50 in a warning', async () => {
    const { wrapper } = await mounted({ counts: { Civil: 60, Criminal: 12 }, stats: done, props: { createModelHref: '/models/create?project=p1' } })

    expect(guide(wrapper).text()).toContain('Only 12 “Criminal” examples. Your model may miss this label; 50 or more works better.')
    expect(guide(wrapper).text()).not.toContain('“Civil” examples')
    expect(guide(wrapper).find('a[href="/models/create?project=p1"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('blocks Create model and names the label when a label has no examples', async () => {
    const { wrapper } = await mounted({ counts: { Civil: 72, Criminal: 0 }, stats: done, props: { createModelHref: '/models/create?project=p1' } })

    expect(guide(wrapper).find('a[href="/models/create?project=p1"]').exists()).toBe(false)
    const create = button(wrapper, 'Create model')
    expect(create!.attributes('disabled')).toBeDefined()
    const reason = wrapper.find(`#${create!.attributes('aria-describedby')}`)
    expect(reason.text()).toContain('“Criminal” has none yet, so Create model can\'t start.')
    wrapper.unmount()
  })

  it('comes once every label has two confirmed and the AI has already answered on every item left', async () => {
    const rejected = [llmSuggestion({ id: 'r0', task_id: 'p0', status: 'rejected' }), llmSuggestion({ id: 'r1', task_id: 'p1', status: 'rejected' })]
    const { wrapper } = await mounted({
      stats: { total: 14, annotated: 12, percentage: 86 },
      props: { createModelHref: '/models/create?project=p1' },
      overrides: { listLlmSuggestions: suggestionList(() => rejected), listAnnotationTasks: vi.fn().mockResolvedValue([pendingTask(0), pendingTask(1)]) },
    })

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(guide(wrapper).text()).toContain('2 text instances are still unlabelled. You can train now, or label them later.')
    expect(guide(wrapper).find('a[href="/models/create?project=p1"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('on a return visit, opens on Ready to train without passing through Do the rest or taking focus', async () => {
    const rejected = [llmSuggestion({ id: 'r0', task_id: 'p0', status: 'rejected' }), llmSuggestion({ id: 'r1', task_id: 'p1', status: 'rejected' })]
    const seen: string[] = []
    const observer = new MutationObserver(() => {
      const title = document.querySelector('.vmlb-guide-step-title')?.textContent?.trim()
      if (title && seen[seen.length - 1] !== title) seen.push(title)
    })
    observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    const { wrapper } = await mounted({
      stats: { total: 14, annotated: 12, percentage: 86 },
      overrides: { listLlmSuggestions: suggestionList(() => rejected), listAnnotationTasks: vi.fn().mockResolvedValue([pendingTask(0), pendingTask(1)]) },
    })
    observer.disconnect()

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(seen).not.toContain('Let the AI label the rest')
    expect(document.activeElement?.tagName).not.toBe('H3')
    wrapper.unmount()
  })

  it('does not offer Ready to train while the AI labels wait, so they can still be accepted', async () => {
    const { wrapper } = await mounted({
      counts: { Civil: 6, Criminal: 6 },
      overrides: { listLlmSuggestions: suggestionList(() => Array.from({ length: 28 }, (_, i) => aiLabel(i))) },
    })

    expect(button(wrapper, 'Accept 28 AI labels')).toBeDefined()
    expect(button(wrapper, 'Go to Ready to train')).toBeUndefined()
    wrapper.unmount()
  })

  it('offers Ready to train when an estimate finds nothing left the AI can label', async () => {
    const { wrapper } = await mounted({
      counts: { Civil: 6, Criminal: 6 },
      overrides: { estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 0 })) },
    })

    await click(wrapper, 'Work out the cost')
    expect(guide(wrapper).text()).toContain('left for you to label')
    await click(wrapper, 'Go to Ready to train')
    expect(currentStep(wrapper).text()).toContain('Ready to train')
    wrapper.unmount()
  })

  it('says it, not they, when the AI labelled one item', async () => {
    const { wrapper } = await mounted({
      stats: { total: 13, annotated: 12, percentage: 92 },
      overrides: {
        listLlmSuggestions: suggestionList(() => [aiLabel(0)]),
        listAnnotationTasks: vi.fn().mockResolvedValue([pendingTask(0)]),
      },
    })

    expect(guide(wrapper).text()).toContain("The AI labelled 1 text instance. It isn't a label yet: accept it to make it yours, or check it first.")
    wrapper.unmount()
  })

  it('moves focus to Ready to train once the AI labels are accepted and nothing is left', async () => {
    let accepted = false
    const getNextAnnotationTask = vi.fn(async () =>
      accepted ? { task: null, stats: { total: 40, annotated: 40, percentage: 100 } } : { task: item, stats: { total: 40, annotated: 12, percentage: 30 } },
    )
    const counts: Record<string, number> = { Civil: 6, Criminal: 6 }
    const { wrapper } = await mounted({
      counts,
      overrides: {
        getNextAnnotationTask,
        listLlmSuggestions: suggestionList(() => (accepted ? [] : Array.from({ length: 28 }, (_, i) => aiLabel(i)))),
        listAnnotationTasks: vi.fn(async () => (accepted ? [] : Array.from({ length: 28 }, (_, i) => pendingTask(i)))),
        bulkAcceptLlmSuggestions: vi.fn(async () => {
          accepted = true
          counts.Civil = 20
          counts.Criminal = 20
          return { accepted: 28, agreement: passed }
        }),
      },
    })

    await click(wrapper, 'Accept 28 AI labels')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Ready to train')
    expect(document.activeElement).toBe(stepHeading(wrapper).element)
    expect(guide(wrapper).text()).toContain('Only 20 “Civil” examples.')
    wrapper.unmount()
  })
})

describe('Do the rest follow-ups (BAIGLE #213)', () => {
  const twelve = Array.from({ length: 12 }, (_, i) => aiLabel(i))

  it("still chooses the items and the cost after Skip on the item Try it's suggestion waits for", async () => {
    let passedNow = false
    const fromTry = llmSuggestion({ id: 'try', task_id: item.id, label: 'Civil' })
    let created = false
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks: vi.fn().mockResolvedValue([item, ...Array.from({ length: 27 }, (_, i) => pendingTask(i + 1))]),
      ...llmMethods({
        getLlmAgreement: vi.fn(async () =>
          passedNow ? passed : llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 29, agreed: 26, rate: 0.9 }),
        ),
        createLlmSuggestions: vi.fn(async () => {
          created = true
          return { suggestions: [fromTry], skipped: 0, invalid: 0 }
        }),
        listLlmSuggestions: vi.fn(async () => (created ? [fromTry] : [])),
      }),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: item.id,
      },
      attachTo: document.body,
    })
    await flushPromises()
    expect(currentStep(wrapper as unknown as Wrapper).text()).toContain('Try it')

    // A label saved elsewhere passes the check: the guide moves on with Try it's suggestion still waiting.
    passedNow = true
    await wrapper.setProps({ labelsVersion: 1 })
    await flushPromises()
    expect(currentStep(wrapper as unknown as Wrapper).text()).toContain('Do the rest')
    expect(button(wrapper as unknown as Wrapper, 'Work out the cost')).toBeDefined()

    // Skip: the next item comes on screen.
    await wrapper.setProps({ currentTaskId: 'p1' })
    await flushPromises()
    expect(button(wrapper as unknown as Wrapper, 'Work out the cost')).toBeDefined()
    expect(button(wrapper as unknown as Wrapper, 'Accept 1 AI label')).toBeUndefined()
    wrapper.unmount()
  })

  it('works the cost out again once the item on screen moves on, so Start never sends an old sample (BAIGLE #242)', async () => {
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks: vi.fn().mockResolvedValue(Array.from({ length: 28 }, (_, i) => pendingTask(i))),
      ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
      estimateLlmAnnotation: vi.fn(async (_datasetId: string, taskIds?: string[]) => estimate({ tasks: taskIds?.length ?? 28 })),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: 'p0',
      },
      attachTo: document.body,
    })
    await flushPromises()
    const shown = wrapper as unknown as Wrapper
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await click(shown, 'Work out the cost')
    expect(button(shown, 'Start labelling 2 text instances')).toBeDefined()

    // Skip (or a label saved): the view serves the next item.
    await wrapper.setProps({ currentTaskId: 'p1' })
    await flushPromises()
    expect(button(shown, 'Start labelling 2 text instances')).toBeUndefined()
    expect(button(shown, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('offers no Start while the workspace skips or saves, nor after one whose next item failed to load (BAIGLE #242)', async () => {
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks: vi.fn().mockResolvedValue(Array.from({ length: 28 }, (_, i) => pendingTask(i))),
      ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
      estimateLlmAnnotation: vi.fn(async (_datasetId: string, taskIds?: string[]) => estimate({ tasks: taskIds?.length ?? 28 })),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: 'p0', busy: false,
      },
      attachTo: document.body,
    })
    await flushPromises()
    const shown = wrapper as unknown as Wrapper
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await click(shown, 'Work out the cost')
    expect(button(shown, 'Start labelling 2 text instances')).toBeDefined()

    // Skip pressed: until the next item is on screen, Start is gone.
    await wrapper.setProps({ busy: true })
    await flushPromises()
    expect(button(shown, 'Start labelling 2 text instances')).toBeUndefined()
    // Nor does a cost worked out meanwhile bring it back.
    await click(shown, 'Work out the cost')
    expect(button(shown, 'Start labelling 2 text instances')).toBeUndefined()

    // The skip went through but the next item didn't load: the item on screen
    // is unchanged, and the cost is still worked out again.
    await wrapper.setProps({ busy: false })
    await flushPromises()
    expect(button(shown, 'Start labelling 2 text instances')).toBeUndefined()
    expect(button(shown, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('sends nothing on Start when a Skip lands while Start reads the items left (BAIGLE #242)', async () => {
    const tasks = Array.from({ length: 28 }, (_, i) => pendingTask(i))
    const listAnnotationTasks = vi.fn().mockResolvedValue(tasks)
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks,
      ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
      estimateLlmAnnotation: vi.fn(async (_datasetId: string, taskIds?: string[]) => estimate({ tasks: taskIds?.length ?? 28 })),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate({ tasks: 2 }) }),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: 'p0', busy: false,
      },
      attachTo: document.body,
    })
    await flushPromises()
    const shown = wrapper as unknown as Wrapper
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await click(shown, 'Work out the cost')

    // Start's read answers with the list from before the Skip, which lands meanwhile.
    let answer: (value: AnnotationTask[]) => void = () => {}
    listAnnotationTasks.mockImplementation(() => new Promise((resolve) => (answer = resolve)))
    await button(shown, 'Start labelling 2 text instances')!.trigger('click')
    await wrapper.setProps({ busy: true })
    await wrapper.setProps({ currentTaskId: 'p1', busy: false })
    answer(tasks)
    await flushPromises()

    expect(adapter.startLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(shown)).toContain('The text instances still to label changed since the cost was worked out. Work it out again.')
    wrapper.unmount()
  })

  it('sends nothing and has the view load the queue\'s first item when the item on screen is no longer first (BAIGLE #242)', async () => {
    // A rescore put p1 first while the view still shows p0.
    const tasks = Array.from({ length: 28 }, (_, i) => ({ ...pendingTask(i), score: i === 1 ? 0.9 : null }))
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks: vi.fn().mockResolvedValue(tasks),
      ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 1 })),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: 'p0', busy: false,
      },
      attachTo: document.body,
    })
    await flushPromises()
    const shown = wrapper as unknown as Wrapper
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(1)
    await click(shown, 'Work out the cost')

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(wrapper.emitted('requeue')).toHaveLength(1)
    expect(alerts(shown)).toContain('The order of the text instances changed, so the next text instance is shown again. Work out the cost again.')
    wrapper.unmount()
  })

  it('leaves the item on screen to the workspace while it loads one: no requeue, no error (BAIGLE #242)', async () => {
    const adapter = createTestAdapter({
      pageAnnotationTasks: vi.fn(async (_projectId: string, filter: { label?: string }) =>
        filter.label !== undefined ? { tasks: [], total: 6 } : { tasks: [], total: 0 },
      ),
      listAnnotationTasks: vi.fn().mockResolvedValue(Array.from({ length: 28 }, (_, i) => pendingTask(i))),
      ...llmMethods({ getLlmAgreement: vi.fn().mockResolvedValue(passed) }),
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 2 })),
    })
    const wrapper = mount(LabellingGuide, {
      props: {
        adapter, projectId: 'p1', datasetId: 'ds-1', labels: ['Civil', 'Criminal'], inUse: [],
        stats: { total: 40, annotated: 12, percentage: 30 }, statsLoading: false, labelsVersion: 0, currentTaskId: 'p0', busy: false,
      },
      attachTo: document.body,
    })
    await flushPromises()
    const shown = wrapper as unknown as Wrapper
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    // A Skip went through and the next item is loading: nothing on screen yet.
    await wrapper.setProps({ currentTaskId: null, busy: true })
    await click(shown, 'Work out the cost')

    expect(wrapper.emitted('requeue')).toBeUndefined()
    expect(alerts(shown).join(' ')).not.toContain('The order of the text instances changed')
    wrapper.unmount()
  })

  it('moves focus back to the title after the last item of Check 10', async () => {
    const { wrapper } = await mounted({ overrides: { listLlmSuggestions: vi.fn().mockResolvedValue([aiLabel(0), aiLabel(1)]) } })

    await click(wrapper, 'Check all 2 first')
    const review = () => wrapper.find('section[aria-label="Check the AI\'s labels"]')
    for (let i = 0; i < 2; i++) {
      const accept = review().findAll('button').find((b) => b.text() === 'Accept')!
      ;(accept.element as HTMLButtonElement).focus()
      await accept.trigger('click')
      await flushPromises()
    }

    expect(review().text()).toContain('That was the last one.')
    expect(document.activeElement).toBe(review().find('h2').element)
    wrapper.unmount()
  })

  it('without a list of the items left, goes back to the waiting AI labels when an estimate finds nothing more to label', async () => {
    const { wrapper } = await mounted({
      overrides: {
        listAnnotationTasks: undefined,
        listLlmSuggestions: vi.fn().mockResolvedValue(twelve),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 0 })),
      },
    })

    await click(wrapper, 'Let the AI label more first')
    await click(wrapper, 'Work out the cost')

    expect(button(wrapper, 'Accept 12 AI labels')).toBeDefined()
    // Nothing more for the AI to label: no button that would do nothing.
    expect(button(wrapper, 'Let the AI label more first')).toBeUndefined()
    wrapper.unmount()
  })

  it("without a list of the items left, offers Try it's waiting suggestion when an estimate finds nothing more to label", async () => {
    const fromTry = llmSuggestion({ id: 'try', task_id: item.id, label: 'Civil' })
    const { wrapper } = await mounted({
      overrides: {
        listAnnotationTasks: undefined,
        listLlmSuggestions: vi.fn().mockResolvedValue([fromTry]),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 0 })),
      },
    })
    expect(button(wrapper, 'Accept 1 AI label')).toBeUndefined()

    await click(wrapper, 'Work out the cost')

    expect(button(wrapper, 'Accept 1 AI label')).toBeDefined()
    wrapper.unmount()
  })

  it('offers the label a finished job made for the item on screen, not the choice of items again', async () => {
    let finished = false
    const made = llmSuggestion({ id: 'made', task_id: item.id, label: 'Civil' })
    const { wrapper } = await mounted({
      overrides: {
        listAnnotationTasks: vi.fn().mockResolvedValue([item, ...Array.from({ length: 27 }, (_, i) => pendingTask(i + 1))]),
        listLlmSuggestions: vi.fn(async () => (finished ? [made] : [])),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 1 })),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate({ tasks: 1 }) }),
        getLlmJob: vi.fn(async () => {
          finished = true
          return { status: 'completed', total: 1, done: 1, created: 1 }
        }),
      },
    })

    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(1)
    await flushPromises()
    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 1 text instance')
    await poll()

    expect(button(wrapper, 'Accept 1 AI label')).toBeDefined()
    expect(button(wrapper, 'Work out the cost')).toBeUndefined()
    wrapper.unmount()
  })

  it("doesn't count Try it's label as the work of a finished job that made none", async () => {
    const tried = llmSuggestion({ id: 'tried', task_id: item.id, label: 'Civil' })
    const { wrapper } = await mounted({
      overrides: {
        listAnnotationTasks: vi.fn().mockResolvedValue([item, ...Array.from({ length: 27 }, (_, i) => pendingTask(i + 1))]),
        listLlmSuggestions: vi.fn().mockResolvedValue([tried]),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 1 })),
        startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate: estimate({ tasks: 1 }) }),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'completed', total: 1, done: 1, created: 0, invalid: 1 }),
      },
    })

    // The next 2 served are the item from Try it and p1: only p1 goes to the AI.
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(2)
    await flushPromises()
    await click(wrapper, 'Work out the cost')
    await click(wrapper, 'Start labelling 1 text instance')
    await poll()

    expect(button(wrapper, 'Accept 1 AI label')).toBeUndefined()
    wrapper.unmount()
  })

  it('drops the old model\'s job when it finishes in the same read that brings the new model', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    let phase: 'first' | 'other' = 'first'
    let reads = 0
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn(async () =>
          phase === 'first'
            ? llmStatus()
            : llmStatus({ mode: 'byok', model: 'gpt-x', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'gpt-x' } }),
        ),
        getLlmAgreement: vi.fn(async () => (phase === 'other' ? llmAgreement({ ...passed, model: 'gpt-x' }) : passed)),
        getLlmJob: vi.fn(async () => {
          reads += 1
          if (reads === 1) return { status: 'running', total: 28, done: 9, created: 9 }
          phase = 'other'
          return { status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service returned an error.' }
        }),
      },
    })
    await poll()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain('Labelling stopped after 9 of 28')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('keeps the estimate when Try again on the sentences alert reads the prompt again and it fails again', async () => {
    localStorage.setItem('vmlb-guide-descriptions:ds-1', JSON.stringify({ Civil: 'Private disputes.', Criminal: 'Offences.' }))
    const { wrapper } = await mounted({
      overrides: {
        getLlmPrompt: vi.fn().mockRejectedValue(new Error('Server error')),
        estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate()),
      },
    })
    expect(alerts(wrapper).join(' ')).toContain("their sentences aren't saved yet")

    await click(wrapper, 'Work out the cost')
    expect(guide(wrapper).text()).toContain('About 42,000 tokens.')

    await click(wrapper, 'Try again')
    expect(alerts(wrapper).join(' ')).toContain("their sentences aren't saved yet")
    expect(guide(wrapper).text()).toContain('About 42,000 tokens.')
    wrapper.unmount()
  })

  it('drops a stopped job once a key for another model is saved, even after a time with no model', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    let phase: 'first' | 'none' | 'other' = 'first'
    let reads = 0
    const { wrapper } = await mounted({
      overrides: {
        getLlmStatus: vi.fn(async () =>
          phase === 'first'
            ? llmStatus()
            : phase === 'none'
              ? llmStatus({ mode: 'none', model: null, shared_key_allowed: false })
              : llmStatus({ mode: 'byok', model: 'gpt-x', remaining_tokens: null, key: { base_url: 'https://openrouter.ai/api/v1', model: 'gpt-x' } }),
        ),
        saveLlmKey: vi.fn(async () => {
          phase = 'other'
          return { base_url: 'https://openrouter.ai/api/v1', model: 'gpt-x' }
        }),
        getLlmAgreement: vi.fn(async () => (phase === 'other' ? llmAgreement({ ...passed, model: 'gpt-x' }) : passed)),
        // Running while the access goes; stopped once it has gone.
        getLlmJob: vi.fn(async () => {
          reads += 1
          if (reads === 1) return { status: 'running', total: 28, done: 9, created: 9 }
          phase = 'none'
          return { status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service returned an error.' }
        }),
      },
    })
    await poll()
    expect(currentStep(wrapper).text()).toContain('Connect AI')

    await wrapper.find('input[type="password"]').setValue('sk-new')
    await wrapper.find('form.vmlb-guide-key').trigger('submit')
    await flushPromises()

    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain('Labelling stopped after 9 of 28')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })

  it('drops a stopped job once a new prompt version is saved on the same model', async () => {
    localStorage.setItem('vmlb-guide-job:ds-1', 'job-1')
    localStorage.setItem('vmlb-guide-descriptions:ds-1', JSON.stringify({ Civil: 'Private disputes.', Criminal: 'Offences.' }))
    let saved = false
    const { wrapper } = await mounted({
      overrides: {
        updateLlmPrompt: vi.fn(async (_id: string, edit: { template: string; definitions: Record<string, string> }) => {
          saved = true
          return { version: 1, ...edit }
        }),
        getLlmAgreement: vi.fn(async () => (saved ? llmAgreement({ ...passed, prompt_version: 1 }) : passed)),
        getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 28, done: 9, created: 9, error: 'The LLM service returned an error.' }),
      },
    })
    await flushPromises()

    expect(saved).toBe(true)
    expect(currentStep(wrapper).text()).toContain('Do the rest')
    expect(alerts(wrapper).join(' ')).not.toContain('Labelling stopped after 9 of 28')
    expect(button(wrapper, 'Work out the cost')).toBeDefined()
    wrapper.unmount()
  })
})

describe('the item on screen while the guide shows and the Model orders the queue (BAIGLE #242)', () => {
  const round = (number: number, status: string) => ({
    number, status, strategy: 'prediction_entropy', model_id: null, job_id: null, labels_used: null, metrics: null, error: null, created_at: '', completed_at: null,
  })
  const loop = (number: number, status: string) => ({
    active: true, strategy: 'prediction_entropy', seed_source: 'random', batch_size: 20, min_per_class: 5, model_id: null,
    round: round(number, status), label_counts: {}, typed_labels: false,
    retrain: { new_labels: 0, allowed: false, suggested: false, classes_short: {}, needs_second_label: false, labels_total: 12, label_cap: 100, classes_left_out: [], classes_unseen: [], classes_to_train: 2, labels_needed: 0 },
    holdout: { percent: 20, size: 10, labelled: 0, label_counts: {}, needed: 10, verification: null },
  })

  it('says why, then has the workspace load the first item, when the item on screen is no longer first', async () => {
    // A rescore put p1 first while the workspace still shows p0.
    const scoredTasks = Array.from({ length: 28 }, (_, i) => ({ ...pendingTask(i), score: i === 1 ? 0.9 : null }))
    const getNextAnnotationTask = vi.fn()
      .mockResolvedValueOnce({ task: pendingTask(0), stats: { total: 40, annotated: 12, percentage: 30 } })
      .mockResolvedValue({ task: pendingTask(1), stats: { total: 40, annotated: 12, percentage: 30 } })
    const { adapter, wrapper } = await mounted({
      overrides: { getNextAnnotationTask, listAnnotationTasks: vi.fn().mockResolvedValue(scoredTasks), estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate({ tasks: 1 })) },
    })
    await wrapper.find('input[type="radio"][value="next"]').setValue(true)
    await wrapper.find('input[type="number"]').setValue(1)
    await click(wrapper, 'Work out the cost')

    expect(adapter.estimateLlmAnnotation).not.toHaveBeenCalled()
    expect(alerts(wrapper)).toContain('The order of the text instances changed, so the next text instance is shown again. Work out the cost again.')
    expect(getNextAnnotationTask).toHaveBeenCalledTimes(2)
    expect(wrapper.text()).toContain('Row 2 of the Dataset')
    wrapper.unmount()
  })

  it('leaves a skipped item under review on screen when a round lands', async () => {
    let state = loop(1, 'training')
    const skipped = { ...item, status: 'skipped' as const }
    const getNextAnnotationTask = vi.fn().mockResolvedValue({ task: skipped, stats: { total: 40, annotated: 12, percentage: 30 } })
    const { wrapper } = await mounted({
      overrides: {
        getNextAnnotationTask,
        getActiveLearningSettings: vi.fn().mockResolvedValue(null),
        getActiveLearningState: vi.fn(async () => state as never),
      },
    })
    const loads = getNextAnnotationTask.mock.calls.length
    state = loop(2, 'labelling')
    await poll()

    expect(getNextAnnotationTask).toHaveBeenCalledTimes(loads)
    wrapper.unmount()
  })

  it("loads the queue's new first item when a round reorders it, so it is the first of the next N", async () => {
    let state = loop(1, 'training')
    const first = { ...item, id: 't9', item_index: 9, text: 'Clause nine.' }
    const getNextAnnotationTask = vi.fn().mockResolvedValue({ task: item, stats: { total: 40, annotated: 12, percentage: 30 } })
    const { wrapper } = await mounted({
      overrides: {
        getNextAnnotationTask,
        getActiveLearningSettings: vi.fn().mockResolvedValue(null),
        getActiveLearningState: vi.fn(async () => state as never),
      },
    })
    expect(wrapper.text()).toContain('Row 1 of the Dataset')

    // The round finishes and its scores put row 10 first.
    getNextAnnotationTask.mockResolvedValue({ task: first, stats: { total: 40, annotated: 12, percentage: 30 } })
    state = loop(2, 'labelling')
    await poll()

    expect(guide(wrapper).exists()).toBe(true)
    expect(wrapper.text()).toContain('Row 10 of the Dataset')
    wrapper.unmount()
  })
})
