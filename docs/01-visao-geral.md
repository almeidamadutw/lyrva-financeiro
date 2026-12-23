# Visão geral do LYVRA

## Missão
Acompanhar obrigações financeiras das unidades Sorocaba e Salto de Pirapora, incluindo pacientes, parcelas, pagamentos, boletos, cobrança, emissão de notas e indicadores.

## Papéis
- Gestão financeira: carteira, indicadores e acompanhamento.
- A equipe do [Financeiro](05-fluxos.md#rotina-do-financeiro) opera lembretes, cobranças e notas fiscais com uma única conta nas unidades autorizadas. A responsabilidade por cada registro continua individual.
- Suporte e liderança: administração de acessos, rastreio e incidentes conforme perfil.

## Limites
- O LYVRA organiza obrigações e apresenta dados locais reconciliados com o Clinicorp.
- A sincronização do Clinicorp não deve ser confundida com envio de mensagens e nem com emissão automática de nota fiscal.
- O sistema distingue **valor conhecido e confirmado** de **valor sob conferência**.
- As próximas evoluções e as etapas de homologação de Diárias estão em [pendências](08-pendencias.md).

## Fonte de verdade
Código da UI em `components/`, lógica de domínio em `lib/`, worker/Edge Functions em `supabase/functions/`, migrações em `supabase/migrations/`, testes em `tests/`.

## Fechamento mensal

No [fechamento por unidade](04-funcionalidades.md#fechamento-mensal), a equipe confere os recebimentos dos pacientes, as despesas pagas e o movimento diário de caixa. O LYVRA importa os relatórios do Clinicorp. As correções dos lançamentos são feitas na origem.

A gestão pode [conferir a base do mês](05-fluxos.md#conferir-a-base-do-mês) e apurar o resultado gerencial por competência. Uma despesa de novembro paga em dezembro, por exemplo, afeta o lucro de novembro e o caixa de dezembro. A confirmação preserva a versão consultada sem movimentar o caixa.

## DRE mensal

A [Demonstração do Resultado do Exercício](04-funcionalidades.md#dre-mensal) oferece à gestão uma visão mensal por competência. O LYVRA compara gastos, lucro ou prejuízo e margem líquida das unidades autorizadas. A posição atual pode mudar com novos pagamentos ou revisões da base. O histórico do fechamento preserva os valores salvos em cada versão.
