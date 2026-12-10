/**
 * Accept only the response for the exact patient ID requested. Numeric IDs
 * that lost precision when parsed from JSON cannot establish identity.
 * @param {unknown} payload
 * @param {string} patientId
 */
export function parseClinicorpPatientContact(payload, patientId) {
  if (!payload || typeof payload !== "object") return null;
  const wrapper = /** @type {Record<string, unknown>} */ (payload);
  const content = wrapper.data ?? wrapper.Data ?? wrapper.patient ?? wrapper.Patient ?? payload;
  if (Array.isArray(content) && content.length !== 1) return null;
  const value = Array.isArray(content) ? content[0] : content;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = /** @type {Record<string, unknown>} */ (value);
  const identifier = row.PatientId ?? row.patientId ?? row.id ?? row.Id;
  if (
    (typeof identifier !== "string" && !Number.isSafeInteger(identifier)) ||
    String(identifier).trim() !== patientId
  ) return null;

  const name = row.Name ?? row.FullName ?? row.PatientName;
  const trimmedName = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
  const fullName = trimmedName.length > 0 && trimmedName.length <= 240 ? trimmedName : null;
  const active = row.Status === undefined || String(row.Status).trim().toUpperCase() === "ACTIVE";
  const registeredPhone = [row.MobilePhone, row.Mobile, row.Phone]
    .map(normalizeClinicorpContactPhone).find(Boolean);
  return { fullName, phone: fullName && active ? registeredPhone ?? null : null };
}

/** @param {unknown} value */
export function normalizeClinicorpContactPhone(value) {
  if (typeof value !== "string" && !Number.isSafeInteger(value)) return null;
  const input = String(value).trim();
  if (!/^\+?[\d\s().-]+$/.test(input)) return null;
  const digits = input.replace(/\D/g, "");
  if (/^55[1-9][0-9]{9,10}$/.test(digits)) return digits;
  return /^[1-9][0-9]{9,10}$/.test(digits) ? `55${digits}` : null;
}
