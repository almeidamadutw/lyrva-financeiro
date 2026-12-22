export const hubOrigin = "https://cc-one-hub.vercel.app";
export const hubWorkspace = hubOrigin + "/espaco/";
export const hubApp = hubWorkspace + "?app=lyvra";
export const hubFrameAncestors = "frame-ancestors " + hubOrigin;
const paths = {
  tickets: "/suporte/?aba=chamados&sistema=lyrva",
  newTicket: "/suporte/?novo=1&sistema=lyrva",
  accounts: "/suporte/?aba=gerenciar-acessos&sistema=lyvra",
  integrations: "/suporte/?aba=integracoes&sistema=lyvra",
  activate: "/acesso/?modo=ativar&sistema=lyvra",
  reset: "/acesso/?modo=senha&sistema=lyvra",
} as const;

type Destination = keyof typeof paths;

export function hubSupportUrl(destination: Destination) {
  return hubOrigin + paths[destination];
}

export function notifyHub(action: "ready" | "workspace" | "support" | "tickets" | "unavailable") {
  if (typeof window === "undefined" || window.parent === window) return false;
  window.parent.postMessage({ type: "ceo-club-hub:" + action }, hubOrigin);
  return true;
}

const formerPaths: Record<string, Destination> = {
  "/suporte": "tickets",
  "/central-suporte": "tickets",
  "/central-de-suporte": "tickets",
  "/support": "tickets",
  "/acessos": "accounts",
  "/gerenciar-acessos": "accounts",
  "/access": "accounts",
  "/integracoes": "integrations",
  "/integrations": "integrations",
  "/hub/integracoes": "integrations",
  "/suporte/integracoes": "integrations",
  "/suporte/acessos": "accounts",
  "/meta-whatsapp-review": "integrations",
  "/ativar-acesso": "activate",
  "/nova-senha": "reset",
};

export function formerSupportUrl(url: URL) {
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  if (Object.hasOwn(formerPaths, pathname)) return hubSupportUrl(formerPaths[pathname]);
  if (pathname !== "/") return null;
  const view = url.searchParams.get("view");
  if (view === "integracoes" || view === "integrations") return hubSupportUrl("integrations");
  if (view === "acessos" || view === "access") return hubSupportUrl("accounts");
  if (view === "suporte" || view === "support") return hubSupportUrl("tickets");
  return null;
}
