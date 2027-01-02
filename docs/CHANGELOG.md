# Histórico da documentação | LYVRA

## 2027-01-02 — Conferência de contas com valor zerado no beta

A consulta das duas unidades identifica [contas zeradas](contas-a-pagar.md#contas-em-aberto-com-valor-zerado) em posições conciliadas com saldo positivo. Foram aprovados 36 testes do leitor, navegador e coletor, além das rotinas locais de banco para Sorocaba e Salto. A confirmação da coleta em produção segue no [acompanhamento](08-pendencias.md).

## 2027-01-02 — Diagnóstico de leitura dos relatórios

O [coletor](../lib/sorocaba-worker.mjs) indica a etapa da rejeição sem divulgar células, nomes ou valores. A validação e a última posição válida foram preservadas. Passaram 35 testes de leitura, navegação e execução, incluindo isolamento das informações de diagnóstico.

## 2027-01-02 — Recuperação das leituras e aviso de cobrança do WhatsApp

- [Checkouts](07-operacao-testes.md#recuperação-dos-checkouts-e-dos-relatórios) passam a agregar grandes lotes e priorizar os meses recentes, com prazo próprio para a gravação pelo serviço.
- [Contas a pagar](contas-a-pagar.md#mês-sem-exportação-de-pagamentos) confere o mês sem exportação de Pago por igualdade integral das duas outras planilhas. Repetições de gravação usam o mesmo ticket, sem novo login.
- [Lembretes](lembretes-vencimento.md#aviso-de-cobrança-da-meta) mostram as falhas 131042 por unidade. A consulta anterior continua disponível. Nenhuma regra de destinatário ou reenvio mudou.
- Validações locais realizadas com 34 testes do coletor e das planilhas, Chromium offline nas duas unidades e PGlite para checkouts, aviso e rotinas de Sorocaba e Salto. Conferências operacionais permanecem no [acompanhamento](08-pendencias.md).

## 2026-12-29 — Automação de contas a pagar de Salto no beta

- A [tela do suporte](../components/sorocaba-position.tsx) identifica a unidade e mostra “Em preparação” até a primeira leitura de Salto. A [simulação](../lib/supabase/payables-robot-beta.ts) permite testar inclusão, pagamento parcial, quitação e reprocessamento com dados fictícios separados. A opção Todas continua mostrando apenas a posição de Sorocaba.
- A [migração](../supabase/migrations/20261229135238_salto_payables_beta.sql) mantém agendamento, histórico de falhas e posição mensal independentes. O [robô](../lib/sorocaba-worker.mjs) exige acesso próprio e confere a unidade durante a exportação. A coleta real de Salto fica desativada até [validar o acesso e os três relatórios](contas-a-pagar.md).
- Passaram 304 testes Node, TypeScript e as compilações Vinext e Next.js. O ESLint manteve quatro avisos anteriores no painel. Validamos [isolamento e retomada no PostgreSQL](../tests/run-salto-payables-beta.mjs), [coleta simulada das planilhas](../tests/run-clinicorp-payables-browser.mjs) e [telas em três larguras no Chromium](../tests/run-sorocaba-position-browser.mjs). No banco publicado conferimos o agendamento inativo de Salto e o de Sorocaba preservado.

## 2026-12-29 — Retomada automática da coleta de Sorocaba

- A [migração](../supabase/migrations/20261229132340_sorocaba_xlsx_auto_recovery.sql) mantém um único agendamento, distingue falhas antes da reserva e aumenta o intervalo entre novas tentativas até uma hora. Pausas manuais e bloqueios de acesso permanecem protegidos. Conferimos no banco o código instalado, o horário, as permissões e a preservação da última posição.
- O [robô](../lib/sorocaba-worker.mjs) e a [rota](../app/api/clinicorp/sorocaba/route.ts) permitem um reenvio da conclusão em falhas temporárias. O [beta](../components/sorocaba-position.tsx) informa quando a retomada é automática.
- Passaram 298 testes automatizados, incluindo o [reenvio com o mesmo ticket](../tests/sorocaba-worker.test.mjs), e o ESLint nos arquivos alterados. No PostgreSQL isolado testamos [cinco expirações antes da reserva, recuperação e pausas](../tests/run-sorocaba-xlsx.mjs) e a [consulta durante a espera](../tests/run-sorocaba-payables-beta.mjs). Conferimos os [avisos no Chromium](../tests/run-sorocaba-position-browser.mjs) com dados sintéticos. Nenhuma indisponibilidade foi provocada no ambiente real.

## 2026-12-29 — NFS-e de Sorocaba no beta

- A [tela do suporte](../components/nfse-sorocaba.tsx) separa a consulta de notas emitidas no ADN dos exemplos da simulação. O [processador](../lib/nfse-worker.ts) valida a primeira consulta antes de ativar a leitura agendada. A [migração](../supabase/migrations/20261229131552_nfse_sorocaba_beta.sql) preserva a fila fiscal e sugere vínculos com boletos sem dar baixa. Veja [como conectar e revogar](nfse-sorocaba.md).
- Passaram 296 testes Node, TypeScript, as compilações Vinext e Next.js, a suíte isolada de PostgreSQL e a conexão mTLS local com certificados descartáveis. O lint manteve quatro avisos anteriores no painel. No Chromium, testamos a interface e a troca de unidade com respostas simuladas, incluindo paginação, acesso revogado e desconexão. Conferimos o emitente pelas chaves históricas e a recusa de acesso sem autenticação na ponte publicada. A [validação com o certificado da clínica](08-pendencias.md#nfs-e-de-sorocaba) continua pendente.

## 2026-12-29 — Cadastro incompleto no beta de Sorocaba

- O [resumo de contas a pagar](../components/sorocaba-position.tsx) mostra o [alerta de cadastro incompleto](contas-a-pagar.md#cadastro-incompleto) com quantidade, subtotal e atalho para consultar as abertas sem fornecedor. A tela sinaliza pausa, atraso ou tentativa sem confirmação.
- Após a indisponibilidade do serviço de dados, o diagnóstico e uma nova coleta agendada no servidor passaram. Conferimos a saída de duas contas pagas, o aumento correspondente nas pagas e a entrada de um novo lançamento em aberto. A conferência usou a posição validada no banco e o [contrato da tela](../lib/sorocaba-position.ts) com textos anonimizados. Nenhum lançamento foi editado.
- Passaram 281 testes automatizados, TypeScript, ESLint nos arquivos alterados, os testes isolados de [coleta](../tests/run-sorocaba-xlsx.mjs) e [acesso](../tests/run-sorocaba-payables-beta.mjs) no banco e as [exportações simuladas](../tests/run-clinicorp-payables-browser.mjs) em Chromium.
- As compilações Vinext e Next passaram. O [teste da interface](../tests/run-sorocaba-position-browser.mjs) com dados fictícios conferiu o layout em 350, 880 e 1370 px, os filtros, duas baixas sucessivas, os avisos da coleta e a revogação de acesso.

## 2026-12-28 — Suporte global no piloto de Sorocaba

- A [consulta do beta](../supabase/migrations/20261228180939_sorocaba_beta_hub_support.sql) usa a autorização de suporte confirmada pela ponte do Hub, preservando as unidades operacionais. Apenas o servidor pode consultar a posição. A sessão, as unidades do perfil e a unidade do piloto precisam permanecer válidas.
- Na tela publicada, conferimos o total das linhas antes e depois de filtrar as contas sem fornecedor. Os totais coincidiram com a coleta. Passaram 281 testes automatizados e o [teste isolado da consulta](../tests/run-sorocaba-payables-beta.mjs), incluindo suporte com outra unidade operacional, sessão revogada, acesso comum e Sorocaba inativa.

## 2026-12-28 — Contas reais de Sorocaba no beta

- A [consulta do suporte](../components/sorocaba-position.tsx) em **Contas a pagar → Em aberto** e **Automações** separa **Clinicorp real** de **Simulação**. Mostra a captura do mês, a descrição e o subtotal das contas sem fornecedor. A conferência das colunas de fornecedor e documento nos arquivos originais confirmou os campos vazios na origem. O cadastro dos lançamentos exige verificação no Clinicorp.
- A [rota do Hub](../app/api/hub/sorocaba/route.ts), a [ponte](../supabase/functions/lyvra-hub-native/index.ts) e a [função do banco](../supabase/migrations/20261228175623_sorocaba_payables_beta.sql) restringem a leitura ao suporte com sessão ativa e Sorocaba. A consulta não efetua pagamentos, não grava posições manuais e não altera o caixa ou a DRE.
- Validamos a captura do servidor com as três exportações e o [contrato da tela](../lib/sorocaba-position.ts) com campos de texto anonimizados. Passaram 280 testes locais, o [teste de autorização](../tests/sorocaba-beta-access.test.mjs), o [teste de banco isolado](../tests/run-sorocaba-payables-beta.mjs) e o [teste de interface com dados sintéticos](../tests/run-sorocaba-position-browser.mjs) em Chromium a 350, 880 e 1370 px. TypeScript e compilações Vinext e Next passaram. O ESLint não encontrou erros nos arquivos alterados e manteve quatro avisos anteriores no painel.

## 2026-12-28 — Acesso restrito ao relatório de Sorocaba

- Conferimos as [permissões](06-regras-permissoes.md#conta-de-leitura-de-sorocaba) com a conta dedicada no Clinicorp. O [validador](../lib/sorocaba-worker.mjs) reconciliou as três exportações do mês com os totais exibidos e recusou uma divergência simulada de um centavo.
- O [coletor](../lib/clinicorp-payables-browser.mjs) mantém a sessão ao mudar de consulta. O [teste em Chromium isolado](../tests/run-clinicorp-payables-browser.mjs) verificou os dois retornos pelo menu e a rejeição de um resultado antigo. Passaram 276 testes locais, ESLint dos arquivos alterados, TypeScript e a compilação do projeto. A [coleta no servidor](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) aguarda configuração e teste com a conta dedicada.

## 2026-12-28 — Inicialização do navegador de Sorocaba

O primeiro diagnóstico confirmou a comunicação entre o servidor e o Supabase, mas retornou navegador indisponível. O [executor](../lib/sorocaba-worker.mjs) agora usa um processo único e diretórios temporários. O [diagnóstico](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) classifica falhas sem devolver mensagens internas. Duas aberturas locais com o ambiente de servidor simulado, TypeScript e 276 testes passaram. A coleta permanece bloqueada.

## 2026-12-28 — Conferência privada das contas de Sorocaba no servidor

- O [coletor](../lib/clinicorp-payables-browser.mjs) lê os filtros Contas a Pagar, Pago e Todos. O [leitor](../lib/clinicorp-payables-xlsx.ts) foi validado nas três exportações de dezembro de 2026. As linhas e os totais das duas abas conferiram com os filtros e a tela. O período das pagas considera a data do pagamento. A ausência de fornecedor é preservada. O relatório não permite confirmar o saldo residual de uma parcela pelo ID.
- A [migração](../supabase/migrations/20261228161641_sorocaba_xlsx_worker.sql) e a [função de autorização](../supabase/functions/sorocaba-xlsx-worker/index.ts) foram instaladas. A [rota](../app/api/clinicorp/sorocaba/route.ts) executa uma [rotina isolada](../lib/sorocaba-worker.mjs) no servidor. A agenda horária inicia com a coleta bloqueada. O [diagnóstico](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) verifica a infraestrutura sem login ou gravação de contas.
- Passaram os 275 testes de `npm test`, a compilação Next/Webpack com TypeScript, ESLint dos arquivos alterados e o teste de banco com PGlite. O Chromium offline verificou os filtros, 15 bloqueios, a recusa de desafio de autenticação e o ciclo completo com login simulado. A autenticação recorrente com conta dedicada aguarda homologação. Não houve alteração das posições manuais, do caixa, da DRE, de Salto ou da simulação do beta.

## 2026-12-28 — Automação de contas a pagar no beta de Sorocaba

- A [aba Automações](../components/payables-automation.tsx) e o atalho em [Em aberto](../components/accounts-payable.tsx) permitem ao suporte acompanhar inclusões, pagamentos parciais e baixas fictícias. A [agenda local](../lib/supabase/payables-robot-beta.ts) é opcional e mantém até dez tentativas. O piloto não atualiza Salto, o caixa nem o ambiente financeiro real.
- O [coletor](../lib/clinicorp-payables-browser.mjs) e a simulação usam a mesma [validação do relatório](../lib/payables-robot.ts) e a mesma [conciliação](../lib/payables-reconciliation.ts). Erros, títulos ausentes, baixas ambíguas e conflitos de versão preservam a posição. O [roteiro](05-fluxos.md#testar-a-automação-de-sorocaba) descreve o teste e as [pendências](08-pendencias.md#contas-a-pagar-e-compras) para ativação real.
- Passaram 257 testes com `npm test`, a compilação Next com Webpack e a verificação TypeScript. O ESLint dos arquivos alterados terminou com quatro avisos existentes em `lyvra-app.tsx`. No Chromium local, o piloto foi conferido de 350 a 1.512 px, incluindo execução agendada com relógio simulado, bloqueio de prévia antiga, pausa ao selecionar Salto e reinício. Foram repetidos os testes de importação e exportação de contas. O [teste offline do coletor](../tests/run-clinicorp-payables-browser.mjs) verificou dez bloqueios e duas coletas fictícias. O Clinicorp real não foi acessado nesta etapa.

## 2026-12-28 — Atividades financeiras no Hub

A [consulta detalhada](../supabase/migrations/20261228134000_lyvra_team_activity_details.sql) separa área, tipo, canal e resultado. Inclui fechamento, conferência de compras, posição de contas, pedidos manuais de lembrete e atualização, cadastro e situação do profissional. Preserva a primeira conclusão da rotina e exclui automações. O [teste PostgreSQL isolado](../tests/run-hub-team-metrics.mjs) passou com reaplicação da migração, filtros de acesso, contagem única e proteção de dados. Uma consulta de leitura conferiu as fontes existentes, incluindo a distinção entre solicitações do piloto e a rotina diária. Veja [as regras de contagem](03-dados-integracoes.md#ações-da-equipe).

## 2026-12-28 — Contas a pagar, compras do STERYA e painel anual

- [Contas a pagar](contas-a-pagar.md) reúne previsão de sete e 30 dias, pagamentos por dia, categoria e tipo de custo, posição detalhada importada por unidade e conferência de compras. A [integração](../supabase/functions/clinicorp-payables/index.ts) lê o Clinicorp e os pedidos comprados ou recebidos no STERYA. Os vínculos e as listas não geram pagamentos nem novas despesas.
- O [painel anual](painel-anual.md) compara o resultado das unidades, o consolidado e a [inadimplência](inadimplencia-anual.md). A primeira leitura é parcial. A abertura de janeiro depende da leitura válida na virada. Os relatórios têm [exportação Excel](../lib/finance-excel.ts) e PDF.
- Aplicadas as migrações de inadimplência, contas, agendamento e previsão parcial. As duas consultas recusaram acesso sem identidade. Os agendamentos executaram com sucesso. Em 28/12, as despesas classificadas de dezembro conferiram com o livro das duas unidades até o dia da consulta. As saídas previstas para 30 dias em Sorocaba vieram com um campo nulo em janeiro. O indicador e os cálculos dependentes ficaram indisponíveis. A leitura de compras retornou sem pedidos nas duas unidades.
- Passaram os 225 testes Node, TypeScript, as compilações Vinext e Next.js e os testes PostgreSQL isolados de inadimplência anual, contas a pagar, fechamento mensal e métricas do HUB. O ESLint não encontrou erros nos arquivos alterados e manteve os quatro avisos anteriores em `lyvra-app.tsx`. No Chromium local, o beta foi conferido em quatro larguras com dados fictícios, filtros, abertura da DRE, exportações em PDF e Excel, prévia e importação de CSV e XLSX, conferência e reabertura de pedido. Nenhuma posição ou conferência real foi registrada.

## 2026-12-23 — Metas e rotinas por unidade

- A [nova aba](../components/finance-routines.tsx) reúne o calendário do Financeiro, o histórico das marcações e os PDFs. A [análise individual](../components/collection-review.tsx) registra a revisão do boleto separadamente dos contatos.
- As três [migrações](03-dados-integracoes.md#dados-de-metas-e-rotinas) foram aplicadas. Conferi as funções, a recusa sem identidade e o calendário de 23 a 31/12, com 40 itens por unidade. Nenhuma marcação real foi feita durante os testes.
- Passaram 190 testes Node, TypeScript, as compilações Vinext e Next.js e os testes PostgreSQL de [rotinas](../tests/run-finance-routines.mjs), [metas e análises](../tests/run-collection-goals.mjs) e [métricas do Hub](../tests/run-hub-team-metrics.mjs). O ESLint manteve quatro avisos anteriores em `lyvra-app.tsx`, sem erros. Em Chromium, conferi os PDFs, histórico e revisão no beta e simulei Financeiro e gestora com acesso apenas a Salto, incluindo conflito e falha de leitura.

## 2026-12-23 — Acompanhamento e filtros da cobrança

- A [régua e a renegociação](../components/collections-journey-real.tsx) mostram as [ações com prazo até hoje](../lib/collection-followup.ts), os [filtros](../components/collection-followup.tsx), o último registro e a última tentativa. A equipe escolhe o canal também no [editor de acordos](../components/renegotiation-detail.tsx). As sugestões são internas e a liberação segue D+3 úteis.
- Aplicadas e verificadas as funções de [leitura](../supabase/migrations/20261223185723_collection_followup.sql), [canal dos acordos](../supabase/migrations/20261223185724_renegotiation_channel.sql) e [métricas](../supabase/migrations/20261223185726_collection_metrics.sql). A nova leitura recusou a chamada sem identidade. A publicação preserva o histórico e as permissões. Não houve envio a pacientes.
- Passaram os 181 testes Node, o TypeScript, o ESLint dos arquivos alterados, as compilações Vinext e Next.js e os testes PostgreSQL isolados de carteiras, [acompanhamento](../tests/run-collection-followup.mjs), AR, acordos e [métricas](../tests/run-hub-team-metrics.mjs). Em Chromium com dados fictícios do beta, conferi a seleção em quatro larguras de tela, o registro de WhatsApp, o histórico, os limites de valor por paciente e por boleto, a faixa de 90 dias e os PDFs de ambas as carteiras.

## 2026-12-23 — Receita automática nas duas unidades

- O [serviço de checkouts](../supabase/functions/clinicorp-checkout-sync/production.mjs) separa os procedimentos executados durante a consulta aos orçamentos aprovados. O [registro privado](../supabase/migrations/20261223182914_clinicorp_production.sql) substitui a lista por orçamento e mantém as rotinas de autorização, revisão e sincronização. A [apuração](../supabase/migrations/20261223183555_automatic_revenue.sql) agrupa pelo mês de execução em São Paulo e considera os preços com desconto.
- A [DRE](../components/monthly-dre.tsx) mostra caixa, competência, origem da receita e evolução por unidade. O [fechamento](../components/finance-book.tsx) aceita uma correção opcional que preserva zero e permite voltar ao automático. Os relatórios salvos conservam os dados da versão. A [conferência](clinicorp-financial-recovery.md#pendências-da-receita-automática) explica como distinguir falta de baixa, divergência e carga pendente.
- Passaram os 171 testes Node, as simulações PostgreSQL de [checkouts](../tests/run-checkout-review.mjs) e [fechamento](../tests/run-monthly-closing.mjs), TypeScript, ESLint dos arquivos alterados e as compilações Vinext e Next.js. No Chromium, sessões simuladas cobriram permissões por unidade, receita automática, correção, retorno ao automático, comparação, gráficos, PDF, acesso negado, nova tentativa e telas de 350 a 1320 px.
- Em produção, as duas migrações e o serviço de checkouts foram aplicados. A verificação das 24 posições mensais comparou os campos agregados da DRE e do fechamento, inclusive a ocultação da base gerencial. A carga do histórico é progressiva. Nenhuma revisão manual ou fechamento foi criado. A verificação de que toda execução clínica está registrada continua nas [pendências](08-pendencias.md#dre-mensal).

## 2026-12-23 — DRE mensal por competência

- A [DRE gerencial](../components/monthly-dre.tsx) reúne o comparativo entre as unidades autorizadas, o consolidado, o detalhamento por categoria e o PDF. A [evolução mensal](../components/dre-trend.tsx) separa gastos por competência, despesas pagas, resultado e margem. [DRE](../lib/monthly-dre.ts) e [fechamento](../lib/finance-book.ts) compartilham o cálculo do resultado.
- Aplicada a [consulta de gestão](../supabase/migrations/20261223175048_monthly_dre.sql). Em produção, a chamada sem identidade foi recusada. Os agregados das duas unidades coincidiram com a posição atual do fechamento nos 24 períodos avaliados. Nenhum fechamento ou ajuste de receita foi registrado para teste em produção.
- Passaram os 165 testes Node, incluindo [cálculos e filtros da DRE](../tests/monthly-dre.test.mjs), o [teste PostgreSQL isolado](../tests/run-monthly-closing.mjs), TypeScript e as compilações Vinext e Next.js. ESLint dos arquivos alterados sem erros, com quatro avisos anteriores no painel. Chromium com sessões simuladas cobriu acesso por perfil e unidade, consulta negada, nova tentativa, ausência de dados, filtros, retorno do fechamento, prejuízo, PDF e larguras de 350 a 1320 px. A homologação com a gestão segue nas [pendências](08-pendencias.md#dre-mensal).

## 2026-12-23 — Despesas gerais, fluxo de caixa e lucro líquido

- O [fechamento](../components/finance-book.tsx) ganhou filtros de despesas, movimento diário, extrato e apuração gerencial por competência. A [base da gestão](../supabase/migrations/20261223165147_finance_book.sql) separa saldo inicial, receita reconhecida e ajustes justificados. O [PDF](../lib/monthly-closing.ts) respeita as permissões e preserva as versões anteriores.
- Implantados a [importação mensal do Clinicorp](../supabase/functions/clinicorp-monthly-finance/index.ts), o [agendamento](../supabase/migrations/20261223164617_month_book_schedule.sql), a [conferência de entradas](../supabase/migrations/20261223165512_month_book_review.sql) e o [corte de calendário](../supabase/migrations/20261223165854_month_book_cutoff.sql). Verificados os relatórios das duas unidades desde janeiro, a igualdade entre saídas diárias e despesas agrupadas, o bloqueio das divergências de entrada e a restrição de acesso à base. Nenhum fechamento real foi feito no teste.
- Passaram os 157 testes Node, o [teste PostgreSQL isolado](../tests/run-monthly-closing.mjs), as compilações Next.js e Vinext, TypeScript e ESLint dos arquivos modificados. No Chromium com sessões simuladas, foram testados filtros, gráfico, ajustes, bloqueios, histórico, PDF, troca de unidade e telas de 390 e 1320 px. A [homologação com a equipe](08-pendencias.md#fechamento-mensal) continua pendente.

## 2026-12-23 — Fechamento mensal por unidade

- O [painel mensal](../components/monthly-closing.tsx) reúne recebimentos, cobrança, renegociações, notas de boletos, checkouts, distratos e diárias. A [RPC](../supabase/migrations/20261223162201_monthly_closing.sql) permite à gestão fechar e reabrir versões com histórico. O [beta](../lib/supabase/monthly-beta.ts) usa dados fictícios. O [PDF](../lib/monthly-closing.ts) distingue prévia e versão.
- Aplicados os índices e as funções do [roteiro de operação](07-operacao-testes.md#validar-o-fechamento-mensal). A [otimização dos checkouts](../supabase/migrations/20261223162915_checkout_monthly_lookup.sql) manteve os mesmos resultados em 618 orçamentos comparados. A sincronização automática voltou a concluir a janela de dezembro em Salto. Conferidos o bloqueio da RPC sem identidade, os privilégios e a ausência de fechamentos de teste em produção.
- Passaram os 142 testes Node, os testes de PostgreSQL isolado de [fechamento](../tests/run-monthly-closing.mjs) e [checkouts](../tests/run-checkout-review.mjs), o TypeScript e as compilações Vinext e Next.js. ESLint sem erros, com quatro avisos anteriores no painel. Chromium com sessão simulada de suporte validou troca de unidade, bloqueio do mês corrente, confirmação, reabertura, segunda versão, consulta à anterior, PDF e visualização a 390 e 1320 px. A homologação com a equipe está nas [pendências](08-pendencias.md#fechamento-mensal).

## 2026-12-23 — Métricas no Hub e modo beta do suporte

- Apliquei a [migração de ações da equipe](../supabase/migrations/20261223142141_lyvra_hub_team_metrics.sql) e confirmei a recusa da credencial inválida e a restrição de acesso direto às tarefas. Os históricos existentes alimentam as contagens. A autoria da conclusão manual de tarefas passa a ser registrada a partir desta alteração.
- A [ponte nativa](../supabase/functions/lyvra-hub-native/index.ts) publicada e verificada propaga a confirmação de suporte. A [API de sessão](../app/api/hub/session/route.ts) valida o beta e o [painel](../components/lyvra-app.tsx) disponibiliza todas as abas com [simulação local](../lib/supabase/support-beta.ts).
- Passaram os 138 testes Node, o [teste PostgreSQL isolado](../tests/run-hub-team-metrics.mjs), TypeScript e as compilações Vinext e Next.js. ESLint manteve cinco avisos anteriores nos arquivos alterados, sem erros. Com sessão simulada em Chromium, foram conferidos o menu com 11 abas, Tarefas, Direção, aprovação de uma diária de teste e o painel inicial a 375 e 1380 px. A conferência com sessão real está nas [pendências](08-pendencias.md#métricas-e-beta).

## 2026-12-23 — Rodapé do LYVRA no Hub

- No [painel incorporado](../components/lyvra-app.tsx), o rodapé mantém a identificação da conta. O Hub reúne os atalhos de suporte e retorno à área de trabalho. O modo autônomo conserva o suporte e a saída local. A mudança dispensa migração.
- Passaram os 135 testes Node, incluindo a [verificação do rodapé](../tests/lyvra-release.test.mjs), os builds Vinext e Next.js e a checagem do TypeScript. O ESLint dos arquivos alterados apontou quatro avisos anteriores e nenhum erro. No Chromium, sessões simuladas cobriram os dois modos a 390 e 1366 px, o menu recolhido e a saída local. A [conferência com o Hub](07-operacao-testes.md#conferir-o-rodapé-do-menu) continua pendente.

## 2026-12-23 — Identificação automática de checkouts parciais

- A [rotina de classificação](../supabase/migrations/20261223134210_checkout_automatic.sql) cruza lançamentos e orçamentos das duas unidades sem depender de uma exportação periódica. A [tela de Checkouts](../components/checkout-review.tsx) e o [filtro de origem](../lib/checkout-review.ts) distinguem o cálculo do LYVRA, o sinal explícito do Clinicorp, a conferência da equipe e o relatório. A triagem mantém os casos sem evidência suficiente.
- Passaram os 134 testes Node, as compilações Vinext e Next.js, TypeScript, lint dos arquivos alterados e as duas suítes de PostgreSQL isolado. O [teste de conciliação](../tests/run-checkout-review.mjs) inclui dia financeiro em processamento, lançamento sem orçamento, estorno, cobertura integral, reprocessamento e preservação de decisões manuais. O Chromium validou os filtros e a exibição das origens com dados simulados, em larguras de 320 a 1366 pixels. A classificação foi comparada com uma exportação de referência. A conferência independente da outra unidade consta nas [pendências](08-pendencias.md#checkouts).

## 2026-12-23 — Conferência com Pagamentos parciais

- A [tela](../components/checkout-review.tsx) abre em **Em aberto** e exibe as datas do relatório. A [conciliação](03-dados-integracoes.md#pagamentos-parciais) trata lançamentos sem vínculo com orçamento e preserva decisões manuais. A primeira exportação foi conferida sem alterar o financeiro de origem.
- Passaram 133 testes Node, Vinext, Next.js, TypeScript, lint dos arquivos dessa alteração e testes da conciliação em PostgreSQL isolado. A verificação em Chromium incluiu o filtro de observações indisponíveis, as datas do relatório e a correção de uma marcação em janelas de 320 a 1366 pixels.

## 2026-12-23 — Checkouts do Financeiro

- A [aba Checkouts](../components/checkout-review.tsx) separa a triagem automática dos casos confirmados pela equipe. Mostra a observação do orçamento, o contrato de prestação de serviço e a indicação separada da ficha do NEZVA. A [integração](03-dados-integracoes.md#conferência-de-checkout) mantém a consulta de orçamentos e o histórico de alterações sem efetuar baixas.
- Passaram 132 testes Node, as compilações Vinext e Next.js, TypeScript e as duas suítes isoladas de PostgreSQL. O lint dos arquivos alterados manteve quatro avisos anteriores no painel. O Chromium cobriu filtros, permissões, revisão, falhas e paginação de dados simulados entre 320 e 1366 pixels. A consulta de orçamentos de novembro e dezembro foi verificada em ambas as unidades após a criação dos índices. A conferência com o relatório externo e com a primeira assinatura real está nas [pendências](08-pendencias.md#checkouts).

## 2026-12-23 — Carteiras por paciente, carta de AR e protesto

- A [régua](../components/collections-journey-real.tsx) recebe um vencido por paciente e unidade. [Para renegociar](../components/renegotiations.tsx) agrupa dois ou mais e preserva o acesso a acordos e retomadas. O saldo usa os títulos conferidos de todos os meses. O PDF acompanha a seleção.
- O [registro manual de AR e protesto](../components/collection-notices.tsx) mantém os canais e a autoria. A carta física depende das tentativas digitais e a visualização no WhatsApp bloqueia a postagem. O encaminhamento e a confirmação do protesto são etapas separadas por boleto.
- Aplicadas as migrações de [leitura das carteiras](../supabase/migrations/20261223124703_collection_portfolio_page.sql) e [registro de AR e protesto](../supabase/migrations/20261223125016_collection_notices.sql). As verificações de acesso confirmaram a restrição da tabela privada e das funções públicas. A rotina anterior de interações foi preservada. Nenhum disparo ou protesto foi executado.
- Removidos do [LYVRA](../components/lyvra-app.tsx) a tela e o acesso de menu de Entrada de Vendas. O CRC opera a Entrada Programada no AVERA. A [conciliação de recebimentos](entrada-de-vendas.md) segue disponível.
- Passaram as compilações Vinext e Next.js, TypeScript e 125 testes Node. O ESLint dos arquivos alterados manteve cinco avisos anteriores, sem erros. No PostgreSQL isolado, passaram os testes de [carteiras](../tests/run-collection-portfolio.mjs), [AR e protesto](../tests/run-collection-notices.mjs), [acordos](../tests/run-renegotiations.mjs) e [recebimentos do AVERA](../tests/run-programmed-entry-receipts.mjs). O teste com dados fictícios em Chromium cobriu filtros, paginação, PDF, troca de unidade, tela vazia, falha de leitura, alertas, histórico e ambas as rotas de AR em telas de 320 a 1366 pixels.

## 2026-12-22 — Acesso pelo CEO Club Hub

Os [favoritos e o login](../app/page.tsx) encaminham à área de trabalho com o LYVRA selecionado. O [painel](../app/painel/page.tsx) usa sessão incorporada. O navegador descarta parâmetros de pesquisa e mantém os atalhos reconhecidos da Central. As três verificações de [navegação e sessão](../tests/rendered-html.test.mjs) passaram no Vinext. No servidor de produção local do Next.js foram conferidos raiz, login, painel, integrações, início incorporado, tratamento de sessão ausente e privacidade.

## 2026-12-22 — Pacientes, tarefas e divergências

- A [tela de pacientes](../components/patient-directory.tsx) consulta [50 vínculos por página](../supabase/migrations/20261222170310_patient_directory_page.sql), com filtro e baixa por unidade e recuperação após falha. A migração foi aplicada e a consulta administrativa retornou a primeira página. Uma sessão sem identidade retornou zero registros.
- O [painel](../components/lyvra-app.tsx) reúne a Jornada financeira em **Tarefas** e explica a [divergência fiscal](../lib/invoice-reason.ts) no aviso e nos detalhes.
- Passaram TypeScript, 25 testes de interface e motivo fiscal e o [teste isolado de paginação e permissões](../tests/run-patient-directory-page.mjs) em PGlite. O Chromium com dados sintéticos validou o motivo por mouse, foco e toque, o acesso pelo sino e a busca, paginação, troca de unidade, erro e nova tentativa de Pacientes.

## 2026-12-22 — Pagamento e aprovação de lembretes

- A [migração](../supabase/migrations/20261222170819_reminder_payment_refresh_and_payer_approval.sql) foi aplicada com agenda ativa para 6h e 18h de São Paulo. A [rotina diária](../supabase/functions/whatsapp-payment-reminders-daily/index.ts) publicada na versão 4 confere o pagador aprovado e o pagamento ao vivo.
- A [tela de lembretes](../components/payment-reminder-review.tsx) inclui aprovação individual com consentimento e consulta de pagamento quando a confirmação ultrapassa 12 horas.
- Passaram TypeScript, 35 testes de lembretes, o [cenário PostgreSQL isolado](../tests/run-payment-reminder-boleto-fallback.mjs) e o teste Chromium com dados fictícios em desktop e celular. O teste cobriu filtro, atualização, cancelamento, confirmação, bloqueio de pago e nova situação do boleto. Nenhuma aprovação ou mensagem de teste em produção.

## 2026-12-22 — Renegociações por acordo e boleto

- A [aba de renegociações](renegociacoes.md) separa contatos, propostas, acordos e caixa. A ficha vincula títulos, protege contra reuso e registra baixas justificadas. O relatório da régua usa o primeiro boleto de cada acordo.
- O [banco](../supabase/migrations/20261222163300_renegotiation_tracking.sql) acompanha cada parcela. A [conferência de baixa e atraso](../supabase/migrations/20261222165207_renegotiation_review_signals.sql) destaca possíveis retomadas sem incluir os valores na arrecadação. A [importação](../supabase/migrations/20261222163646_renegotiation_history.sql) reúne indícios desde janeiro de 2026 sem atribuir automaticamente o resultado.
- Passaram os 113 testes de projeto, as compilações Vinext e Next.js, a verificação TypeScript e os testes isolados de PostgreSQL em [PGlite](../tests/run-renegotiations.mjs). As verificações de tela e de exportação usaram dados fictícios no Chromium.

## 2026-12-18 — Rotina unificada do Financeiro

- O [painel do LYVRA](../components/lyvra-app.tsx) reúne Lembretes de boleto, Régua de cobrança e Notas fiscais para membros das unidades autorizadas. O [perfil Financeiro](06-regras-permissoes.md#perfil-financeiro) mantém o papel `membro`, usa a área `financeiro` em novos cadastros e preserva a compatibilidade com as três áreas anteriores.
- O [roteiro de homologação](07-operacao-testes.md#validar-o-perfil-financeiro) cobre escopo por unidade, autoria, permissões administrativas e preservação da rotina de lembretes.
- A [migração do Financeiro](../supabase/migrations/20261218180918_lyvra_unified_finance.sql) foi aplicada. A [regra compartilhada](../supabase/functions/_shared/finance-role.ts) preserva a identidade de acessos anteriores. A consulta de lembretes verifica a sessão do Hub, o vínculo ativo e a unidade. O seletor de unidades e o cadastro manual usam as unidades autorizadas. O menu volta a exibir Entrada de Vendas para a equipe autorizada.
- Passaram o build, TypeScript, 105 testes e as verificações isoladas de provisionamento, sessão e retomadas. O lint do painel manteve 11 erros e 6 avisos anteriores. Os testes usaram dados fictícios e não dispararam mensagens.

## 2026-12-17 — Pagamentos da Entrada Programada

- A [consulta do AVERA](../supabase/migrations/20261217151000_match_programmed_entry_receipts.sql) identifica pagamentos integrais confirmados no espelho do Clinicorp, com [conferência de exceções](entrada-de-vendas.md#conciliação-com-o-clinicorp).
- O [teste isolado](../tests/run-programmed-entry-receipts.mjs) passou com aplicação dupla da migração, acesso negado sem a credencial correta, separação por unidade, valores em centavos, datas e rejeição de parcelas duplicadas, parciais, canceladas ou estornadas.

- O serviço do AVERA recebeu a primeira resposta da consulta em produção sem correspondências para baixa.

## 2026-12-16 — Distratos de pacientes

- A [aba Distratos](../components/patient-terminations.tsx) e o [cadastro manual](../components/termination-editor.tsx) acompanham assinaturas, recebimentos, estornos e saldos por unidade. As [regras de parcelas](../lib/patient-terminations.ts) usam centavos inteiros e sugerem vencimentos mensais ajustáveis.
- A [migração](../supabase/migrations/20261216181242_patient_terminations.sql) foi aplicada. A leitura autenticada retornou as unidades esperadas nas duas consultas individuais e na consolidada. Acesso anônimo e leitura direta das tabelas pelo papel autenticado bloqueados.
- Passaram os builds Next.js e Vinext, a checagem de tipos, 101 testes Node e o [teste de banco isolado](../tests/run-patient-terminations.mjs). O ESLint passou nos módulos novos. O componente principal manteve os mesmos 11 erros e 6 avisos da versão anterior.
- Com dados fictícios em Chromium e PostgreSQL isolado, foram verificados cadastro, baixa parcial, reabertura, conclusão, recarga, busca, filtro por atraso, troca de unidade e exibição em quatro larguras.

## 2026-12-15 — Retomadas de pagamento na régua

- O [botão de relatório](../components/collection-returns-button.tsx) abre as retomadas confirmadas e uma lista separada de casos para conferir. A [geração do PDF](../lib/collection-returns.ts) considera a unidade, o primeiro pagamento e a busca por paciente.
- A [migração de leitura](../supabase/migrations/20261215131138_collection_payment_returns.sql) foi aplicada. As consultas autenticadas das duas unidades conferiram com a consolidada. Acesso anônimo bloqueado.
- Passaram os builds Vinext e Next.js, a checagem de tipos, 96 testes Node e o [teste em PostgreSQL isolado](../tests/run-collection-returns.mjs). O teste anterior da ordenação de negociações passou a verificar o comparador decrescente com os nomes atuais dos parâmetros.
- No Chromium com dados fictícios, foram verificados quatro tamanhos de tela, busca, datas, nova tentativa após erro, lista vazia e conteúdo dos PDFs separados.

## 2026-12-11 — Telefone do boleto após falha de entrega

- A [rotina diária](lembretes-vencimento.md#telefone-do-boleto) pode fazer uma tentativa adicional após a falha de entrega `131026`, com um número diferente confirmado no boleto do mesmo pagador. A conferência ao vivo valida o boleto em aberto, o telefone e o documento. A tentativa anterior fica no histórico.
- Passaram 27 testes direcionados de consulta, envio, contatos e webhook, as checagens Deno das duas funções e os builds Next.js e Vinext. As regressões em PostgreSQL da agenda, prioridade, revisão de contatos e processamento de webhook também passaram.
- A [migração](../supabase/migrations/20261211153136_allow_verified_boleto_reminder_fallback.sql) passou em PostgreSQL isolado com testes de reserva, exceção e isolamento por unidade. As funções publicadas responderam no modo de simulação em Sorocaba e Salto de Pirapora antes da ativação da alternativa nas duas unidades.

## 2026-12-10 — Assinatura de presença em Diárias

- **Assinar diária** confirma o comparecimento do profissional no próprio dia por meio de uma assinatura desenhada no tablet. O lançamento fica pendente para a conferência do financeiro. A imagem fica disponível em **Ver dia** às contas com acesso à unidade. [Tela de Diárias](../components/professional-pay.tsx) e [captura da assinatura](../components/professional-pay-signature.tsx).
- A [migração](../supabase/migrations/20261210171736_professional_attendance_tablet_signature.sql) registra o horário, o operador e a evidência. Em nova tentativa, a primeira assinatura fica vinculada ao lançamento.
- Validados os builds Next.js e Vinext e os testes de Diárias em PostgreSQL isolado. O teste em tablet emulado no Chromium confirmou desenho por toque, limpeza, nova tentativa após falha, exibição da assinatura e envio para aprovação depois do visto financeiro. O teste geral preexistente sobre a ordenação de renegociados continua falhando.

## 2026-12-10 — Contato do cadastro do paciente nos lembretes

- A [revisão semanal](../supabase/migrations/20261210140545_clinicorp_patient_reminder_contacts.sql) confirma o celular na ficha do Clinicorp para pacientes com boletos em aberto e prioriza vencimentos próximos. A [seleção de destinatários](../supabase/migrations/20261210140628_use_clinicorp_patient_reminder_contact.sql) usa esse contato após validar o pagador. Títulos com outro pagador ou identidade inconclusiva aparecem no filtro **Conferir pagador**.
- Testados a consulta e a fila em isolamento, o uso do contato confirmado mesmo quando o boleto traz outro telefone, a exceção **não mandar script**, a revisão de pagador diferente e o bloqueio de duplicidade. Os envios continuaram pausados durante a atualização.

## 2026-12-10 — Prioridade dos lembretes às 09h

- A [migração](../supabase/migrations/20261210130659_prioritize_daily_payment_reminders.sql) dá preferência aos lembretes de Sorocaba e Salto de Pirapora nas consultas ao Clinicorp. O agendador espera a liberação do intervalo da unidade antes de reservar o lote. A sincronização pode continuar a aplicar dados já baixados.
- A regressão em PostgreSQL isolado conferiu a janela de São Paulo, a reserva por unidade, a sincronização durante o intervalo da fila e o bloqueio “não mandar script” no nome do paciente e do responsável. A retomada automática foi programada para 11/12 às 09h.
- A simulação em produção confirmou um boleto por unidade no Clinicorp. O histórico permaneceu com as mesmas tentativas em ambas as unidades.

## 2026-12-09 — Carregamento do painel do LYVRA

- O [painel](../components/lyvra-app.tsx) consulta o perfil e a atribuição de cobrança em paralelo e baixa quatro telas quando são exibidas. No build Next.js, o JavaScript inicial de `/painel` passou de 755.760 para 634.344 bytes.
- Validados os builds Next.js e Vinext e os testes de sessão no Hub e fora dele. A suíte continua com a falha preexistente de ordenação de renegociados.

## 2026-12-09 — Painel do LYVRA na área de trabalho do Hub

- As [rotas de entrada e retorno](../app/hub) abrem o painel dentro do CEO Club Hub com PKCE e cookies particionados. O [provisionamento](../supabase/migrations/20261209145021_lyvra_hub_finish_profiles_after_auth_metadata.sql) confirma o vínculo após o Supabase Auth gravar os metadados administrativos.
- Validados builds Next.js e Vinext, cabeçalhos do Next.js local, testes de rotas com troca simulada e provisionamento em PostgreSQL isolado. O teste preexistente de ordenação de renegociados continua falhando.

## 2026-12-08 — Disparo de lembretes no vencimento

- O banco aceita o token de envio que o agendador gera para cada unidade. A identificação de um boleto específico fica reservada aos testes de conferência. [Migração](../supabase/migrations/20261208180155_allow_untargeted_daily_reminder_token.sql).
- A primeira execução das duas unidades ficou programada para 09/12 às 09h, no horário de São Paulo. O bloqueio **não mandar script** segue aplicado ao nome do paciente e do responsável no Clinicorp. A validação cobriu as duas unidades em uma fila HTTP simulada e os testes de exclusão e conferência.

## 2026-12-08 — Entrada do LYVRA pelo Hub para homologação

- As rotas de entrada do Hub abrem o painel com o perfil e as unidades já autorizados no LYVRA. A migração mantém o login local disponível enquanto os vínculos operacionais são aprovados e testados.
- Os testes locais passaram para build Next e Vinext, código Deno da ponte, redirecionamentos, PKCE com provedor simulado, revogação e isolamento das permissões em PostgreSQL. A verificação estática preexistente de ordenação de renegociados continua pendente.

## 2026-12-07 — Rotina diária de lembretes no vencimento

- A rotina processa boletos abertos às 09h de São Paulo, de acordo com o limite da consulta do Clinicorp. A configuração por unidade define a primeira data e a janela de processamento.
- A frase **não mandar script** no nome vindo do Clinicorp impede o disparo. A conferência ao vivo revalida título, baixa, nomes e telefone do responsável. O histórico distingue tentativa, aceite, entrega e leitura.
- Validados os testes direcionados de lembretes e a migração em PostgreSQL isolado, incluindo autorização da unidade, data de início, exclusão, token de uso único e reserva contra duplicidade.
- A simulação em produção reconferiu um boleto em cada unidade pelo Clinicorp e manteve o histórico de disparos do piloto.

## 2026-12-07 — Conferência individual para o piloto do WhatsApp

- **Lembretes de boleto** confere no Clinicorp o boleto de hoje selecionado. A tela mostra a autorização para o boleto exato e distingue aceite, entrega, leitura e tentativa sem confirmação.
- A autorização de um único boleto tem data, unidade e telefone do responsável vinculados. A reserva impede tentativas duplicadas e recusa o envio quando a autorização vence ou o contato muda.
- Validados os testes do fluxo, a checagem Deno e a autorização no PostgreSQL isolado.

## 2026-12-07 — Base do piloto de lembretes de pagamento

- A função `whatsapp-payment-reminders` reconfere cada título e responsável no Clinicorp, respeitando o intervalo e as pausas da sincronização por unidade.
- A fila de disparo reserva uma tentativa por boleto e dia. O webhook registra a mudança de estado pelo identificador da mensagem ou da tentativa. O piloto exige seleção e confirmação da autorização pelo operador.
- Os testes com provedores simulados e os testes SQL isolados cobrem baixa, contato divergente, permissão por unidade, reserva duplicada e retorno incerto. A entrega desta etapa segue em revisão para homologação.

## 2026-12-04 — Retirada do suporte local do LYVRA

- Chamados, integrações e gestão de contas passam à Central de Suporte do Hub. Os antigos endereços de suporte, integrações, revisão Meta, ativação e senha encaminham ao Hub. O LYVRA oferece login operacional e mantém o acesso a Diárias conforme as unidades.
- O conector do Hub lista os acessos operacionais e usa os cadastros existentes para convite e recuperação. O Hub vincula as alterações ao usuário e às unidades do chamado aprovado e registra o resultado.
- Build Vinext e TypeScript verificados. O teste de redirecionamento confirma sete endereços e o código Deno do conector passou na checagem. A regra antiga de ordenação de renegociados tem uma falha estática preexistente.

## 2026-12-04 — Integrações do LYVRA na Central de Suporte do Hub

- `hub-integrations` autoriza a conta de suporte do Hub e executa as operações do Clinicorp e WhatsApp por unidade. O diagnóstico retorna valores agregados e preserva os dados individuais no LYVRA.
- A homologação dos acessos e provedores antecede a desativação dos controles locais. O [procedimento de publicação](07-operacao-testes.md#publicar-os-controles-do-lyvra-no-hub) registra a configuração.
- Validados o build Vinext, TypeScript, Deno, os limites do protocolo e a credencial no PostgreSQL isolado. O teste estático da ordenação de pacientes renegociados também falha no código anterior. O endpoint em produção confirmou a rejeição sem credencial. A operação dos provedores requer homologação.

## 2026-12-04 — Tela única de notas e comprovante de envio

- `get_fiscal_paid_boleto_queue` filtra a baixa do Clinicorp antes de cruzar boletos, emissão e histórico. Os índices por data e paciente evitam a leitura do histórico integral na consulta mensal.
- **Notas fiscais** reúne a data da baixa, o valor, a emissão ou o tempo aguardando, a situação fiscal e a negociação. A busca por paciente percorre todos os meses quando nenhum período foi escolhido.
- `register_invoice_delivery` vincula um print privado ao identificador da NFS-e autorizada e registra o responsável e o horário no histórico. A confirmação manual grava o envio.
- Validados o caso de Sorocaba em produção, a rejeição sem print, os filtros e a repetição do registro em testes locais, o TypeScript e o build Next.js.

## 2026-12-04 — Conferência fiscal de boletos pagos

- `get_paid_boleto_invoice_queue` consulta pagamentos confirmados do Clinicorp e identifica a NFS-e pela referência da parcela, paciente e unidade. Registros de negociação ficam ligados ao boleto exato. A data do recebimento vem do registro original do Clinicorp.
- **Notas fiscais** abre em **Boletos pagos**, com busca por paciente, paginação e filtros por unidade, mês, situação fiscal e negociação. **Notas do Clinicorp** mantém a consulta de documentos por competência.
- Validados os filtros e a paginação da tela, o TypeScript e o cruzamento das parcelas de Sorocaba com dados de produção em consulta somente leitura.

## 2026-12-04 — Busca por paciente nas Notas fiscais

- `components/lyvra-app.tsx` filtra as notas por partes do nome sem exigir acentos e combina a busca com os filtros de unidade, competência e situação.
- Validados o campo de busca, nomes parciais, acentos, limpeza da busca, resultado vazio, combinação com os filtros e o build Vinext.

## 2026-12-03 — Confirmação de emissão da NFS-e

- `components/lyvra-app.tsx` remove a marcação manual e a opção “Prontas para emissão”.
- `private.require_clinicorp_invoice_confirmation` exige autorização explícita e vínculo da NFS-e com paciente e unidade. A conferência estática confirmou a retirada das referências à marcação manual e ao filtro de prontas.

## 2026-12-03 — Ordem alfabética nas listas do LYVRA

- Pacientes, perfis de acesso e profissionais de Diárias aparecem de A a Z. Na Régua de cobrança, o nome desempata casos de mesma prioridade e data de entrada.
- A ordenação usa o português brasileiro em `lib/person-name-order.ts`. O teste Node cobre acentos, diferenças de maiúsculas e cadastros sem nome.

## 2026-12-02 — Responsável pelo pagamento no lembrete de boleto

- A aba **Lembretes de boleto** usa o nome e o telefone do responsável no registro financeiro exato do Clinicorp. A mensagem usa o primeiro nome desse contato e a lista mostra apenas o final do telefone. A alteração preserva o cadastro dos pacientes, o vencimento, as baixas e as exclusões.
- A migração `20261202133305_use_clinicorp_boleto_payer_for_reminders.sql` alinha a pré-conferência e a seleção à mesma fonte. Manteve-se o envio em simulação. Consulte a [regra do destinatário](lembretes-vencimento.md#regra-operacional).
- Validados build Vinext, TypeScript, 60 testes da aplicação e 29 cenários SQL isolados, incluindo título com pagador diferente do paciente, reaplicação, baixa, cancelamento e restrição de acesso por unidade.

## 2026-12-01 — Teste interno dos lembretes com imagem

- Em **Suporte → Integrações → WhatsApp Business**, o teste interno por unidade usa o modelo aprovado, uma imagem enviada à Meta e o número comercial vinculado à outra unidade. O cartão exibe os quatro últimos dígitos do contato e o estado da última tentativa.
- O servidor registra uma tentativa única por solicitação e aguarda confirmação após resposta inconclusiva. O webhook verifica a assinatura da Meta e correlaciona o retorno à unidade e à tentativa. Aceitação e confirmação de envio são estados distintos da entrega. Código em `supabase/functions/whatsapp-reminder-internal-test/` e `supabase/functions/whatsapp-webhook/`.
- Validados build Vinext, TypeScript, Deno, 60 testes Node e regressões SQL isoladas. Os testes internos ficam separados dos lembretes de pacientes, cuja fila segue em simulação. Consulte [a operação do teste](lembretes-vencimento.md#teste-interno-com-imagem).

## 2026-12-01 — Modelos de lembrete já aprovados

- A consulta da Meta e a configuração de lembretes passam a usar o modelo aprovado existente de cada unidade. Salto de Pirapora usa `lembrete_boleto` e Sorocaba usa `lembrete_boleto_vespera`. Ambos dizem “seu boleto vence hoje” e têm cabeçalho de imagem. A prévia agora reproduz o texto compartilhado entre eles.
- Aplicada a migração `20261201134016_map_verified_whatsapp_reminder_templates.sql`. A conferência do novo código com a Meta retornou aprovação em ambas as unidades. A regra D0 e o envio em simulação permanecem ativos na respectiva configuração.
- Validados build Vinext, TypeScript, Deno, 52 testes da aplicação e o teste SQL isolado da associação por unidade, permissões e reaplicação. Consulte [a operação do lembrete](lembretes-vencimento.md).

## 2026-12-01 — Conferência do modelo de lembrete na Meta

- A área **Suporte → Integrações → WhatsApp Business** passa a consultar o modelo do dia do vencimento direto na Meta, por unidade. A conferência exige o texto da prévia, em português do Brasil, com primeiro nome, unidade e data. O resultado é exibido no cartão da unidade e os disparos continuam bloqueados.
- A consulta é feita por `supabase/functions/whatsapp-reminder-template-check/`, com sessão e unidade validadas. A migração `20261201131031_whatsapp_reminder_template_credentials.sql` limita a leitura da credencial criptografada ao `service_role` e foi aplicada no Supabase.
- Verificados build Vinext, TypeScript, código da função no Deno, 52 testes da aplicação e o teste SQL isolado de vínculo, permissões e reaplicação da migração. A publicação da interface acompanha o commit no GitHub/Vercel. Detalhes em [Lembretes no vencimento](lembretes-vencimento.md#conferência-do-modelo-na-meta).

## 2026-11-30 — Preparação dos lembretes no dia do vencimento

- A regra de preparação passa para o próprio dia do vencimento, com tarefas e pré-conferência na mesma data no fuso de São Paulo. O início da régua permanece em D+3 dias úteis.
- A aba filtra também pelo vencimento da parcela, e a prévia passa a dizer que o boleto vence hoje. Jornada, notificações, painel e rótulos de acesso foram alinhados. Código em `components/payment-reminder-review.tsx`, `components/financial-journey.tsx`, `components/financial-notifications.tsx` e `components/lyvra-app.tsx`.
- O texto do lembrete não inclui valor, número da parcela, arquivo ou link. O boleto e seus dados ficam para o atendimento quando o paciente solicitar. Os valores da tabela permanecem para conferência interna.
- O envio segue bloqueado em simulação. Esta etapa não ativa templates, cria mensagens nem dispara WhatsApp. Documentação especializada em [lembretes-vencimento.md](lembretes-vencimento.md).
- Migração `20261130190246_reminders_on_due_date.sql` aplicada no Supabase. Conferência posterior: ambas as unidades com antecedência zero, nenhuma tarefa pendente fora do dia do vencimento, nenhuma pendência de lembrete ligada a fonte paga/cancelada e nenhum evento de mensagem criado. Não havia tarefas de lembrete aprovadas com a data anterior.
- Validação: builds Next.js e Vinext, TypeScript e 49 testes da aplicação aprovados. Os 21 cenários SQL e a reaplicação idempotente passaram em PostgreSQL 17.5 isolado via PGlite, com dados fictícios. As verificações de segurança, desempenho e saúde do Supabase não apontaram mudança nos avisos preexistentes. O estado da publicação do frontend acompanha este commit no GitHub/Vercel.

## 2026-11-28 — Manutenção de dados da régua

O Supabase passou a usar limiares menores de autovacuum e autoanalyze para tarefas e casos de cobrança. A política de leitura de registros de integração reutiliza a identidade da sessão sem modificar seu escopo. O teste isolado conferiu quatro cenários de RLS: membro autorizado, outra unidade, autoria e perfil sem acesso financeiro. A migração foi aplicada no Supabase e os parâmetros foram conferidos no catálogo.

## 2026-11-28 — Relatórios PDF da Régua de cobrança e de Diárias

- A Régua exporta a aba e todos os registros dos filtros carregados, com saldo conferido, títulos em conferência e última interação em Negociações. Diárias exporta a folha da competência ou o resumo dos profissionais ativos ou arquivados.
- Geração local em `lib/finance-report-pdf.ts`, acionada por `components/collections-journey-real.tsx` e `components/professional-pay.tsx`. O botão reaproveita as leituras autorizadas da sessão.
- Build Vinext, TypeScript e 49 testes aprovados. Sete PDFs fictícios gerados pela interface foram lidos e conferidos, incluindo 310 títulos em 16 páginas, filtros de unidade e carteira, Promessas, Negociações, folha individual, resumo mensal e arquivados.

## 2026-11-27 — Confirmação de registro na Régua de cobrança

- O formulário fecha após a confirmação do registro e a tela atualiza a lista em segundo plano. Se a recarga automática atingir o tempo limite, a lista mantém os últimos dados recebidos. Código em `components/collections-journey-real.tsx`.
- Erros de gravação preservam a observação e os campos do formulário. A conferência do Clinicorp continua obrigatória e é renovada quando expira.
- Validados build Vinext, TypeScript, os 49 testes da aplicação e seis cenários de interface com dados sintéticos, incluindo falha da recarga após o salvamento e nova conferência do Clinicorp com o texto preservado.

## 2026-11-24 — Filtro de exatamente dois boletos vencidos

- A Régua de cobrança oferece **Exatamente 2 vencidos** no filtro **Boletos vencidos**, ao lado das carteiras existentes. Usa a contagem completa de boletos vencidos e abertos do paciente na unidade, independente do período da lista. Código em `components/collections-journey-real.tsx`.
- O filtro reaproveita os dados carregados e aplica-se às abas sem alterar responsável, histórico ou estado de protesto.
- Executados build Vinext, TypeScript e os 49 testes da aplicação. Um fluxo com dados fictícios em DOM simulado conferiu contagens de um, dois, três e quatro vencidos, duas páginas de banco, ambas as unidades, primeiro contato, aguardando resposta, promessas, limpeza do filtro e ausência de novas consultas ao alterná-lo.

## 2026-11-18 — Custo das leituras ao abrir o sistema

- A fila fiscal e os contadores do painel são carregados ao abrir **Visão geral** ou **Notas fiscais**. Eventos simultâneos de foco compartilham a leitura em andamento. Ao trocar de tela, a consulta anterior para de buscar páginas e de atualizar o estado.
- Os callbacks dos alertas permanecem estáveis durante atualizações dos dados. O alerta de tarefas aguarda a aba ficar visível para consultar novamente.
- A migração `20261118180011_reduce_financial_read_cost.sql` calcula as unidades permitidas uma vez por leitura de tarefas e adiciona índice para as notificações pendentes do responsável. A régua localiza o plano de cada parcela pela chave primária.
- Validados o build Vinext, os 49 testes existentes, TypeScript e um fluxo com dados fictícios de entrada, troca de telas, paginação e retomada de foco. `tests/financial-read-scope.sql` confirmou os mesmos IDs de tarefas autorizados para todos os perfis, conta desconhecida e sessão sem identidade.
- Em leituras de produção com o perfil da cobrança, 50 notificações responderam em 6 ms e a página do mês da régua respondeu em 2,7 s. Os registros e valores da régua foram comparados com a consulta anterior nas duas unidades e em páginas consolidadas.

## 2026-11-17 — Prioridade para os primeiros contatos da Duda

- A aba **Todos** da Régua de Cobrança exibe primeiro os pacientes da carteira da Duda que aguardam o primeiro contato. A ordem dentro de cada carteira segue a entrada na régua. Código em `components/collections-journey-real.tsx`.
- Validados o build Vinext, a checagem TypeScript e os 49 testes da aplicação. O teste com dados fictícios conferiu a prioridade entre páginas, os filtros de responsável e a mudança para **Hoje** ao registrar um contato aguardando resposta.

## 2026-11-17 — Carregamento da Régua de Cobrança

- A migração [speed_up_collection_queue](../supabase/migrations/20261117135835_speed_up_collection_queue.sql) resolve a elegibilidade pela unidade, pelo vínculo do paciente e pelo caso. A consulta busca a parcela correspondente e pagina antes de carregar os detalhes de exibição.
- Comparados os resultados completos e a ordem das páginas para Salto, Sorocaba e ambas as unidades. Em produção, as duas páginas sem filtros testadas com o perfil de cobrança responderam em 427 e 498 ms.
- Executados o build Vinext, os 49 testes da aplicação e `tests/collection-analytics.sql`. A conferência incluiu o total da fila, os estados de confirmação do Clinicorp e o acesso por perfil.

## 2026-11-13 — Controle de Entrada de Vendas

- Adicionado o [fluxo de entrada programada, baixas confirmadas e previsão de aprovação](entrada-de-vendas.md).
- Build Vinext e testes existentes da versão publicada executados. O cenário do banco do AVERA foi conferido com dados fictícios.

## 2026-11-12 — Cadastro de profissionais entre competências

- Formalizado o reaproveitamento do cadastro por unidade nas competências seguintes. Adicionadas as ações **Arquivar profissional** e **Reativar profissional**, com consulta dos lançamentos em **Arquivados** e registro na auditoria.
- A folha da unidade inclui as diárias de profissionais arquivados nos totais. Os lançamentos já abertos continuam disponíveis para conferência e pagamento.
- Código em `components/professional-pay.tsx` e migração `20261112180711_professional_pay_profile_archiving.sql`.
- Validados os builds Next.js e Vinext, os 49 testes da aplicação, o fluxo em DOM simulado e a regressão SQL isolada de virada de competência, arquivamento, auditoria e reativação.

## 2026-11-12 — Valor fixo por serviço do dia

- Adicionada a forma de remuneração **Valor fixo por serviço do dia**. O lançamento aceita um serviço tabelado e guarda o valor vigente com o histórico. A folha e a fila exibem o serviço selecionado.
- A opção **A confirmar** permite salvar uma pendência sem valor para conferência. Os lançamentos confirmados seguem a fila existente de aprovações.
- Código em `components/professional-pay.tsx` e migração `20261112173236_professional_pay_fixed_day_services.sql`.
- Validados os builds Next.js e Vinext, os 49 testes da aplicação, o formulário em DOM simulado e a regressão SQL isolada para preço tabelado, quantidade, pendência e aprovação.

## 2026-11-12 — Fila de aprovações

- Adicionada a tela **Aprovações** para perfis ativos CEO e Gestora, com filtro por unidade e atalho no Painel da direção. A primeira fila reúne diárias conferidas para aprovação ou devolução com motivo.
- Novos registros de pagamento exigem a aprovação da diária. A decisão guarda responsável, data e revisão. Reabrir exige nova conferência e nova aprovação. Os valores em aberto continuam nos totais com indicação do montante que aguarda decisão.
- Código em `components/finance-approvals.tsx` e `components/professional-pay.tsx`. Regra e consulta na migração `20261112125350_professional_pay_management_approval.sql`.
- Validados os builds Next.js e Vinext, os 49 testes da aplicação, a fila em DOM simulado, a regressão SQL isolada e a consulta em produção nos perfis CEO, Gestora e operacional.

## 2026-11-12 — Resumo de diárias e painel da direção

- Adicionado o filtro **Todos** em Diárias, com pendências e valores por profissional, e o cartão **A pagar para o profissional** na folha individual. A troca de profissional reaproveita a consulta da competência e unidade.
- Adicionado o **Painel da direção** como tela inicial do perfil CEO, com indicadores de notas fiscais e lembretes e os gráficos existentes de cobrança. Código em `components/professional-pay.tsx`, `components/lyvra-app.tsx` e `components/collection-analytics.tsx`.
- Validados os builds Next.js e Vinext, os 49 testes da aplicação, o filtro e os totais de diárias em DOM simulado e a consulta de cobrança em produção para o perfil CEO nas duas unidades.

## 2026-11-11 — Calculadora de entregas e procedimentos

- Adicionado **Calcular valores** abaixo do valor do lançamento, com seleção dos itens, quantidade e aplicação do total à diária. A validação continua exigindo descrição e as duas assinaturas.
- Entregas usam valores da regra vigente. Procedimentos sugerem o último valor unitário validado ou pago por profissional e unidade. Cada lançamento preserva seus itens, quantidades e valores unitários.
- Código em `components/professional-pay-calculator.tsx` e `components/professional-pay.tsx`. Regras de cálculo, armazenamento e consulta na migração `20261111184909_professional_pay_item_calculator.sql`.
- Validados os builds Next.js e Vinext, a checagem TypeScript, os 49 testes da aplicação, as interações da folha em DOM simulado e a regressão SQL isolada, incluindo valores alterados, sugestões e escopo de acesso.

## 2026-11-11 — Acesso da equipe a Diárias

- Liberado o módulo para as contas operacionais ativas de Lembretes, Cobrança e Notas fiscais nas unidades já atribuídas, por meio de `private.professional_pay_operators`.
- Confirmadas em produção as duas unidades retornadas por `get_professional_pay_units` para cada conta ativa, em transações de leitura no contexto autenticado de cada perfil.

## 2026-11-11 — Folha de ponto e diárias

- Adicionada a aba **Diárias** com folha mensal, conferência manual, regras com vigência e registro de pagamento.
- Adicionadas proteção de acesso por unidade, bloqueio de duplicidade, proteção do valor já validado e histórico de alterações.
- Código em `components/professional-pay.tsx` e migrações `20261111143255_professional_pay_attendance.sql` e `20261111143512_scope_professional_pay_operator_access.sql`.
- Validados os builds Next.js e Vinext, a checagem TypeScript, os 49 testes da aplicação e a regressão SQL em PostgreSQL local com dados sintéticos.

## 2026-11-11 — Documentação viva padronizada
- Preservado o conteúdo técnico anterior do README e incluído índice oficial.
- Criados capítulos de visão geral, arquitetura, Clinicorp/dados, telas, fluxos, regras, testes e backlog.
- Preservado `clinicorp-financial-recovery.md` como documento técnico de referência.
- Registrada a nova demanda de Diárias/Pagamentos de Profissionais como **planejada, não implementada**.
- Registrada necessidade de conciliar possíveis mudanças na regra de lembretes.
- Nenhum dado financeiro ou comportamento da aplicação foi alterado.

Atualizar este histórico com data, módulo, regra alterada, migração/função impactada e testes executados.
