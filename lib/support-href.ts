export function supportHref(category?: "alteracao_senha" | "codigo" | "ativacao_acesso", unit?: string) {
  const parameters = new URLSearchParams({ sistema: "lyvra" });
  if (category) parameters.set("categoria", category);
  if (unit === "sorocaba" || unit === "salto") parameters.set("unidade", unit);
  return `https://www.ceoclubmentoria.app.br/central-suporte?${parameters}`;
}
