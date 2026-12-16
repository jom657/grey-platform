// Tool results whose error text is built from the caller's arguments (unknown field names, a duplicate
// client's name, a Brain refusal quoting the content) are tagged with a fixed category. The caller
// still gets the full text; the call log (server.ts) stores only the category.
const categories = new WeakMap<object, string>()

export function withLogCategory<T extends object>(result: T, category: string): T {
  categories.set(result, category)
  return result
}

export function logCategoryOf(result: unknown): string | null {
  return result && typeof result === 'object' ? (categories.get(result) ?? null) : null
}
