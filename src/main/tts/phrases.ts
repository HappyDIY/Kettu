const pairs: Record<string, string> = {
  '“': '”',
  '‘': '’',
  '（': '）',
  '(': ')',
  '《': '》',
  '【': '】',
  '「': '」',
  '『': '』',
}
const closers = Object.values(pairs)
const ends = '。！？!?；…'
const word = /[a-zA-Z0-9.,_%+-]/

// Decide only when the synthesizer is free, so later deltas can improve the cut.
export function cut(
  text: string,
  first: boolean,
  ahead: number,
  done: boolean,
  timedOut: boolean,
): number {
  const [minimum, target, limit] = first
    ? ([16, 34, 60] as const)
    : ahead <= 1.6
      ? ([12, 24, 60] as const)
      : ahead >= 4 || text.length >= 80
        ? ([60, 100, 144] as const)
        : ([30, 60, 96] as const)
  const line = text.slice(0, limit).split('\n', 1)[0]!
  const stack: string[] = []
  const sentences: number[] = [],
    clauses: number[] = [],
    spaces: number[] = []
  for (let i = 1; i < line.length; i++) {
    const c = line[i - 1]!,
      next = line[i]!
    if (pairs[c]) stack.push(pairs[c]!)
    else if (c === stack.at(-1)) stack.pop()
    if (
      stack.length ||
      i < minimum ||
      ends.includes(next) ||
      '，,：'.includes(next) ||
      closers.includes(next)
    )
      continue
    let j = i - 1
    while (j > 0 && closers.includes(line[j]!)) j--
    const last = line[j]!
    if (ends.includes(last) || (last === '.' && /\s/.test(next))) sentences.push(i)
    else if ('，,'.includes(c) && !(/\d/.test(line[i - 2]!) && /\d/.test(next))) clauses.push(i)
    else if (/\s/.test(c)) spaces.push(i)
  }
  const sentence = sentences.find((i) => line.length - i >= 6)
  if (sentence) return sentence
  if (line.length >= target && !sentences.length) {
    const clause = clauses.findLast((i) => line.length - i >= 8)
    if (clause) return clause
  }
  if (line.length >= limit) {
    const boundary = sentences.at(-1) ?? clauses.at(-1) ?? spaces.at(-1)
    if (boundary) return boundary
    const joint = [
      ...line.slice(0, -6).matchAll(/但是|不过|所以|然后|因为|而且|如果|同时|接下来/g),
    ].at(-1)
    if (joint && joint.index >= minimum) return joint.index
    for (let i = limit - 6; i >= minimum; i--) {
      if (!/[\uDC00-\uDFFF]/.test(line[i]!) && !(word.test(line[i - 1]!) && word.test(line[i]!)))
        return i
    }
    return limit
  }
  if (text[line.length] === '\n') return line.length + 1
  if (
    done ||
    ((first || ahead <= 1.6) && timedOut) ||
    (!first && ahead <= 1.6 && line.trim().length >= 8)
  )
    return line.length
  return 0
}
