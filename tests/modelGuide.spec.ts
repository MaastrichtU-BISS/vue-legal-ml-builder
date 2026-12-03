import { describe, expect, it } from 'vitest'
import { adviseFor, decisionTreeFor } from '../src/lens/modelGuide'
import type { DatasetFacts, GuideOption } from '../src/lens/modelGuide'
import { modelsByTaskType, parameterRules, parameterSchemas } from '../src/components/modelCatalogData'
import { reconcileChoices } from '../src/components/parameterOptions'
import { coreParameterLimits } from './fixtures/coreParameterLimits'

const optionFor = (task: string, label: string): GuideOption =>
  Object.values(decisionTreeFor(task)!.nodes).flatMap((n) => n.options).find((o) => o.label === label)!

describe('adviseFor', () => {
  it('carries the settings an answer comes with, and says why', () => {
    const advice = adviseFor(optionFor('classification', 'Rules a colleague can follow'))
    expect(advice.modelType).toBe('decision_tree')
    expect(advice.parameters).toEqual({ max_depth: 5 })
    expect(advice.why).toBe(
      'Recommended because it decides with a short chain of yes-or-no questions that a colleague can follow. '
      + 'Its tree stops after five questions, so each path stays short enough to follow.',
    )
  })

  it('weights rare labels up when some labels are much rarer than others', () => {
    const advice = adviseFor(optionFor('classification', 'Rules a colleague can follow'), { labelCounts: { Granted: 90, Refused: 10 } })
    expect(advice.parameters).toEqual({ max_depth: 5, class_weight: 'balanced' })
    expect(advice.why).toBe(
      'Recommended because it decides with a short chain of yes-or-no questions that a colleague can follow. '
      + 'Its tree stops after five questions, so each path stays short enough to follow, '
      + 'and rare labels count for more, because some labels in this Dataset are much rarer than others.',
    )
  })

  it('leaves the weighting alone when the labels are roughly even', () => {
    const advice = adviseFor(optionFor('classification', 'Telling apart documents that use similar words'), { labelCounts: { Granted: 60, Refused: 40 } })
    expect(advice.parameters).toEqual({})
    expect(advice.why).toBe('Recommended because it draws a sharp line between labels that look alike.')
  })

  it('does not offer weighting to a Model that has no such setting', () => {
    const advice = adviseFor(optionFor('classification', 'Quick results on a lot of documents'), { labelCounts: { Granted: 90, Refused: 10 } })
    expect(advice.parameters).toEqual({})
    expect(advice.why).not.toContain('rare labels')
  })

  it('weights rare labels up only when the backend offers it for that Model', () => {
    const catalogue = { svm: { name: 'Support Vector Machine', description: '', parameters: { C: { type: 'float' as const, default: 1, min: 0.001, max: 100 } } } }
    const advice = adviseFor(optionFor('classification', 'Telling apart documents that use similar words'), { labelCounts: { Granted: 90, Refused: 10 } }, { catalogue })
    expect(advice.parameters).toEqual({})
  })

  it('steers a small Dataset away from a Model that needs a lot of documents', () => {
    const best = optionFor('classification', 'The best results, even if training takes much longer')
    const advice = adviseFor(best, { rowCount: 300 })
    expect(advice.modelType).toBe('random_forest')
    expect(advice.why).toBe(
      'Recommended because this Dataset has only 300 text instances, which is too few for LegalBERT to learn from, '
      + 'and Random Forest gets good results from fewer.',
    )
    expect(adviseFor(best, { rowCount: 5000 }).modelType).toBe('legalbert')
  })

  it('keeps a preset within the range the backend allows', () => {
    const catalogue = { random_forest: { name: 'Random Forest', description: '', parameters: { n_estimators: { type: 'int' as const, default: 50, min: 1, max: 150 } } } }
    const advice = adviseFor(optionFor('classification', 'Getting as many results right as possible'), {}, { catalogue })
    expect(advice.parameters).toEqual({ n_estimators: 150 })
  })

  it('steers only to a Model the Dataset can use', () => {
    const best = optionFor('classification', 'The best results, even if training takes much longer')
    expect(adviseFor(best, { rowCount: 300 }, { available: ['logistic_regression', 'legalbert'] }).modelType).toBe('logistic_regression')
    expect(adviseFor(best, { rowCount: 300 }, { available: ['legalbert'] }).modelType).toBe('legalbert')
  })

  it('steers a small entity Dataset to DistilBERT, never to a classifier', () => {
    const best = optionFor('ner', 'Finding every entity, even with unusual wording')
    const available = ['legalbert_ner', 'distilbert_ner']
    const advised = adviseFor(best, { rowCount: 300 }, { available })
    expect(advised.modelType).toBe('distilbert_ner')
    expect(advised.why).toContain('faster and lighter')
    expect(advised.why).not.toContain('gets good results from fewer')
    expect(adviseFor(best, { rowCount: 300 }).modelType).toBe('distilbert_ner')
  })

  it('keeps steering a small classification Dataset as before', () => {
    const best = optionFor('classification', 'The best results, even if training takes much longer')
    expect(adviseFor(best, { rowCount: 300 }).modelType).toBe('random_forest')
    expect(adviseFor(best, { rowCount: 300 }).why).toContain('gets good results from fewer')
  })
})

describe('the explain notes', () => {
  // BAIGLE shows no per-text explanation, so the notes must not promise one (#235).
  it('describe what the student sees, not words behind each result', () => {
    const explain = decisionTreeFor('classification')!.nodes.explain
    for (const option of explain.options) {
      expect(option.note).not.toMatch(/each result (shows|follows)|which words pushed/i)
    }
    expect(optionFor('classification', 'How strongly the words point to each label').note)
      .toBe('It is the easiest model to understand: it weighs how strongly words point to each label.')
    expect(explain.help).toContain('does not yet show, for one text, why it got its label')
    // Nor do the question and the answer that lead there, and the package names no host.
    const priority = decisionTreeFor('classification')!.nodes.priority
    const leadsThere = priority.options.find((o) => o.next === 'explain')!
    for (const text of [explain.question, leadsThere.label]) expect(text).not.toMatch(/each result/i)
    expect(explain.help).not.toMatch(/BAIGLE/)
  })

  it('read well as the reason on the recommendation', () => {
    expect(adviseFor(optionFor('classification', 'How strongly the words point to each label')).why).toBe(
      'Recommended because it is the easiest model to understand: it weighs how strongly words point to each label.',
    )
  })
})

describe('the basis of the advice', () => {
  const option = () => optionFor('classification', 'How strongly the words point to each label')

  it('names only the answer when the Dataset facts did not change the advice', () => {
    // Logistic Regression needs no minimum size, and even labels change no setting.
    const advice = adviseFor(option(), { rowCount: 1200, labelCounts: { Granted: 500, Refused: 400, Partly: 300 } })
    expect(advice.basis).toBe('Based on your answer "How strongly the words point to each label".')
  })

  it('names the size only when it was too small for the Model the answer leads to', () => {
    const best = optionFor('classification', 'The best results, even if training takes much longer')
    expect(adviseFor(best, { rowCount: 300 }).basis).toBe(
      'Based on your answer "The best results, even if training takes much longer", and on this Dataset\'s 300 text instances.',
    )
    expect(adviseFor(best, { rowCount: 1 }).basis).toContain('this Dataset\'s 1 text instance.')
    // Large enough: the size changed nothing.
    expect(adviseFor(best, { rowCount: 5000 }).basis).toBe('Based on your answer "The best results, even if training takes much longer".')
    // Not offered: availability decided it, not the size.
    const notOffered = adviseFor(best, { rowCount: 5000 }, { available: ['random_forest', 'logistic_regression'] })
    expect(notOffered.why).toContain('is not offered for this Dataset')
    expect(notOffered.basis).toBe('Based on your answer "The best results, even if training takes much longer".')
  })

  it('names the labels when some are much rarer and the settings make up for it', () => {
    expect(adviseFor(option(), { labelCounts: { Granted: 90, Refused: 10 } }).basis).toBe(
      'Based on your answer "How strongly the words point to each label", and on this Dataset\'s labels, some much rarer than others.',
    )
    const best = optionFor('classification', 'The best results, even if training takes much longer')
    expect(adviseFor(best, { rowCount: 400, labelCounts: { Granted: 380, Refused: 20 } }).basis).toBe(
      'Based on your answer "The best results, even if training takes much longer", and on this Dataset\'s 400 text instances '
      + 'and its labels, some much rarer than others.',
    )
  })

  it('names only the answer when nothing is known about the Dataset', () => {
    expect(adviseFor(option()).basis).toBe('Based on your answer "How strongly the words point to each label".')
  })
})

describe('every guide recommendation', () => {
  const datasets: Record<string, DatasetFacts> = {
    'no facts': {},
    'tiny, two even labels': { rowCount: 4, labelCounts: { Granted: 2, Refused: 2 } },
    'small, two even labels': { rowCount: 200, labelCounts: { Granted: 100, Refused: 100 } },
    'large, two uneven labels': { rowCount: 20000, labelCounts: { Granted: 19000, Refused: 1000 } },
    'large, several uneven labels': { rowCount: 20000, labelCounts: { Lease: 15000, Loan: 4000, Tort: 1000 } },
  }
  const recommendations = Object.keys(modelsByTaskType).flatMap((task) =>
    Object.values(decisionTreeFor(task)?.nodes ?? {}).flatMap((node) => node.options)
      .filter((option) => option.recommend)
      .flatMap((option) => Object.entries(datasets).map(([name, facts]) => ({ task, option, name, facts }))),
  )

  it('passes the settings schema and rules the backend checks', () => {
    for (const { task, option, name, facts } of recommendations) {
      const where = `${task} / ${option.label} / ${name}`
      const { modelType, parameters } = adviseFor(option, facts, { available: modelsByTaskType[task] })
      expect(modelsByTaskType[task], where).toContain(modelType)
      const schema = parameterSchemas[modelType] ?? []
      for (const [key, value] of Object.entries(parameters)) {
        const field = schema.find((p) => p.key === key)
        expect(field, `${where}: ${key}`).toBeDefined()
        if (field!.type === 'select') expect(field!.options, `${where}: ${key}`).toContain(value)
        if (field!.type === 'boolean') expect(typeof value, `${where}: ${key}`).toBe('boolean')
        if (field!.type === 'number') {
          // Checked against core's own limits, not the package's copy of them.
          const limit = coreParameterLimits[modelType]?.[key]
          expect(typeof value, `${where}: ${key}`).toBe('number')
          expect(limit, `${where}: ${key} is a number core checks`).toBeDefined()
          expect(value as number, `${where}: ${key}`).toBeGreaterThanOrEqual(limit!.min)
          expect(value as number, `${where}: ${key}`).toBeLessThanOrEqual(limit!.max)
          if (limit!.atMostRows && facts.rowCount !== undefined) expect(value as number, `${where}: ${key}`).toBeLessThanOrEqual(facts.rowCount)
        }
      }
      const chosen = { ...Object.fromEntries(schema.map((p) => [p.key, p.default])), ...parameters }
      const multiclass = Object.keys(facts.labelCounts ?? {}).length > 2
      expect(reconcileChoices(schema, parameterRules[modelType] ?? [], chosen, multiclass), where).toEqual({})
      // The settings the answer names are applied as they are, so its reason still holds.
      if (modelType === option.recommend) expect(parameters, where).toMatchObject(option.settings?.parameters ?? {})
    }
  })

  it('weights rare labels up on an uneven Dataset, wherever the Model can', () => {
    for (const { option, name, facts } of recommendations.filter((r) => r.name.includes('uneven'))) {
      const { modelType, parameters } = adviseFor(option, facts)
      const canWeight = (parameterSchemas[modelType] ?? []).some((p) => p.key === 'class_weight')
      expect(parameters.class_weight, `${option.label} / ${name}`).toBe(canWeight ? 'balanced' : undefined)
    }
  })

  it('never offers a small Dataset a Model that needs a lot of documents', () => {
    for (const { task, option, facts } of recommendations.filter((r) => r.name.startsWith('small'))) {
      expect(['legalbert', 'roberta'], `${task} / ${option.label}`).not.toContain(adviseFor(option, facts, { available: modelsByTaskType[task] }).modelType)
    }
  })

  it('explains itself in one or two plain sentences', () => {
    const jargon = /tf-?idf|dendrogram|gpu|high-dimensional|bayes|\blda\b|\bnmf\b|probabilistic|calibrated|corpus|algorithm|transformer|density|ensemble|vector|feature|hierarch|baseline|pre-trained|class_weight|parameter/i
    for (const { task, option, name, facts } of recommendations) {
      const { why } = adviseFor(option, facts, { available: modelsByTaskType[task] })
      const where = `${task} / ${option.label} / ${name}`
      expect(why, where).toMatch(/^Recommended because /)
      expect(why.split(/(?<=\.) (?=[A-Z])/).length, `${where}: ${why}`).toBeLessThanOrEqual(2)
      expect(why, where).not.toMatch(jargon)
    }
  })

  it('says what it is based on in one plain sentence, in the glossary\'s words', () => {
    for (const { task, option, name, facts } of recommendations) {
      const { basis } = adviseFor(option, facts, { available: modelsByTaskType[task] })
      const where = `${task} / ${option.label} / ${name}`
      expect(basis, where).toMatch(new RegExp(`^Based on your answer "${option.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`))
      expect(basis.split(/(?<=\.) (?=[A-Z])/).length, `${where}: ${basis}`).toBe(1)
      // The answer is quoted as asked; the Dataset facts use the glossary's words.
      expect(basis.slice(`Based on your answer "${option.label}"`.length), where).not.toMatch(/\bitems?\b|\brows?\b|documents/i)
    }
  })

  it('falls back from a recommendation the Dataset is not offered', () => {
    const option = { label: 'Finding every entity', recommend: 'legalbert_ner' }
    const advice = adviseFor(option, { rowCount: 2000 }, { available: ['distilbert_ner'] })
    expect(advice.modelType).toBe('distilbert_ner')
    expect(advice.why).toContain('not offered')
  })

  it('recommends an offered model even when the pick has no fallback list', () => {
    const option = { label: 'Quick', recommend: 'distilbert_ner' }
    const advice = adviseFor(option, { rowCount: 2000 }, { available: ['legalbert_ner'] })
    expect(advice.modelType).toBe('legalbert_ner')
    expect(advice.why).toContain('not offered')
  })

  it('falls back to the wizard default when nothing in the fallback list is offered', () => {
    const option = { label: 'Fast', recommend: 'svm' }
    const advice = adviseFor(option, { rowCount: 2000 }, { available: ['decision_tree', 'logistic_regression'] })
    expect(advice.modelType).toBe('logistic_regression')
  })
})
