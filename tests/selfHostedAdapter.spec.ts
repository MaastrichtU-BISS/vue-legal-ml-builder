import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSelfHostedAdapter } from '../src/adapters/selfHosted'

function reply(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status })
}

function stubFetch(handler: (url: string, init: RequestInit) => Response) {
  const calls: { url: string; token: string | undefined; method?: string; body?: unknown }[] = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    calls.push({
      url,
      token: (init.headers as Record<string, string>).Authorization,
      method: init.method,
      body: typeof init.body === 'string' ? JSON.parse(init.body) : undefined,
    })
    return handler(url, init)
  })
  return calls
}

// A server that only accepts the token 'fresh'.
function freshOnly(url: string, init: RequestInit) {
  const auth = (init.headers as Record<string, string>).Authorization
  return auth === 'Bearer fresh' ? reply(200, { datasets: [{ id: 'd1' }] }) : reply(401, { error: 'Access token has expired.' })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('createSelfHostedAdapter', () => {
  it('retries a request once with the refreshed token when the token has expired', async () => {
    let token = 'stale'
    const calls = stubFetch(freshOnly)
    const adapter = createSelfHostedAdapter({
      apiUrl: '/api',
      getAuthToken: () => token,
      refreshAuthToken: async () => {
        token = 'fresh'
        return token
      },
    })

    await expect(adapter.listDatasets()).resolves.toEqual([{ id: 'd1' }])
    expect(calls.map((c) => c.token)).toEqual(['Bearer stale', 'Bearer fresh'])
  })

  it('refreshes once for requests that expire together', async () => {
    stubFetch(freshOnly)
    const refreshAuthToken = vi.fn(async () => 'fresh')
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 'stale', refreshAuthToken })

    await Promise.all([adapter.listDatasets(), adapter.listDatasets()])

    expect(refreshAuthToken).toHaveBeenCalledTimes(1)
  })

  it('reports the failure when the session cannot be refreshed', async () => {
    const calls = stubFetch(freshOnly)
    const adapter = createSelfHostedAdapter({
      apiUrl: '/api',
      getAuthToken: () => 'stale',
      refreshAuthToken: async () => null,
    })

    await expect(adapter.listDatasets()).rejects.toThrow('Access token has expired.')
    expect(calls).toHaveLength(1)
  })

  it('reports the failure when the host offers no refresh', async () => {
    stubFetch(freshOnly)
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 'stale' })

    await expect(adapter.listDatasets()).rejects.toThrow('Access token has expired.')
  })

  const create = { name: 'M', dataset_id: 'd1', model_type: 'svm', parameters: { C: -1 } }

  it('keeps the field a refusal names', async () => {
    stubFetch(() => reply(400, { error: 'Regularisation (C) must be between 0.001 and 100.', field: 'C' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.createModel(create).catch((err) => err)

    expect(refused).toBeInstanceOf(Error)
    expect(refused.message).toBe('Regularisation (C) must be between 0.001 and 100.')
    expect(refused.field).toBe('C')
  })

  it('adds no field for a backend that sends none', async () => {
    stubFetch(() => reply(400, { error: 'Invalid model type' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.createModel(create).catch((err) => err)

    expect(refused.message).toBe('Invalid model type')
    expect('field' in refused).toBe(false)
  })
  describe('updateModel', () => {
    const changes = { parameters: { C: 2, solver: 'saga' } }

    it('sends the new settings to the Model and returns the saved Model', async () => {
      const calls = stubFetch(() => reply(200, { message: 'Model updated', model: { id: 'm1', parameters: changes.parameters } }))
      const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

      const model = await adapter.updateModel!('m1', changes)

      expect(calls).toEqual([expect.objectContaining({ url: '/api/models/m1', method: 'PUT', body: changes })])
      expect(model).toEqual({ id: 'm1', parameters: changes.parameters })
    })

    it('keeps the field a refusal names', async () => {
      stubFetch(() => reply(400, { error: 'Regularisation (C) must be between 0.001 and 100.', field: 'C' }))
      const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

      const refused = await adapter.updateModel!('m1', changes).catch((err) => err)

      expect(refused).toBeInstanceOf(Error)
      expect(refused.message).toBe('Regularisation (C) must be between 0.001 and 100.')
      expect(refused.field).toBe('C')
    })

    it('adds no field for a backend that sends none', async () => {
      stubFetch(() => reply(409, { error: 'This Model is training. Wait for it to finish.' }))
      const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

      const refused = await adapter.updateModel!('m1', changes).catch((err) => err)

      expect(refused.message).toBe('This Model is training. Wait for it to finish.')
      expect('field' in refused).toBe(false)
    })
  })
  it('fits the models to a Dataset, asking the server by its id', async () => {
    const fit = { models: { svm: { name: 'Support Vector Machine', usable: false, reason: 'Not categories.' } }, advice: 'Give the rows a few categories.' }
    const calls = stubFetch(() => reply(200, fit))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 't' })

    await expect(adapter.getModelFit!('ds 1')).resolves.toEqual(fit)
    expect(calls[0].url).toBe('/api/models/available?dataset_id=ds%201')
  })

  it('returns training metric points with their group and the training step', async () => {
    const point = {
      id: 'p1', training_job_id: 'job-1', step: 0, epoch: 0.5, training_step: 10,
      metric_name: 'loss', group: 'train', value: 0.7, created_at: '2026-11-03T10:00:00',
    }
    const calls = stubFetch(() => reply(200, { points: [point] }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 't' })

    await expect(adapter.getTrainingMetrics('job-1', 4)).resolves.toEqual([point])
    expect(calls[0].url).toBe('/api/training/job-1/metrics?since_step=4')
  })
})

describe('createSelfHostedAdapter LLM methods', () => {
  const suggestion = {
    id: 's1', task_id: 't1', model: 'gpt-x', prompt_version: 0, label: 'Civil',
    rationale: 'A contract dispute.', status: 'pending', created_at: '2026-11-05T10:00:00',
  }
  const agreement = { model: 'gpt-x', prompt_version: 0, checked: 30, agreed: 27, rate: 0.9, min_sample: 30, threshold: 0.8, unlocked: true }
  const estimate = { tasks: 2, estimated_tokens: 1800, remaining_tokens: 200000, within_budget: true, destination: 'openrouter.ai' }

  async function call(body: unknown, run: (adapter: ReturnType<typeof createSelfHostedAdapter>) => Promise<unknown>, status = 200) {
    const calls = stubFetch(() => reply(status, body))
    const result = await run(createSelfHostedAdapter({ apiUrl: '/api' }))
    return { calls, result }
  }

  it('reads the status, for a Dataset when asked', async () => {
    const status = { mode: 'shared', destination: 'openrouter.ai', model: 'gpt-x', shared_key_allowed: true, shared_key_configured: true, key: null, remaining_tokens: 1200, acknowledged: false }
    const { calls, result } = await call(status, (a) => a.getLlmStatus!('ds 1'))
    expect(calls).toEqual([expect.objectContaining({ url: '/api/llm/status?dataset_id=ds%201', method: undefined })])
    expect(result).toEqual(status)

    const plain = await call(status, (a) => a.getLlmStatus!())
    expect(plain.calls[0].url).toBe('/api/llm/status')
  })

  it('saves and deletes the own key', async () => {
    const key = { base_url: 'https://api.example.com/v1', model: 'm', api_key: 'sk-1' }
    const saved = await call({ base_url: key.base_url, model: 'm' }, (a) => a.saveLlmKey!(key))
    expect(saved.calls).toEqual([expect.objectContaining({ url: '/api/llm/key', method: 'PUT', body: key })])
    expect(saved.result).toEqual({ base_url: key.base_url, model: 'm' })

    const deleted = await call({ deleted: true }, (a) => a.deleteLlmKey!())
    expect(deleted.calls).toEqual([expect.objectContaining({ url: '/api/llm/key', method: 'DELETE' })])
  })

  it("lists a provider's models with a typed key, or the saved one", async () => {
    const models = { models: [{ id: 'openai/gpt-x', name: 'GPT X' }] }
    const typed = await call(models, (a) => a.listLlmModels!({ base_url: 'https://openrouter.ai/api/v1', api_key: 'sk-1' }))
    expect(typed.calls).toEqual([expect.objectContaining({ url: '/api/llm/models', method: 'POST', body: { base_url: 'https://openrouter.ai/api/v1', api_key: 'sk-1' } })])
    expect(typed.result).toEqual(models)

    const saved = await call(models, (a) => a.listLlmModels!({ use_saved_key: true }))
    expect(saved.calls).toEqual([expect.objectContaining({ url: '/api/llm/models', method: 'POST', body: { use_saved_key: true } })])
  })

  it('acknowledges the destination the user saw', async () => {
    const ack = { destination: 'openrouter.ai', created_at: '2026-11-05T10:00:00' }
    const { calls, result } = await call(ack, (a) => a.acknowledgeLlmDestination!('ds-1', 'openrouter.ai'))
    expect(calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/acknowledgement', method: 'POST', body: { destination: 'openrouter.ai' } })])
    expect(result).toEqual(ack)
  })

  it('sets the label set of a Dataset', async () => {
    const dataset = { id: 'ds-1', labels: ['Civil', 'Criminal'] }
    const { calls, result } = await call({ dataset }, (a) => a.setDatasetLabels!('ds-1', ['Civil', 'Criminal']))
    expect(calls).toEqual([expect.objectContaining({ url: '/api/datasets/ds-1/label-set', method: 'PUT', body: { labels: ['Civil', 'Criminal'] } })])
    expect(result).toEqual(dataset)
  })

  it('rejects with the plain reason the label set was refused for', async () => {
    const refused = call({ error: "'Civil' is already used on an item." }, (a) => a.setDatasetLabels!('ds-1', ['Criminal', 'Tort']), 400)
    await expect(refused).rejects.toThrow("'Civil' is already used on an item.")
  })

  it('reads and saves the prompt', async () => {
    const prompt = { version: 0, template: 'Label {labels} {text}', definitions: {} }
    const read = await call(prompt, (a) => a.getLlmPrompt!('ds-1'))
    expect(read.calls[0]).toEqual(expect.objectContaining({ url: '/api/llm/datasets/ds-1/prompt', method: undefined }))
    expect(read.result).toEqual(prompt)

    const edit = { template: 'Pick one of {labels} for {text}', definitions: { Civil: 'Private disputes' } }
    const saved = await call({ ...edit, version: 1, created_at: '' }, (a) => a.updateLlmPrompt!('ds-1', edit))
    expect(saved.calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/prompt', method: 'PUT', body: edit })])
    expect(saved.result).toEqual({ ...edit, version: 1, created_at: '' })
  })

  it('creates and lists suggestions', async () => {
    const batch = { suggestions: [suggestion], skipped: 1, invalid: 0 }
    const created = await call(batch, (a) => a.createLlmSuggestions!('ds-1', ['t1', 't2']))
    expect(created.calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/suggestions', method: 'POST', body: { task_ids: ['t1', 't2'] } })])
    expect(created.result).toEqual(batch)

    const listed = await call({ suggestions: [suggestion] }, (a) => a.listLlmSuggestions!('ds-1', 'pending'))
    expect(listed.calls[0].url).toBe('/api/llm/datasets/ds-1/suggestions?status=pending')
    expect(listed.result).toEqual([suggestion])
  })

  it('confirms, corrects and rejects a suggestion', async () => {
    const task = { id: 't1', annotation_label: 'Civil', status: 'annotated', label_source: 'llm_confirmed' }
    const accepted = await call({ suggestion: { ...suggestion, status: 'accepted' }, task }, (a) => a.confirmLlmSuggestion!('s1'))
    expect(accepted.calls).toEqual([expect.objectContaining({ url: '/api/llm/suggestions/s1/confirm', method: 'POST', body: {} })])
    expect(accepted.result).toEqual({ suggestion: { ...suggestion, status: 'accepted' }, task })

    const corrected = await call({ suggestion, task }, (a) => a.confirmLlmSuggestion!('s1', 'Criminal'))
    expect(corrected.calls[0].body).toEqual({ label: 'Criminal' })

    const rejected = await call({ suggestion: { ...suggestion, status: 'rejected' } }, (a) => a.rejectLlmSuggestion!('s1'))
    expect(rejected.calls).toEqual([expect.objectContaining({ url: '/api/llm/suggestions/s1/reject', method: 'POST' })])
    expect(rejected.result).toEqual({ ...suggestion, status: 'rejected' })
  })

  it('reads the agreement and bulk accepts', async () => {
    const read = await call(agreement, (a) => a.getLlmAgreement!('ds-1'))
    expect(read.calls[0]).toEqual(expect.objectContaining({ url: '/api/llm/datasets/ds-1/agreement', method: undefined }))
    expect(read.result).toEqual(agreement)

    const bulk = await call({ accepted: 12, agreement }, (a) => a.bulkAcceptLlmSuggestions!('ds-1'))
    expect(bulk.calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/bulk-accept', method: 'POST' })])
    expect(bulk.result).toEqual({ accepted: 12, agreement })
  })

  it('prices an LLM-suggested first batch', async () => {
    const priced = await call(estimate, (a) => a.estimateActiveLearningSeed!('ds-1', { batch_size: 20, holdout_percent: 20 }))

    expect(priced.calls).toEqual([
      expect.objectContaining({
        url: '/api/active-learning/datasets/ds-1/seed-estimate',
        method: 'POST',
        body: { batch_size: 20, holdout_percent: 20 },
      }),
    ])
    expect(priced.result).toEqual(estimate)
  })

  it('estimates, starts and follows a standalone job', async () => {
    const subset = await call(estimate, (a) => a.estimateLlmAnnotation!('ds-1', ['t1', 't2']))
    expect(subset.calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/annotate/estimate', method: 'POST', body: { task_ids: ['t1', 't2'] } })])
    expect(subset.result).toEqual(estimate)

    const whole = await call(estimate, (a) => a.estimateLlmAnnotation!('ds-1'))
    expect(whole.calls[0].body).toEqual({})

    const started = await call({ job_id: 'job-1', estimate }, (a) => a.startLlmAnnotation!('ds-1'), 202)
    expect(started.calls).toEqual([expect.objectContaining({ url: '/api/llm/datasets/ds-1/annotate', method: 'POST', body: { confirm_estimate: true } })])
    expect(started.result).toEqual({ job_id: 'job-1', estimate })

    const startedSubset = await call({ job_id: 'job-1', estimate }, (a) => a.startLlmAnnotation!('ds-1', ['t1']), 202)
    expect(startedSubset.calls[0].body).toEqual({ task_ids: ['t1'], confirm_estimate: true })

    // The next N: the queue's first N as the estimate took them, for the server to check (BAIGLE #258).
    // With the N chosen, which the prefix falls short of when fewer are left.
    const startedNext = await call({ job_id: 'job-1', estimate }, (a) => a.startLlmAnnotation!('ds-1', ['t2'], ['t1', 't2'], 5), 202)
    expect(startedNext.calls[0].body).toEqual({ task_ids: ['t2'], queue_prefix: ['t1', 't2'], queue_count: 5, confirm_estimate: true })

    const job = { status: 'running', total: 2, done: 1, created: 1, invalid: 0 }
    const polled = await call(job, (a) => a.getLlmJob!('job-1'))
    expect(polled.calls[0]).toEqual(expect.objectContaining({ url: '/api/llm/jobs/job-1', method: undefined }))
    expect(polled.result).toEqual(job)
  })

  it('keeps the code and destination of an LLM refusal', async () => {
    stubFetch(() => reply(409, { error: 'The LLM destination has changed. Please review it again.', code: 'destination_changed', destination: 'api.example.com' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.acknowledgeLlmDestination!('ds-1', 'openrouter.ai').catch((err) => err)

    expect(refused.message).toBe('The LLM destination has changed. Please review it again.')
    expect(refused.code).toBe('destination_changed')
    expect(refused.destination).toBe('api.example.com')
  })

  it('adds no code for a refusal that sends none', async () => {
    stubFetch(() => reply(404, { error: 'Dataset not found' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.getLlmAgreement!('ds-1').catch((err) => err)

    expect('code' in refused).toBe(false)
    expect('destination' in refused).toBe(false)
  })
})

describe('createSelfHostedAdapter annotation assignments', () => {
  const assignment = {
    id: 't 1', annotator: 'u1', order: 1, status: 'done', confidence: 0,
    annotations: [], document_annotations: [{ id: -1, label: 'Void', confidence: 0, metadata: null }], document_relations: [],
  }
  const opened = {
    success: true,
    document: { name: 'Contracts, item 1', full_text: 'The contract is void.' },
    assignment,
    labels: ['Void', 'Valid'],
    annotation_level: 'document',
  }

  it('opens a task as an assignment with its text, labels and level', async () => {
    const calls = stubFetch(() => reply(200, opened))
    const result = await createSelfHostedAdapter({ apiUrl: '/api/' }).getAnnotationAssignment('t 1')
    expect(calls).toEqual([expect.objectContaining({ url: '/api/annotation/tasks/t%201/assignment', method: undefined })])
    expect(result).toEqual({
      document: opened.document,
      assignment,
      labels: ['Void', 'Valid'],
      annotationLevel: 'document',
      labelSource: null,
      fileLabel: null,
      hint: null,
    })
  })

  it("passes on where the label came from, the file's value and an NER hint", async () => {
    stubFetch(() => reply(200, { ...opened, label_source: 'file', file_label: 'Void', hint: 'PERSON, ORG' }))
    const result = await createSelfHostedAdapter({ apiUrl: '/api' }).getAnnotationAssignment('t1')
    expect(result).toMatchObject({ labelSource: 'file', fileLabel: 'Void', hint: 'PERSON, ORG' })
  })

  it('reads labelled items a page at a time, filtered by label', async () => {
    const tasks = [{ id: 't2', item_index: 1, annotation_label: 'Void', status: 'annotated', label_source: 'file' }]
    const calls = stubFetch(() => reply(200, { success: true, tasks, count: 1, total: 7 }))
    const result = await createSelfHostedAdapter({ apiUrl: '/api' }).pageAnnotationTasks!('p1', {
      status: 'annotated', datasetId: 'd1', label: 'Void', includeHoldout: true, limit: 1, offset: 3,
    })
    expect(calls[0].url).toBe('/api/annotation/projects/p1/tasks?status=annotated&dataset_id=d1&label=Void&include_holdout=1&limit=1&offset=3')
    expect(result).toEqual({ tasks, total: 7 })
  })

  it('saves an assignment with PUT and returns the task', async () => {
    const task = { id: 't 1', annotation_label: 'Void', status: 'annotated' }
    const calls = stubFetch(() => reply(200, { success: true, task }))
    const result = await createSelfHostedAdapter({ apiUrl: '/api' }).saveAnnotationAssignment('t 1', assignment)
    expect(calls).toEqual([expect.objectContaining({ url: '/api/annotation/tasks/t%201/assignment', method: 'PUT', body: assignment })])
    expect(result).toEqual(task)
  })

  it('passes on the reason an assignment is refused', async () => {
    stubFetch(() => reply(400, { success: false, error: 'Choose only one label for this item.' }))
    await expect(createSelfHostedAdapter({ apiUrl: '/api' }).saveAnnotationAssignment('t1', assignment)).rejects.toThrow(
      'Choose only one label for this item.',
    )
  })
})

describe('createSelfHostedAdapter summarization methods', () => {
  const queued = { request_id: 'r1', status: 'queued', progress: 0, summarized_text: null, error: null }

  it('queues a summary with the request as given, and the bearer token', async () => {
    const calls = stubFetch(() => reply(202, queued))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api/', getAuthToken: () => 't' })
    const request = { input_text: 'The tenant shall pay rent.', summary_length: 120, priority: { relevance: 0.8, readability: 0.3 }, model: 'lsa' }

    await expect(adapter.summarize!(request)).resolves.toEqual(queued)
    expect(calls).toEqual([{ url: '/api/summarize', token: 'Bearer t', method: 'POST', body: request }])
  })

  it('leaves out what the user did not choose, so the server picks its defaults', async () => {
    const calls = stubFetch(() => reply(202, queued))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    await adapter.summarize!({ input_text: 'Text.', model: undefined })

    expect(calls[0].body).toEqual({ input_text: 'Text.' })
  })

  it('reads a job by its request id', async () => {
    const complete = { request_id: 'r 1', status: 'complete', progress: 100, summarized_text: 'Rent is due.', error: null }
    const calls = stubFetch(() => reply(200, complete))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 't' })

    await expect(adapter.getSummarizationJob!('r 1')).resolves.toEqual(complete)
    expect(calls).toEqual([{ url: '/api/summarize/r%201', token: 'Bearer t', method: undefined, body: undefined }])
  })

  it('reads the models on offer', async () => {
    const models = {
      default: 'lex_rank',
      abstractive_available: false,
      extractive: [{ id: 'lex_rank', label: 'LexRank', description: 'Graph-based.' }],
      abstractive: [{ id: 'hf:facebook/bart-large-cnn', label: 'BART', description: 'Abstractive.' }],
    }
    const calls = stubFetch(() => reply(200, models))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api', getAuthToken: () => 't' })

    await expect(adapter.getSummarizationModels!()).resolves.toEqual(models)
    expect(calls).toEqual([expect.objectContaining({ url: '/api/summarize/models', token: 'Bearer t', method: undefined })])
  })

  it('rejects invalid input with the server message and status', async () => {
    stubFetch(() => reply(400, { error: 'input_text is required.' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.summarize!({ input_text: '' }).catch((err) => err)

    expect(refused).toBeInstanceOf(Error)
    expect(refused.message).toBe('input_text is required.')
    expect(refused.status).toBe(400)
  })

  it('reports an unknown or expired request as a 404', async () => {
    stubFetch(() => reply(404, { error: 'Summarization request not found.' }))
    const adapter = createSelfHostedAdapter({ apiUrl: '/api' })

    const refused = await adapter.getSummarizationJob!('gone').catch((err) => err)

    expect(refused.message).toBe('Summarization request not found.')
    expect(refused.status).toBe(404)
  })

  it('retries a poll once with the refreshed token when the token has expired', async () => {
    let token = 'stale'
    const calls = stubFetch((_url, init) =>
      (init.headers as Record<string, string>).Authorization === 'Bearer fresh' ? reply(200, queued) : reply(401, { error: 'Access token has expired.' }),
    )
    const adapter = createSelfHostedAdapter({
      apiUrl: '/api',
      getAuthToken: () => token,
      refreshAuthToken: async () => (token = 'fresh'),
    })

    await expect(adapter.getSummarizationJob!('r1')).resolves.toEqual(queued)
    expect(calls.map((c) => c.token)).toEqual(['Bearer stale', 'Bearer fresh'])
  })
})

describe('counting labels in one read (BAIGLE #224)', () => {
  it('reads the label counts from the queue stats', async () => {
    const calls = stubFetch(() =>
      reply(200, { success: true, stats: { total: 9, pending: 4, annotated: 5, skipped: 0, percentage_complete: 55, label_counts: { Civil: 3, Tort: 2 } } }),
    )
    const counts = await createSelfHostedAdapter({ apiUrl: '/api' }).getAnnotationLabelCounts!('p1', 'd 1')
    expect(calls[0].url).toBe('/api/annotation/projects/p1/queue/stats?dataset_id=d+1')
    expect(counts).toEqual({ Civil: 3, Tort: 2 })
  })

  it('answers null when an older server leaves the counts out', async () => {
    stubFetch(() => reply(200, { success: true, stats: { total: 9, pending: 4, annotated: 5, skipped: 0, percentage_complete: 55 } }))
    await expect(createSelfHostedAdapter({ apiUrl: '/api' }).getAnnotationLabelCounts!('p1', 'd1')).resolves.toBeNull()
  })

  it('answers null when the counts come as a list, not by label', async () => {
    stubFetch(() => reply(200, { success: true, stats: { total: 9, label_counts: [3, 2] } }))
    await expect(createSelfHostedAdapter({ apiUrl: '/api' }).getAnnotationLabelCounts!('p1', 'd1')).resolves.toBeNull()
  })
})

describe('too many requests (BAIGLE #224)', () => {
  const failure = async () => {
    try {
      await createSelfHostedAdapter({ apiUrl: '/api' }).listDatasets()
    } catch (err) {
      return err as Error & { status?: number; retryAfter?: number }
    }
    throw new Error('expected a failure')
  }

  it('says to wait a minute when the server gives no reason and no wait', async () => {
    stubFetch(() => new Response('Too Many Requests', { status: 429, statusText: 'TOO MANY REQUESTS' }))
    const err = await failure()
    expect(err.message).toBe('Too many requests just now. Wait a minute and try again.')
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBeUndefined()
  })

  it('says how many minutes to wait from Retry-After, rounded up', async () => {
    stubFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '125' } }))
    const err = await failure()
    expect(err.message).toBe('Too many requests just now. Try again in 3 minutes.')
    expect(err.retryAfter).toBe(125)
  })

  it('says 1 minute for a short wait', async () => {
    stubFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '20' } }))
    expect((await failure()).message).toBe('Too many requests just now. Try again in 1 minute.')
  })

  it('keeps the server’s own reason', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'Slow down a little.' }), { status: 429, headers: { 'Retry-After': '60' } }))
    const err = await failure()
    expect(err.message).toBe('Slow down a little.')
    expect(err.retryAfter).toBe(60)
  })

  it('takes the wait from the body’s retry_after when there is no Retry-After', async () => {
    stubFetch(() => new Response(JSON.stringify({ code: 'rate_limited', retry_after: 150 }), { status: 429 }))
    const err = await failure()
    expect(err.message).toBe('Too many requests just now. Try again in 3 minutes.')
    expect(err.retryAfter).toBe(150)
  })

  it('takes the body’s retry_after when Retry-After can’t be read', async () => {
    stubFetch(() => new Response(JSON.stringify({ retry_after: 30 }), { status: 429, headers: { 'Retry-After': 'soon' } }))
    expect((await failure()).retryAfter).toBe(30)
  })

  it('reads a Retry-After given as an HTTP date', async () => {
    const at = new Date(Date.now() + 125_000).toUTCString()
    stubFetch(() => new Response('', { status: 429, headers: { 'Retry-After': at } }))
    const err = await failure()
    // An HTTP date has whole seconds, so up to a second less than 125.
    expect(err.retryAfter).toBeGreaterThanOrEqual(124)
    expect(err.retryAfter).toBeLessThanOrEqual(125)
    expect(err.message).toBe('Too many requests just now. Try again in 3 minutes.')
  })

  it('names a 429 without a code rate_limited, so callers keyed on codes keep the wait', async () => {
    stubFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '60' } }))
    const err = (await failure()) as Error & { code?: string }
    expect(err.code).toBe('rate_limited')
  })

  it.each([['-1'], ['1.5']])('ignores a Retry-After of %s and takes the body\'s wait', async (header) => {
    stubFetch(() => new Response(JSON.stringify({ retry_after: 180 }), { status: 429, headers: { 'Retry-After': header } }))
    const err = await failure()
    expect(err.retryAfter).toBe(180)
    expect(err.message).toBe('Too many requests just now. Try again in 3 minutes.')
  })

  it('says hours for a wait longer than an hour and a half', async () => {
    stubFetch(() => new Response('', { status: 429, headers: { 'Retry-After': '86400' } }))
    expect((await failure()).message).toBe('Too many requests just now. Try again in 24 hours.')
  })

  it('still says why and how long to wait when the body is JSON null', async () => {
    stubFetch(() => new Response('null', { status: 429, headers: { 'Retry-After': '60' } }))
    const err = await failure()
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBe(60)
    expect(err.message).toBe('Too many requests just now. Try again in 1 minute.')
  })

  it.each([['a string', '60'], ['a negative number', -5], ['null', null]])('ignores a retry_after that is %s', async (_, retryAfter) => {
    stubFetch(() => new Response(JSON.stringify({ retry_after: retryAfter }), { status: 429 }))
    const err = await failure()
    expect(err.retryAfter).toBeUndefined()
    expect(err.message).toBe('Too many requests just now. Wait a minute and try again.')
  })

  it('leaves other failures as they were', async () => {
    stubFetch(() => new Response('', { status: 500, statusText: 'Internal Server Error' }))
    expect((await failure()).message).toBe('Request failed: 500 Internal Server Error')
  })
})

describe("the AI provider's own rate limit (BAIGLE #225)", () => {
  const failure = async () => {
    try {
      await createSelfHostedAdapter({ apiUrl: '/api' }).createLlmSuggestions!('ds-1', ['t1'])
    } catch (err) {
      return err as Error & { status?: number; retryAfter?: number; code?: string; daily?: boolean }
    }
    throw new Error('expected a failure')
  }

  it("keeps the provider's code, the wait and whether it is the daily cap, with the server's words", async () => {
    const body = { error: 'This free model allows 50 requests a day on OpenRouter. That is used up for today.', code: 'provider_rate_limited', retry_after: 3600, daily: true }
    stubFetch(() => new Response(JSON.stringify(body), { status: 429, headers: { 'Retry-After': '3600' } }))
    const err = await failure()
    expect(err.code).toBe('provider_rate_limited')
    expect(err.status).toBe(429)
    expect(err.retryAfter).toBe(3600)
    expect(err.daily).toBe(true)
    expect(err.message).toBe(body.error)
  })

  it('marks a per-minute limit as not daily', async () => {
    stubFetch(() => new Response(JSON.stringify({ error: 'Wait.', code: 'provider_rate_limited', retry_after: 20, daily: false }), { status: 429 }))
    const err = await failure()
    expect(err.daily).toBe(false)
    expect(err.retryAfter).toBe(20)
  })

  it("names the provider, not this platform, when the server gives no words", async () => {
    stubFetch(() => new Response(JSON.stringify({ code: 'provider_rate_limited', retry_after: 120, daily: false }), { status: 429 }))
    const err = await failure()
    expect(err.message).not.toContain('Too many requests just now')
    expect(err.message).toBe('The AI provider is limiting requests. Try again in 2 minutes.')
  })

  it('gives a long per-minute wait in hours, as the platform\'s own limit does (BAIGLE #225 council)', async () => {
    stubFetch(() => new Response(JSON.stringify({ code: 'provider_rate_limited', retry_after: 7200, daily: false }), { status: 429 }))
    expect((await failure()).message).toBe('The AI provider is limiting requests. Try again in 2 hours.')
    stubFetch(() => new Response(JSON.stringify({ code: 'provider_rate_limited', retry_after: 90 * 60, daily: false }), { status: 429 }))
    expect((await failure()).message).toBe('The AI provider is limiting requests. Try again in 90 minutes.')
  })

  it('says the daily allowance is used up when the server gives no words for the daily cap', async () => {
    stubFetch(() => new Response(JSON.stringify({ code: 'provider_rate_limited', retry_after: null, daily: true }), { status: 429 }))
    expect((await failure()).message).toBe("The AI provider's daily allowance for this model is used up. Try again tomorrow.")
  })
})
