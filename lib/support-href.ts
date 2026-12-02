type SupportLink = {
  category?: "alteracao_senha" | "codigo" | "ativacao_acesso";
  unit?: string;
  tab?: "gerenciar-acessos" | "integracoes";
};

export function supportHref({ category, unit, tab }: SupportLink = {}) {
  const parameters = new URLSearchParams({ sistema: "lyvra" });
  if (category) parameters.set("categoria", category);
  if (unit === "sorocaba" || unit === "salto") parameters.set("unidade", unit);
  if (tab) parameters.set("aba", tab);
  return `https://www.ceoclubmentoria.app.br/central-suporte?${parameters}`;
}
