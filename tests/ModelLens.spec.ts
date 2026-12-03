import { mount } from '@vue/test-utils'
import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import ModelLens from '../src/components/shared/ModelLens.vue'
import ModelQuestionTree from '../src/components/ModelQuestionTree.vue'

describe('ModelLens', () => {
  it('renders an accessible figure with the plain-language reading', () => {
    const wrapper = mount(ModelLens, {
      props: { modelType: 'decision_tree', parameters: { max_depth: 3 }, labels: ['Lease', 'Loan'], taskType: 'classification' },
    })
    const figure = wrapper.find('figure')
    expect(figure.attributes('role')).toBe('img')
    expect(figure.attributes('aria-label')).toContain('3 levels')
    expect(wrapper.find('svg').exists()).toBe(true)
    expect(wrapper.text()).toContain('Rule tree')
  })

  it('redraws when a parameter changes the copy', async () => {
    const wrapper = mount(ModelLens, { props: { modelType: 'svm', parameters: { C: 1 } } })
    expect(wrapper.text()).toContain('moderate gap')
    await wrapper.setProps({ parameters: { C: 4 } })
    expect(wrapper.text()).toContain('narrow and strict')
  })

  it('renders a cluster lens for density models', () => {
    const wrapper = mount(ModelLens, { props: { modelType: 'dbscan', parameters: { eps: 0.4 }, taskType: 'clustering' } })
    expect(wrapper.text()).toContain('Similarity map')
    expect(wrapper.findAll('circle').length).toBeGreaterThan(0)
  })
})

describe('ModelQuestionTree', () => {
  const answer = async (wrapper: ReturnType<typeof mount>, text: string) =>
    wrapper.findAll('button.vmlb-guide-option').find((b) => b.text().includes(text))!.trigger('click')

  it('moves focus to the next question, then to the recommendation, as each answer goes away', async () => {
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'classification' }, attachTo: document.body })
    try {
      await answer(wrapper, 'Understanding how the model decides')
      await nextTick()
      expect(document.activeElement).toBe(wrapper.find('.vmlb-guide-current-q').element)

      await answer(wrapper, 'Rules a colleague can follow')
      await nextTick()
      expect(document.activeElement).toBe(wrapper.find('.vmlb-guide-result').element)

      // Start over goes away too, and focus lands on the first question.
      await wrapper.find('.vmlb-guide-restart').trigger('click')
      await nextTick()
      expect(document.activeElement).toBe(wrapper.find('.vmlb-guide-current-q').element)
      expect(wrapper.find('.vmlb-guide-current-q').text()).toBe('What matters most to you?')
    } finally {
      wrapper.unmount()
    }
  })

  it('walks a branch and emits the recommended model', async () => {
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'classification' } })
    expect(wrapper.text()).toContain('What matters most to you?')

    await answer(wrapper, 'Understanding how the model decides')
    await answer(wrapper, 'Rules a colleague can follow')

    expect(wrapper.text()).toContain('Decision Tree')
    const use = wrapper.find('button.vmlb-guide-use')
    await use.trigger('click')
    expect(wrapper.emitted('select')?.[0]).toEqual(['decision_tree', { max_depth: 5 }])
  })

  it('shows a direct recommendation and marks the current selection', async () => {
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'topic_modeling', currentModelType: 'lda' } })
    await answer(wrapper, 'a document can cover several topics')
    expect(wrapper.text()).toContain('LDA (Topic Modelling)')
    expect(wrapper.text()).toContain('Currently selected')
    expect(wrapper.find('button.vmlb-guide-use').exists()).toBe(false)
  })

  it('explains the recommendation by the answer given, not by how the Model works', async () => {
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'classification' } })
    await answer(wrapper, 'Quick results on a lot of documents')

    const reason = wrapper.find('.vmlb-guide-rec-desc').text()
    expect(reason).toBe('Recommended because it learns from thousands of documents in seconds.')
    expect(wrapper.text()).not.toContain('Bayes theorem')
  })

  it('says what the recommendation is based on, and reads as a helper', async () => {
    const wrapper = mount(ModelQuestionTree, {
      props: { taskType: 'classification', currentModelType: 'naive_bayes', rowCount: 2500, labelCounts: { Granted: 1500, Refused: 1000 } },
    })
    expect(wrapper.find('.vmlb-guide-title').text()).toBe('Help me choose a model')
    expect(wrapper.find('.vmlb-guide-subtitle').text()).toBe('Answer a question or two and we pick a model for you.')
    expect(wrapper.findAll('.vmlb-guide-option-arrow').length).toBeGreaterThan(0)

    await answer(wrapper, 'Quick results on a lot of documents')

    // Naive Bayes needs no minimum size and the labels are even, so only the answer counts.
    expect(wrapper.find('.vmlb-guide-rec-basis').text()).toBe('Based on your answer "Quick results on a lot of documents".')
    expect(wrapper.find('.vmlb-guide-tree').attributes('role')).toBe('group')
    expect(wrapper.find('.vmlb-guide-rec-current svg').exists()).toBe(true)
  })

  it('fits the recommendation to the Dataset, applies it, and says why', async () => {
    const wrapper = mount(ModelQuestionTree, {
      props: { taskType: 'classification', autoApply: true, rowCount: 400, labelCounts: { Granted: 380, Refused: 20 } },
    })
    await answer(wrapper, 'The best results, even if training takes much longer')

    expect(wrapper.find('.vmlb-guide-rec-name').text()).toBe('Random Forest')
    expect(wrapper.emitted('select')?.[0]).toEqual(['random_forest', { class_weight: 'balanced' }])
    expect(wrapper.find('.vmlb-guide-rec-desc').text()).toBe(
      'Recommended because this Dataset has only 400 text instances: LegalBERT learns best from many more, '
      + 'and Random Forest gets good results from fewer. '
      + 'Rare labels count for more, because some labels in this Dataset are much rarer than others.',
    )
  })

  it('applies the advice again when the Dataset overview arrives after the answer', async () => {
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'classification', autoApply: true } })
    await answer(wrapper, 'Telling apart documents that use similar words')
    expect(wrapper.emitted('select')).toEqual([['svm', {}]])

    await wrapper.setProps({ labelCounts: { Granted: 90, Refused: 10 } })
    expect(wrapper.emitted('select')?.[1]).toEqual(['svm', { class_weight: 'balanced' }])
  })

  it('does not apply the advice again when only its basis changes', async () => {
    // A second select would reset settings the user has already edited.
    const wrapper = mount(ModelQuestionTree, { props: { taskType: 'classification', autoApply: true, rowCount: 400 } })
    await answer(wrapper, 'The best results, even if training takes much longer')
    expect(wrapper.emitted('select')).toHaveLength(1)
    const before = wrapper.find('.vmlb-guide-rec-basis').text()

    // Still too few for LegalBERT, so the same Model and settings; only the count in the basis changes.
    await wrapper.setProps({ rowCount: 300, labelCounts: { Granted: 50, Refused: 50 } })
    expect(wrapper.find('.vmlb-guide-rec-basis').text()).not.toBe(before)
    expect(wrapper.emitted('select')).toHaveLength(1)
  })
})
