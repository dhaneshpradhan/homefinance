export type CategorizedExample = { description: string; categoryId: string; categoryName: string }
export type NormalizedCategorizedExample = CategorizedExample & { normalized: string[] }
export type CategorySuggestion = { categoryId: string; categoryName: string; score: number; matchedTransactions: number; matchKind: 'exact' | 'similar' }

const genericDescriptionWords = new Set([
  'online', 'payment', 'purchase', 'debit', 'credit', 'card', 'pos', 'ach', 'transaction',
  'authorized', 'pending', 'check', 'web', 'mobile', 'transfer', 'withdrawal', 'deposit',
  'visa', 'mastercard', 'autopay', 'bill', 'pay', 'recurring', 'preauthorized',
])

export function normalizedMerchantDescription(value: string): string[] {
  return [...new Set(value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/\b\d+\b/g, ' ')
    .replace(/[^a-z]+/g, ' ')
    .trim().split(/\s+/)
    .filter((word) => word.length >= 3 && !genericDescriptionWords.has(word)))].sort()
}

function descriptionSimilarity(left: string[], right: string[]): number {
  if (!left.length || !right.length) return 0
  const rightSet = new Set(right)
  const sharedWords = left.filter((word) => rightSet.has(word))
  if (!sharedWords.length) return 0
  if (left.join(' ') === right.join(' ')) return 1
  if (sharedWords.length === 1 && sharedWords[0].length < 6) return 0.65
  const intersection = sharedWords.length
  const containment = intersection / Math.min(left.length, right.length)
  const jaccard = intersection / new Set([...left, ...right]).size
  return containment * 0.8 + jaccard * 0.2
}

export function suggestCategory(description: string, examples: NormalizedCategorizedExample[]): CategorySuggestion | null {
  const normalized = normalizedMerchantDescription(description)
  if (!normalized.length) return null
  const byCategory = new Map<string, { categoryName: string; score: number; exactCount: number; matchedTransactions: number }>()
  for (const example of examples) {
    const score = descriptionSimilarity(normalized, example.normalized)
    if (score === 0) continue
    const current = byCategory.get(example.categoryId) ?? {
      categoryName: example.categoryName,
      score: 0,
      exactCount: 0,
      matchedTransactions: 0,
    }
    current.score = Math.max(current.score, score)
    if (score >= 0.82) {
      current.exactCount += score === 1 ? 1 : 0
      current.matchedTransactions += 1
    }
    byCategory.set(example.categoryId, current)
  }
  const ranked = [...byCategory.entries()].sort((left, right) => right[1].score - left[1].score)
  const winner = ranked[0]
  const runnerUp = ranked[1]
  if (!winner || winner[1].score < 0.82 || (runnerUp && winner[1].score - runnerUp[1].score < 0.12)) return null
  return {
    categoryId: winner[0],
    categoryName: winner[1].categoryName,
    score: Number(winner[1].score.toFixed(2)),
    matchedTransactions: winner[1].matchedTransactions,
    matchKind: winner[1].exactCount ? 'exact' : 'similar',
  }
}

export function normalizeExamples(examples: CategorizedExample[]): NormalizedCategorizedExample[] {
  return examples.map((example) => ({
    ...example,
    normalized: normalizedMerchantDescription(example.description),
  })).filter((example) => example.normalized.length > 0)
}
