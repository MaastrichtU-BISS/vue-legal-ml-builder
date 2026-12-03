import { allModelInfo, defaultModelFor } from '../components/modelCatalogData'
import { reconcileChoices, settingsSetup } from '../components/parameterOptions'
import type { ModelTypeInfo } from '../types'

export interface GuideOption {
  label: string
  next?: string
  recommend?: string
  note?: string
  /** Settings that come with the recommendation, and why, as a clause that
   * completes "Recommended because …, and …". */
  settings?: { parameters: Record<string, unknown>; why: string }
}

export interface GuideNode {
  question: string
  help?: string
  options: GuideOption[]
}

export interface DecisionTree {
  root: string
  nodes: Record<string, GuideNode>
}

// Each question asks what the user wants to achieve, in words a no-code legal
// user knows. Each note says why the answer leads to its Model, and is shown
// again as the reason on the recommendation.
const CLASSIFICATION: DecisionTree = {
  root: 'priority',
  nodes: {
    priority: {
      question: 'What matters most to you?',
      help: 'There is no wrong answer. You can change the model before you train it.',
      options: [
        { label: 'Understanding how the model decides', next: 'explain' },
        { label: 'Getting as many results right as possible', recommend: 'random_forest', note: 'It combines many simple rules, which tends to get more results right.', settings: { parameters: { n_estimators: 200 }, why: 'it combines 200 sets of rules rather than 100, which takes longer but tends to get more right' } },
        { label: 'Quick results on a lot of documents', recommend: 'naive_bayes', note: 'It learns from thousands of documents in seconds.' },
        { label: 'Telling apart documents that use similar words', recommend: 'svm', note: 'It draws a sharp line between labels that look alike.' },
        { label: 'The best results, even if training takes much longer', recommend: 'legalbert', note: 'It reads each word in its context and has already read a lot of legal text, but training can take hours.' },
      ],
    },
    explain: {
      question: 'Which way of deciding is easier for you to follow?',
      help: 'This app does not yet show, for one text, why it got its label. These two models are the easiest to understand in general.',
      options: [
        { label: 'Rules a colleague can follow', recommend: 'decision_tree', note: 'It decides with a short chain of yes-or-no questions that a colleague can follow.', settings: { parameters: { max_depth: 5 }, why: 'its tree stops after five questions, so each path stays short enough to follow' } },
        { label: 'How strongly the words point to each label', recommend: 'logistic_regression', note: 'It is the easiest model to understand: it weighs how strongly words point to each label.' },
      ],
    },
  },
}

const CLUSTERING: DecisionTree = {
  root: 'known',
  nodes: {
    known: {
      question: 'Do you already know roughly how many groups to expect?',
      options: [
        { label: 'Yes, roughly', next: 'nested' },
        { label: 'No, let the documents decide', next: 'outliers' },
      ],
    },
    nested: {
      question: 'Would you like to see smaller groups inside bigger ones?',
      options: [
        { label: 'Yes, groups within groups', recommend: 'hierarchical', note: 'It builds a family tree of groups, so you choose how broad or fine they are.' },
        { label: 'No, separate groups are enough', recommend: 'kmeans', note: 'It is quick, and its groups are easy to read.' },
      ],
    },
    outliers: {
      question: 'Should unusual documents be set aside rather than put in a group?',
      options: [
        { label: 'Yes, set them aside', recommend: 'dbscan', note: 'It finds groups of any size and lists the documents that fit none.', settings: { parameters: { metric: 'cosine' }, why: 'it compares documents by the words they share, so long and short documents can still be grouped together' } },
        { label: 'No, put every document in a group', recommend: 'hierarchical', note: 'Every document joins a group, and you choose how broad the groups are.' },
      ],
    },
  },
}

const TOPIC: DecisionTree = {
  root: 'mix',
  nodes: {
    mix: {
      question: 'Is each document mostly about one topic?',
      options: [
        { label: 'Yes, keep the topics distinct', recommend: 'nmf', note: 'Each topic gets its own clear set of words, so topics overlap less.' },
        { label: 'No, a document can cover several topics', recommend: 'lda', note: 'It shows each document as a mix of topics, such as mostly lease with some employment.' },
      ],
    },
  },
}

const ENTITIES: DecisionTree = {
  root: 'goal',
  nodes: {
    goal: {
      question: 'What matters most when finding entities?',
      help: 'Both models look for names, dates and amounts in your documents.',
      options: [
        { label: 'Finding every entity, even with unusual wording', recommend: 'legalbert_ner', note: 'it has read a great deal of legal text, so it recognises names and terms it has not seen in your examples' },
        { label: 'Getting an answer quickly on an ordinary computer', recommend: 'distilbert_ner', note: 'it is smaller and faster to train, and still finds most entities' },
      ],
    },
  },
}

const SUMMARIES: DecisionTree = {
  root: 'length',
  nodes: {
    length: {
      question: 'How long are the documents you want summarised?',
      options: [
        { label: 'Short documents, a few paragraphs', recommend: 't5_small', note: 'it can read all of a short document and write a few sentences about it' },
        { label: 'Long documents, such as full judgments', recommend: 't5_small', note: 'it reads more of each document before writing, so it can cover the important parts of a long text', settings: { parameters: { max_source_length: 1024 }, why: 'it reads up to 1024 word pieces of each document rather than 512, which takes longer but reaches the end of a long judgment' } },
      ],
    },
  },
}

export function decisionTreeFor(taskType: string): DecisionTree | null {
  if (['classification', 'document_classification', 'judgment_prediction'].includes(taskType)) return CLASSIFICATION
  if (taskType === 'clustering') return CLUSTERING
  if (taskType === 'topic_modeling') return TOPIC
  if (['ner', 'named_entity_recognition'].includes(taskType)) return ENTITIES
  if (taskType === 'summarization') return SUMMARIES
  return null
}

/** What the wizard knows about the Dataset, which can change the advice. */
export interface DatasetFacts {
  rowCount?: number
  /** How many documents carry each label, from the Dataset's overview. */
  labelCounts?: Record<string, number> | null
}

/** What the backend offers, when the host can say. */
export interface GuideContext {
  catalogue?: Record<string, ModelTypeInfo>
  /** The Models the Dataset can use. The guide steers only to one of these. */
  available?: string[]
}

/** What the guide recommends once an answer is reached: the Model, the settings
 * that come with it, and one or two plain sentences on why. */
export interface GuideAdvice {
  modelType: string
  parameters: Record<string, unknown>
  why: string
  /** One plain sentence on what the recommendation is based on: the answer, and
   * only the Dataset facts that changed it. */
  basis: string
}

/** Fewer documents than this are too few for a Model that has read a lot of text
 * in advance to learn from. */
export const SMALL_DATASET_ROWS = 1000
// Models that need a lot of documents, and what to steer to instead, in order.
const FALLBACKS: Record<string, string[]> = {
  legalbert: ['random_forest', 'logistic_regression', 'svm', 'decision_tree', 'naive_bayes'],
  roberta: ['random_forest', 'logistic_regression', 'svm', 'decision_tree', 'naive_bayes'],
  legalbert_ner: ['distilbert_ner'],
}

/** The most common label at least this many times the rarest counts as imbalanced. */
export const IMBALANCE_RATIO = 3

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)
const upperFirst = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

const plural = (n: number, one: string, many: string) => `${n.toLocaleString('en-GB')} ${n === 1 ? one : many}`

/** What the advice rests on: the answer, and only the Dataset facts that changed
 * it — its size when it was too small for the Model the answer leads to, and its
 * labels when some are much rarer than others and the settings make up for it. */
function basisFor(option: GuideOption, tooSmall: number | undefined, rareLabels: boolean): string {
  const known = [
    tooSmall !== undefined ? `this Dataset's ${plural(tooSmall, 'text instance', 'text instances')}` : '',
    rareLabels ? `${tooSmall !== undefined ? 'its' : "this Dataset's"} labels, some much rarer than others` : '',
  ].filter(Boolean)
  const dataset = known.length ? `, and on ${known.join(' and ')}` : ''
  return `Based on your answer "${option.label}"${dataset}.`
}

function imbalanced(labelCounts?: Record<string, number> | null): boolean {
  const counts = Object.values(labelCounts ?? {}).filter((n) => n > 0)
  return counts.length > 1 && Math.max(...counts) >= IMBALANCE_RATIO * Math.min(...counts)
}

/** The Model and settings an answer leads to, fitted to the Dataset. The settings
 * go through the same schema and rules as the settings form, so the backend
 * accepts them: a setting the Model lacks is left out, a number is kept in range,
 * and a choice a rule forbids is moved as the form would move it. */
export function adviseFor(option: GuideOption, facts: DatasetFacts = {}, context: GuideContext = {}): GuideAdvice {
  const recommended = option.recommend ?? ''
  const tooFewDocuments = facts.rowCount !== undefined && facts.rowCount < SMALL_DATASET_ROWS
  // A recommendation the Dataset is not offered falls back the same way.
  const notOffered = context.available !== undefined && !context.available.includes(recommended)
  const fallback = tooFewDocuments || notOffered
    ? FALLBACKS[recommended]?.find((type) => context.available?.includes(type) ?? true)
    : undefined
  // Not offered and nothing in its fallback list is either: the wizard's own
  // default among the offered models, so the guide never recommends one it
  // cannot use.
  const forFewerDocuments = fallback ?? (notOffered && context.available?.length ? defaultModelFor(context.available) : undefined)
  const modelType = forFewerDocuments ?? recommended
  const { schema, rules, multiclass } = settingsSetup(modelType, {
    modelInfo: context.catalogue?.[modelType],
    rowCount: facts.rowCount,
    labels: Object.keys(facts.labelCounts ?? {}),
  })
  const offers = (key: string) => schema.some((p) => p.key === key)
  const label = (type: string) => allModelInfo[type]?.label ?? type
  const reasons = [
    forFewerDocuments && notOffered
      ? `${label(recommended)} is not offered for this Dataset, so ${label(forFewerDocuments)} is recommended instead.`
      : forFewerDocuments
      ? recommended === 'legalbert_ner'
        ? `Recommended because this Dataset has only ${plural(facts.rowCount!, 'text instance', 'text instances')}, and ${label(forFewerDocuments)} is faster and lighter to train on a small set than ${label(recommended)}.`
        : `Recommended because this Dataset has only ${plural(facts.rowCount!, 'text instance', 'text instances')}, which is too few for ${label(recommended)} to learn from, and ${label(forFewerDocuments)} gets good results from fewer.`
      : option.note ? `Recommended because ${lowerFirst(option.note)}` : '',
  ]
  // The settings the advice changes, before they are fitted to the schema and rules.
  const advised: Record<string, unknown> = {}
  const clauses: string[] = []

  const settings = forFewerDocuments ? undefined : option.settings
  if (settings && Object.keys(settings.parameters).every(offers)) {
    Object.assign(advised, settings.parameters)
    clauses.push(settings.why)
  }
  const rareLabels = imbalanced(facts.labelCounts) && offers('class_weight')
  if (rareLabels) {
    advised.class_weight = 'balanced'
    clauses.push('rare labels count for more, because some labels in this Dataset are much rarer than others')
  }

  // Every setting, as the form would hold it, so the rules see the whole choice.
  const allSettings: Record<string, unknown> = Object.fromEntries(schema.map((p) => [p.key, p.default]))
  for (const [key, value] of Object.entries(advised)) {
    const field = schema.find((p) => p.key === key)!
    allSettings[key] = typeof value === 'number'
      ? Math.min(Math.max(value, field.min ?? value), field.max ?? value)
      : value
  }
  const moved = reconcileChoices(schema, rules, allSettings, multiclass)
  const parameters = Object.fromEntries(Object.keys({ ...advised, ...moved }).map((key) => [key, allSettings[key]]))

  if (clauses.length) reasons.push(`${upperFirst(clauses.join(', and '))}.`)
  return { modelType, parameters, why: reasons.filter(Boolean).join(' '), basis: basisFor(option, forFewerDocuments && !notOffered ? facts.rowCount : undefined, rareLabels) }
}
