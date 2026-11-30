const collator = new Intl.Collator("en", { sensitivity: "base", numeric: true });

/**
 * A–Z the way people expect: ignores capitals and accents ("cameron" sits
 * between "Brian" and "Dave") and orders numbers naturally ("Table 2" before
 * "Table 10"). The database's own ordering puts every capital before every
 * lowercase letter, so lists are sorted with this instead.
 */
export function byName<T extends { name: string }>(a: T, b: T): number {
  return collator.compare(a.name.trim(), b.name.trim());
}

/**
 * The form of a name used to spot duplicates: ignores capitals, accents and
 * extra spaces, so "Dave  Smith", "dave smith" and "Davé Smith" all match.
 */
export function nameKey(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Other people already using this name (excluding `excludeId`, e.g. the one being renamed). */
export function findSameName<T extends { id: string; name: string }>(people: T[], name: string, excludeId?: string): T[] {
  const key = nameKey(name);
  if (!key) return [];
  return people.filter((p) => p.id !== excludeId && nameKey(p.name) === key);
}

/** How many people share each name, keyed by nameKey. */
export function nameCounts(people: { name: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const p of people) {
    const key = nameKey(p.name);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
