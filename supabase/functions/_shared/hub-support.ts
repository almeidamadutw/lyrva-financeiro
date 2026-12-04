export function centralSupportEnabled() {
  return Deno.env.get("LYVRA_CENTRAL_SUPPORT_ENABLED") === "true";
}
