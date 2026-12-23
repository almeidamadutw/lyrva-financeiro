const localDay = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
});
function id(value) {
  if (typeof value === "number" && !Number.isSafeInteger(value)) throw new Error("precision");
  if (!["string","number"].includes(typeof value) || !/^[1-9]\d{0,31}$/.test(String(value))) throw new Error("identifier");
  return String(value);
}
function day(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d(?:$|T)/.test(value)) throw new Error("date");
  if (/T.*(Z|[+-]\d\d:\d\d)$/.test(value)) return localDay.format(new Date(value));
  return value.slice(0, 10);
}

// Every item must belong to the exact unit and approval month. Never stage a partial response.
export function approvedEstimates(data, window) {
  if (!Array.isArray(data) || data.length > 5000) throw new Error("shape");
  const seen = new Set();
  return data.map(row => {
    const business = id(row.BusinessId), patient = id(row.PatientId);
    const treatment = id(row.TreatmentId), plan = id(row.id), approved = day(row.ApprovedDate);
    if (business !== window.business || row.Status !== "APPROVED" || approved < window.start || approved > window.end)
      throw new Error("scope");
    if (seen.has(treatment)) throw new Error("duplicate");
    seen.add(treatment);
    if (typeof row.PatientName !== "string" || !row.PatientName.trim() ||
        (row.Notes != null && typeof row.Notes !== "string")) throw new Error("text");
    if (!["number","string"].includes(typeof row.Amount) || !/^\d+(\.\d+)?$/.test(String(row.Amount))) throw new Error("amount");
    const cents = Math.round(Number(row.Amount) * 100);
    if (!Number.isSafeInteger(cents)) throw new Error("amount");
    return { business, patient, treatment, plan, approved, cents, name: row.PatientName.trim(), notes: row.Notes?.trim() || null };
  });
}

export function retrySeconds(value, now = Date.now()) {
  const seconds = /^\d+$/.test(value || "") ? Number(value) : Math.ceil((Date.parse(value || "") - now) / 1000);
  return Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 604800) : 600;
}
