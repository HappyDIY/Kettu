// Hold ambiguous delimiters between deltas. In particular a partial fence or HTML
// comment must never put card data or the next prompt into the audio queue.
export class SpeechText {
  private rest = ''
  private until = ''
  private lineStart = true
  private link = false

  read(delta: string, end: boolean): string {
    const text = this.rest + delta
    this.rest = ''
    let output = ''
    let i = 0
    while (i < text.length) {
      if (this.until) {
        const pos = text.indexOf(this.until, i)
        if (pos < 0) {
          this.rest = text.slice(Math.max(i, text.length - this.until.length + 1))
          return output
        }
        i = pos + this.until.length
        this.until = ''
        continue
      }
      const c = text[i]!
      if (c === '\n') {
        this.lineStart = true
        output += c
        i++
        continue
      }
      if (this.lineStart && /[ \t>#*+-]/.test(c)) {
        i++
        continue
      }
      if (!'`~<!hH]('.includes(c)) {
        this.link = false
        this.lineStart = false
        if (!'[*|'.includes(c)) output += c
        i++
        continue
      }
      const look = text.slice(i, i + 10)
      if (
        !end &&
        ['```', '~~~', '<!--', '<svg', '![', 'https://', 'http://'].some(
          (prefix) => prefix.startsWith(look.toLowerCase()) && prefix !== look.toLowerCase(),
        )
      )
        break
      const fence = look.startsWith('```') || look.startsWith('~~~')
      if (fence || look.startsWith('<!--') || look.startsWith('<svg') || look.startsWith('![')) {
        this.until = fence
          ? look.slice(0, 3)
          : c === '!'
            ? ']'
            : look.startsWith('<svg')
              ? '</svg>'
              : '-->'
        this.link = c === '!'
        i += fence ? 3 : c === '!' ? 2 : 4
        continue
      }
      if (this.link && c === '(') {
        this.until = ')'
        this.link = false
        i++
        continue
      }
      this.link = c === ']'
      if (/^https?:\/\//i.test(look)) {
        const boundary = /[\s，。！？；、）]/g
        boundary.lastIndex = i
        const match = boundary.exec(text)
        if (!match) {
          if (!end) this.rest = text.slice(i)
          return output
        }
        i = match.index
        continue
      }
      if (c === '<' && /^<\/?[a-zA-Z]/.test(look)) {
        this.until = '>'
        i++
        continue
      }
      this.lineStart = false
      if (!'[]*`~|'.includes(c)) output += c
      i++
    }
    this.rest = text.slice(i)
    return output
  }
}
