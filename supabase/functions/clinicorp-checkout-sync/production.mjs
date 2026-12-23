const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});

function identifier(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) return null;
  if (typeof value !== "string" && typeof value !== "number") return null;
  return /^[1-9]\d{0,31}$/.test(String(value)) ? String(value) : null;
}

function executionDay(value) {
  if (typeof value !== "string") return null;
  // Preserve local calendar dates. Convert only timestamps with an explicit offset.
  const match = /^(\d{4}-\d\d-\d\d)(?:T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?(Z|[+-](?:0\d|1[0-4]):[0-5]\d)?)?$/.exec(value);
  if (!match || match[1] < "1900-01-01") return null;
  const date = new Date(match[1] + "T00:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0,10) !== match[1]) return null;
  if (!match[2]) return match[1];
  const instant = new Date(value);
  return Number.isFinite(instant.getTime()) ? localDay.format(instant) : null;
}

function price(value) {
  if (!Number.isFinite(value) || value < 0) return null;
  // Match the monthly finance report's decimal rounding, including 1.005 BRL.
  const [digits, exponent = "0"] = String(value).split("e");
  const cents = Math.round(Number(digits + "e" + (Number(exponent) + 2)));
  return Number.isSafeInteger(cents) ? cents : null;
}

const flag = value => value == null || value === "" || value === "X";

// Called only after approvedEstimates validates the entire approval window.
// A missing or inconsistent list must not become zero revenue or break checkout.
export function procedureProduction(estimate, today = localDay.format(new Date())) {
  const items = estimate?.ProcedureList;
  if (!Array.isArray(items) || !items.length) return null;
  const seen = new Set();
  const production = [];
  for (const item of items) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return null;
    if (!flag(item.Deleted) || !flag(item.NotApproved)) return null;
    if (item.Deleted === "X" || item.NotApproved === "X") continue;
    if (item.TreatmentId != null && (!identifier(item.TreatmentId) ||
        identifier(item.TreatmentId) !== identifier(estimate.TreatmentId))) return null;
    const id = identifier(item.id);
    if (!id || seen.has(id)) return null;
    seen.add(id);
    if (item.Executed === "") {
      if (item.ExecutedDate != null && item.ExecutedDate !== "") return null;
      continue;
    }
    if (item.Executed !== "X") return null;
    const day = executionDay(item.ExecutedDate);
    const cents = price(item.FinalAmount);
    if (!day || day > today || cents === null) return null;
    production.push({id, day, cents});
  }
  return production;
}
