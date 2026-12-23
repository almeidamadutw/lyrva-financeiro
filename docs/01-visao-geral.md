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

O [fechamento por unidade](04-funcionalidades.md#fechamento-mensal) consolida a conferência do mês pelo Financeiro. A gestão registra versões que podem ser revistas sem alterar o histórico nem movimentar o caixa.
