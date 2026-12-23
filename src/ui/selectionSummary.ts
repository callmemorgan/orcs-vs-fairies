/** Unit names are written in the singular, such as "Harpooner" or "Shell Rider". */
export function pluralName(name: string): string {
  if (/(s|sh|ch|x)$/i.test(name)) return `${name}es`;
  if (/[^aeiou]y$/i.test(name)) return `${name.slice(0, -1)}ies`;
  if (/(^|[^r])man$/.test(name)) return `${name.slice(0, -2)}en`;
  return `${name}s`;
}

/** "5 Harpooners, 2 Shell Riders": the largest groups first, with the rest as a number. */
export function selectionSummary(names: readonly string[], groupsShown = 2): string {
  const counts = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const groups = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = groups.slice(0, groupsShown), others = groups.slice(groupsShown).reduce((sum, [, count]) => sum + count, 0);
  return shown.map(([name, count]) => `${count} ${count === 1 ? name : pluralName(name)}`).join(', ') + (others ? ` + ${others} more` : '');
}

/** A button has room for two short lines, so "Ironclad Signal Beacon" drops the player's own faction name. */
export function compactName(name: string, faction: string): string {
  return name.startsWith(`${faction} `) ? name.slice(faction.length + 1) : name;
}
