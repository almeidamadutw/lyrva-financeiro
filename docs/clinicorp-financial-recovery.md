# Conferência financeira do Clinicorp

Implantação de 15/10/2026. A conferência inicial do histórico está em andamento; não representa certificação de igualdade de todo o banco.

## Operação automática

- `clinicorp-financial-sync` consulta um dia de criação por vez, no fuso de São Paulo. A resposta inteira é validada antes de aplicar valores.
- O banco guarda o conteúdo, a etapa e a posição confirmada. Cada transação aplica até 25 registros; interrupções retomam o conteúdo salvo.
- Uma concessão de dois minutos impede trabalhadores simultâneos. Tokens vencidos não podem confirmar alterações.
- O agendamento a cada 30 segundos só despacha quando há trabalho e nenhuma concessão ativa. O processamento tem orçamento de 42 segundos e não depende de uma tela aberta.
- As varreduras antigas de diretório, cobrança e reparo de histórico estão desativadas. A integração de recebimentos e notas continua separada.
- Datas com títulos ausentes no LYVRA e o período recente de cobrança têm prioridade. O restante do calendário desde 2015 também é coberto, inclusive dias sem registros locais.
- Ausência na fonte precisa de duas consultas independentes, separadas por pelo menos dois minutos. Ausência não equivale a pagamento.
- O Clinicorp continua sendo consultado somente para leitura. Nenhum envio de mensagem foi introduzido.
- Cada unidade tem intervalo persistente de 30 segundos entre consultas. Respostas 429 pausam a unidade inteira, com espera progressiva e respeito ao `Retry-After`; falhas de rede e servidor também recebem espera. Conteúdo já salvo pode continuar sendo aplicado durante a pausa, sem novas consultas.
- Em Sorocaba e Salto de Pirapora, os lembretes de vencimento têm preferência sobre novas consultas financeiras a partir de um minuto antes da abertura da rotina das 09h, no horário de São Paulo. A sincronização segue nas outras unidades e retoma as consultas da unidade assim que não houver lote de lembretes pronto ou em conferência. O processamento de conteúdo já baixado continua disponível. Veja [envio automático de lembretes](lembretes-vencimento.md#envio-automático).
- Pedidos de conferência ao abrir um caso recebem prioridade mesmo após uma consulta anterior bem-sucedida. Os dias atuais voltam à prioridade após 15 minutos; a reserva para histórico e a pausa da API continuam valendo.

## Valores e identidade

O ID externo exato, dentro da unidade, vincula cada parcela. Data e valor iguais não autorizam associar duas parcelas com IDs externos diferentes. Versões antigas não substituem versões mais recentes do snapshot. Cancelamento prevalece sobre flags de recebimento.

Uma linha validada corrige o valor, vencimento e situação da parcela. Recebimentos ficam preservados no livro de pagamentos; um recebimento isolado não redefine o total de um contrato. Planos técnicos deixam de sobrescrever preferências fiscais e totais de contratos compartilhados. Valores sem comprovação do contrato aparecem como a conferir. Na régua, títulos sem correspondência validada de ID, valor, vencimento e situação exibem “Em conferência”. O cartão identifica explicitamente totais parciais. Ao abrir um caso, a verificação recebe prioridade; registros de negociação exigem conferência de até cinco minutos também no banco.

O CPF do responsável financeiro só identifica o paciente quando o nome do responsável e o nome do paciente coincidem. Com identidades distintas, o paciente recebe vínculo pelo ID externo e permanece sem CPF próprio quando a fonte não o informa. Isso preserva o cadastro do responsável. A correção liberou o lote bloqueado de Sorocaba: 89 registros processados, 53 alterados e 30 vínculos antigos resolvidos, sem conflitos restantes para aquele paciente. Em 15/10 às 16:16, as duas unidades tinham zero dias financeiros prioritários sem primeira conferência; isso não certifica o histórico inteiro.

## Leitura da interface

As duas [carteiras](04-funcionalidades.md#régua-de-cobrança) abrem com todos os meses. A consulta `get_collection_portfolio_page` conta os vencidos do paciente na unidade antes de retornar páginas de até 300 casos. O navegador verifica as contagens, repete a leitura uma vez em caso de divergência e aplica os filtros de vencimento sobre a carteira completa. A conciliação geral consulta o período no servidor quando aberta.

O saldo inclui apenas os títulos conferidos. Um vencido ainda no prazo de três dias úteis pode entrar na soma e na classificação. O telefone, as anotações e o registro de contato desse boleto aguardam a liberação.

Ao registrar uma negociação, a tela confirma o salvamento e fecha o formulário assim que `register_collection_interaction` retorna com sucesso. A releitura do caso acontece em segundo plano. Se a atualização da carteira falhar, use **Tentar novamente** para conferir o saldo. Se o salvamento falhar, o formulário mantém a observação e os campos preenchidos.

Pacientes e notas têm leitura paginada e ordenação estável, evitando totais ou listas cortados silenciosamente. Respostas de uma consulta anterior não substituem a unidade/período atual da régua. O aviso global informa a cobertura inicial e as tentativas pendentes.

## Acompanhamento

Se a tela da régua falhar ao carregar, confira nos logs do PostgREST o código `57014` na RPC `get_collection_portfolio_page`. Confira a execução do agendamento `lyvra_clinicorp_financial_sync` em `cron.job_run_details` e a conclusão dos lotes em `private.clinicorp_sync_days.last_success_at` para verificar a atualização da fonte.

`public.get_clinicorp_sync_status(p_unit_code)` respeita as unidades do usuário autenticado. Detalhes operacionais e respostas completas ficam restritos ao serviço:

```sql
select unit_id,status,phase,count(*) as days,
  sum(returned_rows) as source_rows,max(last_error) as error
from private.clinicorp_sync_days
group by unit_id,status,phase;
```

Para pausar o novo trabalhador, um administrador pode definir `private.clinicorp_sync_control.enabled=false`. O conteúdo e a posição permanecem salvos. Não reativar as varreduras antigas junto com o novo trabalhador.

## Validação

Passaram a compilação Next.js de produção, TypeScript, oito testes do trabalhador e os testes existentes de acesso e integração. A validação transacional no banco confirmou importação de um título ausente, valor igual à fonte, repetição sem regravação financeira, rejeição de concessão inválida e conferência final, com rollback da massa de teste. Os RPCs de leitura foram comparados com a fila canônica e tiveram permissões verificadas.

A suíte antiga de verificações textuais da interface já apresentava três falhas no commit base. Foram reproduzidas sem as alterações deste pacote; não são evidência de falha nova de execução. A conferência inicial da base continua automaticamente após a publicação.

Na correção de limites e identidade, passaram 19 testes direcionados e a compilação Next.js/TypeScript. O teste transacional `tests/clinicorp-rate-and-identity.sql` verifica paciente distinto do responsável sem alterar seu cadastro, pausa isolada por unidade, rejeição de concessão inválida, aplicação de conteúdo salvo durante a pausa, permissão exclusiva do serviço e prioridade de nova conferência após sucesso recente. Todas as massas são revertidas. O trabalhador remoto está na versão 3.

A conferência final em dois lotes recentes comparou 122 boletos: 79 de Sorocaba e 43 de Salto de Pirapora. Não houve divergência de ID/vínculo, valor ou vencimento; os saldos da fonte e locais coincidiram em R$ 13.462,92 e R$ 9.687,50, respectivamente. Trata-se de amostra de lotes, não de todo o histórico. O banco também recusou, em teste com rollback, registrar uma interação após retirar a comprovação recente da parcela.

## Entrada de Vendas

Depois da importação, o AVERA pode [conciliar pagamentos](entrada-de-vendas.md#conciliação-com-o-clinicorp) consultando o espelho financeiro local. Essa etapa preserva o agendamento das consultas ao Clinicorp. A leitura não cria boletos, notas nem lembretes.

## Recebimentos do fechamento

- A [consulta](../supabase/migrations/20261223162201_monthly_closing.sql) usa o [índice de data local](../supabase/migrations/20261223162049_monthly_receipt_index.sql). A origem é o espelho do Clinicorp por unidade e identificador do pagamento. Lançamentos e parcelas do LYVRA servem para detectar conflitos, sem nova soma.
- Entram recebimentos presentes, positivos, recebidos e confirmados, com estado externo compatível. Cancelamentos explícitos ficam fora. Conflitos de valor, registros recebidos sem confirmação ou indícios de estorno vão para conferência. Os confirmados sem recebimento formam outro indicador, por data de confirmação. Ausência das duas datas válidas impede alocar o pagamento ao mês.
- A cobertura mede os dias de **criação** dos lançamentos consultados com sucesso. Recebimentos podem pertencer a lançamentos criados em outras datas. Confira o extrato da unidade antes de registrar a versão. O total é bruto e não representa lucro, saldo bancário ou quitação da carteira.

## Conferência dos relatórios mensais

Desde a revisão de 23/12/2026, o [serviço mensal](../supabase/functions/clinicorp-monthly-finance/index.ts) consulta `/financial/list_summary` e `/financial/list_cash_flow` para a mesma unidade, do primeiro ao último dia do mês, inclusive. No mês corrente o limite é o dia de hoje em São Paulo. Esse movimento de caixa é independente da [conferência de recebimentos](#recebimentos-do-fechamento). Somar os dois totais duplicaria movimentações.

### Como os valores são conferidos

- O [processamento](../supabase/functions/clinicorp-monthly-finance/report.mjs) compara a identificação da clínica, as datas do resumo e o mês do fluxo. Para os movimentos próprios da unidade, considera apenas lançamentos realizados, verifica identificadores repetidos e converte os valores em centavos. Os registros da contrapartida do paciente ficam fora das entradas da clínica.
- A data de caixa vem de `AtomicDate`. Nesse relatório, `DEBIT` representa entrada e `CREDIT` representa saída. O agrupamento diário inclui os dias com movimento. As previsões e as formas de entrada vêm do fluxo e não são somadas novamente ao realizado. O painel mostra a diferença entre o fluxo e a soma das formas detalhadas.
- Uma entrada negativa só pode compor a prévia quando as entradas positivas correspondem ao resumo, o total com as negativas corresponde ao fluxo e nenhum dia tem total de entradas negativo. A divergência continua bloqueando o fechamento.
- As saídas são agrupadas por data, categoria e competência. A competência vem de `AP_CompetenceMonth` ou, quando ausente, de `CompetenceAtomicDate`. Sem as duas informações, o valor continua nas saídas do dia e fica pendente de classificação para apurar o lucro. A categoria ausente aparece como **Sem categoria**.
- A soma detalhada das saídas da unidade deve coincidir com o fluxo. O resumo pode incluir um lançamento manual de dentista já liquidado (`DENTIST_MANUAL_POST`) sem vínculo da conta nem da contrapartida com a unidade. A diferença só é aceita quando esses lançamentos explicam exatamente o excedente do resumo. O sistema registra o aviso `excludedAccount` sem atribuir à unidade os valores ou os detalhes externos.

### Como agir diante de uma divergência

| Situação | Resultado no LYVRA | Conferência recomendada |
| --- | --- | --- |
| As entradas do resumo e do fluxo diferem, e a soma detalhada confirma um dos dois totais | Com as saídas conciliadas, a consulta provisória mostra os dois totais e usa os lançamentos da clínica no movimento diário. Saldo final, lucro e confirmação do mês ficam pendentes. | Compare o mesmo intervalo e a mesma unidade no resumo e no fluxo. Confira os dias com movimento antes de corrigir a origem. |
| O resumo inclui uma saída profissional externa conciliada | A saída externa fica fora do caixa e das despesas. O painel sinaliza a exclusão e o resultado gerencial fica parcial. | Confira a vinculação da conta profissional no Clinicorp antes de fechar. |
| A soma das entradas não coincide com nenhum dos relatórios ou as saídas não conciliam | A importação rejeita o lote e mantém a última leitura disponível com aviso de falha. | Revise a unidade, o período, as baixas e a origem da diferença. Aguarde nova importação e atualize a consulta. |
| Há despesas pagas sem competência | O caixa inclui os pagamentos, e o painel identifica o valor fora da apuração gerencial. | Filtre **Sem competência** em **Despesas gerais** e confira a competência no Clinicorp. |

A [validação no banco](../supabase/migrations/20261223165512_month_book_review.sql) confere os campos, as datas e as somas diárias e de despesas. Em uma prévia divergente, `incomeReview.summaryCents` guarda a entrada do resumo e `incomeReview.flowCents` a do fluxo. O campo `inCents` corresponde à soma dos lançamentos da unidade. A importação pode estar completa, com `last_error` vazio, e ainda exigir essa conferência. Nenhum lançamento artificial compensa a diferença.

### Atualização e recuperação

O [agendamento](../supabase/migrations/20261223164617_month_book_schedule.sql) verifica a fila a cada minuto. A [reserva de trabalho](../supabase/migrations/20261223164438_clinicorp_month_books.sql) vale por 120 segundos e admite uma janela por unidade de cada vez. O mês corrente tem prioridade e volta à fila após uma hora. O anterior volta após seis horas. Os demais, desde janeiro de 2026, voltam após sete dias ou diariamente quando há divergência nas entradas.

O [corte de calendário](../supabase/migrations/20261223165854_month_book_cutoff.sql) usa o início da reserva de leitura. À meia-noite de São Paulo, a consulta do dia anterior deixa de valer como cobertura do dia corrente. Na virada do mês, o período anterior volta à fila imediatamente e precisa de uma consulta iniciada após essa virada para ser fechado. A rotina respeita o controle geral da sincronização, as reservas dos lembretes e as pausas da unidade.

Em erro comum, o mês aguarda 30 minutos e os demais podem avançar. Uma resposta HTTP 429 pausa a unidade nessa fila conforme `Retry-After`, entre dez minutos e sete dias. Sem prazo válido, a pausa é de uma hora. Em caso de falha, confira os [indicadores técnicos](07-operacao-testes.md#validar-despesas-caixa-e-resultado) antes de tratar uma ausência de dados como movimento zero.

## Conferir a DRE com o Clinicorp

A [DRE mensal](04-funcionalidades.md#dre-mensal) usa as mesmas fontes do fechamento. As entradas e saídas vêm dos relatórios financeiros. A [receita por competência](03-dados-integracoes.md#receita-automática-do-clinicorp) vem dos procedimentos marcados como executados nos orçamentos aprovados. **Atualizar** relê os dados locais. Para investigar diferenças, compare a mesma unidade e o mesmo mês.

- Confira **Despesas pagas** com as saídas do caixa. Uma conta paga neste mês pode pertencer a outra competência. Em **Gastos por competência**, selecione a categoria para conferir os valores originais antes dos ajustes gerais.
- Pagamentos sem competência aparecem no caixa e ficam fora do resultado. Confira **Despesas gerais → Sem competência** no fechamento. Corrija a origem no Clinicorp e aguarde a importação.
- O mês em andamento, a cobertura histórica incompleta e o lançamento profissional externo excluído sinalizam uma prévia parcial. A ausência de relatório, falha na atualização do mês ou divergência das entradas impede apurar seu resultado. Siga os [critérios de conciliação](#como-agir-diante-de-uma-divergência).
- Para conferir a receita, compare a quantidade de procedimentos executados e a soma dos valores com desconto na data de execução. Inclua orçamentos aprovados em meses anteriores. O mês da venda e o mês do recebimento podem ser diferentes. Quando só parte das execuções estiver registrada, o total automático pode ser parcial.
- Se houver ajuste manual, confira a [base gerencial](05-fluxos.md#conferir-a-base-do-mês) da unidade e do mês. A correção prevalece até que a gestão restaure o automático. Uma baixa tardia pode alterar a posição atual sem substituir uma versão salva.

### Pendências da receita automática

| Sinal em `revenueIssue` | O que conferir |
| --- | --- |
| `loading` | A leitura dos orçamentos está incompleta. Verifique a cobertura das janelas de aprovação e a fila de checkouts. |
| `stale` | A unidade está com erro de sincronização, a fonte foi desativada ou há uma leitura necessária com mais de 48 horas. Confira as pausas e a última atualização. |
| `invalid` | Há uma lista inconsistente ou um identificador de execução duplicado na unidade. Verifique datas, marcações e preços dos procedimentos no Clinicorp. |
| `empty` | A leitura terminou sem encontrar execuções para aquela competência. Confira se a equipe registrou a baixa dos procedimentos. A receita fica pendente. |

Se os relatórios financeiros estiverem conciliados, a gestão pode consultar o resultado de caixa enquanto a apuração dos serviços estiver pendente. Uma execução válida com preço zero entra na contagem e na soma pelo valor registrado.
