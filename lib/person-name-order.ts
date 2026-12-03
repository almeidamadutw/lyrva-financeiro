const nameCollator = new Intl.Collator("pt-BR", { sensitivity: "base" });

export function comparePersonNames(left?: string | null, right?: string | null): number {
  const leftName = left?.trim();
  const rightName = right?.trim();
  if (!leftName || !rightName) return Number(!leftName) - Number(!rightName);
  return nameCollator.compare(leftName, rightName);
}
