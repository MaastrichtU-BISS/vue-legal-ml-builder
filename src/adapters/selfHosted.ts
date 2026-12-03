import type {
  ActiveLearningSettings,
  ActiveLearningStartOptions,
  ActiveLearningState,
  AnnotationAssignment,
  AnnotationTask,
  Dataset,
  DatasetUploadMeta,
  EdaResult,
  ExplanationResult,
  Id,
  LlmAgreement,
  LlmEstimate,
  LlmJob,
  LlmPrompt,
  LlmRefusalError,
  LlmStatus,
  LlmSuggestion,
  LlmSuggestionBatch,
  MLAdapter,
  MlModel,
  ModelCatalog,
  ModelFit,
  ModelComparison,
  ParameterComparisonPoint,
  PredictionResult,
  RefusalError,
  SummarizationError,
  SummarizationJob,
  SummarizationModels,
  SummarizationRequest,
  TrainingJob,
  TrainingMetricPoint,
} from '../types'

export interface SelfHostedAdapterOptions {
  /** Base URL of the host app's API, e.g. "/api" or "https://app.example.com/api". */
  apiUrl: string
  /** Called on every request to get the current bearer token; return null/undefined to omit it. */
  getAuthToken?: () => string | null | undefined
  /** Called when a request comes back 401; return a fresh token to retry it once, or nothing to give up. */
  refreshAuthToken?: () => Promise<string | null | undefined>
}

function buildHeaders(getAuthToken?: () => string | null | undefined, extra: HeadersInit = {}): HeadersInit {
  const headers: Record<string, string> = { ...(extra as Record<string, string>) }
  const token = getAuthToken?.()
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

/** Seconds to wait: from a Retry-After header, given in seconds or as an HTTP
 * date, else from the body's numeric `retry_after`; undefined when none is readable. */
function retryAfterSeconds(res: Response, data: { retry_after?: unknown }): number | undefined {
  const value = res.headers?.get?.('Retry-After')?.trim()
  if (value && /^\d+$/.test(value)) return Number(value)
  // An HTTP date names its day and month; a number that isn't whole seconds is no wait.
  const at = value && /[A-Za-z]/.test(value) ? Date.parse(value) : NaN
  if (Number.isFinite(at)) return Math.max(0, Math.ceil((at - Date.now()) / 1000))
  const fromBody = data?.retry_after
  return typeof fromBody === 'number' && Number.isFinite(fromBody) && fromBody >= 0 ? fromBody : undefined
}

/** A 429 the server didn't explain, in plain words. */
function tooManyRequestsMessage(retryAfter?: number): string {
  if (retryAfter === undefined) return 'Too many requests just now. Wait a minute and try again.'
  // As the host words it: minutes up to an hour and a half, then hours.
  if (retryAfter > 90 * 60) return `Too many requests just now. Try again in ${Math.ceil(retryAfter / 3600)} hours.`
  const minutes = Math.max(1, Math.ceil(retryAfter / 60))
  return `Too many requests just now. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
}

/** The AI provider's own rate limit, when the server gave no words for it:
 * never worded as this platform's "Too many requests". */
function providerLimitMessage(retryAfter: number | undefined, daily: boolean): string {
  if (daily) return "The AI provider's daily allowance for this model is used up. Try again tomorrow."
  if (retryAfter === undefined) return 'The AI provider is limiting requests. Wait a minute and try again.'
  // Worded as tooManyRequestsMessage: minutes up to an hour and a half, then hours.
  if (retryAfter > 90 * 60) return `The AI provider is limiting requests. Try again in ${Math.ceil(retryAfter / 3600)} hours.`
  const minutes = Math.max(1, Math.ceil(retryAfter / 60))
  return `The AI provider is limiting requests. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}.`
}

async function parseOrThrow(res: Response) {
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throwRefusal(res, data && typeof data === 'object' ? data : {})
  return data
}

/** The error for a refused request. A body that isn't an object (a JSON null)
 * reads as no body, so the status and the wait still reach the caller. */
function throwRefusal(res: Response, data: Record<string, any>): never {
  const retryAfter = res.status === 429 ? retryAfterSeconds(res, data) : undefined
  // The AI provider's limit (BAIGLE #225), not this platform's.
  const provider = data.code === 'provider_rate_limited'
  const daily = provider && data.daily === true
  const fallback = provider
    ? providerLimitMessage(retryAfter, daily)
    : res.status === 429 ? tooManyRequestsMessage(retryAfter) : `Request failed: ${res.status} ${res.statusText}`
  const error: RefusalError & LlmRefusalError & SummarizationError = new Error(data.error || fallback)
  error.status = res.status
  if (retryAfter !== undefined) error.retryAfter = retryAfter
  if (typeof data.field === 'string') error.field = data.field
  if (typeof data.code === 'string') error.code = data.code
  // A 429 from a proxy has no code: name it, so callers keyed on codes keep the wait.
  else if (res.status === 429) error.code = 'rate_limited'
  if (typeof data.destination === 'string') error.destination = data.destination
  if (provider) error.daily = daily
  throw error
}

export function createSelfHostedAdapter(opts: SelfHostedAdapterOptions): MLAdapter {
  const base = opts.apiUrl.replace(/\/$/, '')
  const { getAuthToken, refreshAuthToken } = opts
  let refreshing: Promise<string | null | undefined> | null = null

  // One refresh serves every request that expired together.
  function refreshOnce() {
    refreshing ??= refreshAuthToken!().finally(() => {
      refreshing = null
    })
    return refreshing
  }

  async function send(path: string, init: RequestInit = {}, headers: HeadersInit = {}) {
    const url = `${base}${path}`
    const res = await fetch(url, { ...init, headers: buildHeaders(getAuthToken, headers) })
    if (res.status !== 401 || !refreshAuthToken) return res
    const token = await refreshOnce()
    return token ? fetch(url, { ...init, headers: buildHeaders(() => token, headers) }) : res
  }

  function get(path: string) {
    return send(path).then(parseOrThrow)
  }

  function del(path: string) {
    return send(path, { method: 'DELETE' }).then(parseOrThrow)
  }

  function put(path: string, body: unknown) {
    return send(path, { method: 'PUT', body: JSON.stringify(body) }, { 'Content-Type': 'application/json' }).then(parseOrThrow)
  }

  function post(path: string, body?: unknown) {
    return send(
      path,
      { method: 'POST', body: body !== undefined ? JSON.stringify(body) : undefined },
      { 'Content-Type': 'application/json' },
    ).then(parseOrThrow)
  }

  return {
    // Datasets
    async listDatasets(): Promise<Dataset[]> {
      const data = await get('/datasets/')
      return data.datasets
    },
    async getDataset(id: Id): Promise<Dataset> {
      const data = await get(`/datasets/${id}`)
      return data.dataset
    },
    async setDatasetLabels(datasetId: Id, labels: string[]): Promise<Dataset> {
      const data = await put(`/datasets/${datasetId}/label-set`, { labels })
      return data.dataset
    },
    async uploadDataset(file: File, meta: DatasetUploadMeta): Promise<Dataset> {
      const formData = new FormData()
      formData.append('file', file)
      formData.append('name', meta.name)
      formData.append('task_type', meta.task_type)
      if (meta.description) formData.append('description', meta.description)
      if (meta.annotation_mode !== undefined) formData.append('annotation_mode', String(meta.annotation_mode))
      if (meta.labels?.length) formData.append('labels', meta.labels.join(','))

      const res = await send('/datasets/upload', { method: 'POST', body: formData })
      const data = await parseOrThrow(res)
      return data.dataset
    },
    async deleteDataset(id: Id): Promise<void> {
      await del(`/datasets/${id}`)
    },
    async getEdaData(datasetId: Id): Promise<EdaResult> {
      return get(`/datasets/${datasetId}/eda`)
    },

    // Models
    async listModels(datasetId?: Id): Promise<MlModel[]> {
      const query = datasetId ? `?dataset_id=${encodeURIComponent(String(datasetId))}` : ''
      const data = await get(`/models/${query}`)
      return data.models
    },
    async getModel(id: Id): Promise<MlModel> {
      const data = await get(`/models/${id}`)
      return data.model
    },
    async getAvailableModelTypes(taskType?: string): Promise<ModelCatalog> {
      const query = taskType ? `?task_type=${encodeURIComponent(taskType)}` : ''
      const data = await get(`/models/available${query}`)
      return taskType ? { [taskType]: data.models } : data.models
    },
    async getModelFit(datasetId: Id): Promise<ModelFit> {
      return get(`/models/available?dataset_id=${encodeURIComponent(datasetId)}`)
    },
    async createModel(config): Promise<MlModel> {
      const data = await post('/models/', config)
      return data.model
    },
    async updateModel(id, changes): Promise<MlModel> {
      const data = await put(`/models/${id}`, changes)
      return data.model
    },
    async deleteModel(id: Id): Promise<void> {
      await del(`/models/${id}`)
    },

    // Training
    async startTraining(modelId: Id, options = {}): Promise<{ job_id: Id }> {
      const data = await post('/training/start', { model_id: modelId, ...options })
      return { job_id: data.job_id }
    },
    async getTrainingStatus(jobId: Id): Promise<{ job: TrainingJob; model: MlModel | null }> {
      return get(`/training/status/${jobId}`)
    },
    async stopTraining(jobId: Id): Promise<void> {
      await post(`/training/stop/${jobId}`)
    },
    async getTrainingMetrics(jobId: Id, sinceStep = -1): Promise<TrainingMetricPoint[]> {
      const data = await get(`/training/${jobId}/metrics?since_step=${sinceStep}`)
      return data.points
    },

    // Predict / explain
    async predict(modelId: Id, texts: string[]): Promise<PredictionResult[]> {
      const data = await post(`/models/${modelId}/predict`, { texts })
      return data.predictions
    },
    async explain(modelId: Id, text: string, method: 'lime' | 'shap' = 'lime'): Promise<ExplanationResult> {
      const started = await post(`/models/${modelId}/explain`, { text, method })
      const explanationId = started.explanation_id

      // Explanation is generated asynchronously by the worker — poll until ready.
      for (let attempt = 0; attempt < 60; attempt++) {
        const result = await get(`/models/explanations/${explanationId}`)
        if (result.status !== 'processing') return result.explanation ?? result
        await new Promise((resolve) => setTimeout(resolve, 1000))
      }
      throw new Error('Explanation timed out')
    },

    // Visualization
    async getModelPerformance(modelId: Id) {
      return get(`/visualization/model-performance/${modelId}`)
    },
    async getConfusionMatrix(modelId: Id) {
      return get(`/visualization/confusion-matrix/${modelId}`)
    },
    async compareModels(modelIds: Id[], name: string): Promise<ModelComparison> {
      const data = await post('/visualization/model-comparison', { name, model_ids: modelIds })
      return data.comparison
    },
    async getParameterComparison(modelType: string, metric: string): Promise<ParameterComparisonPoint[]> {
      const data = await get(
        `/visualization/parameter-comparison?model_type=${encodeURIComponent(modelType)}&metric=${encodeURIComponent(metric)}`,
      )
      return data.points
    },

    // Annotation
    async getNextAnnotationTask(projectId: Id, datasetId?: Id, options?: { holdout?: boolean }) {
      const params = new URLSearchParams()
      if (datasetId) params.set('dataset', String(datasetId))
      if (options?.holdout) params.set('holdout', '1')
      const query = params.toString() ? `?${params}` : ''
      const data = await get(`/annotation/projects/${projectId}/queue/next${query}`)
      return { task: data.task, stats: data.stats }
    },
    async saveAnnotation(taskId: Id, label: unknown): Promise<AnnotationTask> {
      const data = await post(`/annotation/tasks/${taskId}/save`, { annotation_label: label })
      return data.task
    },
    async getAnnotationAssignment(taskId: Id): Promise<AnnotationAssignment> {
      const data = await get(`/annotation/tasks/${encodeURIComponent(String(taskId))}/assignment`)
      return {
        document: data.document,
        assignment: data.assignment,
        labels: data.labels ?? [],
        annotationLevel: data.annotation_level ?? null,
        labelSource: data.label_source ?? null,
        fileLabel: data.file_label ?? null,
        hint: data.hint ?? null,
      }
    },
    async saveAnnotationAssignment(taskId: Id, assignment): Promise<AnnotationTask> {
      const data = await put(`/annotation/tasks/${encodeURIComponent(String(taskId))}/assignment`, assignment)
      return data.task
    },
    async skipAnnotation(taskId: Id): Promise<AnnotationTask> {
      const data = await post(`/annotation/tasks/${taskId}/skip`)
      return data.task
    },
    async listAnnotationTasks(projectId: Id, filter): Promise<AnnotationTask[]> {
      const params = new URLSearchParams()
      if (filter.status) params.set('status', filter.status)
      if (filter.datasetId) params.set('dataset_id', String(filter.datasetId))
      const data = await get(`/annotation/projects/${projectId}/tasks?${params}`)
      return data.tasks
    },
    async pageAnnotationTasks(projectId: Id, filter) {
      const params = new URLSearchParams()
      if (filter.status) params.set('status', filter.status)
      if (filter.datasetId) params.set('dataset_id', String(filter.datasetId))
      if (filter.label) params.set('label', filter.label)
      if (filter.includeHoldout) params.set('include_holdout', '1')
      if (filter.limit !== undefined) params.set('limit', String(filter.limit))
      if (filter.offset !== undefined) params.set('offset', String(filter.offset))
      const data = await get(`/annotation/projects/${projectId}/tasks?${params}`)
      return { tasks: data.tasks, total: data.total ?? data.tasks.length }
    },
    async getAnnotationLabelCounts(projectId: Id, datasetId: Id) {
      const params = new URLSearchParams({ dataset_id: String(datasetId) })
      const data = await get(`/annotation/projects/${projectId}/queue/stats?${params}`)
      const counts = data?.stats?.label_counts
      return counts && typeof counts === 'object' && !Array.isArray(counts) ? (counts as Record<string, number>) : null
    },

    // Active learning
    async getActiveLearningSettings(): Promise<ActiveLearningSettings> {
      return get('/active-learning/settings')
    },
    async getActiveLearningState(datasetId: Id): Promise<ActiveLearningState | { active: false }> {
      return get(`/active-learning/datasets/${datasetId}`)
    },
    async startActiveLearning(datasetId: Id, options: ActiveLearningStartOptions): Promise<ActiveLearningState> {
      return post(`/active-learning/datasets/${datasetId}/start`, options)
    },
    async estimateActiveLearningSeed(datasetId: Id, options): Promise<LlmEstimate> {
      return post(`/active-learning/datasets/${datasetId}/seed-estimate`, options)
    },
    async setActiveLearningStrategy(datasetId: Id, strategy: string): Promise<ActiveLearningState> {
      return put(`/active-learning/datasets/${datasetId}/strategy`, { strategy })
    },
    async correctActiveLearningLabel(datasetId: Id, from: string, to: string): Promise<ActiveLearningState> {
      return put(`/active-learning/datasets/${datasetId}/labels`, { from, to })
    },
    async retrainActiveLearning(datasetId: Id): Promise<{ job_id: Id | null }> {
      const data = await post(`/active-learning/datasets/${datasetId}/retrain`)
      return { job_id: data.job_id }
    },
    async verifyActiveLearning(datasetId: Id): Promise<void> {
      await post(`/active-learning/datasets/${datasetId}/verify`)
    },

    // LLM assistance
    async getLlmStatus(datasetId?: Id): Promise<LlmStatus> {
      const query = datasetId ? `?dataset_id=${encodeURIComponent(String(datasetId))}` : ''
      return get(`/llm/status${query}`)
    },
    async saveLlmKey(key) {
      return put('/llm/key', key)
    },
    async deleteLlmKey(): Promise<void> {
      await del('/llm/key')
    },
    async listLlmModels(request) {
      return post('/llm/models', request)
    },
    async acknowledgeLlmDestination(datasetId: Id, destination: string) {
      return post(`/llm/datasets/${datasetId}/acknowledgement`, { destination })
    },
    async getLlmPrompt(datasetId: Id): Promise<LlmPrompt> {
      return get(`/llm/datasets/${datasetId}/prompt`)
    },
    async updateLlmPrompt(datasetId: Id, prompt): Promise<LlmPrompt> {
      return put(`/llm/datasets/${datasetId}/prompt`, prompt)
    },
    async createLlmSuggestions(datasetId: Id, taskIds: Id[]): Promise<LlmSuggestionBatch> {
      return post(`/llm/datasets/${datasetId}/suggestions`, { task_ids: taskIds })
    },
    async listLlmSuggestions(datasetId: Id, status?: string): Promise<LlmSuggestion[]> {
      const query = status ? `?status=${encodeURIComponent(status)}` : ''
      const data = await get(`/llm/datasets/${datasetId}/suggestions${query}`)
      return data.suggestions
    },
    async confirmLlmSuggestion(suggestionId: Id, label?: string) {
      return post(`/llm/suggestions/${suggestionId}/confirm`, label === undefined ? {} : { label })
    },
    async rejectLlmSuggestion(suggestionId: Id): Promise<LlmSuggestion> {
      const data = await post(`/llm/suggestions/${suggestionId}/reject`)
      return data.suggestion
    },
    async getLlmAgreement(datasetId: Id): Promise<LlmAgreement> {
      return get(`/llm/datasets/${datasetId}/agreement`)
    },
    async bulkAcceptLlmSuggestions(datasetId: Id) {
      return post(`/llm/datasets/${datasetId}/bulk-accept`)
    },
    async estimateLlmAnnotation(datasetId: Id, taskIds?: Id[]): Promise<LlmEstimate> {
      return post(`/llm/datasets/${datasetId}/annotate/estimate`, taskIds ? { task_ids: taskIds } : {})
    },
    // The backend refuses a job the client has not confirmed the estimate for.
    async startLlmAnnotation(datasetId: Id, taskIds?: Id[], queuePrefix?: Id[], queueCount?: number) {
      return post(`/llm/datasets/${datasetId}/annotate`, {
        ...(taskIds ? { task_ids: taskIds } : {}),
        ...(queuePrefix ? { queue_prefix: queuePrefix } : {}),
        ...(queueCount !== undefined ? { queue_count: queueCount } : {}),
        confirm_estimate: true,
      })
    },
    async getLlmJob(jobId: Id): Promise<LlmJob> {
      return get(`/llm/jobs/${jobId}`)
    },

    // Summarization. The request is queued; the job is then polled.
    async summarize(request: SummarizationRequest): Promise<SummarizationJob> {
      return post('/summarize', request)
    },
    async getSummarizationJob(requestId: string): Promise<SummarizationJob> {
      return get(`/summarize/${encodeURIComponent(requestId)}`)
    },
    async getSummarizationModels(): Promise<SummarizationModels> {
      return get('/summarize/models')
    },
  }
}
