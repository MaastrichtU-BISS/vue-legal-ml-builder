import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import LabellingTips from '../src/components/LabellingTips.vue'
import { LABELLING_TIPS_KEY, READY_WARN_BELOW, SHOW_PER_LABEL, SHOW_TOTAL, readTipsDismissed } from '../src/annotation/guide'

// First-visit labelling tips (BAIGLE #248): open until "Got it", then closed
// on every later visit, and opened again from "Labelling tips".

const panel = (wrapper: ReturnType<typeof mount>) => wrapper.find('section#vmlb-labelling-tips')
const toggle = (wrapper: ReturnType<typeof mount>) => wrapper.find('button[aria-controls="vmlb-labelling-tips"]')
const gotIt = (wrapper: ReturnType<typeof mount>) => wrapper.findAll('button').find((b) => b.text() === 'Got it')!

beforeEach(() => localStorage.clear())
afterEach(() => vi.restoreAllMocks())

describe('LabellingTips', () => {
  it('shows on a first visit, with the guide’s own numbers', () => {
    const wrapper = mount(LabellingTips, { attachTo: document.body, props: { aiHelp: true } })
    expect(panel(wrapper).isVisible()).toBe(true)
    expect(panel(wrapper).attributes('aria-labelledby')).toBe('vmlb-labelling-tips-title')
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true')
    const text = panel(wrapper).text()
    expect(text).toContain(`label at least ${SHOW_PER_LABEL} text instances of each label, and ${SHOW_TOTAL} in total (fewer if your Dataset has fewer left)`)
    expect(text).toContain(`Aim for about ${READY_WARN_BELOW} of each label`)
    expect(text).toContain('Read the whole text before you choose a label.')
    expect(text).toContain('In Label with AI help, label at least')
    expect(text).toContain('Follow your label descriptions, and label the same way every time.')
    expect(text).toContain('come back later, rather than guess')
    expect(text).toContain('Review labels')
    wrapper.unmount()
  })

  it('leaves out the AI targets where the guided AI help is not offered, and speaks of marking parts for named entities', () => {
    const wrapper = mount(LabellingTips, { attachTo: document.body, props: { entities: true } })
    const text = panel(wrapper).text()
    expect(text).not.toContain('In Label with AI help')
    expect(text).toContain(`Aim for about ${READY_WARN_BELOW} of each label`)
    expect(text).toContain('mark every part that fits a label, not only the first')
    expect(text).not.toContain('Read the whole text before you choose a label.')
    expect(text).toContain('Decide what each label covers, and label the same way every time.')
    expect(text).not.toContain('Follow your label descriptions')
    wrapper.unmount()
  })

  it('hides on "Got it", moves focus to the reopen button, and stays hidden on the next visit', async () => {
    const wrapper = mount(LabellingTips, { attachTo: document.body })
    await gotIt(wrapper).trigger('click')
    expect(panel(wrapper).isVisible()).toBe(false)
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(toggle(wrapper).element)
    expect(localStorage.getItem(LABELLING_TIPS_KEY)).toBe('1')
    wrapper.unmount()

    const again = mount(LabellingTips, { attachTo: document.body })
    expect(panel(again).isVisible()).toBe(false)
    again.unmount()
  })

  it('opens again from "Labelling tips", and closes from it too', async () => {
    localStorage.setItem(LABELLING_TIPS_KEY, '1')
    const wrapper = mount(LabellingTips, { attachTo: document.body })
    expect(toggle(wrapper).text()).toBe('Labelling tips')
    await toggle(wrapper).trigger('click')
    expect(panel(wrapper).isVisible()).toBe(true)
    expect(toggle(wrapper).attributes('aria-expanded')).toBe('true')
    await toggle(wrapper).trigger('click')
    expect(panel(wrapper).isVisible()).toBe(false)
    wrapper.unmount()
  })

  it('still shows and dismisses when storage throws', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new Error('blocked') })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('blocked') })
    expect(readTipsDismissed()).toBe(false)
    const wrapper = mount(LabellingTips, { attachTo: document.body })
    expect(panel(wrapper).isVisible()).toBe(true)
    await gotIt(wrapper).trigger('click')
    expect(panel(wrapper).isVisible()).toBe(false)
    wrapper.unmount()
  })
})
