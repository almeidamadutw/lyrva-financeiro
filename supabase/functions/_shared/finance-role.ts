// Existing sessions and grants must continue to match their native area.
// Each of these areas represents the same operational finance role.
export function financeArea(area: unknown): boolean {
  return area === "financeiro" || area === "reminders" || area === "collections" || area === "invoices";
}

export function canReviewReminders(profile: {
  role: string; operational_area: string | null; is_active: boolean;
} | null): boolean {
  if (!profile?.is_active || profile.operational_area === "support") return false;
  return profile.role === "gestora" || profile.role === "ceo" ||
    (profile.role === "membro" && financeArea(profile.operational_area));
}
