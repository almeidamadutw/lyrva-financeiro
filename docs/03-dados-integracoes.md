# Dados, integrações e consistência

## Perfil operacional do Financeiro

O [acesso pelo Hub](07-operacao-testes.md#abertura-do-painel-pelo-ceo-club-hub) cria novos perfis do Financeiro com `profiles.role = 'membro'` e `profiles.operational_area = 'financeiro'`. Os códigos anteriores `reminders`, `collections` e `invoices` permanecem compatíveis. A conta usa seu próprio `user_id` e os vínculos autorizados em `profile_units`. O acesso às três rotinas não redistribui tarefas, carteiras ou registros históricos.

## Entidades operacionais
Pacientes, planos/contratos financeiros, parcelas, pagamentos/baixas, obrigações fiscais, tarefas, cobranças, interações, promessas, usuários/perfis, unidades, integrações e auditoria. Para nomes exatos e cardinalidades, consultar as migrações SQL e as consultas da UI antes de modificar.

## Folha de ponto dos profissionais

O Supabase guarda o cadastro por unidade em `professional_pay_profiles`, as regras por vigência em `professional_pay_rules` e o lançamento de cada dia em `professional_attendance`. A regra e o valor em centavos são gravados na validação. `professional_attendance_history` guarda as versões do lançamento, com usuário e horário, em trilha própria. As alterações usam RPCs autenticadas e transações do PostgreSQL.

A competência limita os lançamentos da folha. O cadastro do profissional é consultado por unidade e a regra vale desde sua vigência até a próxima regra aplicável. Arquivar preenche `archived_at` no mesmo cadastro. Arquivamento e reativação ficam no log de auditoria.

Os valores padrão de entrega e de serviço do dia ficam na versão da regra em `price_items`. Cada cálculo salvo guarda nome, quantidade e valor em `priced_items` no lançamento e no histórico. No modo `fixed_day`, a quantidade é sempre um e o valor corresponde ao serviço na tabela vigente. A RPC `get_professional_procedure_prices` consulta o último valor unitário validado ou pago de cada procedimento para o profissional e a unidade selecionados.

As diárias validadas sem `approved_at` entram na consulta paginada `get_pending_professional_pay_approvals`. A RPC `approve_professional_attendance` confere o perfil, a unidade e a revisão do lançamento, grava `approved_at` e `approved_by` e adiciona a decisão ao histórico na mesma transação. A regra de transição da folha exige aprovação para novos registros de pagamento.

`record_professional_attendance_signature` registra a assinatura desenhada em PNG e o operador da sessão em `private.professional_attendance_signatures`. Na mesma transação, atualiza `tablet_signed_at` em `professional_attendance`, registra a ação `tablet_signed` no histórico e cria o lançamento como pendente quando necessário. A listagem carrega somente o horário da assinatura. A imagem é obtida sob demanda pelo RPC `get_professional_attendance_signature`, que verifica o acesso à unidade.

A assinatura no tablet e a folha física são fontes de conferência usadas na folha própria do LYVRA. O cadastro e a agenda do Clinicorp ficam fora desse fluxo nesta versão.

## Clinicorp
- Integração separada por unidade; não cruzar Sorocaba e Salto por nome ou data.
- Consultas são de leitura e não autorizam escrever de volta no Clinicorp.
- A baixa de parcela depende de comprovante/estado confirmado na fonte, não de mera anotação de contato.
- O mecanismo conservador não deve duplicar pacientes/títulos nem unificar parcelas apenas por valor e data.
- Reconciliação do histórico usa controle de cursor, limite de API, concessão de trabalho e verificações de status externo. Detalhes em [clinicorp-financial-recovery.md](clinicorp-financial-recovery.md).

## Carteiras e histórico de AR

A [consulta de carteiras](../supabase/migrations/20261223124703_collection_portfolio_page.sql) usa o vencimento anterior ao dia atual em São Paulo e saldo positivo. Exige vínculo ativo, plano ativo do Clinicorp, boleto identificado no plano ou confirmado na parcela e caso em aberto. Exclui títulos pagos, cancelados e estornados. `get_collection_portfolio_page` calcula `overdue_count` por unidade e paciente antes de filtrar a carteira e paginar por ID do caso. O campo `is_eligible` controla o contato. A [conferência da fonte](clinicorp-financial-recovery.md#leitura-da-interface) controla o valor exibido.

A [migração de AR e protesto](../supabase/migrations/20261223125016_collection_notices.sql) mantém os eventos em `private.collection_notice_events`, com RLS e sem acesso direto pela conta autenticada. `record_collection_notice` acrescenta autor, data, canal, observação e casos vinculados. A gravação compara a revisão informada com o último evento ativo do paciente na unidade. Em conflito, releia o histórico antes de repetir.

`get_collection_notices` retorna os eventos da carteira de dois ou mais vencidos. Cada registro de AR acompanha as dívidas abrangidas enquanto alguma delas continuar aberta na unidade. O protesto acompanha um único boleto. A confirmação grava o evento e a interação de cobrança na mesma transação.

### Acompanhamento das cobranças

A [consulta de acompanhamento](../supabase/migrations/20261223185723_collection_followup.sql) recebe até 500 identificadores de casos por chamada a `get_collection_followup`. A função privada confere perfil, vínculo, unidade ativa, origem Clinicorp, plano, boleto, saldo em aberto e liberação para contato. As datas seguem o horário de São Paulo. A consulta mantém os boletos do mesmo paciente em unidades diferentes separados.

| Campo | Uso |
| --- | --- |
| `latest_interaction` | Último registro do boleto, inclusive uma anotação. |
| `last_action_outcome` e `last_action_next_at` | Resultado e data da última ação, ignorando anotações posteriores para preservar uma promessa ou um pagamento informado. |
| `last_collection` | Última tentativa com autoria e canal de atendimento, com identificadores, data e resultado, sem texto da conversa. |
| `has_patient_contact` e `patient_contact_outcome` | Contexto dos outros boletos liberados do paciente na mesma unidade, inclusive fora do lote consultado. O contexto permite acompanhar a etapa sem copiar a data, o canal ou a promessa de outro título. |

A última tentativa considera contato, tentativa sem resposta, negociação, promessa e informação de pagamento. Eventos do sistema, observações, conclusão de acordo e protesto ficam fora desse indicador. Para novos atendimentos, a ficha grava o canal escolhido em `register_collection_interaction`. O filtro lê o canal gravado. Uma [atualização na gravação de renegociações](../supabase/migrations/20261223185724_renegotiation_channel.sql) permite que a opção [Registrar contato](renegociacoes.md#como-registrar-um-acordo) do editor de acordos também informe o canal. Versões anteriores do aplicativo que omitem o canal mantêm o padrão de ligação. O histórico antigo permanece intacto.

A [contagem por canal do Hub](../supabase/migrations/20261223185726_collection_metrics.sql) preserva os rótulos das interações existentes. A tabela privada `lyvra_metrics.collection_cutoff` registra o maior identificador encontrado na primeira aplicação. Acima dele, tentativas e contatos usam o canal gravado. Versões antigas ainda abertas podem gravar o padrão de ligação. A contagem de um protesto manual com autoria exclui o registro duplicado do fluxo de AR. O Hub recebe totais por pessoa, dia, unidade e ação.

## Pagamentos após renegociação

A [migração de acompanhamento](../supabase/migrations/20261222163300_renegotiation_tracking.sql) guarda acordos, reservas de títulos, cronogramas e eventos no esquema privado. As consultas públicas usam a sessão da unidade para ler as baixas pelo ID do título e paciente, com controle de versão nas gravações. O [histórico](../supabase/migrations/20261222163646_renegotiation_history.sql) reúne indícios por unidade, paciente e dia. O processamento é independente da sincronização financeira e não escreve no Clinicorp. Consulte [as regras da aba](renegociacoes.md).

### Consulta anterior para conferência

A [consulta de retomadas](../supabase/migrations/20261215131138_collection_payment_returns.sql) lê as interações dos casos encerrados ou pagos de títulos vencidos. Considera o dia do acordo formal mais recente por paciente e unidade. Se não houver acordo, usa a última menção a renegociação nas observações apenas para conferência. A data do contato segue o fuso de São Paulo.

A consulta cruza a parcela paga com o espelho presente e confirmado do Clinicorp por unidade, paciente externo, identificador do título, vencimento e valor. Verifica cancelamento, estorno e estado externo. Usa o dia de recebimento da fonte ou, quando ausente, o dia de confirmação. A parcela pode estar em um plano novo. O vínculo se dá pelo título original, pelo identificador do contrato (`PaymentHeaderId`) ou pelo tratamento (`TreatmentId`). Um pagamento em outro contrato sem vínculo conhecido fica em conferência quando há acordo formal.

A RPC `get_collection_payment_returns` devolve em JSON apenas paciente, unidade, data do registro, data e valor do primeiro dia de pagamento e classificação. A tela valida os campos e gera o PDF localmente. A consulta não altera o Clinicorp, as baixas, as filas ou as mensagens.

## Pagamentos e nota fiscal
Os estados financeiros e fiscais são persistidos no Supabase. A emissão de NF é acompanhada pelo sistema, mas **não está documentada como emissão fiscal automática ativa**.

A política de leitura de `financial_tasks` calcula as unidades permitidas com `private.has_unit_access` para a consulta. O índice parcial `financial_tasks_assignee_open_due_idx` atende notificações pendentes por responsável e vencimento. A régua busca o plano financeiro vinculado a cada parcela pela chave primária antes de paginar.

## WhatsApp
Existem Edge Functions e infraestrutura de webhook/revisão para integração Meta. A existência do código **não equivale a disparo automatizado habilitado, aprovação de templates ou cobrança configurada**. Conferir ambiente, consentimento, template e logs antes de ativar.

## Lembretes no dia do vencimento

A regra de preparação dos lembretes usa `units.payment_reminder_days_before = 0`. A tarefa em `financial_tasks` fica no próprio `installments.due_date`, no fuso `America/Sao_Paulo`. A pré-conferência verifica esse dia, a confirmação da fonte, as exclusões e o contato do responsável pelo pagamento que consta no título exato do Clinicorp. `get_boleto_reminder_payers` retorna apenas o primeiro nome e o final do telefone para as tarefas autorizadas na unidade. Os dados do pagador permanecem no título financeiro.

Na rotina diária, a origem do telefone e o vínculo com a primeira tentativa ficam no registro privado de disparos. O worker confere o telefone alternativo na resposta do boleto e exige o documento do mesmo pagador. A tentativa de reenvio conserva o retorno da Meta da tentativa original.

O reagendamento mantém a identidade da tarefa para evitar duplicação e preserva o histórico encerrado. A preparação não cria mensagens em `message_events` nem dispara WhatsApp. A [conferência do modelo](lembretes-vencimento.md#conferência-do-modelo-na-meta) usa o nome salvo em `template_boleto_d1`, o idioma em `template_language` e a conta Meta do vínculo atual. O RPC `get_whatsapp_reminder_template_credentials` é limitado a `service_role` e disponibiliza o material criptografado somente ao servidor.

O [teste interno](lembretes-vencimento.md#teste-interno-com-imagem) grava em `private.whatsapp_reminder_internal_tests`; a imagem fica em Storage privado. O identificador da tentativa segue na Meta como `biz_opaque_callback_data`. O webhook assinado verifica conta, número e mensagem antes de atualizar o status e preserva o estado de entrega ou leitura quando recebe um evento anterior depois.

## Proteção
CPF, telefone, valores, tokens e payloads de API são dados sensíveis. Não incluir amostras reais em commits, testes ou documentação.

## Controle de Entrada de Vendas
A [consulta de recebimentos](../supabase/migrations/20261217151000_match_programmed_entry_receipts.sql) confere de 1 a 100 parcelas do AVERA em `clinicorp_payment_snapshot`. Cada correspondência traz apenas a referência da parcela, o ID do pagamento no Clinicorp e a data da baixa. O serviço preserva os identificadores externos como texto e compara os centavos sem arredondamento. Consulte [os critérios](entrada-de-vendas.md#conciliação-com-o-clinicorp).

## Manutenção das tabelas de cobrança

`financial_tasks` e `collection_cases` iniciam a limpeza automática com um fator de 10% e a atualização automática de estatísticas com 5%. Os limites absolutos do serviço continuam valendo. O histórico de integração mantém autorização por equipe financeira, acesso à unidade ou autoria, com identidade avaliada uma vez por consulta.

## Administração técnica pelo CEO Club Hub

A Edge Function `hub-integrations` usa as mesmas operações do Clinicorp e da Meta que a tela original. O código de coexistência é trocado e o token é cifrado no LYVRA. Datas da leitura recente são calculadas no fuso de São Paulo. O Hub recebe status, valores agregados e até 20 execuções por unidade. Credenciais e dados individuais de pagamentos ficam no LYVRA. Execuções manuais registram o operador do Hub nos metadados de sincronização e no teste interno.

## Distratos

A [migração de distratos](../supabase/migrations/20261216181242_patient_terminations.sql) cria duas tabelas privadas com RLS. `patient_terminations` guarda o estado atual, com unidade, nome, motivo, data, assinatura, tipo de acerto, total em centavos, forma de pagamento e parcelas em JSON. Cada parcela contém valor, vencimento opcional, baixa e data opcional da baixa. `patient_termination_history` conserva uma cópia de cada versão com operador e horário.

A função `get_patient_terminations` lista unidades e distratos autorizados, inclusive com filtro por código de unidade. A função `save_patient_termination` cria com revisão zero ou atualiza com a última revisão lida. O identificador permanece o mesmo nas tentativas de envio do formulário. O banco rejeita reenvios e versões antigas com o código `40001`. O fluxo independe de cadastros do Clinicorp, notas, lembretes e cobranças.

## Situação do paciente e motivo fiscal

A função de leitura `get_patient_directory_page` cruza `patient_settlement_status`, `patients` e `patient_directory` com as permissões da sessão. A busca considera as unidades autorizadas, o nome, a baixa e a posição da página. O vínculo `patient_unit_id` distingue cadastros do mesmo paciente em unidades diferentes. A solicitação de baixa continua usando `request_clinicorp_settlement`.

O [motivo da divergência](../lib/invoice-reason.ts) vem de `invoice_queue.metadata`, pelos campos `clinicorp_status` e `clinicorp_emission_review.reason`. A tela diferencia erro de autorização e emissão sem confirmação. Se o retorno não for reconhecido, orienta conferir a nota no Clinicorp sem exibir comentários livres.

### Aprovação do lembrete por boleto

A [migração de conferência](../supabase/migrations/20261222170819_reminder_payment_refresh_and_payer_approval.sql) registra decisões em `private.payment_reminder_payer_approvals`, com RLS e sem acesso direto do navegador. As funções `get_payment_reminder_payer_reviews`, `approve_payment_reminder_payer` e `request_reminder_payment_refresh` validam o perfil do Financeiro e a unidade. A tela recebe o pagador e o final do celular do paciente. A rotina diária compara os dados com o retorno ao vivo e reserva o envio com o identificador da aprovação correspondente. O serviço grava essa referência no histórico de tentativas.

O agendamento `lyvra_reminder_payment_refresh` usa a fila de datas de lançamento `private.clinicorp_sync_days`, com prioridades, limites por unidade e preservação de consultas em curso. O [guia de operação](lembretes-vencimento.md#conferência-de-pagamento-a-cada-12-horas) explica o bloqueio após 12 horas.

## Conferência de checkout

A [rotina de leitura](../supabase/functions/clinicorp-checkout-sync/index.ts) consulta `GET /estimates/list` por mês de aprovação, com `status=APPROVED`, assinante configurado e clínica conferida. A unidade é fixada a partir do `ReceiverBusinessId` consistente no histórico recente e validada contra `BusinessId`. O identificador de unidade do cadastro legado pode representar outra entidade. Uma resposta de outra clínica, identificador impreciso ou duplicidade de tratamento interrompe a janela. A [normalização](../supabase/functions/clinicorp-checkout-sync/estimates.mjs) conserva o nome, as referências, a data, o valor em centavos e a observação `Notes` do orçamento. Procedimentos, anexos e contatos ficam fora da importação.

A [migração de conferência](../supabase/migrations/20261223130754_checkout_review.sql) identifica a aprovação pela unidade, paciente, tratamento e plano. A conciliação procura o mesmo paciente e tratamento na mesma clínica. Soma os valores individuais de lançamentos ativos com `PaymentHeaderId` e data de checkout, inclusive boletos futuros. Desconsidera cancelamentos e registros sem presença confirmada. O identificador do checkout não comprova a assinatura de um contrato. O total é um indicador de lançamentos localizados. Diferenças de desconto, troca de plano, registros sem identificação ou atualização da fonte podem exigir verificação no relatório do Clinicorp.

A [busca por paciente](../supabase/migrations/20261223130937_checkout_patient_lookup_online.sql) e a [busca por alteração](../supabase/migrations/20261223131136_checkout_changes_online.sql) usam índices criados sem bloquear gravações. O serviço reavalia o mês consultado e também os pacientes com lançamentos alterados desde a última sincronização. As marcações do Financeiro usam revisão por orçamento. A substituição de um plano preserva o histórico anterior e a nova referência começa sem assinatura confirmada.

A [integração de documentos](../supabase/bridges/avera/20261223130729_nezva_checkout_contracts.sql) roda no banco do AVERA, onde ficam as fichas do NEZVA. A rotina envia o estado de `serviceContract` por paciente e unidade com chave opaca, data de atualização e autenticação exclusiva. Ignora a nota promissória. Reenvia após 24 horas para alcançar orçamentos que entraram depois da assinatura. O LYVRA aceita referências com diferença de checkout e preserva a data mais recente. A assinatura na ficha e a confirmação do contrato por orçamento são campos independentes.

### Classificação automática

A [migração de classificação](../supabase/migrations/20261223134210_checkout_automatic.sql) executa `private.refresh_checkout_signals` na sincronização da unidade. A rotina reavalia os registros automáticos, o período em processamento e os dias financeiros recém-concluídos. Para orçamentos já conferidos num relatório, preserva a referência original. Na mesma unidade, o último checkout de um novo candidato precisa ser igual ou posterior à data do relatório mais recente, quando houver.

A função `private.checkout_signal` agrupa lançamentos por `PaymentHeaderId` antes de avaliar o tratamento. Exige identificação consistente da clínica e do paciente, dia financeiro concluído, datas válidas e pelo menos um `TotalPostAmount` em cada grupo, compatível com o total de referência. A soma positiva dos checkouts deve ser inferior a esse total. Para um orçamento identificado, o lançamento deve coincidir com o dia da aprovação. Cancelamentos, dados contraditórios ou múltiplos planos para o mesmo tratamento impedem a classificação automática.

| Origem em `auto_source` | Evidência adicional |
| --- | --- |
| `explicit` | Cada grupo tem sinal de parcial no Clinicorp. No mesmo registro, `PaymentHeader.IsPartialPayment` e `PaymentHeader.PartialPayment` valem `X`, e `PartialPaymentHeaderId` aponta para o próprio cabeçalho. Essa é a única via automática para um lançamento sem orçamento. |
| `partial` | Com orçamento identificado, cada grupo tem um só lançamento com `InstallmentsCount = 1`, sem indicador de parcial, boleto ou indícios de reparcelamento. A comparação dos valores é uma inferência do LYVRA e pode divergir do relatório externo. |

Para essas origens, `posted_on` indica o lançamento e `paid_on` indica a última data de checkout, no fuso de São Paulo. Esses campos não comprovam recebimento. Se os dados deixarem de sustentar a classificação de um orçamento ainda com diferença, o caso automático volta para **Para conferir**. Veja as [regras sobre decisões da equipe](06-regras-permissoes.md#conferência-de-checkout).

### Pagamentos parciais

O relatório serve para conferência pontual. A rotina automática das duas unidades funciona sem envio de planilha.

A [priorização do histórico](../supabase/migrations/20261223132043_checkout_report_months.sql) consulta meses de um relatório antes de completar os intervalos. O início de cobertura exibido considera apenas meses consecutivos até o atual. A [conciliação privada](../supabase/migrations/20261223132309_checkout_report.sql) exige unidade, data de lançamento, última data de checkout conforme a data de pagamento da planilha, identidade única do paciente, total lançado e soma positiva inferior a esse total. Quando existe tratamento, o plano ativo, a aprovação, o paciente e os valores precisam corresponder. Vários lançamentos do mesmo orçamento são considerados juntos.

Para conciliar uma linha do relatório sem tratamento, o sistema exige cabeçalho único e os [marcadores explícitos](#classificação-automática). A observação fica indisponível. Nessa situação, o campo interno de ordenação usa a data de lançamento, sem exibir uma data de aprovação. O vínculo nunca é inferido de outro orçamento. A integração mantém as decisões manuais, rejeita duplicidades e interrompe o lote em caso de ambiguidade.

## Ações da equipe

A [migração de métricas](../supabase/migrations/20261223142141_lyvra_hub_team_metrics.sql) adiciona a consulta `hub_team_metrics`. O servidor do Hub usa a credencial do diretório de LYVRA, a lista de pessoas e as unidades permitidas. Cada retorno contém data de São Paulo, identificador nativo da pessoa, unidade, tipo de ação, quantidade e horário da última ocorrência. O intervalo inclui a data inicial e exclui a final, com limite de 31 dias por chamada. Valores, pacientes, textos, anexos e telefones ficam fora do resultado.

A consulta inclui os registros com autoria disponível de cobrança, AR, protestos, acordos, conferências de checkout, distratos, envios de notas, aprovação de pagador, diárias, cadastro manual e pedidos de baixa. Uma renegociação com vários boletos conta pelo fechamento do acordo. Interações automáticas e cópias de contatos no histórico de acordos ficam de fora. O registro de conclusão de tarefa começa na instalação desta versão. O banco guarda a primeira conclusão manual de cada tarefa pelo painel, com a pessoa autenticada. O responsável pela fila pode ser outra pessoa.

A [ampliação de 28/12](../supabase/migrations/20261228134000_lyvra_team_activity_details.sql) agrupa também por área, resultado e canal. A área identifica o processo financeiro. O resultado e o canal só entram quando aplicáveis. Os rótulos são fixos. Uma promessa segue como promessa mesmo quando o canal antigo era preenchido por padrão. Só se mostra o canal de cobrança após o marco de coleta explícita.

| Área | Evidência de trabalho |
| --- | --- |
| Cobrança e acordos | Contatos, tentativas, promessas, negociação, comunicação de pagamento, revisão de boleto e alterações do acordo. Uma observação tem identificação própria. |
| Cartas de AR e protestos | Encaminhamento, retorno, falta de resposta, canal indisponível e mudanças de estágio. O espelho do protesto na cobrança fica fora. |
| Checkouts e contratos | Mudança de etapa registrada pela equipe e situação de assinatura. |
| Diárias | Cadastro de regra, assinatura no tablet, validação, aprovação, cancelamento, pagamento, arquivamento e reativação de profissional. |
| Cadastros, baixas e distratos | Uma ação por importação com registros válidos ou cadastro manual, sem multiplicar pelo tamanho do arquivo, além de pedidos de baixa e versões de distrato. |
| Notas fiscais e lembretes | Registro de envio da nota, aprovação do pagador, solicitação manual do piloto com consentimento e pedido aceito de atualização do pagamento. |
| Tarefas e rotinas | Primeira conclusão manual por tarefa ou item da rotina, com descrição da finalidade. |
| Fechamento mensal e contas a pagar | Registro e ajuste da base do mês, fechamento e reabertura, importação de posição e conferência ou reabertura da compra do STERYA. |

O disparo diário, o teste interno, as notificações de entrega e a emissão fiscal lida do Clinicorp não têm crédito individual. A solicitação do piloto conta na data do pedido, independentemente do estado posterior da mensagem. O botão **Atualizar pagamento no LYVRA** chama a mesma fila e só registra em `lyvra_metrics.payment_checks` a primeira solicitação aceita por unidade, tarefa, autora e dia de São Paulo. Esse novo histórico começa na instalação. O agendamento da fila segue separado. Nenhum evento mede vendas do CRC.

## Competência do fechamento

A [consulta mensal](../supabase/migrations/20261223165147_finance_book.sql) usa uma unidade e meses desde janeiro de 2026, início do histórico de acordos. O período vai do primeiro dia até o início do mês seguinte, exclusive. O corte de calendário segue São Paulo. O aplicativo recebe totais e contagens, com valores monetários em centavos.

| Bloco | Data e regra |
| --- | --- |
| Recebimentos | Uma vez por pagamento do Clinicorp, na data local de recebimento ou, se ausente, na confirmação. Veja [critérios e limites](clinicorp-financial-recovery.md#recebimentos-do-fechamento). |
| Despesas gerais | Saídas realizadas no mês de pagamento, agrupadas por dia, categoria e competência informada pelo Clinicorp. |
| Fluxo de caixa | Entradas e saídas realizadas na data do movimento. Previsões aparecem à parte. O saldo final depende do saldo inicial informado pela gestão. |
| Lucro líquido | [Receita dos procedimentos executados](#receita-automática-do-clinicorp) ou substituição manual da gestão, com as despesas da competência, inclusive quando pagas em outro mês do histórico importado. Ajustes gerenciais afetam somente o resultado. |
| Cobrança | Boletos vencidos no mês e ainda abertos quando consultados. A regra das carteiras verifica origem, unidade, paciente, parcela, valor e vencimento. Itens sem confirmação ficam fora da soma. |
| Renegociações | Acordos fechados por data do acordo. Soma dos valores acordados, independente das baixas. |
| Notas fiscais | Boletos pagos com a data da fila fiscal, priorizando confirmação. A agregação ocorre antes da paginação. Enviadas integram as emitidas. As pendentes de conferência ficam separadas das sem emissão. |
| Checkouts | Orçamentos ativos do mês de aprovação em aberto ou em revisão. Diferença entre orçamento e lançamentos, inclusive futuros. A janela da unidade informa a última conferência. |
| Distratos | Mês do cancelamento. Somente parcelas em aberto para os saldos a receber e a devolver. |
| Diárias | Mês trabalhado. Diárias validadas aguardando aprovação entram no montante a pagar. Canceladas ficam de fora. |

A tabela privada `monthly_closing_events` contém autor, data, ação, justificativa e revisão. Cada fechamento guarda o resumo calculado. A reabertura acrescenta um evento. As leituras reaplicam as permissões atuais inclusive às versões anteriores.

### Relatórios financeiros do Clinicorp

A [importação mensal](../supabase/migrations/20261223164438_clinicorp_month_books.sql) mantém uma linha em `private.clinicorp_month_books` por unidade e mês de movimento. O campo `through_day` informa o último dia incluído, `checked_at` registra a conferência e `last_error` sinaliza falha na tentativa mais recente. O conteúdo inclui vendas, totais de caixa, previsões, formas de entrada, movimentos diários e saídas agrupadas. Veja os [critérios de conciliação](clinicorp-financial-recovery.md#conferência-dos-relatórios-mensais).

Em `private.mc_finance`, o caixa vem do mês escolhido. Para a apuração gerencial, a consulta percorre os meses importados desde janeiro de 2026 até o atual e soma as despesas com a competência escolhida. As saídas pagas no mês sem competência formam um indicador separado. O sistema conta os meses cobertos até o último dia esperado, ou até hoje no mês corrente, com relatório disponível e sem falha.

A chamada `set_month_basis` acrescenta uma revisão em `private.month_basis` com unidade, mês, autora, data, saldo inicial, eventual substituição da receita, custos adicionais, exclusões e justificativa. A consulta usa a última revisão disponível. Os controles de recebimentos, Diárias e Distratos continuam independentes, sem nova soma ao caixa. Uma atualização posterior da origem pode alterar a posição atual de outra competência sem substituir uma versão já fechada.

### Consulta de checkouts no fechamento

A sincronização automática continua recalculando todos os orçamentos do período e aqueles com pagamentos alterados. A [consulta de totais](../supabase/migrations/20261223162915_checkout_monthly_lookup.sql) separa a busca por tratamento da busca por cabeçalho avulso. O [índice parcial](../supabase/migrations/20261223162747_checkout_treatment_online.sql) atende à primeira busca. Regras de identificação, filtros de unidade, conciliação, decisões manuais e confirmação da janela permanecem as mesmas.

### Receita automática do Clinicorp

O [serviço de checkouts](../supabase/functions/clinicorp-checkout-sync/index.ts) lê `/estimates/list` por unidade e mês de aprovação. O [processamento de procedimentos](../supabase/functions/clinicorp-checkout-sync/production.mjs) percorre `ProcedureList`, descarta itens excluídos ou fora da aprovação e considera as execuções marcadas com `Executed = X`. A data vem de `ExecutedDate`. Datas locais conservam o dia informado e horários com fuso explícito passam para São Paulo. Cada `FinalAmount` já inclui o desconto e é arredondado para centavos antes da soma.

A [gravação por orçamento](../supabase/migrations/20261223182914_clinicorp_production.sql) atualiza `private.clinicorp_production` com a chave do orçamento, o horário da leitura e, por execução, apenas identificador, data e valor em centavos. A nova leitura substitui a lista anterior. Uma lista vazia indica que nenhum item elegível estava executado. O valor nulo sinaliza dados insuficientes ou inconsistentes. A conferência dos checkouts pode prosseguir em ambos os casos.

A [apuração por unidade](../supabase/migrations/20261223183555_automatic_revenue.sql) considera somente orçamentos ativos e exclui cabeçalhos de pagamentos avulsos. `production_summary` verifica as janelas de aprovação desde o orçamento ativo mais antigo até o mês atual. O agrupamento segue o mês de execução, inclusive para um plano aprovado antes de 2026. A consulta traz os totais desde janeiro de 2026. Consulte os [motivos de pendência](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp).

Em `production_basis`, o total automático fica em `automaticRevenueCents`, com a contagem em `procedureCount` e a eventual pendência em `revenueIssue`. Se a revisão mais recente tem `revenue_cents` preenchido, inclusive zero, esse valor substitui o total automático para aquela unidade e mês. Se o campo está nulo, vale o cálculo automático. `revenueCents` indica o valor usado e `revenueSource` identifica a origem como `clinicorp`, `manual` ou `pending`.

## Dados da DRE

A [consulta mensal da DRE](../supabase/migrations/20261223183555_automatic_revenue.sql) recebe apenas o primeiro dia da competência, de janeiro de 2026 ao mês atual em São Paulo. A resposta traz a data da consulta e uma série em ordem crescente para cada unidade, com até 11 meses anteriores e o mês escolhido. Um mês sem relatório aparece com `available=false`, separando falta de dados de movimento zero.

| Origem | Uso na DRE |
| --- | --- |
| `private.clinicorp_month_books` | Agrupa as despesas por competência e categoria, inclusive quando o pagamento está fora dos meses exibidos. As saídas e os valores sem competência seguem o mês de pagamento. As entradas em `receivedCents` exigem cobertura válida e concordância entre os relatórios. Vendas aparecem como referência. |
| `private.clinicorp_production` | Fornece a receita dos serviços registrados na competência e a quantidade de execuções por unidade. |
| `private.month_basis` | A revisão mais recente de cada unidade e mês fornece eventual substituição da receita, custos adicionais e exclusões, em centavos. |
| `private.monthly_closing_events` | A última ação indica se o mês está fechado. O relatório salvo continua disponível no fechamento. |

O banco verifica a cobertura de todo o histórico de pagamentos desde janeiro de 2026 até hoje, pois lançamentos posteriores podem alterar o resultado de um mês anterior. A resposta distingue histórico incompleto, falha de leitura da competência selecionada, divergência nas entradas e lançamento profissional externo. Consulte [como conferir a origem](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp).

## Dados de metas e rotinas

- [finance_routines](../supabase/migrations/20261223190622_finance_routines.sql) recebe competência, unidade opcional para leitura e alteração opcional. A chave de `private.finance_routine_events` inclui unidade, prazo, tipo e versão. O banco confere a versão, data, transição e identidade. A primeira conclusão recebe versão 1. Reabrir preserva o histórico.
- [collection_review e collection_goals](../supabase/migrations/20261223190623_collection_goals.sql) separam as análises do histórico de contatos. A tabela `private.collection_reviews` aceita uma análise por unidade, boleto e dia local. O histórico fica restrito à ficha elegível. A consulta de metas usa a base da carteira completa antes da paginação e devolve apenas totais por unidade. Os [critérios](06-regras-permissoes.md#metas-e-calendário-do-financeiro) distinguem mês, semana e idade da dívida.
- A [contagem do Hub](../supabase/migrations/20261223190625_routine_metrics.sql) soma uma primeira conclusão por item e as análises diárias por boleto. O Hub recebe agregados por autora, dia, unidade e ação. Os eventos operacionais não são expostos diretamente ao cliente.

## Dados do painel anual

- **Resultado anual** usa uma consulta a `monthly_dre` para dezembro do ano escolhido ou o mês corrente em São Paulo. O [cálculo](../lib/annual-finance.ts) conserva janeiro até o mês selecionado, verifica a sequência de competências e aplica os mesmos critérios dos [dados da DRE](#dados-da-dre). Cada consulta reflete a posição atual. As versões aprovadas permanecem no fechamento.
- **Inadimplência** usa [annual_arrears](../supabase/migrations/20261228125250_annual_arrears.sql). Cada unidade autorizada retorna 12 meses com a data da leitura, a situação da cobertura, saldos e movimentos em centavos. A tabela privada `annual_arrears_periods` preserva a posição por unidade e mês. O agendamento `lyvra_annual_arrears` acompanha a carteira e a virada mensal. A consulta pública entrega agregados sem dados de pacientes.
- A primeira posição válida pode não ter saldo inicial. Só uma leitura válida nos últimos 15 minutos do mês em São Paulo fornece saldo de abertura para o mês seguinte. O [guia de inadimplência](inadimplencia-anual.md) detalha o tratamento de lacunas, títulos em conferência e movimentos ocorridos entre leituras.

## Dados de contas a pagar

A [consulta accounts_payable](../supabase/migrations/20261228125622_accounts_payable.sql) recebe o mês de pagamento, uma unidade opcional para a leitura e uma alteração opcional. O período das contas pagas começa em janeiro de 2026. A previsão e os títulos em aberto seguem as respectivas datas de leitura.

| Origem | Uso no LYVRA |
| --- | --- |
| `private.ap_feeds` | Guarda a última previsão e a última lista de compras por unidade, os horários, as falhas e a reserva de processamento. O serviço usa `claim_payable_reports` e `finish_payable_reports`. |
| `private.clinicorp_month_books` e `private.ap_costs` | O livro mensal fornece as saídas pagas. A classificação por custo fixo ou variável exige correspondência com o livro por dia, categoria, unidade e data de corte. Sem conferência, as saídas continuam disponíveis sem a classificação. |
| `private.ap_positions` | Guarda as revisões das contas em aberto, com autora, horário e títulos. A resposta inclui a última posição e o resumo das dez importações mais recentes da unidade. |
| `private.ap_checks` | Guarda as conferências e reaberturas por unidade e identificador do pedido do STERYA, com autoria, horário, referência e revisão. |

O [serviço de contas](../supabase/functions/clinicorp-payables/index.ts) consulta `financial/list_cash_flow` em duas janelas completas a partir de hoje. A de 30 dias já inclui a de sete. As janelas nunca são somadas. A [validação de previsões parciais](../supabase/migrations/20261228130009_payable_partial_forecast.sql) preserva a ausência de valor em cada indicador sem descartar os demais. A classificação dos pagamentos vem de `financial/list_summary`. A previsão consolidada exige leitura válida para hoje em todas as unidades selecionadas.

### Relatório de Sorocaba no beta

**Clinicorp real** lê o estado da tentativa mais recente e a última [captura válida](#planilhas-de-sorocaba-no-servidor) do mês vigente em São Paulo. Ao virar o mês, a tela aguarda a primeira captura válida do novo período. O [validador](../lib/sorocaba-position.ts) confere unidade, mês, vencimentos, totais e quantidade de abertas sem fornecedor.

O [alerta](contas-a-pagar.md#cadastro-incompleto) soma os centavos das linhas abertas com `supplier` nulo na mesma posição validada, antes de aplicar os filtros. O valor não vira outro lançamento. Cada captura aceita substitui a posição do mês. A lista guarda os detalhes das abertas e os totais das pagas, sem histórico individual de baixas. Uma diferença entre duas contagens de abertas pode incluir lançamentos novos.

Em **Simulação**, o [leitor de dados fictícios](../lib/payables-robot-source.ts) exige a unidade selecionada em todas as linhas, inclusive nas baixas, ID do título ou da parcela, fornecedor, vencimento, saldo em aberto e situação. O período cobre todo o mês corrente em São Paulo, pelo vencimento. Cada ID deve ser único. O saldo de uma conta aberta é positivo e a [conciliação](../lib/payables-reconciliation.ts) trabalha em centavos.

Para retirar um título da posição simulada, o relatório precisa indicar pagamento ou cancelamento, com saldo zero, mesmo fornecedor e mesmo vencimento. Situações ambíguas, como “baixado”, “recusado” ou “excluído”, e relatórios sem nenhum título em aberto exigem conferência. Se faltar um título conhecido do mês, o [processamento](../lib/payables-robot.ts) rejeita o lote inteiro. Títulos de outros meses permanecem intactos. Consulte os [limites do piloto](contas-a-pagar.md#automação-de-sorocaba-no-beta).

### Planilhas de Sorocaba no servidor

Após o login, o [coletor](../lib/clinicorp-payables-browser.mjs) usa a página já aberta para a primeira consulta. Mudar apenas o filtro pode manter o resultado anterior disponível para exportação. Antes de cada consulta seguinte, o coletor reabre **Relatórios → Financeiro → Contas a Pagar** pelo menu. Ele precisa encontrar o formulário sem total e sem botão de exportação. Se a sessão expirar ou o resultado anterior persistir, descarta o lote.

O [leitor do Clinicorp](../lib/clinicorp-payables-xlsx.ts) confere **Contas a Pagar**, **Pago** e **Todos** do mês corrente em São Paulo. Cada XLSX tem até 2 MB, até 1.000 lançamentos e duas abas visíveis, sem fórmulas, macros ou vínculos externos.

- **Contas a Pagar** traz Competência, Vencimento, Conta, Valor, Forma Pagamento, Tipo, Classificação, Fornecedor, CPF/CNPJ Fornecedor, Categoria, Pagamento e Observações, nessa ordem. A competência pode ficar vazia. A última linha traz o total na coluna Valor.
- **Total por categoria** traz Categoria, Valor e % do total. Cada categoria precisa conferir em centavos. A última linha deve somar o mesmo total e indicar 100%.
- As datas usam DD/MM/AAAA. Uma conta aberta tem vencimento no mês e pagamento vazio. Uma conta paga entra pelo mês do pagamento, mesmo que tenha vencido antes. O valor numérico em reais tem até duas casas decimais e limite de 99.999.999.999 centavos por conta. Nas abertas, deve ser positivo.
- Conta é obrigatória. Conta, fornecedor e categoria admitem até 120 caracteres sem controles. Fornecedor vazio na coluna H fica `null` e aparece como **Sem fornecedor**. Categoria vazia vira “Sem categoria” e o tipo pode ser fixo, variável ou desconhecido.

Cada linha de **Todos** precisa constar em **Pago** ou **Contas a Pagar**, com a mesma quantidade de ocorrências. O servidor confere as doze colunas em memória e os totais das telas e dos arquivos. Divergência ou lista aberta vazia preserva a última leitura válida.

A [migração](../supabase/migrations/20261228161641_sorocaba_xlsx_worker.sql) cria `private.sorocaba_xlsx_state` com as dez últimas tentativas em `history` e `private.sorocaba_xlsx_reports` com a última posição válida por mês. Para cada conta aberta, a posição guarda apenas descrição, fornecedor, categoria, vencimento, centavos e tipo. Também registra horário, totais, quantidade de pagas e número de abertas sem fornecedor. Arquivos, CPF/CNPJ e observações ficam fora da posição.

A [migração de recuperação](../supabase/migrations/20261229132340_sorocaba_xlsx_auto_recovery.sql) separa `startup_failures` (de 0 a 4) das falhas após autorização (`failures`, de 0 a 3). A espera aumenta apenas se a tentativa habilitada ficou em `queued` sem ticket e terminou em `timeout` ou `unavailable`. Isso inclui falha ao enfileirar. O histórico privado registra `phase` e, quando aplicável, `retry_minutes`. O cálculo usa o minuto da solicitação. O diagnóstico não altera contadores e uma coleta válida zera ambos. A consulta do beta continua sem expor o histórico ou os contadores internos.

### Posição de Salto de Pirapora

As [tabelas privadas de Salto](../supabase/migrations/20261229135238_salto_payables_beta.sql) são `private.salto_xlsx_state` e `private.salto_xlsx_reports`. O código de dados é `salto_de_pirapora`. A seleção `salto` da tela usa [uma rota fixa](../app/api/hub/salto/route.ts). As duas rotas validam separadamente a unidade, o mês de São Paulo, os totais, os vencimentos e a quantidade sem fornecedor. Uma resposta de outra unidade é descartada. O acesso inicial devolve `report: null` até a primeira captura validada.

O [coletor](../lib/clinicorp-payables-browser.mjs) compara o título da unidade com a configuração exclusiva de Salto antes de ler e durante a exportação. Aplica as mesmas conferências de [três planilhas](#planilhas-de-sorocaba-no-servidor) usadas em Sorocaba. A compatibilidade com as exportações reais de Salto depende de homologação.

### Compras do STERYA

O servidor consulta `lyvra_purchases` no STERYA com o identificador de empresa do Clinicorp e uma autorização dedicada por unidade. Cada pedido traz identificador, código, data, referência opcional e situação `comprado` ou `recebido`. A integração lê páginas de até 200 itens em ordem de identificador, com limite de 50 páginas por unidade. Cada ciclo recomeça na primeira página. Uma resposta incompleta preserva a leitura anterior com indicação de falha.

A referência informada pelo Financeiro fica no LYVRA. Conferir um pedido não cria despesa, baixa ou pagamento em nenhum sistema. Veja o [fluxo da equipe](05-fluxos.md#conferir-contas-e-compras) e as [regras de gravação](06-regras-permissoes.md#contas-a-pagar-e-compras).

## Consulta das NFS-e emitidas em Sorocaba

A [migração do piloto](../supabase/migrations/20261229131552_nfse_sorocaba_beta.sql) identifica o emitente pelas chaves de acesso já autorizadas e mantém um cursor por sequência de distribuição. O Clinicorp fornece a referência inicial da unidade e os boletos pagos para comparação. O Ambiente de Dados Nacional fornece as notas e os eventos. O relatório considera a emissão no mês e calcula [possíveis vínculos](nfse-sorocaba.md#conferir-o-mês) em ambas as direções, incluindo conflitos com outras competências. As tabelas privadas armazenam somente campos necessários à operação. A fila fiscal, o histórico de envios e os fechamentos permanecem inalterados.

## Recuperação das leituras

A função privada de checkout usa consultas por orçamento quando há menos de 5.000 movimentos no intervalo desde a última atualização, com dois minutos de sobreposição. Em lotes maiores, agrupa os lançamentos da unidade por paciente e tratamento, mantendo a busca por cabeçalho avulso, o arredondamento por lançamento e os critérios de cancelamento. Alterações em lançamentos excluídos também provocam revisão. A [migração do lote](../supabase/migrations/20270102210952_checkout_bulk_reconciliation.sql) mantém a mesma transação e as decisões manuais.

A consulta [get_payment_reminder_dispatch_overview_v2](../supabase/migrations/20270102210526_reminder_billing_notice.sql) mantém tarefa e estado da função anterior e acrescenta apenas meta_billing_issue. O cálculo privado considera a tentativa efetiva. Na ausência da nova função a tela consulta a versão anterior.

O [leitor de planilhas](../lib/clinicorp-payables-xlsx.ts) admite a ausência de exportação de Pago somente no [caso conciliado](contas-a-pagar.md#mês-sem-exportação-de-pagamentos). O serviço pode informar a etapa do erro no cabeçalho X-Lyvra-Probe usando uma lista de códigos fixos. Os comprovantes e valores individuais não vão para o cabeçalho.

## Diagnóstico da leitura XLSX

O [leitor](../lib/clinicorp-payables-xlsx.ts) indica a etapa da recusa ao [coletor](../lib/sorocaba-worker.mjs) por um atributo não enumerável. Somente o nome fixo da visão e da verificação compõe o código de diagnóstico da resposta autenticada. O banco continua recebendo invalid_report, sem novos campos na posição ou no histórico.

## Linhas zeradas na consulta de contas a pagar

O [leitor de planilhas](../lib/clinicorp-payables-xlsx.ts) distingue zero numérico de valor ausente. O [validador compartilhado](../supabase/migrations/20270102212345_xlsx_zero_review.sql) confere cada linha, o total positivo em aberto e a soma com os pagamentos. A consulta das duas unidades usa a mesma validação no aplicativo.
