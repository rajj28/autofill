export function parseIntegrationEntries(input: unknown): { name: string; value: string }[] | null {
  if (!Array.isArray(input) || input.length < 1 || input.length > 250) return null;
  const entries: { name: string; value: string }[] = [];
  for (const item of input) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (typeof item.name !== "string" || typeof item.value !== "string") return null;
    const name = item.name.trim();
    const value = item.value.trim();
    if (!name || name.length > 100 || value.length > 8192) return null;
    entries.push({ name, value });
  }
  return entries;
}
