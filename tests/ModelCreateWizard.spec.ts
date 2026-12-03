import { beforeEach, mount, flushPromises } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import ModelCreateWizard from '../src/components/ModelCreateWizard.vue'
import { createTestAdapter } from './testAdapter'
import type { Dataset } from '../src/types'

function dataset(overrides: Partial<Dataset> = {}): Dataset {
  return {
    id: 'ds-1',
    user_id: 'u1',
    name: 'Contracts',
    file_path: '/tmp/x.csv',
    row_count: 100,
    columns: [],
    task_type: 'classification',
    dataset_type: 'training',
    annotation_progress: 0,
    annotated_count: 0,
    total_count: 0,
    created_at: '',
    updated_at: '',
    ...overrides,
  }
}

describe('ModelCreateWizard', () => {
  it('loads datasets on mount and pre-selects one via the datasetId prop', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    // Selecting the dataset reveals step 2 (model type selection).
    expect(wrapper.text()).toContain('Select model type')
    expect(wrapper.text()).toContain('Logistic Regression')
  })

  it('only shows model types valid for the dataset task_type', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'clustering' })]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.text()).toContain('K-Means Clustering')
    expect(wrapper.text()).not.toContain('Support Vector Machine')
  })

  it('names the task type in words, never the raw value', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset({ row_count: 1567 })]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.find('select option:nth-child(2)').text()).toBe('Contracts (1,567 rows, text classification)')
    expect(wrapper.text()).toContain('Available models for text classification tasks.')
  })

  it('shows only the chosen model until asked for the rest', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.findAll('.vmlb-model-card').map((c) => c.find('h3').text())).toEqual(['Logistic Regression'])

    await wrapper.find('.vmlb-show-models').trigger('click')

    expect(wrapper.text()).toContain('Support Vector Machine')
    expect(wrapper.findAll('.vmlb-model-card').length).toBeGreaterThan(1)
  })

  it('marks the selected model card with a check, and Space or Enter on a card selects it', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()
    await wrapper.find('.vmlb-show-models').trigger('click')

    const selected = wrapper.find('.vmlb-model-card.vmlb-selected')
    expect(selected.attributes('aria-current')).toBe('true')
    expect(selected.find('.vmlb-badge svg').exists()).toBe(true)
    const others = wrapper.findAll('.vmlb-model-card:not(.vmlb-selected)')
    expect(others.length).toBeGreaterThan(0)
    expect(others.every((c) => c.attributes('aria-current') === undefined)).toBe(true)

    await others[0].trigger('keydown', { key: ' ' })
    expect(others[0].classes()).toContain('vmlb-selected')
    // Enter on the card's own details button is the button's, it does not select the card.
    const next = wrapper.findAll('.vmlb-model-card:not(.vmlb-selected)')[0]
    await next.find('.vmlb-link-btn').trigger('keydown', { key: 'Enter' })
    expect(next.classes()).not.toContain('vmlb-selected')
  })

  it('keeps every model on show while the user compares them', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()
    await wrapper.find('.vmlb-show-models').trigger('click')
    const count = wrapper.findAll('.vmlb-model-card').length

    await wrapper.findAll('.vmlb-model-card').find((c) => c.text().includes('Support Vector Machine'))!.trigger('click')

    expect(wrapper.findAll('.vmlb-model-card').length).toBe(count)
  })

  it('opens the model step on the guide questions, with a way to choose a model myself', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.find('details.vmlb-chooser').exists()).toBe(false)
    expect(wrapper.find('.vmlb-guide-tree').text()).toContain('What matters most to you?')
    expect(wrapper.find('.vmlb-show-models').text()).toBe('Choose a model myself')
  })

  it('swaps the questions for the full grid, and back', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    await wrapper.find('.vmlb-show-models').trigger('click')
    expect(wrapper.find('.vmlb-guide-tree').exists()).toBe(false)
    expect(wrapper.findAll('.vmlb-model-card').length).toBe(7)

    await wrapper.find('.vmlb-show-guide').trigger('click')
    expect(wrapper.find('.vmlb-guide-tree').exists()).toBe(true)
    expect(wrapper.findAll('.vmlb-model-card').map((c) => c.find('h3').text())).toEqual(['Logistic Regression'])
  })

  it('says plainly when the task type has no Model to train yet', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'regression' })]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.find('.vmlb-no-models').text()).toBe('A Model cannot be trained for regression yet. Choose a Dataset with another task type.')
    expect(wrapper.find('.vmlb-model-card').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Configure model')
  })

  it('offers the NER models for a named-entity Dataset', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'ner' })]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.find('.vmlb-model-card.vmlb-selected').text()).toContain('LegalBERT (entities)')
    await wrapper.find('.vmlb-show-models').trigger('click')

    expect(wrapper.findAll('.vmlb-model-card').map((c) => c.find('h3').text())).toEqual([
      'LegalBERT (entities)',
      'DistilBERT (entities)',
    ])
  })

  it('offers t5_small for a summarization Dataset', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'summarization' })]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    expect(wrapper.findAll('.vmlb-model-card').map((c) => c.find('h3').text())).toEqual(['T5 small (summaries)'])
    expect(wrapper.find('.vmlb-model-card.vmlb-selected').text()).toContain('T5 small (summaries)')
  })

  it('keeps the new model types the server lists instead of filtering them out', async () => {
    const adapter = createTestAdapter({
      listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'ner' })]),
      getAvailableModelTypes: vi.fn().mockResolvedValue({
        ner: {
          legalbert_ner: { name: 'LegalBERT (entities)', description: '', parameters: {} },
          distilbert_ner: { name: 'DistilBERT (entities)', description: '', parameters: {} },
        },
      }),
    })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()
    await wrapper.find('.vmlb-show-models').trigger('click')

    expect(wrapper.findAll('.vmlb-model-card').map((c) => c.find('h3').text())).toEqual([
      'LegalBERT (entities)',
      'DistilBERT (entities)',
    ])
  })

  it('populates default parameters when a model type is selected', async () => {
    const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    await wrapper.find('.vmlb-show-models').trigger('click')
    const svmCard = wrapper.findAll('[role="button"]').find((c) => c.text().includes('Support Vector Machine'))
    await svmCard!.trigger('click')

    expect(wrapper.text()).toContain('Configure model')
    const cInput = wrapper.find('input[type="number"]')
    expect((cInput.element as HTMLInputElement).value).toBe('1')
  })

  it('creates the model, queues training and emits created', async () => {
    const createdModel = { id: 'm-1' }
    const adapter = createTestAdapter({
      listDatasets: vi.fn().mockResolvedValue([dataset()]),
      createModel: vi.fn().mockResolvedValue(createdModel),
      startTraining: vi.fn().mockResolvedValue({ job_id: 'job-1' }),
    })
    const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
    await flushPromises()

    await wrapper.find('.vmlb-show-models').trigger('click')
    const svmCard = wrapper.findAll('[role="button"]').find((c) => c.text().includes('Support Vector Machine'))
    await svmCard!.trigger('click')

    await wrapper.find('#vmlb-model-name').setValue('My SVM')
    await wrapper.find('button.vmlb-btn-primary').trigger('click')
    await flushPromises()

    expect(adapter.createModel).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'My SVM', dataset_id: 'ds-1', model_type: 'svm' }),
    )
    // Create-and-train: training is queued automatically right after creation.
    expect(adapter.startTraining).toHaveBeenCalledWith('m-1')
    expect(wrapper.emitted('created')?.[0]).toEqual([createdModel, { trainingQueued: true }])
  })

  describe('when the backend refuses', () => {
    const scrollIntoView = vi.fn()
    beforeEach(() => {
      scrollIntoView.mockReset()
      Element.prototype.scrollIntoView = scrollIntoView // not in this test DOM
    })

    const message = 'Regularization Strength (C) must be at most 1000.'
    const mountRefused = async (
      createModel = vi.fn().mockRejectedValue(new Error(message)),
      options: { attachTo?: HTMLElement } = {},
    ) => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset(), dataset({ id: 'ds-2', name: 'Leases' })]),
        createModel,
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' }, ...options })
      await flushPromises()
      await wrapper.find('.vmlb-btn-primary').trigger('click')
      await flushPromises()
      return wrapper
    }
    const alertText = (wrapper: Awaited<ReturnType<typeof mountRefused>>) => wrapper.find('[role="alert"]').text()

    it('says so beside Create & train, not at the top of the form', async () => {
      const wrapper = await mountRefused()

      expect(wrapper.find('.vmlb-actions').element.previousElementSibling).toBe(wrapper.find('[role="alert"]').element)
      expect(alertText(wrapper)).toBe(message)
      expect(wrapper.text().split(message)).toHaveLength(2)
    })

    it('brings the buttons into view, as the alert above them pushes them down', async () => {
      const wrapper = await mountRefused()

      expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
      expect(scrollIntoView.mock.instances[0]).toBe(wrapper.find('.vmlb-actions').element)
    })

    it('keeps the alert in the page beforehand, so screen readers announce what arrives in it', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(wrapper.find('[role="alert"]').exists()).toBe(true)
      expect(wrapper.find('[role="alert"]').text()).toBe('')
    })

    it('clears when a setting changes', async () => {
      const wrapper = await mountRefused()

      await wrapper.find('.vmlb-param-input input[type="number"]').setValue(5)

      expect(alertText(wrapper)).toBe('')
    })

    it('clears when the name changes', async () => {
      const wrapper = await mountRefused()

      await wrapper.find('#vmlb-model-name').setValue('Another name')

      expect(alertText(wrapper)).toBe('')
    })

    it('clears when another model is chosen', async () => {
      const wrapper = await mountRefused()

      await wrapper.find('.vmlb-show-models').trigger('click')
      await wrapper.findAll('.vmlb-model-card').find((c) => c.text().includes('Support Vector Machine'))!.trigger('click')

      expect(alertText(wrapper)).toBe('')
    })

    it('clears when another dataset is chosen', async () => {
      const wrapper = await mountRefused()

      await wrapper.find('select').setValue(wrapper.find('select').findAll('option')[2].element.value)
      await flushPromises()

      expect(alertText(wrapper)).toBe('')
    })

    describe('and names a field', () => {
      const refuseField = (field: string) => vi.fn().mockRejectedValue(Object.assign(new Error(message), { field }))
      const advanced = (wrapper: Awaited<ReturnType<typeof mountRefused>>) =>
        wrapper.find<HTMLDetailsElement>('.vmlb-configure-form details').element
      // The number input for C, a select for Solver, and a boolean select for Naive Bayes.
      const control = (wrapper: Awaited<ReturnType<typeof mountRefused>>, label: string) =>
        wrapper.findAll('.vmlb-param-row').find((row) => row.find('.vmlb-link-btn').text() === label)!.find('input, select')

      it('marks that setting and points it at the alert', async () => {
        const wrapper = await mountRefused(refuseField('C'))

        const marked = control(wrapper, 'Regularisation (C)')
        expect(marked.attributes('aria-invalid')).toBe('true')
        const alert = wrapper.find('[role="alert"]')
        expect(alert.attributes('id')).toBeTruthy()
        expect(marked.attributes('aria-describedby')).toBe(alert.attributes('id'))
      })

      it('offers a way to that setting, so a phone user can reach it', async () => {
        const wrapper = await mountRefused(refuseField('C'), { attachTo: document.body })
        scrollIntoView.mockClear()

        await wrapper.find('[role="alert"] button').trigger('click')

        const marked = control(wrapper, 'Regularisation (C)')
        expect(wrapper.find('[role="alert"] button').text()).toBe('Go to Regularisation (C)')
        expect(scrollIntoView.mock.instances[0]).toBe(marked.element)
        expect(document.activeElement).toBe(marked.element)
        wrapper.unmount()
      })

      it('offers no such way when no field is named', async () => {
        const wrapper = await mountRefused()

        expect(wrapper.find('[role="alert"] button').exists()).toBe(false)
      })

      it('marks a setting that is a select as well', async () => {
        const wrapper = await mountRefused(refuseField('solver'))

        expect(control(wrapper, 'Solver').attributes('aria-invalid')).toBe('true')
        expect(control(wrapper, 'Regularisation (C)').attributes('aria-invalid')).toBeUndefined()
      })

      it('opens Advanced settings, where the setting is', async () => {
        const wrapper = await mountRefused(refuseField('C'))

        expect(advanced(wrapper).open).toBe(true)
      })

      it('opens Advanced settings before bringing the buttons into view, as it pushes them down', async () => {
        let openWhenScrolled = false
        scrollIntoView.mockImplementation(function () {
          openWhenScrolled = document.querySelector<HTMLDetailsElement>('.vmlb-configure-form details')?.open ?? false
        })
        const adapter = createTestAdapter({
          listDatasets: vi.fn().mockResolvedValue([dataset()]),
          createModel: refuseField('C'),
        })
        const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' }, attachTo: document.body })
        await flushPromises()
        await wrapper.find('.vmlb-btn-primary').trigger('click')
        await flushPromises()

        expect(openWhenScrolled).toBe(true)
        expect(scrollIntoView).toHaveBeenCalledTimes(1)
        wrapper.unmount()
      })

      it('keeps the alert directly above the buttons', async () => {
        const wrapper = await mountRefused(refuseField('C'))

        expect(wrapper.find('.vmlb-actions').element.previousElementSibling).toBe(wrapper.find('[role="alert"]').element)
        expect(alertText(wrapper)).toContain(message)
      })

      it('clears the mark on any change', async () => {
        const wrapper = await mountRefused(refuseField('solver'))

        await control(wrapper, 'Regularisation (C)').setValue(2)

        const solver = control(wrapper, 'Solver')
        expect(solver.attributes('aria-invalid')).toBeUndefined()
        expect(solver.attributes('aria-describedby')).toBeUndefined()
      })

      it('clears the mark during a retry', async () => {
        let refuse = (_: Error) => {}
        const createModel = vi.fn()
          .mockRejectedValueOnce(Object.assign(new Error(message), { field: 'C' }))
          .mockReturnValueOnce(new Promise((_, reject) => { refuse = reject }))
        const wrapper = await mountRefused(createModel)

        await wrapper.find('.vmlb-btn-primary').trigger('click')
        expect(control(wrapper, 'Regularisation (C)').attributes('aria-invalid')).toBeUndefined()

        refuse(Object.assign(new Error(message), { field: 'C' }))
        await flushPromises()
        expect(control(wrapper, 'Regularisation (C)').attributes('aria-invalid')).toBe('true')
      })

      it('leaves Advanced settings as they were for a setting not on the form', async () => {
        const wrapper = await mountRefused(refuseField('l1_ratio')) // shown only for elasticnet

        expect(advanced(wrapper).open).toBe(false)
        expect(wrapper.find('[aria-invalid]').exists()).toBe(false)
        expect(alertText(wrapper)).toBe(message)
      })
    })

    it('marks nothing and leaves Advanced settings shut when no field is named', async () => {
      const wrapper = await mountRefused()

      expect(wrapper.find('[aria-invalid]').exists()).toBe(false)
      expect(wrapper.find<HTMLDetailsElement>('.vmlb-configure-form details').element.open).toBe(false)
      expect(alertText(wrapper)).toBe(message)
    })

    it('empties the alert during a retry, so the same refusal is announced again', async () => {
      let refuse = (_: Error) => {}
      const createModel = vi.fn()
        .mockRejectedValueOnce(new Error(message))
        .mockReturnValueOnce(new Promise((_, reject) => { refuse = reject }))
      const wrapper = await mountRefused(createModel)

      await wrapper.find('.vmlb-btn-primary').trigger('click')
      expect(alertText(wrapper)).toBe('')

      refuse(new Error(message))
      await flushPromises()
      expect(alertText(wrapper)).toBe(message)
    })

    it('does not guess the field from the wording of the message', async () => {
      const wrapper = await mountRefused()

      expect(wrapper.find('[aria-invalid]').exists()).toBe(false)
      expect(wrapper.find('.vmlb-configure-form details').attributes('open')).toBeUndefined()
    })

    it('still shows a failure to load, when there is no action to sit beside', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockRejectedValue(new Error('Could not reach the server')) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter } })
      await flushPromises()

      expect(wrapper.find('.vmlb-actions').exists()).toBe(false)
      expect(wrapper.text()).toContain('Could not reach the server')
    })
  })

  describe('asks less of a no-code user', () => {
    const labelsIn = (wrapper: ReturnType<typeof mount>) => wrapper.find('.vmlb-configure-lens').text()
    const selectedCards = (wrapper: ReturnType<typeof mount>) =>
      wrapper.findAll('.vmlb-model-card.vmlb-selected').map((c) => c.find('h3').text())

    it('preselects Logistic Regression for classification', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(selectedCards(wrapper)).toEqual(['Logistic Regression'])
      expect(wrapper.text()).toContain('Create & train')
    })

    it('preselects the catalogue default for other tasks', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'clustering' })]),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(selectedCards(wrapper)).toEqual(['K-Means Clustering'])
    })

    it('preselects a model when the user picks the dataset', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter } })
      await flushPromises()

      await wrapper.find('select').setValue(wrapper.find('select').findAll('option')[1].element.value)
      await wrapper.find('select').trigger('change')
      await flushPromises()

      expect(selectedCards(wrapper)).toEqual(['Logistic Regression'])
    })

    it('keeps the card short when the model was not chosen by hand', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(wrapper.text()).not.toContain('When to select:')
    })

    it('offers the backend catalogue for a preselected dataset too', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'clustering' })]),
        getAvailableModelTypes: vi.fn().mockResolvedValue({ clustering: { kmeans: {}, lda: {} } }),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()
      await wrapper.find('.vmlb-show-models').trigger('click')

      expect(wrapper.text()).toContain('LDA (Topic Modelling)')
    })

    describe('options that depend on each other', () => {
      const catalogue = {
        classification: {
          logistic_regression: {
            name: 'Logistic Regression',
            description: '',
            parameters: {
              penalty: { type: 'select', options: ['l2', 'elasticnet'], default: 'l2', description: 'Penalty' },
              solver: { type: 'select', options: ['lbfgs', 'liblinear', 'saga'], default: 'lbfgs', description: 'Solver' },
              l1_ratio: { type: 'float', min: 0, max: 1, default: 0.5, description: 'Mix' },
            },
            rules: [
              { when: { penalty: 'elasticnet' }, parameter: 'solver', options: ['saga'], reason: 'The elasticnet penalty needs the saga solver.' },
              { when: { multiclass: true }, parameter: 'solver', options: ['lbfgs', 'saga'], reason: 'The liblinear solver handles two labels only.' },
            ],
          },
        },
      }
      const mountWizard = async (labels: string[], createModel = vi.fn().mockResolvedValue({ id: 'm-1' })) => {
        const adapter = createTestAdapter({
          listDatasets: vi.fn().mockResolvedValue([dataset({ labels })]),
          getAvailableModelTypes: vi.fn().mockResolvedValue(catalogue),
          createModel,
        })
        const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
        await flushPromises()
        return wrapper
      }
      const row = (wrapper: Awaited<ReturnType<typeof mountWizard>>, label: string) =>
        wrapper.findAll('.vmlb-param-row').find((r) => r.text().includes(label))!
      const solverOptions = (wrapper: Awaited<ReturnType<typeof mountWizard>>) =>
        row(wrapper, 'Solver').findAll('option').map((o) => o.text())

      it('offers what the catalogue offers', async () => {
        const wrapper = await mountWizard(['civil', 'criminal'])

        expect(solverOptions(wrapper)).toEqual(['lbfgs', 'liblinear', 'saga'])
      })

      it('narrows the solvers to what the penalty allows, moves the choice and says why', async () => {
        const createModel = vi.fn().mockResolvedValue({ id: 'm-1' })
        const wrapper = await mountWizard(['civil', 'criminal'], createModel)

        await row(wrapper, 'Penalty').find('select').setValue('elasticnet')
        await flushPromises()

        expect(solverOptions(wrapper)).toEqual(['saga'])
        expect(row(wrapper, 'Solver').text()).toContain('Solver changed to saga. The elasticnet penalty needs the saga solver.')

        await wrapper.find('.vmlb-btn-primary').trigger('click')
        await flushPromises()
        expect(createModel.mock.calls[0][0].parameters).toMatchObject({ penalty: 'elasticnet', solver: 'saga' })
      })

      it('drops the note once the penalty that caused it is gone', async () => {
        const wrapper = await mountWizard(['civil', 'criminal'])
        await row(wrapper, 'Penalty').find('select').setValue('elasticnet')
        await flushPromises()

        await row(wrapper, 'Penalty').find('select').setValue('l2')
        await flushPromises()

        expect(row(wrapper, 'Solver').text()).not.toContain('changed to')
      })

      it('does not offer liblinear on a Dataset of more than two labels', async () => {
        const wrapper = await mountWizard(['civil', 'criminal', 'family'])

        expect(solverOptions(wrapper)).toEqual(['lbfgs', 'saga'])
        expect(row(wrapper, 'Solver').text()).toContain('The liblinear solver handles two labels only.')
      })

      it('shows the elasticnet mix only with the elasticnet penalty', async () => {
        const wrapper = await mountWizard(['civil', 'criminal'])
        expect(row(wrapper, 'Elasticnet Mix')).toBeUndefined()

        await row(wrapper, 'Penalty').find('select').setValue('elasticnet')
        await flushPromises()

        expect(row(wrapper, 'Elasticnet Mix')).toBeDefined()
      })
    })

    it('leaves a cleared number to the default instead of sending nothing', async () => {
      const createModel = vi.fn().mockResolvedValue({ id: 'm-1' })
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        createModel,
        startTraining: vi.fn().mockResolvedValue({ job_id: 'j' }),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()
      await wrapper.find('.vmlb-param-input input[type="number"]').setValue('')

      await wrapper.find('.vmlb-btn-primary').trigger('click')
      await flushPromises()

      expect(createModel.mock.calls[0][0].parameters).not.toHaveProperty('C')
    })

    it('tucks settings away, closed, and still sends their defaults', async () => {
      const createModel = vi.fn().mockResolvedValue({ id: 'm-1' })
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        createModel,
        startTraining: vi.fn().mockResolvedValue({ job_id: 'j' }),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      const advanced = wrapper.find('.vmlb-configure-form details')
      expect(advanced.find('summary').text()).toBe('Advanced settings')
      expect(advanced.attributes('open')).toBeUndefined()
      expect(advanced.text()).toContain('Solver')

      await wrapper.find('.vmlb-btn-primary').trigger('click')
      await flushPromises()
      expect(createModel.mock.calls[0][0].parameters.solver).toBe('lbfgs')
    })

    it('explains with the dataset labels read from its overview', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset({ labels: null } as Partial<Dataset>)]),
        getEdaData: vi.fn().mockResolvedValue({
          task_specific_analysis: { label_distribution: { Rejected: 3, Granted: 10 } },
        }),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(labelsIn(wrapper)).toContain('Granted and Rejected')
      expect(labelsIn(wrapper)).not.toContain('Category A')
    })

    it('falls back to generic wording when the overview cannot say', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        getEdaData: vi.fn().mockRejectedValue(new Error('Dataset file not found')),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(labelsIn(wrapper)).toContain('Category A')
    })

    it('numbers its steps from firstStep, so a host can add its own before them', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1', firstStep: 2 } })
      await flushPromises()

      expect(wrapper.findAll('.vmlb-step-num').map((n) => n.text())).toEqual(['2', '3', '4'])
    })

    it('applies the recommendation from the chooser tiles', async () => {
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]) })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      const tile = wrapper.findAll('.vmlb-guide-option').find((t) => t.text().includes('Getting as many results right as possible'))
      await tile!.trigger('click')

      expect(selectedCards(wrapper)).toEqual(['Random Forest'])
      expect(wrapper.find('.vmlb-guide-rec-current').text()).toContain('Applied')
    })

    describe('the guide settles the settings too', () => {
      const answer = async (wrapper: ReturnType<typeof mount>, text: string) =>
        wrapper.findAll('.vmlb-guide-option').find((t) => t.text().includes(text))!.trigger('click')

      it('sends the settings the guide chose, weighted for rare labels the overview counts', async () => {
        const createModel = vi.fn().mockResolvedValue({ id: 'm-1' })
        const getEdaData = vi.fn().mockResolvedValue({ task_specific_analysis: { label_distribution: { Granted: 90, Refused: 10 } } })
        const adapter = createTestAdapter({
          listDatasets: vi.fn().mockResolvedValue([dataset({ labels: ['Granted', 'Refused'] })]),
          getEdaData,
          createModel,
          startTraining: vi.fn().mockResolvedValue({ job_id: 'j' }),
        })
        const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
        await flushPromises()
        expect(getEdaData).toHaveBeenCalledWith('ds-1')

        await answer(wrapper, 'Getting as many results right as possible')
        await flushPromises()
        expect(wrapper.find('.vmlb-guide-rec-desc').text()).toContain('rare labels count for more')

        await wrapper.find('.vmlb-actions .vmlb-btn-primary').trigger('click')
        await flushPromises()
        expect(createModel.mock.calls[0][0]).toMatchObject({
          model_type: 'random_forest',
          parameters: { n_estimators: 200, class_weight: 'balanced', max_depth: null },
        })
      })

      it('keeps the guide\'s settings when the selected card is clicked or pressed again', async () => {
        const createModel = vi.fn().mockResolvedValue({ id: 'm-1' })
        const adapter = createTestAdapter({
          listDatasets: vi.fn().mockResolvedValue([dataset({ labels: ['Granted', 'Refused'] })]),
          createModel,
          startTraining: vi.fn().mockResolvedValue({ job_id: 'j' }),
        })
        const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
        await flushPromises()
        await answer(wrapper, 'Getting as many results right as possible')
        await flushPromises()

        const card = wrapper.find('.vmlb-model-card.vmlb-selected')
        await card.trigger('click')
        await card.trigger('keydown', { key: ' ' })
        await card.trigger('keydown', { key: 'Enter' })
        await flushPromises()

        await wrapper.find('.vmlb-actions .vmlb-btn-primary').trigger('click')
        await flushPromises()
        expect(createModel.mock.calls[0][0]).toMatchObject({ model_type: 'random_forest', parameters: { n_estimators: 200 } })
      })

      it('steers a small Dataset to a Model it can use', async () => {
        const adapter = createTestAdapter({
          listDatasets: vi.fn().mockResolvedValue([dataset({ row_count: 300 })]),
          getAvailableModelTypes: vi.fn().mockResolvedValue({
            classification: {
              logistic_regression: { name: 'Logistic Regression', description: '', parameters: { C: { type: 'float', default: 1, min: 0.001, max: 100, description: 'C' } } },
              legalbert: { name: 'LegalBERT', description: '', parameters: { epochs: { type: 'int', default: 3, min: 1, max: 10, description: 'Epochs' } } },
            },
          }),
        })
        const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
        await flushPromises()

        await answer(wrapper, 'The best results, even if training takes much longer')
        await flushPromises()
        expect(selectedCards(wrapper)).toEqual(['Logistic Regression'])
        expect(wrapper.find('.vmlb-guide-rec-desc').text()).toContain('only 300 text instances')
      })
    })
  })

  describe('fitted to the dataset (getModelFit)', () => {
    const SVM_REASON =
      'Support Vector Machine learns from labels that are categories, but this Dataset has 1,000 different labels in 1,000 labelled rows: fewer than 2 examples each.'
    const ADVICE =
      'These labels look like answers or free text, not categories. Give the rows a few categories (annotate them, or re-label the file) to train a model on them.'

    function fit(usable: string[], reasons: Record<string, string> = {}, advice: string | null = null) {
      const types = ['svm', 'logistic_regression', 'naive_bayes', 'kmeans', 'legalbert']
      return {
        models: Object.fromEntries(
          types.map((t) => [t, { usable: usable.includes(t), reason: usable.includes(t) ? null : reasons[t] ?? 'Not for this Dataset.' }]),
        ),
        advice,
      }
    }

    function card(wrapper: ReturnType<typeof mount>, label: string) {
      return wrapper.findAll('.vmlb-model-card').find((c) => c.text().includes(label))!
    }

    it('asks the server about the dataset chosen before the wizard opened', async () => {
      const getModelFit = vi.fn().mockResolvedValue(fit(['svm']))
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]), getModelFit })
      mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(getModelFit).toHaveBeenCalledWith('ds-1')
    })

    it('lists every model, greying out those that cannot train the dataset with their reason', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        getModelFit: vi.fn().mockResolvedValue(fit(['logistic_regression', 'naive_bayes'], { svm: SVM_REASON })),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()
      // The guide proposes a usable model; the full list shows the rest, and why.
      expect(wrapper.find('.vmlb-model-card.vmlb-selected').text()).not.toContain('Support Vector Machine')
      await wrapper.findAll('button').find((b) => b.text() === 'Choose a model myself')!.trigger('click')

      const svm = card(wrapper, 'Support Vector Machine')
      expect(svm.attributes('aria-disabled')).toBe('true')
      expect(svm.text()).toContain(SVM_REASON)
      await svm.trigger('click')
      expect(svm.classes()).not.toContain('vmlb-selected')

      // Usable models come first, and can be chosen.
      const cards = wrapper.findAll('.vmlb-model-card')
      expect(cards[0].attributes('aria-disabled')).toBeUndefined()
      await card(wrapper, 'Naive Bayes').trigger('click')
      expect(card(wrapper, 'Naive Bayes').classes()).toContain('vmlb-selected')
    })

    it('drops a model chosen while the fit was pending, once the fit says it cannot train', async () => {
      let resolveFit!: (answer: { models: Record<string, { usable: boolean; reason: string | null }>; advice: string | null }) => void
      const getModelFit = vi.fn().mockReturnValue(new Promise((resolve) => { resolveFit = resolve }))
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]), getModelFit })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      // The server is still deciding, so the full list is offered; choose a model.
      await card(wrapper, 'Support Vector Machine').trigger('click')
      expect(card(wrapper, 'Support Vector Machine').classes()).toContain('vmlb-selected')
      const submit = wrapper.find('.vmlb-actions .vmlb-btn-primary')
      expect(submit.attributes('disabled')).toBeDefined()

      resolveFit({
        models: {
          svm: { usable: false, reason: 'This Dataset has no annotated rows.' },
          naive_bayes: { usable: true, reason: null },
        },
        advice: null,
      })
      await flushPromises()

      expect(card(wrapper, 'Naive Bayes').classes()).toContain('vmlb-selected')
      expect(wrapper.find('.vmlb-actions .vmlb-btn-primary').attributes('disabled')).toBeUndefined()
    })

    it('keeps a model chosen while the fit was pending when the fit can train it', async () => {
      let resolveFit!: (answer: { models: Record<string, { usable: boolean; reason: string | null }>; advice: string | null }) => void
      const getModelFit = vi.fn().mockReturnValue(new Promise((resolve) => { resolveFit = resolve }))
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]), getModelFit })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      await card(wrapper, 'Support Vector Machine').trigger('click')
      resolveFit({
        models: {
          svm: { usable: true, reason: null },
          naive_bayes: { usable: true, reason: null },
        },
        advice: null,
      })
      await flushPromises()

      expect(card(wrapper, 'Support Vector Machine').classes()).toContain('vmlb-selected')
      expect(wrapper.find('.vmlb-actions .vmlb-btn-primary').attributes('disabled')).toBeUndefined()
    })

    it('treats a model the fit leaves out as one the dataset cannot train', async () => {
      let resolveFit!: (answer: { models: Record<string, { usable: boolean; reason: string | null }>; advice: string | null }) => void
      const getModelFit = vi.fn().mockReturnValue(new Promise((resolve) => { resolveFit = resolve }))
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]), getModelFit })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      await card(wrapper, 'Support Vector Machine').trigger('click')
      await wrapper.find('#vmlb-model-name').setValue('My model')
      // The answer names only Naive Bayes: SVM is not one it can train.
      resolveFit({ models: { naive_bayes: { usable: true, reason: null } }, advice: null })
      await flushPromises()

      expect(card(wrapper, 'Naive Bayes').classes()).toContain('vmlb-selected')
    })

    it('lets only the latest fit answer count when the dataset changes back and forth', async () => {
      const pending: Array<(answer: unknown) => void> = []
      const getModelFit = vi.fn().mockImplementation(() => new Promise((resolve) => { pending.push(resolve) }))
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset(), dataset({ id: 'ds-2', name: 'Second' })]),
        getModelFit,
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()
      const select = wrapper.find('select')
      const optionFor = (id: string) => select.findAll('option').find((o) => (o.element as HTMLOptionElement & { _value?: { id?: string } })._value?.id === id)!

      // A (request 1) -> B (request 2) -> A (request 3).
      await optionFor('ds-2').setSelected()
      await flushPromises()
      await optionFor('ds-1').setSelected()
      await flushPromises()
      expect(getModelFit).toHaveBeenCalledTimes(3)

      // The first answer for A arrives while the latest request is still out:
      // it neither picks a model nor unlocks Create & train.
      pending[0]({ models: { svm: { usable: true, reason: null } }, advice: null })
      await flushPromises()
      const submit = wrapper.find('.vmlb-actions .vmlb-btn-primary')
      expect(!submit.exists() || submit.attributes('disabled') !== undefined).toBe(true)
      expect(wrapper.find('.vmlb-model-card.vmlb-selected').exists()).toBe(false)

      // B's refusal, then the latest answer: only the latest decides.
      pending[1]({ models: { svm: { usable: false, reason: 'No rows.' } }, advice: null })
      pending[2]({ models: { naive_bayes: { usable: true, reason: null } }, advice: null })
      await flushPromises()
      expect(card(wrapper, 'Naive Bayes').attributes('aria-disabled')).toBeUndefined()
    })

    it('lets no outdated request pick a default the latest catalogue does not offer', async () => {
      // A -> B -> A; the first A fit fails while the latest is out, then the
      // latest fit fails too and its catalogue offers only Naive Bayes.
      const pending: Array<{ resolve: (v: unknown) => void; reject: (e: unknown) => void }> = []
      const getModelFit = vi.fn().mockImplementation(() => new Promise((resolve, reject) => { pending.push({ resolve, reject }) }))
      const getAvailableModelTypes = vi.fn().mockResolvedValue({
        classification: { naive_bayes: { name: 'Naive Bayes', description: '', parameters: {} } },
      })
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset(), dataset({ id: 'ds-2', name: 'Second' })]),
        getModelFit,
        getAvailableModelTypes,
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()
      const select = wrapper.find('select')
      const optionFor = (id: string) => select.findAll('option').find((o) => (o.element as HTMLOptionElement & { _value?: { id?: string } })._value?.id === id)!
      await optionFor('ds-2').setSelected()
      await flushPromises()
      await optionFor('ds-1').setSelected()
      await flushPromises()

      pending[0].reject(new Error('gone'))
      await flushPromises()
      expect(wrapper.find('.vmlb-model-card.vmlb-selected').exists()).toBe(false)

      pending[1].reject(new Error('gone'))
      pending[2].reject(new Error('gone'))
      await flushPromises()
      expect(card(wrapper, 'Naive Bayes').classes()).toContain('vmlb-selected')
      expect(wrapper.findAll('.vmlb-model-card.vmlb-selected')).toHaveLength(1)
    })

    it('replaces a model chosen while the catalogue loaded when the catalogue leaves it out', async () => {
      let resolveCatalogue!: (catalogue: unknown) => void
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        getAvailableModelTypes: vi.fn().mockReturnValue(new Promise((resolve) => { resolveCatalogue = resolve })),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      await card(wrapper, 'Support Vector Machine').trigger('click')
      await wrapper.find('#vmlb-model-name').setValue('My model')
      expect(wrapper.find('.vmlb-actions .vmlb-btn-primary').attributes('disabled')).toBeDefined()

      resolveCatalogue({ classification: { naive_bayes: { name: 'Naive Bayes', description: '', parameters: {} } } })
      await flushPromises()

      expect(card(wrapper, 'Naive Bayes').classes()).toContain('vmlb-selected')
      expect(wrapper.find('.vmlb-actions .vmlb-btn-primary').attributes('disabled')).toBeUndefined()
    })

    it('never chooses or submits a model the catalogue leaves out, even from the guide', async () => {
      const createModel = vi.fn().mockResolvedValue({ id: 'm1' })
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'ner', row_count: 2000 })]),
        getAvailableModelTypes: vi.fn().mockResolvedValue({
          ner: { distilbert_ner: { name: 'DistilBERT (entities)', description: '', parameters: {} } },
        }),
        createModel,
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      await wrapper.findAll('.vmlb-guide-option').find((t) => t.text().includes('Finding every entity'))!.trigger('click')
      await flushPromises()

      expect(wrapper.find('.vmlb-guide-rec-desc').text()).toContain('not offered')
      await wrapper.find('.vmlb-actions .vmlb-btn-primary').trigger('click')
      await flushPromises()
      expect(createModel.mock.calls[0][0].model_type).toBe('distilbert_ner')
    })

    it('offers no model when the catalogue names the task with none', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset({ task_type: 'ner' })]),
        getAvailableModelTypes: vi.fn().mockResolvedValue({ ner: {} }),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      expect(wrapper.find('.vmlb-model-card.vmlb-selected').exists()).toBe(false)
      expect(wrapper.find('.vmlb-actions').exists()).toBe(false)
      // No guide to recommend a model nothing offers.
      expect(wrapper.find('.vmlb-guide-tree').exists()).toBe(false)
    })

    it('still offers and submits the built-in models with an adapter that has neither lookup', async () => {
      const createModel = vi.fn().mockResolvedValue({ id: 'm1' })
      const adapter = createTestAdapter({ listDatasets: vi.fn().mockResolvedValue([dataset()]), createModel })
      delete (adapter as Partial<typeof adapter>).getAvailableModelTypes
      delete (adapter as Partial<typeof adapter>).getModelFit
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      await wrapper.find('.vmlb-show-models').trigger('click')
      await card(wrapper, 'Naive Bayes').trigger('click')
      await wrapper.find('#vmlb-model-name').setValue('My model')
      const submit = wrapper.find('.vmlb-actions .vmlb-btn-primary')
      expect(submit.attributes('disabled')).toBeUndefined()
      await submit.trigger('click')
      await flushPromises()
      expect(createModel.mock.calls[0][0].model_type).toBe('naive_bayes')
    })

    it('when no model fits, says why and what would make the dataset trainable', async () => {
      const adapter = createTestAdapter({
        listDatasets: vi.fn().mockResolvedValue([dataset()]),
        getModelFit: vi.fn().mockResolvedValue(fit([], { svm: SVM_REASON }, ADVICE)),
      })
      const wrapper = mount(ModelCreateWizard, { props: { adapter, datasetId: 'ds-1' } })
      await flushPromises()

      const note = wrapper.find('[role="note"]')
      expect(note.text()).toContain('No model can train this dataset yet.')
      expect(note.text()).toContain(ADVICE)
      expect(wrapper.findAll('.vmlb-model-card').every((c) => c.attributes('aria-disabled') === 'true')).toBe(true)
    })
  })
})

