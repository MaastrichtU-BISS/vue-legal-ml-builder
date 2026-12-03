import { mount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'
import AnnotationWorkspace from '../src/components/AnnotationWorkspace.vue'
import type { MLAdapter } from '../src/types'
import { createTestAdapter } from './testAdapter'
import { DEFAULT_TEMPLATE, llmAgreement, llmMethods, llmStatus, llmSuggestion, refusal } from './fixtures/llm'

function item(id: string, text: string, extra = {}) {
  return { id, dataset_id: 'ds-1', item_index: 0, text, status: 'pending' as const, created_at: '', updated_at: '', ...extra }
}

async function mounted(overrides: Partial<MLAdapter> = {}, props = {}, withLlm = true) {
  const adapter = createTestAdapter({
    getNextAnnotationTask: vi.fn().mockResolvedValue({ task: item('t1', 'Clause one.'), stats: { total: 4, annotated: 1, percentage: 25 } }),
    getDataset: vi.fn().mockResolvedValue({ labels: ['Civil', 'Criminal'] }),
    saveAnnotation: vi.fn().mockResolvedValue({}),
    skipAnnotation: vi.fn().mockResolvedValue({}),
    ...(withLlm ? llmMethods() : {}),
    ...overrides,
  })
  const wrapper = mount(AnnotationWorkspace, {
    // Today's panel, as it shows with the guide hidden (LabellingGuide.spec covers the guide).
    props: { adapter, projectId: 'p1', datasetId: 'ds-1', guide: 'hidden' as const, ...props },
    attachTo: document.body,
  })
  await flushPromises()
  return { adapter, wrapper }
}

type Wrapper = Awaited<ReturnType<typeof mounted>>['wrapper']

function button(wrapper: Wrapper, text: string) {
  return wrapper.findAll('button').find((b) => b.text() === text)
}

async function click(wrapper: Wrapper, text: string) {
  const found = button(wrapper, text)
  if (!found) throw new Error(`no button "${text}"`)
  await found.trigger('click')
  await flushPromises()
}

function panel(wrapper: Wrapper) {
  return wrapper.find('[aria-label="LLM suggestions"]')
}

describe('LLM assistance: where it appears', () => {
  it('does not appear when the adapter has no LLM methods', async () => {
    const { wrapper } = await mounted({}, {}, false)

    expect(panel(wrapper).exists()).toBe(false)
    expect(wrapper.text()).toContain('Clause one.')
    wrapper.unmount()
  })

  it('does not appear for multi-label or entity tasks', async () => {
    for (const taskType of ['multi-label', 'ner']) {
      const { adapter, wrapper } = await mounted({}, { taskType })

      expect(panel(wrapper).exists()).toBe(false)
      expect(adapter.getLlmStatus).not.toHaveBeenCalled()
      wrapper.unmount()
    }
  })

  it('does not appear while the Dataset names fewer than two labels', async () => {
    const { adapter, wrapper } = await mounted({ getDataset: vi.fn().mockResolvedValue({ labels: [] }) })

    expect(panel(wrapper).exists()).toBe(false)
    expect(adapter.getLlmStatus).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('asks for the status of this Dataset', async () => {
    const { adapter, wrapper } = await mounted()

    expect(panel(wrapper).exists()).toBe(true)
    expect(adapter.getLlmStatus).toHaveBeenCalledWith('ds-1')
    wrapper.unmount()
  })
})

describe('LLM assistance: status and own key', () => {
  it('names the shared key, the destination and the tokens left', async () => {
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(llmStatus({ remaining_tokens: 1200 })) })

    const text = panel(wrapper).text()
    expect(text).toContain('the shared key')
    expect(text).toContain('openrouter.ai')
    expect(text).toContain('1,200 tokens left this month')
    wrapper.unmount()
  })

  it('names the own key by its model and URL, never the key', async () => {
    const status = llmStatus({ mode: 'byok', destination: 'api.example.com', model: 'gpt-x', remaining_tokens: null, key: { base_url: 'https://api.example.com/v1', model: 'gpt-x' } })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(status) })

    const text = panel(wrapper).text()
    expect(text).toContain('your own key')
    expect(text).toContain('gpt-x')
    expect(text).toContain('https://api.example.com/v1')
    expect(text).not.toContain('tokens left')
    expect(button(wrapper, 'Delete your key')).toBeDefined()
    wrapper.unmount()
  })

  it('offers an own key when the account has no access (older servers do not say whether a shared key exists)', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, shared_key_allowed: false, remaining_tokens: null, acknowledged: false })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(status) })

    expect(panel(wrapper).text()).toContain('LLM suggestions are not available for your account. Add your own API key to use them.')
    expect(wrapper.find('input[type="password"]').exists()).toBe(true)
    expect(button(wrapper, 'Suggest labels for this batch')).toBeUndefined()
    wrapper.unmount()
  })

  it('says when the platform has no shared key, not that the account cannot use it', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, shared_key_allowed: false, shared_key_configured: false, remaining_tokens: null, acknowledged: false })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(status) })

    expect(panel(wrapper).text()).toContain('This platform has no shared LLM key. Add your own API key to use LLM suggestions.')
    expect(panel(wrapper).text()).not.toContain('for your account')
    expect(wrapper.find('input[type="password"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('blames the account when the platform has a shared key it may not use', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, shared_key_allowed: false, shared_key_configured: true, remaining_tokens: null, acknowledged: false })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(status) })

    expect(panel(wrapper).text()).toContain('LLM suggestions are not available for your account. Add your own API key to use them.')
    expect(panel(wrapper).text()).not.toContain('no shared LLM key')
    wrapper.unmount()
  })

  it('says when the saved own key cannot be used', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, remaining_tokens: null, acknowledged: false, key: { base_url: 'https://api.example.com/v1', model: 'gpt-x' } })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(status) })

    expect(panel(wrapper).text()).toContain("Your own key can't be used right now. Delete it and add it again with a public https base URL.")
    expect(button(wrapper, 'Delete your key')).toBeDefined()
    wrapper.unmount()
  })

  it('saves an own key and clears it from the form', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, remaining_tokens: null, acknowledged: false })
    const getLlmStatus = vi.fn().mockResolvedValue(status)
    const { adapter, wrapper } = await mounted({ getLlmStatus })

    await wrapper.find('input[name="base_url"]').setValue('https://api.example.com/v1')
    await wrapper.find('input[name="model"]').setValue('gpt-x')
    await wrapper.find('input[name="api_key"]').setValue('sk-secret')
    await wrapper.find('form.vmlb-llm-key').trigger('submit')
    await flushPromises()

    expect(adapter.saveLlmKey).toHaveBeenCalledWith({ base_url: 'https://api.example.com/v1', model: 'gpt-x', api_key: 'sk-secret' })
    expect((wrapper.find('input[name="api_key"]').element as HTMLInputElement).value).toBe('')
    expect(wrapper.html()).not.toContain('sk-secret')
    expect(getLlmStatus).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('keeps the key in the form when saving it fails for another reason, and says why (BAIGLE #263)', async () => {
    const status = llmStatus({ mode: 'none', destination: null, model: null, remaining_tokens: null, acknowledged: false })
    const { wrapper } = await mounted({
      getLlmStatus: vi.fn().mockResolvedValue(status),
      saveLlmKey: vi.fn().mockRejectedValue(new Error('The base URL must point to a public host.')),
    })

    await wrapper.find('input[name="base_url"]').setValue('https://localhost/v1')
    await wrapper.find('input[name="model"]').setValue('gpt-x')
    await wrapper.find('input[name="api_key"]').setValue('sk-secret')
    await wrapper.find('form.vmlb-llm-key').trigger('submit')
    await flushPromises()

    expect(panel(wrapper).text()).toContain('The base URL must point to a public host.')
    expect((wrapper.find('input[name="api_key"]').element as HTMLInputElement).value).toBe('sk-secret')
    wrapper.unmount()
  })

  async function saveRefused(message: string, code: string) {
    const status = llmStatus({ mode: 'none', destination: null, model: null, remaining_tokens: null, acknowledged: false })
    const { wrapper } = await mounted({
      getLlmStatus: vi.fn().mockResolvedValue(status),
      saveLlmKey: vi.fn().mockRejectedValue(refusal(message, code)),
    })
    await wrapper.find('input[name="base_url"]').setValue('https://api.example.com/v1')
    await wrapper.find('input[name="model"]').setValue('gpt-x')
    await wrapper.find('input[name="api_key"]').setValue('sk-secret')
    await wrapper.find('form.vmlb-llm-key').trigger('submit')
    await flushPromises()
    return wrapper
  }

  it('keeps the key and puts focus on the model when the provider lists no such model (BAIGLE #263)', async () => {
    // legal-ml-core's PUT /llm/key: model_unknown (BAIGLE #240).
    const wrapper = await saveRefused('The provider doesn\'t offer a model called "gpt-x". Choose one from its list.', 'model_unknown')

    expect(panel(wrapper).text()).toContain('The provider doesn\'t offer a model called "gpt-x". Choose one from its list.')
    expect((wrapper.find('input[name="api_key"]').element as HTMLInputElement).value).toBe('sk-secret')
    expect(document.activeElement).toBe(wrapper.find('input[name="model"]').element)
    expect(wrapper.find('input[name="model"]').attributes('aria-invalid')).toBe('true')
    expect(panel(wrapper).find('[role="alert"]').text()).toContain('gpt-x')
    // Editing the model drops its invalid mark.
    await wrapper.find('input[name="model"]').setValue('gpt-y')
    expect(wrapper.find('input[name="model"]').attributes('aria-invalid')).toBeUndefined()
    wrapper.unmount()
  })

  it('clears the key from the form when the provider rejects it (BAIGLE #263)', async () => {
    const wrapper = await saveRefused('The provider rejected this API key.', 'key_rejected')

    expect(panel(wrapper).text()).toContain('The provider rejected this API key.')
    expect((wrapper.find('input[name="api_key"]').element as HTMLInputElement).value).toBe('')
    wrapper.unmount()
  })

  it('clears a key kept after a refusal when the Base URL changes, so it is never sent to another provider (BAIGLE #263)', async () => {
    const wrapper = await saveRefused('The provider doesn\'t offer a model called "gpt-x". Choose one from its list.', 'model_unknown')
    const keyField = () => wrapper.find('input[name="api_key"]').element as HTMLInputElement

    // The same address again keeps it.
    await wrapper.find('input[name="base_url"]').setValue('https://api.example.com/v1')
    expect(keyField().value).toBe('sk-secret')

    await wrapper.find('input[name="base_url"]').setValue('https://other.example.net/v1')
    expect(keyField().value).toBe('')

    // A key typed for the new address stays.
    await wrapper.find('input[name="api_key"]').setValue('sk-other')
    await wrapper.find('input[name="base_url"]').setValue('https://third.example.org/v1')
    expect(keyField().value).toBe('sk-other')
    wrapper.unmount()
  })

  it('deletes the own key', async () => {
    const status = llmStatus({ mode: 'byok', destination: 'api.example.com', remaining_tokens: null, key: { base_url: 'https://api.example.com/v1', model: 'gpt-x' } })
    const getLlmStatus = vi.fn().mockResolvedValueOnce(status).mockResolvedValue(llmStatus())
    const { adapter, wrapper } = await mounted({ getLlmStatus })

    await click(wrapper, 'Delete your key')

    expect(adapter.deleteLlmKey).toHaveBeenCalled()
    expect(panel(wrapper).text()).toContain('the shared key')
    wrapper.unmount()
  })
})

describe('LLM assistance: when the shared key is unavailable', () => {
  const meterDown = llmStatus({
    shared_key_available: false,
    shared_key_unavailable_reason: 'The shared LLM key is unavailable right now. Your own API key would still work.',
  })

  it('says why on first load, and offers an own key straight away', async () => {
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(meterDown) })

    const text = panel(wrapper).text()
    expect(text).toContain('The shared LLM key is unavailable right now. Your own API key would still work.')
    expect(text).not.toContain('Suggestions use the shared key')
    const addKey = wrapper.find('details.vmlb-llm-add-key')
    expect(addKey.attributes('open')).toBeDefined()
    expect(addKey.find('input[name="api_key"]').exists()).toBe(true)
    expect(button(wrapper, 'Suggest labels for this batch')).toBeUndefined()
    expect(wrapper.find('.vmlb-llm-ack').exists()).toBe(false)
    wrapper.unmount()
  })

  it('switches to the own key once one is saved', async () => {
    const saved = llmStatus({ mode: 'byok', destination: 'api.example.com', model: 'gpt-x', remaining_tokens: null, key: { base_url: 'https://api.example.com/v1', model: 'gpt-x' } })
    const getLlmStatus = vi.fn().mockResolvedValueOnce(meterDown).mockResolvedValue(saved)
    const { adapter, wrapper } = await mounted({ getLlmStatus })

    expect(panel(wrapper).text()).toContain('Your own API key would still work.')
    await wrapper.find('input[name="base_url"]').setValue('https://api.example.com/v1')
    await wrapper.find('input[name="model"]').setValue('gpt-x')
    await wrapper.find('input[name="api_key"]').setValue('sk-secret')
    await wrapper.find('form.vmlb-llm-key').trigger('submit')
    await flushPromises()

    expect(adapter.saveLlmKey).toHaveBeenCalledWith({ base_url: 'https://api.example.com/v1', model: 'gpt-x', api_key: 'sk-secret' })
    expect(panel(wrapper).text()).toContain('Suggestions use your own key. Text is sent to api.example.com.')
    expect(wrapper.find('details.vmlb-llm-add-key').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('LLM assistance: acknowledging the destination', () => {
  const unacknowledged = llmStatus({ acknowledged: false })

  it('asks before anything is sent, naming the destination the backend gives', async () => {
    const { adapter, wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(unacknowledged) })

    expect(panel(wrapper).text()).toContain('Before anything is sent, confirm that text from this Project may be sent to openrouter.ai.')
    expect(button(wrapper, 'Allow sending to openrouter.ai')).toBeDefined()
    expect(button(wrapper, 'Suggest labels for this batch')).toBeUndefined()
    expect(adapter.createLlmSuggestions).not.toHaveBeenCalled()
    expect(adapter.getLlmAgreement).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('acknowledges that destination and then offers suggestions', async () => {
    const getLlmStatus = vi.fn().mockResolvedValueOnce(unacknowledged).mockResolvedValue(llmStatus())
    const { adapter, wrapper } = await mounted({ getLlmStatus })

    await click(wrapper, 'Allow sending to openrouter.ai')

    expect(adapter.acknowledgeLlmDestination).toHaveBeenCalledWith('ds-1', 'openrouter.ai')
    expect(panel(wrapper).text()).not.toContain('Before anything is sent')
    wrapper.unmount()
  })

  it('shows the new destination when it changed meanwhile', async () => {
    const moved = llmStatus({ acknowledged: false, mode: 'byok', destination: 'api.example.com' })
    const getLlmStatus = vi.fn().mockResolvedValueOnce(unacknowledged).mockResolvedValue(moved)
    const acknowledgeLlmDestination = vi.fn().mockRejectedValue(
      refusal('The LLM destination has changed. Please review it again.', 'destination_changed', { destination: 'api.example.com' }),
    )
    const { wrapper } = await mounted({ getLlmStatus, acknowledgeLlmDestination })

    await click(wrapper, 'Allow sending to openrouter.ai')

    expect(panel(wrapper).text()).toContain('The LLM destination has changed. Please review it again.')
    expect(button(wrapper, 'Allow sending to api.example.com')).toBeDefined()
    expect(button(wrapper, 'Allow sending to openrouter.ai')).toBeUndefined()
    wrapper.unmount()
  })
})

describe('LLM assistance: suggestions for the batch', () => {
  it('asks for the next pending items, in the order the queue serves them', async () => {
    const pending = [
      item('t5', 'e', { item_index: 5, score: null }),
      item('t2', 'b', { item_index: 2, score: 0.4 }),
      item('t3', 'c', { item_index: 3, score: null }),
      item('t1', 'a', { item_index: 1, score: 0.9 }),
      ...Array.from({ length: 10 }, (_, i) => item(`u${i}`, 'x', { item_index: 10 + i, score: null })),
    ]
    const listAnnotationTasks = vi.fn().mockResolvedValue(pending)
    const { adapter, wrapper } = await mounted({ listAnnotationTasks })

    await click(wrapper, 'Suggest labels for this batch')

    expect(listAnnotationTasks).toHaveBeenCalledWith('p1', { status: 'pending', datasetId: 'ds-1' })
    expect(adapter.createLlmSuggestions).toHaveBeenCalledWith('ds-1', ['t1', 't2', 't3', 't5', 'u0', 'u1', 'u2', 'u3', 'u4', 'u5'])
    wrapper.unmount()
  })

  it('asks for as many items as the server takes in one request', async () => {
    const pending = Array.from({ length: 6 }, (_, i) => item(`t${i}`, 'x', { item_index: i, score: null }))
    const { adapter, wrapper } = await mounted({
      listAnnotationTasks: vi.fn().mockResolvedValue(pending),
      getLlmStatus: vi.fn().mockResolvedValue(llmStatus({ max_sync_tasks: 3 })),
    })

    await click(wrapper, 'Suggest labels for this batch')

    expect(adapter.createLlmSuggestions).toHaveBeenCalledWith('ds-1', ['t0', 't1', 't2'])
    wrapper.unmount()
  })

  it('asks for the item on screen when the adapter cannot list items', async () => {
    const { adapter, wrapper } = await mounted()

    await click(wrapper, 'Suggest labels for this batch')

    expect(adapter.createLlmSuggestions).toHaveBeenCalledWith('ds-1', ['t1'])
    wrapper.unmount()
  })

  it('says what came back', async () => {
    const listLlmSuggestions = vi.fn().mockResolvedValueOnce([]).mockResolvedValue([llmSuggestion()])
    const createLlmSuggestions = vi.fn().mockResolvedValue({ suggestions: [llmSuggestion(), llmSuggestion({ id: 's2', task_id: 't2' })], skipped: 1, invalid: 1 })
    const { wrapper } = await mounted({ createLlmSuggestions, listLlmSuggestions })

    await click(wrapper, 'Suggest labels for this batch')

    expect(panel(wrapper).text()).toContain('2 suggestions ready. 1 text instance already had one. 1 answer was discarded because it did not give one of your labels.')
    expect(wrapper.text()).toContain('The clause sets out a penalty for an offence.')
    wrapper.unmount()
  })

  it('shows the suggestion as a kit proposal with its rationale and source, not as a label', async () => {
    const { adapter, wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })

    const card = wrapper.find('.proposal')
    expect(card.text()).toContain('Criminal')
    expect(card.text()).toContain('Suggested')
    expect(card.text()).toContain('The clause sets out a penalty for an offence.')
    expect(card.text()).toContain('mistral-small · prompt v0')
    expect(wrapper.find('[aria-label="LLM suggestion"]').exists()).toBe(false)
    expect(wrapper.findAll('.doc-tag.is-tagged')).toHaveLength(0)
    expect(adapter.listLlmSuggestions).toHaveBeenCalledWith('ds-1', 'pending')
    expect(adapter.confirmLlmSuggestion).not.toHaveBeenCalled()
    expect(adapter.saveAnnotation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('does not show a suggestion for another item', async () => {
    const { wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion({ task_id: 't9' })]) })

    expect(wrapper.find('.proposal').exists()).toBe(false)
    wrapper.unmount()
  })

  it('accepts a suggestion from its proposal, then moves on', async () => {
    const getNextAnnotationTask = vi.fn()
      .mockResolvedValueOnce({ task: item('t1', 'Clause one.'), stats: { total: 4, annotated: 1, percentage: 25 } })
      .mockResolvedValue({ task: item('t2', 'Clause two.'), stats: { total: 4, annotated: 2, percentage: 50 } })
    const { adapter, wrapper } = await mounted({ getNextAnnotationTask, listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })

    await wrapper.find('.proposal__btn--accept').trigger('click')
    await flushPromises()

    expect(adapter.confirmLlmSuggestion).toHaveBeenCalledWith('s1')
    expect(adapter.saveAnnotationAssignment).not.toHaveBeenCalled()
    expect(wrapper.text()).toContain('Clause two.')
    wrapper.unmount()
  })

  it('corrects a suggestion from its proposal', async () => {
    const { adapter, wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })

    await wrapper.find('.proposal__correct').setValue('Civil')
    await flushPromises()

    expect(adapter.confirmLlmSuggestion).toHaveBeenCalledWith('s1', 'Civil')
    expect(adapter.saveAnnotationAssignment).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('rejects a suggestion from its proposal and leaves the item to label by hand', async () => {
    const { adapter, wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValueOnce([llmSuggestion()]).mockResolvedValue([]) })

    await wrapper.findAll('.proposal__btn').find((b) => b.text() === 'Reject')!.trigger('click')
    await flushPromises()

    expect(adapter.rejectLlmSuggestion).toHaveBeenCalledWith('s1')
    expect(wrapper.find('.proposal').exists()).toBe(false)
    expect(wrapper.text()).toContain('Clause one.')
    expect(wrapper.findAll('.doc-tag.is-tagged')).toHaveLength(0)
    expect(adapter.saveAnnotation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('says why when accepting fails, and keeps the item', async () => {
    const confirmLlmSuggestion = vi.fn().mockRejectedValue(new Error('That label is not one of this dataset\'s labels.'))
    const { wrapper } = await mounted({ confirmLlmSuggestion, listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })

    await wrapper.find('.proposal__btn--accept').trigger('click')
    await flushPromises()

    expect(wrapper.text()).toContain("That label is not one of this dataset's labels.")
    expect(wrapper.text()).toContain('Clause one.')
    wrapper.unmount()
  })

  it('records a different label as a correction of the suggestion', async () => {
    const { adapter, wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })

    await wrapper.findAll('.doc-tag').find((t) => t.text().startsWith('Civil'))!.trigger('click')
    await wrapper.find('.btn--save').trigger('click')
    await flushPromises()

    expect(adapter.confirmLlmSuggestion).toHaveBeenCalledWith('s1', 'Civil')
    expect(adapter.saveAnnotationAssignment).not.toHaveBeenCalled()
    expect(adapter.saveAnnotation).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('asks again for the acknowledgement when the backend wants it', async () => {
    const getLlmStatus = vi.fn().mockResolvedValueOnce(llmStatus()).mockResolvedValue(llmStatus({ acknowledged: false }))
    const createLlmSuggestions = vi.fn().mockRejectedValue(
      refusal("Confirm that this project's text may be sent to openrouter.ai.", 'acknowledgement_required', { destination: 'openrouter.ai' }),
    )
    const { wrapper } = await mounted({ getLlmStatus, createLlmSuggestions })

    await click(wrapper, 'Suggest labels for this batch')

    expect(button(wrapper, 'Allow sending to openrouter.ai')).toBeDefined()
    wrapper.unmount()
  })
})

describe('LLM assistance: the monthly limit', () => {
  it('says the limit is reached and offers an own key', async () => {
    const createLlmSuggestions = vi.fn().mockRejectedValue(
      refusal("You've reached the monthly limit. Add your own API key to continue.", 'budget_exhausted', { byok_available: true }),
    )
    const { wrapper } = await mounted({ createLlmSuggestions })

    await click(wrapper, 'Suggest labels for this batch')

    expect(panel(wrapper).text()).toContain("You've reached the monthly limit. Add your own API key to continue.")
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeDefined()
    expect(wrapper.find('input[name="api_key"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('says so before a request when no shared tokens are left', async () => {
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(llmStatus({ remaining_tokens: 0 })) })

    expect(panel(wrapper).text()).toContain("You've used this month's limit on the shared key. Add your own API key to continue.")
    expect(button(wrapper, 'Suggest labels for this batch')?.attributes('disabled')).toBeDefined()
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeDefined()
    wrapper.unmount()
  })

  it('keeps Suggest, Estimate and saving the prompt open for a free model on the shared key with no tokens left (BAIGLE #225 council)', async () => {
    const free = llmStatus({ remaining_tokens: 0, free_model: true })
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(free) })

    expect(panel(wrapper).text()).not.toContain("You've used this month's limit on the shared key.")
    expect(panel(wrapper).text()).not.toContain('tokens left this month')
    expect(button(wrapper, 'Suggest labels for this batch')?.attributes('disabled')).toBeUndefined()
    expect(button(wrapper, 'Estimate the cost')?.attributes('disabled')).toBeUndefined()
    expect(button(wrapper, 'Save as a new version')?.attributes('disabled')).toBeUndefined()
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeUndefined()

    wrapper.unmount()
  })

  it('locks on a monthly-limit refusal even when the status read earlier said the model is free: the status was stale (BAIGLE #225 council)', async () => {
    const free = llmStatus({ remaining_tokens: 1000, free_model: true })
    const createLlmSuggestions = vi.fn().mockRejectedValue(refusal("You've reached the monthly limit.", 'budget_exhausted'))
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(free), createLlmSuggestions })

    await click(wrapper, 'Suggest labels for this batch')
    expect(button(wrapper, 'Suggest labels for this batch')?.attributes('disabled')).toBeDefined()
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeDefined()
    wrapper.unmount()
  })

  it('drops the limit warning once the meter is down, saying only that', async () => {
    const meterDown = llmStatus({
      remaining_tokens: null,
      shared_key_available: false,
      shared_key_unavailable_reason: 'The shared LLM key is unavailable right now. Your own API key would still work.',
    })
    const getLlmStatus = vi.fn().mockResolvedValueOnce(llmStatus({ remaining_tokens: 0 })).mockResolvedValue(meterDown)
    const { wrapper } = await mounted({ getLlmStatus })
    expect(panel(wrapper).text()).toContain("You've used this month's limit on the shared key.")

    await wrapper.setProps({ datasetId: 'ds-2' })
    await flushPromises()

    expect(panel(wrapper).text()).toContain('Your own API key would still work.')
    expect(panel(wrapper).text()).not.toContain("You've used this month's limit on the shared key.")
    wrapper.unmount()
  })
})

describe('LLM assistance: agreement and bulk accept', () => {
  const partway = llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 12, agreed: 10, rate: 0.8333 })
  const passed = llmAgreement({ model: 'mistral-small', prompt_version: 0, checked: 30, agreed: 27, rate: 0.9, unlocked: true })

  it('shows the progress of the check, and keeps bulk accept locked', async () => {
    const { wrapper } = await mounted({ getLlmAgreement: vi.fn().mockResolvedValue(partway) })

    const text = panel(wrapper).text()
    expect(text).toContain('12 of 30 checked')
    expect(text).toContain('You agreed with the AI on 10 of 12 (83%).')
    expect(text).toContain('Bulk accept unlocks at 30 checked text instances with at least 80% agreement.')
    expect(wrapper.find('[aria-label="LLM suggestions"] [role="progressbar"]').attributes('aria-valuenow')).toBe('12')
    expect(button(wrapper, 'Accept all waiting suggestions')?.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('says when nothing has been checked yet', async () => {
    const { wrapper } = await mounted()

    expect(panel(wrapper).text()).toContain('0 of 30 checked')
    expect(panel(wrapper).text()).toContain('Accept or correct suggestions, or label their text instances yourself, to see whether the AI labels the way you would.')
    wrapper.unmount()
  })

  it('reads the agreement again after a suggestion is accepted', async () => {
    const { adapter, wrapper } = await mounted({ listLlmSuggestions: vi.fn().mockResolvedValue([llmSuggestion()]) })
    const before = vi.mocked(adapter.getLlmAgreement!).mock.calls.length

    await wrapper.find('.proposal__btn--accept').trigger('click')
    await flushPromises()

    expect(vi.mocked(adapter.getLlmAgreement!).mock.calls.length).toBeGreaterThan(before)
    wrapper.unmount()
  })

  it('accepts every waiting suggestion once the check passes, then reloads the queue', async () => {
    const bulkAcceptLlmSuggestions = vi.fn().mockResolvedValue({ accepted: 12, agreement: passed })
    const { adapter, wrapper } = await mounted({ getLlmAgreement: vi.fn().mockResolvedValue(passed), bulkAcceptLlmSuggestions })
    expect(panel(wrapper).text()).toContain('You agreed with the AI on 27 of 30 (90%).')
    const loads = vi.mocked(adapter.getNextAnnotationTask).mock.calls.length

    await click(wrapper, 'Accept all waiting suggestions')

    expect(bulkAcceptLlmSuggestions).toHaveBeenCalledWith('ds-1')
    expect(panel(wrapper).text()).toContain('12 suggestions accepted.')
    expect(vi.mocked(adapter.getNextAnnotationTask).mock.calls.length).toBeGreaterThan(loads)
    wrapper.unmount()
  })

  it('shows why the backend refused a bulk accept', async () => {
    const bulkAcceptLlmSuggestions = vi.fn().mockRejectedValue(refusal('Bulk accept needs 30 checked items at 80% agreement.', 'agreement_not_met'))
    const getLlmAgreement = vi.fn().mockResolvedValueOnce(passed).mockResolvedValue(partway)
    const { wrapper } = await mounted({ getLlmAgreement, bulkAcceptLlmSuggestions })

    await click(wrapper, 'Accept all waiting suggestions')

    expect(panel(wrapper).text()).toContain('Bulk accept needs 30 checked items at 80% agreement.')
    expect(button(wrapper, 'Accept all waiting suggestions')?.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })
})

describe('LLM assistance: the prompt', () => {
  async function openPrompt(wrapper: Wrapper) {
    const details = wrapper.find('details.vmlb-llm-prompt')
    ;(details.element as HTMLDetailsElement).open = true
    await details.trigger('toggle')
    await flushPromises()
    return details
  }

  it('sits under Advanced and shows the current version', async () => {
    const { adapter, wrapper } = await mounted()

    const details = await openPrompt(wrapper)

    expect(details.find('summary').text()).toBe('Advanced: the prompt')
    expect(adapter.getLlmPrompt).toHaveBeenCalledWith('ds-1')
    expect(details.text()).toContain('Version 0, the default')
    expect((details.find('textarea[name="template"]').element as HTMLTextAreaElement).value).toBe(DEFAULT_TEMPLATE)
    expect(details.find('textarea[name="definition-Civil"]').exists()).toBe(true)
    expect(details.find('textarea[name="definition-Criminal"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('is not offered before the destination is acknowledged', async () => {
    const { wrapper } = await mounted({ getLlmStatus: vi.fn().mockResolvedValue(llmStatus({ acknowledged: false })) })

    expect(wrapper.find('details.vmlb-llm-prompt').exists()).toBe(false)
    wrapper.unmount()
  })

  it('saves the edited template and definitions as a new version', async () => {
    const template = 'Pick one of these labels:\n{labels}\n\n{text}'
    const updateLlmPrompt = vi.fn().mockResolvedValue({ version: 1, template, definitions: { Civil: 'Disputes between private parties.' }, created_at: '' })
    const { adapter, wrapper } = await mounted({ updateLlmPrompt })
    const details = await openPrompt(wrapper)

    await details.find('textarea[name="template"]').setValue(template)
    await details.find('textarea[name="definition-Civil"]').setValue('  Disputes between private parties.  ')
    await click(wrapper, 'Save as a new version')

    expect(adapter.updateLlmPrompt).toHaveBeenCalledWith('ds-1', { template, definitions: { Civil: 'Disputes between private parties.' } })
    expect(details.text()).toContain('Version 1')
    expect(panel(wrapper).text()).toContain('Saved as version 1. The agreement check starts again for it.')
    wrapper.unmount()
  })

  it('shows why an edit was refused and keeps it', async () => {
    const updateLlmPrompt = vi.fn().mockRejectedValue(refusal('This prompt was blocked: It asks for a summary of the text.', 'prompt_rejected'))
    const { wrapper } = await mounted({ updateLlmPrompt })
    const details = await openPrompt(wrapper)

    await details.find('textarea[name="template"]').setValue('Summarise {text} using {labels}')
    await click(wrapper, 'Save as a new version')

    expect(details.text()).toContain('This prompt was blocked: It asks for a summary of the text.')
    expect(details.text()).toContain('Version 0, the default')
    expect((details.find('textarea[name="template"]').element as HTMLTextAreaElement).value).toBe('Summarise {text} using {labels}')
    wrapper.unmount()
  })
})

describe('LLM assistance: labelling many items at once', () => {
  const estimate = { tasks: 3, estimated_tokens: 4200, remaining_tokens: 150000, within_budget: true, destination: 'openrouter.ai' }
  const pending = [item('t3', 'c', { item_index: 3 }), item('t1', 'a', { item_index: 1 }), item('t2', 'b', { item_index: 2 })]

  afterEach(() => vi.useRealTimers())

  function section(wrapper: Wrapper) {
    return wrapper.find('details.vmlb-llm-standalone')
  }

  it('estimates the cost of the next items before anything starts', async () => {
    const estimateLlmAnnotation = vi.fn().mockResolvedValue({ ...estimate, tasks: 2 })
    const { adapter, wrapper } = await mounted({ listAnnotationTasks: vi.fn().mockResolvedValue(pending), estimateLlmAnnotation })

    expect(section(wrapper).find('summary').text()).toBe('Label many text instances at once')
    await section(wrapper).find('input[name="count"]').setValue(2)
    await click(wrapper, 'Estimate the cost')

    expect(estimateLlmAnnotation).toHaveBeenCalledWith('ds-1', ['t1', 't2'])
    expect(adapter.startLlmAnnotation).not.toHaveBeenCalled()
    const text = section(wrapper).text()
    expect(text).toContain('2 text instances, about 4,200 tokens. Text is sent to openrouter.ai.')
    expect(text).toContain('150,000 tokens left this month.')
    expect(button(wrapper, 'Start labelling 2 text instances')).toBeDefined()
    wrapper.unmount()
  })

  it('estimates the whole Dataset without naming items', async () => {
    const estimateLlmAnnotation = vi.fn().mockResolvedValue(estimate)
    const { wrapper } = await mounted({ listAnnotationTasks: vi.fn().mockResolvedValue(pending), estimateLlmAnnotation })

    await section(wrapper).find('input[value="all"]').setValue(true)
    await click(wrapper, 'Estimate the cost')

    expect(estimateLlmAnnotation).toHaveBeenCalledWith('ds-1', undefined)
    wrapper.unmount()
  })

  it('will not start a job larger than the monthly limit', async () => {
    const estimateLlmAnnotation = vi.fn().mockResolvedValue({ ...estimate, estimated_tokens: 900000, within_budget: false })
    const { wrapper } = await mounted({ estimateLlmAnnotation })

    await click(wrapper, 'Estimate the cost')

    expect(section(wrapper).text()).toContain('This is more than your remaining monthly limit. Label fewer text instances, or add your own API key.')
    expect(button(wrapper, 'Start labelling 3 text instances')?.attributes('disabled')).toBeDefined()
    wrapper.unmount()
  })

  it('starts the job it estimated and follows it until done', async () => {
    vi.useFakeTimers()
    const listAnnotationTasks = vi.fn().mockResolvedValue(pending)
    const estimateLlmAnnotation = vi.fn().mockResolvedValue(estimate)
    const startLlmAnnotation = vi.fn().mockResolvedValue({ job_id: 'job-1', estimate })
    const getLlmJob = vi.fn()
      .mockResolvedValueOnce({ status: 'running', total: 3, done: 1, created: 1, invalid: 0 })
      .mockResolvedValue({ status: 'completed', total: 3, done: 3, created: 2, invalid: 1 })
    const listLlmSuggestions = vi.fn().mockResolvedValue([])
    const { wrapper } = await mounted({ listAnnotationTasks, estimateLlmAnnotation, startLlmAnnotation, getLlmJob, listLlmSuggestions })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    expect(startLlmAnnotation).toHaveBeenCalledWith('ds-1', ['t1', 't2', 't3'], undefined, undefined)
    expect(getLlmJob).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(3000)
    expect(getLlmJob).toHaveBeenCalledWith('job-1')
    expect(section(wrapper).text()).toContain('1 of 3 text instances done')
    expect(section(wrapper).find('[role="progressbar"]').attributes('aria-valuenow')).toBe('1')

    const listed = listLlmSuggestions.mock.calls.length
    await vi.advanceTimersByTimeAsync(3000)
    expect(section(wrapper).text()).toContain('Done. 2 suggestions ready. 1 answer was discarded because it did not give one of your labels.')
    expect(listLlmSuggestions.mock.calls.length).toBeGreaterThan(listed)

    await vi.advanceTimersByTimeAsync(9000)
    expect(getLlmJob).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('says why a job stopped at the monthly limit and offers an own key', async () => {
    vi.useFakeTimers()
    const getLlmJob = vi.fn().mockResolvedValue({
      status: 'budget_exhausted', total: 3, done: 1, created: 1, invalid: 0,
      error: 'The monthly limit was reached. Add your own API key to continue.',
    })
    const { wrapper } = await mounted({
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob,
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    await vi.advanceTimersByTimeAsync(3000)

    expect(section(wrapper).text()).toContain('The monthly limit was reached. Add your own API key to continue.')
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeDefined()
    wrapper.unmount()
  })

  it("warns when a free model's daily allowance is smaller than the batch, and still lets it start (BAIGLE #225)", async () => {
    const over = { ...estimate, tasks: 80, free_model: true, provider_daily_limit: 50, over_provider_limit: true }
    const { wrapper } = await mounted({ estimateLlmAnnotation: vi.fn().mockResolvedValue(over) })

    await click(wrapper, 'Estimate the cost')

    expect(section(wrapper).text()).toContain(
      "This free model allows about 50 requests a day on OpenRouter, and this batch has 80 text instances. The job will stop when the allowance runs out; what's done is kept.",
    )
    expect(button(wrapper, 'Start labelling 80 text instances')?.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it("says how many of the free model's requests are left today, and leaves out the tokens left for a free model (BAIGLE #225 council)", async () => {
    const over = { ...estimate, tasks: 80, free_model: true, provider_daily_limit: 50, provider_daily_remaining: 12, over_provider_limit: true }
    const { wrapper } = await mounted({ estimateLlmAnnotation: vi.fn().mockResolvedValue(over) })

    await click(wrapper, 'Estimate the cost')

    expect(section(wrapper).text()).toContain(
      "This free model has about 12 of its 50 requests a day left on OpenRouter, and this batch has 80 text instances. The job will stop when they run out; what's done is kept.",
    )
    expect(section(wrapper).text()).not.toContain('tokens left this month')
    expect(button(wrapper, 'Start labelling 80 text instances')?.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it("says the platform's free model shares its daily allowance between everyone (BAIGLE #225 council)", async () => {
    const over = { ...estimate, tasks: 80, free_model: true, provider_daily_limit: 50, provider_daily_remaining: 12, provider_allowance_shared: true, over_provider_limit: true }
    const { wrapper } = await mounted({ estimateLlmAnnotation: vi.fn().mockResolvedValue(over) })

    await click(wrapper, 'Estimate the cost')

    expect(section(wrapper).text()).toContain(
      "This platform's free model shares about 50 requests a day on OpenRouter between everyone, about 12 are left today, and this batch has 80 text instances. The job will stop when they run out; what's done is kept.",
    )
    expect(button(wrapper, 'Start labelling 80 text instances')?.attributes('disabled')).toBeUndefined()
    wrapper.unmount()
  })

  it("says a job is waiting for the provider, then that the provider stopped it with what was kept (BAIGLE #225)", async () => {
    vi.useFakeTimers()
    const error = 'This free model allows 50 requests a day on OpenRouter. That is used up for today.'
    const getLlmJob = vi.fn()
      .mockResolvedValueOnce({ status: 'running', total: 3, done: 1, created: 1, waiting_seconds: 20 })
      .mockResolvedValue({ status: 'provider_limited', total: 3, done: 2, created: 2, invalid: 0, error, daily: true, retry_after: 3600 })
    const { wrapper } = await mounted({
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob,
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    await vi.advanceTimersByTimeAsync(3000)
    expect(section(wrapper).text()).toContain("Waiting up to 20s for the provider's per-minute limit…")

    await vi.advanceTimersByTimeAsync(3000)
    expect(section(wrapper).text()).toContain(error)
    expect(section(wrapper).text()).toContain('Stopped after 2 of 3 text instances. The 2 suggestions made are kept.')
    // Not the shared key's monthly limit: the own-key form stays closed.
    expect(wrapper.find('details.vmlb-llm-add-key').attributes('open')).toBeUndefined()
    wrapper.unmount()
  })

  it('says nothing is kept when the provider stopped the job before it made anything (BAIGLE #225 council)', async () => {
    vi.useFakeTimers()
    const error = 'This free model allows 50 requests a day on OpenRouter. That is used up for today.'
    const { wrapper } = await mounted({
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'provider_limited', total: 3, done: 0, created: 0, invalid: 0, error, daily: true, retry_after: 3600 }),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    await vi.advanceTimersByTimeAsync(3000)
    expect(section(wrapper).text()).toContain(error)
    expect(section(wrapper).text()).toContain('Stopped after 0 of 3 text instances.')
    expect(section(wrapper).text()).not.toContain('kept')
    wrapper.unmount()
  })

  it("shows the server's words when a Start is refused because a job is already running (BAIGLE #225 council)", async () => {
    const words = 'A labelling job is already running for you. Wait for it to finish, then start another.'
    const refused = Object.assign(new Error(words), { status: 409, code: 'job_running' })
    const { wrapper } = await mounted({
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockRejectedValue(refused),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    expect(wrapper.find('.vmlb-alert-error').text()).toBe(words)
    wrapper.unmount()
  })

  it('says why a job failed', async () => {
    vi.useFakeTimers()
    const { wrapper } = await mounted({
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 3, done: 0, error: 'The annotation job failed.' }),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    await vi.advanceTimersByTimeAsync(3000)

    expect(section(wrapper).text()).toContain('The annotation job failed.')
    wrapper.unmount()
  })

  it('still says why a job stopped once its AI provider changed and sending must be allowed again (BAIGLE #233)', async () => {
    vi.useFakeTimers()
    const words = 'The AI provider changed since this job started. Confirm that this project\'s text may be sent to api.openai.com, then start the job again.'
    // The read that ends the job finds the new destination not yet allowed.
    const getLlmStatus = vi.fn().mockResolvedValue(llmStatus())
    const { wrapper } = await mounted({
      getLlmStatus,
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 3, done: 0, error: words, code: 'destination_changed', destination: 'api.openai.com' }),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    getLlmStatus.mockResolvedValue(llmStatus({ mode: 'byok', destination: 'api.openai.com', acknowledged: false }))
    await vi.advanceTimersByTimeAsync(3000)

    expect(button(wrapper, 'Allow sending to api.openai.com')).toBeDefined()
    expect(panel(wrapper).find('[role="alert"]').text()).toContain(words)
    wrapper.unmount()
  })

  it('puts the stopped job aside once sending to the new provider is allowed, so its old words go (BAIGLE #233)', async () => {
    vi.useFakeTimers()
    const words = 'The AI provider changed since this job started. Confirm that this project\'s text may be sent to api.openai.com, then start the job again.'
    const getLlmStatus = vi.fn().mockResolvedValue(llmStatus())
    const { wrapper } = await mounted({
      getLlmStatus,
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 3, done: 0, error: words, code: 'destination_changed', destination: 'api.openai.com' }),
      acknowledgeLlmDestination: vi.fn().mockResolvedValue({ destination: 'api.openai.com', created_at: '' }),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    const changed = llmStatus({ mode: 'byok', destination: 'api.openai.com', acknowledged: false })
    getLlmStatus.mockResolvedValue(changed)
    await vi.advanceTimersByTimeAsync(3000)

    getLlmStatus.mockResolvedValue({ ...changed, acknowledged: true })
    await click(wrapper, 'Allow sending to api.openai.com')

    expect(section(wrapper).exists()).toBe(true)
    expect(panel(wrapper).text()).not.toContain('Confirm that')
    expect(panel(wrapper).text()).not.toContain('The AI provider changed')
    wrapper.unmount()
  })

  it('puts the stopped job aside when the own key is deleted and the shared AI in use is allowed (BAIGLE #233 council round 4)', async () => {
    vi.useFakeTimers()
    const words = 'The AI provider changed since this job started. Confirm that this project\'s text may be sent to other.example.net, then start the job again.'
    const getLlmStatus = vi.fn().mockResolvedValue(llmStatus())
    const { wrapper } = await mounted({
      getLlmStatus,
      estimateLlmAnnotation: vi.fn().mockResolvedValue(estimate),
      startLlmAnnotation: vi.fn().mockResolvedValue({ job_id: 'job-1', estimate }),
      getLlmJob: vi.fn().mockResolvedValue({ status: 'failed', total: 3, done: 0, error: words, code: 'destination_changed', destination: 'other.example.net' }),
      deleteLlmKey: vi.fn().mockResolvedValue({ deleted: true }),
    })

    await click(wrapper, 'Estimate the cost')
    await click(wrapper, 'Start labelling 3 text instances')
    getLlmStatus.mockResolvedValue(llmStatus({ mode: 'byok', destination: 'other.example.net', acknowledged: false, key: { base_url: 'https://other.example.net/v1', model: 'm' } }))
    await vi.advanceTimersByTimeAsync(3000)
    expect(panel(wrapper).text()).toContain('The AI provider changed')

    getLlmStatus.mockResolvedValue(llmStatus())
    await click(wrapper, 'Delete your key')

    expect(panel(wrapper).text()).not.toContain('The AI provider changed')
    wrapper.unmount()
  })
})
