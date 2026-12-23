// In one pass, so that a character is never decoded twice
const ENTITIES: Record<string, string> = { '&#39;': "'", '&amp;': '&', '&quot;': '"', '&lt;': '<', '&gt;': '>' }
export const decoded = (html: string): string => html.replace(/&(#39|amp|quot|lt|gt);/g, entity => ENTITIES[entity])

/**
 * What a browser would send if the form at the address given were sent as it is, without its buttons: each box and choice
 * that is ticked, and the text of each field
 */
export default function formIn(html: string, action: string): Record<string, string | string[]> {
  const form = html.split('<form ').find(part => part.includes(`action="${action}"`))
  if (!form) throw new Error(`The page has no form for ${action}`)
  const sent: Record<string, string | string[]> = {}
  const add = (name: string, value: string) => {
    const held = sent[name]
    sent[name] = held === undefined ? value : [held, value].flat()
  }
  const [inside] = form.split('</form>')
  for (const [tag, attributes, text] of inside.matchAll(
    /<(?:input|textarea)\b((?:[^>"]|"[^"]*")*)>(?:([^<]*)<\/textarea>)?/g,
  )) {
    const of = (name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(attributes)?.[1]
    const name = of('name')
    const ticks = ['checkbox', 'radio'].includes(of('type') ?? '')
    if (name && (!ticks || /\schecked\b/.test(attributes))) {
      add(name, decoded(tag.startsWith('<textarea') ? (text ?? '') : (of('value') ?? '')))
    }
  }
  return sent
}
