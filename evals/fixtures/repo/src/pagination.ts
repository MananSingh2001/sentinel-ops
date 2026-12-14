export function takePageWindow<T>(items: T[], limit: number): T[] {
  const result: T[] = [];
  // Buggy: i <= items.length causes off-by-one undefined push
  for (let i = 0; i <= Math.min(limit, items.length); i += 1) {
    result.push(items[i]!);
  }
  return result;
}
