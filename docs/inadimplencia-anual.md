# Inadimplência anual

## Como conferir

1. No LYVRA, abra **Painel anual → Inadimplência**. Selecione a unidade e o ano. O painel admite anos desde 2026 e já permite abrir a estrutura de janeiro a dezembro de 2027.
2. Confira a data da leitura e os avisos antes de comparar Sorocaba e Salto de Pirapora. A opção **Atualizar** consulta a base local do Clinicorp. A consulta não altera cobranças, pagamentos, acordos ou o fechamento mensal.
3. Confira o período e o indicador no gráfico. No acumulado, use o primeiro saldo inicial e o último saldo final dos meses decorridos. Somam-se somente os movimentos. Meses sem cobertura deixam o movimento correspondente indisponível.
4. Na comparação, o consolidado exige dados das duas unidades para cada valor. Confira as linhas individuais quando houver lacunas. O PDF e o Excel seguem os filtros da tela.

A consulta real exige gestora ou CEO ativa da área de gestão com acesso à unidade ativa. O suporte testa com dados fictícios no [modo beta](04-funcionalidades.md#modo-beta). A resposta da consulta contém somente agregados, datas, estados, códigos de unidade e avisos.

## O que os valores representam

O saldo acompanha os boletos vencidos da carteira de cobrança. O LYVRA exige paciente ativo na unidade, plano ativo, parcela aberta, caso aberto e verificação do título na base local do Clinicorp. O valor, o vencimento e o paciente precisam conferir. Valem todos os vencimentos anteriores ao dia da leitura em São Paulo, inclusive antes do prazo de contato da régua.

**Saldo final = saldo inicial + novos atrasos − recebido − renegociações − descontos − cancelamentos + ajustes.**

| Coluna | Regra |
| --- | --- |
| Saldo inicial | Última posição válida na virada do mês anterior, inclusive de dezembro para janeiro. |
| Novos atrasos | Boletos observados pela primeira vez fora do saldo inicial cujo primeiro dia em atraso cai no mês. Um boleto que vence em 31 de dezembro pode entrar em 1º de janeiro. |
| Recebido | Título que saiu da carteira com recebimento e confirmação no Clinicorp, unidade, titular, vencimento e valor compatíveis. A data de recebimento ou, quando ausente, de confirmação deve estar no mês, após o vencimento e a partir da primeira observação. Estorno, reembolso, cancelamento ou conflito de valor impedem a classificação como recuperação. |
| Renegociações | Principal que saiu da carteira com origem vinculada a acordo concluído no mês. Deduz-se o desconto identificado. Uma proposta em andamento não basta. |
| Descontos | Diferença positiva entre o total original e o negociado quando todos os títulos originais do acordo saíram da carteira e os valores conferem. Sem essa cobertura, a parte identificada permanece em renegociações. |
| Cancelamentos | Saída com cancelamento explícito do título original na fonte, sem acordo concluído correspondente. |
| Ajustes | Variação com sinal. Inclui títulos antigos incorporados depois, mudanças de valor e saídas sem evidência para outras categorias. Uma saída sem causa comprovada reduz o saldo por ajuste e não entra no caixa. |
| Saldo final | Soma dos títulos vencidos e verificados na leitura. Títulos em conferência ficam de fora, com contagem separada. |

Por exemplo, se dois boletos de R$ 100 saírem por um acordo concluído de R$ 130, com origens e valores conferidos, a redução será de R$ 130 em renegociações e R$ 70 em descontos. O caixa recuperado permanece em R$ 0 nesse evento.

## Cobertura e limites

| Estado | Como ler |
| --- | --- |
| Futuro | O mês ainda não começou. |
| Sem leitura | Faltou uma posição válida na virada ou a unidade está sem base verificável na consulta atual. |
| Parcial | Há saldo observado, mas falta o saldo inicial. Os movimentos ficam em branco. |
| Em curso | O mês está aberto. A posição reflete a base local no momento da consulta. |
| Encerrado | A posição foi registrada na virada e havia saldo inicial. É um registro automático da carteira, independente da aprovação do fechamento mensal. |

O Clinicorp local mantém a versão atual de cada título. Ela não comprova os saldos de meses passados. Se a coleta começar em dezembro de 2026, o primeiro dezembro será parcial. Janeiro de 2027 terá abertura se a leitura do fim de dezembro for concluída. Uma lacuna interrompe a continuidade. O próximo saldo válido volta a servir de base para o mês seguinte.

O horário indica quando o LYVRA leu a base, que pode estar defasada em relação ao Clinicorp. Um título que entrou e saiu entre observações pode faltar nos dois movimentos. No mesmo mês, o LYVRA acompanha cada título pela unidade e pelo identificador de origem. Uma reabertura pode desfazer uma saída, e uma nova leitura do mesmo título evita dupla contagem. O valor zero em uma categoria coberta indica ausência de movimentos comprovados nessa categoria.

## Operação

A [migração](../supabase/migrations/20261228125250_annual_arrears.sql) faz a primeira leitura e agenda a função interna `private.capture_annual_arrears()` no trabalho `lyvra_annual_arrears` do pg_cron, nos minutos 19, 49 e 59 de cada hora. Apenas uma observação dos últimos 15 minutos do mês em São Paulo serve para a virada. Vale a mais recente dentro da janela. Se faltar, confira o histórico de execução do trabalho e a sincronização do Clinicorp. Preserve a lacuna sem preencher o passado com o saldo de hoje.

A tabela privada `annual_arrears_periods` mantém uma linha por unidade e mês. As observações atualizam o mês corrente e preservam os anteriores. A tabela usa RLS e não permite leitura pelos clientes. Os mapas internos guardam chaves dos títulos, identificadores locais do vínculo com a unidade, datas e valores em centavos. A função de consulta `public.annual_arrears(p_year integer)` devolve 12 posições por unidade autorizada, sem esses identificadores.

O [teste isolado](../tests/run-annual-arrears.mjs) usa PGlite e dados sintéticos. Cobre permissões, unidades, limites de ano e vencimento, virada em São Paulo, acordos, recebimentos, estornos, reaberturas, ajustes, privacidade e falhas na coleta. Para executar com o módulo local de QA, rode na raiz do repositório.

```sh
LYVRA_PGLITE_MODULE=../qa/node_modules/@electric-sql/pglite/dist/index.js node tests/run-annual-arrears.mjs
```

Veja também o [índice de documentação](README.md) e a [conferência do fechamento mensal](05-fluxos.md#conferir-e-fechar-o-mês).
