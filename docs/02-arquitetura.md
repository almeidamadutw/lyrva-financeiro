# Arquitetura técnica

## Stack identificada
- React 19, Next.js/Vinext, Vite, TypeScript e Tailwind.
- Supabase (Postgres, autenticação, RLS e Edge Functions).
- Trabalhadores de integração Clinicorp e sincronização financeira.
- Interface modular em `components/`; helpers em `lib/`.
- Scripts de instalação, build, testes e diagnóstico no projeto.

## Camadas
```text
app/page.tsx                    # entrada do app
components/lyvra-app.tsx        # shell e menu
components/financial-journey.tsx
components/collections-journey-real.tsx
components/collection-returns-button.tsx
lib/collection-returns.ts
components/collection-analytics.tsx
components/payment-reminder-review.tsx
components/nf-workbook-import.tsx
components/clinicorp-sync-status.tsx
components/annual-finance.tsx
components/accounts-payable.tsx
lib/collection-contact.ts
lib/collection-analytics.ts
supabase/functions/
  clinicorp-financial-sync/     # reconciliação durável
  clinicorp-checkout-sync/      # orçamentos, checkouts e procedimentos executados
  clinicorp-monthly-finance/    # relatórios de despesas e caixa
  clinicorp-payables/           # previsão, classificação de pagamentos e compras do STERYA
  clinicorp-auto-sync/          # conciliação periódica
  clinicorp-sync/               # integração de recebimentos
  access-auth/ e access-admin/ # identidade/administração
  whatsapp-webhook/             # infraestrutura de mensagens
supabase/migrations/            # contratos e políticas SQL
tests/                          # testes automáticos
```

## Separação de responsabilidades
- O painel consulta o perfil ativo e as unidades liberadas em paralelo, após obter a sessão. **Tarefas** da visão geral, **Lembretes de boleto** e **Régua de cobrança** baixam seus módulos ao exibir a tela.
- A fila de notas fiscais e os contadores do painel são carregados ao abrir **Visão geral** ou **Notas fiscais**. A atualização periódica acompanha a tela visível e agrupa os eventos de foco enquanto há uma leitura em andamento.
- Frontend apresenta tarefas/estados; não deve ser fonte autoritativa de baixa.
- Backend/banco controla elegibilidade, identidade do título, pagamentos e acesso.
- Clinicorp é consultado por unidade e o resultado é reconciliado conservadoramente.
- Rotinas podem operar em cadências distintas; consultar [conferência Clinicorp](clinicorp-financial-recovery.md) antes de alterar o trabalhador.

## Rotina do Financeiro

O [painel do LYVRA](../components/lyvra-app.tsx) reúne os módulos operacionais do [Financeiro](04-funcionalidades.md#financeiro) na sessão do membro. O [acesso pelo Hub](07-operacao-testes.md#abertura-do-painel-pelo-ceo-club-hub) mantém a identidade nativa. A interface identifica o perfil e o servidor confere o papel ativo e a unidade de cada operação. A fila de aprovações e a administração de acessos mantêm permissões próprias.

## Segurança
Segredos de API somente em ambiente protegido. Revisões de banco precisam preservar RLS, vínculos de unidade e rastreabilidade.

## Distratos

O [menu](../components/lyvra-app.tsx) carrega a [lista de distratos](../components/patient-terminations.tsx) ao abrir a aba. A troca de usuário ou unidade desmonta a lista e cancela a leitura anterior. O [editor](../components/termination-editor.tsx) valida o acordo com as [regras compartilhadas](../lib/patient-terminations.ts) e envia uma só requisição para salvar cadastro, parcelas e histórico na mesma transação. O navegador usa a sessão vigente do LYVRA.

## Conciliação da Entrada Programada

O CRC controla as vendas exclusivamente no AVERA. O serviço do AVERA consulta a [confirmação de recebimentos](entrada-de-vendas.md#conciliação-com-o-clinicorp) já importados pelo LYVRA. O LYVRA faz uma leitura do espelho local. A atribuição da baixa à parcela e o histórico da negociação ficam no AVERA.

## Renegociações

A [Régua de cobrança](../components/collections-journey-real.tsx) e **Para renegociar** compartilham a lista e o editor. Cada tela solicita uma carteira ao banco. O [cálculo de saldos](../lib/collection-portfolio.ts) confere as páginas e agrupa as parcelas por paciente e unidade antes de apresentar os totais.

A [consulta de acompanhamento](03-dados-integracoes.md#acompanhamento-das-cobranças) distingue o último registro da última tentativa humana em cada boleto liberado. A [regra de acompanhamento](../lib/collection-followup.ts) calcula a faixa de atraso e a próxima ação, aplica os filtros e prepara o resumo da seleção para o PDF. A lista e o relatório usam a mesma carteira filtrada. A [tela de filtros e prazos](../components/collection-followup.tsx) apresenta as sugestões calculadas na consulta. Essa leitura não cria tarefas ou disparos.

Em [Renegociações](../components/renegotiations.tsx), **Acordos e histórico** consulta as propostas e os acordos separadamente. O [editor de acordos](../components/renegotiation-detail.tsx) e a ficha da carteira usam as mesmas opções de canal para registrar uma tentativa. A [ficha de AR e protesto](../components/collection-notices.tsx) apresenta as [ações disponíveis](../lib/collection-notices.ts). O [banco](03-dados-integracoes.md#carteiras-e-histórico-de-ar) valida cada transição.

## Consulta de pacientes

A [tela de pacientes](../components/patient-directory.tsx) carrega sob demanda. A montagem depende do usuário e da unidade. Cada consulta cancela a anterior e só exibe resultados com os mesmos filtros e página. A [consulta no banco](../supabase/migrations/20261222170310_patient_directory_page.sql) calcula o estado da baixa por vínculo antes de buscar os planos das 50 linhas selecionadas. Isso evita percorrer todos os planos e enviar uma lista de identificadores na URL.

## Checkouts

O [menu](../components/lyvra-app.tsx) carrega a [lista](../components/checkout-review.tsx) sob demanda. A [validação das páginas](../lib/checkout-review.ts) exige unidade, identificadores e contagens consistentes. O serviço de [orçamentos](../supabase/functions/clinicorp-checkout-sync/index.ts) usa as credenciais da unidade no servidor. Ao processar os orçamentos, o banco [concilia os lançamentos do Clinicorp](03-dados-integracoes.md#classificação-automática) separadamente em Sorocaba e Salto de Pirapora. A tela usa a sessão do membro para ler a situação e a origem pela função `get_checkout_review`. O filtro de origem atua sobre essa resposta. A integração de documentos transmite apenas a indicação de assinatura da ficha e a data vinculadas a uma chave opaca.

## Métricas e beta do suporte

O servidor do Hub consulta [agregados diários](03-dados-integracoes.md#ações-da-equipe) por unidade e pessoa. Cada histórico permanece no LYVRA. A [ponte de autenticação](../supabase/functions/lyvra-hub-native/index.ts) confirma o vínculo nativo e propaga a condição de suporte validada na Central. Na [validação de acesso ao beta](../app/api/hub/session/route.ts), a resposta ao navegador contém apenas a confirmação de acesso. O [cliente de simulação](../lib/supabase/support-beta.ts) opera na memória da página. A [leitura real de Sorocaba](#conferência-privada-de-sorocaba) usa uma rota separada.

## Fechamento mensal

O menu carrega [MonthlyClosing](../components/monthly-closing.tsx) sob demanda. A troca de competência ou unidade descarta a tela anterior e cancela sua consulta. O [contrato do relatório](../lib/monthly-closing.ts) verifica a resposta e prepara o PDF localmente. O [beta](../lib/supabase/monthly-beta.ts) usa uma instância em memória, separada das demais simulações e sem acesso à produção.

A [RPC mensal](../supabase/migrations/20261223165147_finance_book.sql) usa as unidades disponíveis ao Financeiro. A função pública executa com os privilégios do chamador e a privada valida sessão, escopo e ação. Uma instrução lê os agregados operacionais, de recebimentos, de cobrança e dos relatórios financeiros. A revisão da base e o fechamento usam a mesma trava por unidade e mês. O banco confere a revisão e recalcula o relatório antes de salvar. A atualização isolada dos horários de sincronização não invalida a prévia.

O [agendador](../supabase/migrations/20261223164617_month_book_schedule.sql) aciona o [serviço mensal](../supabase/functions/clinicorp-monthly-finance/index.ts) para consultar os relatórios do Clinicorp. O [processamento](../supabase/functions/clinicorp-monthly-finance/report.mjs) confere a unidade, o período e os totais antes de enviar os valores agrupados ao banco. A consulta da página lê o resultado local. Abrir ou atualizar a tela não dispara uma nova importação.

O [serviço de checkouts](../supabase/functions/clinicorp-checkout-sync/index.ts) aproveita a mesma consulta de orçamentos aprovados para [validar os procedimentos](../supabase/functions/clinicorp-checkout-sync/production.mjs). O banco grava a produção e os orçamentos na mesma transação. A DRE e o fechamento usam a mesma [regra de receita por execução](03-dados-integracoes.md#receita-automática-do-clinicorp). A apuração automática dispensa uma revisão mensal e preserva as versões fechadas.

O [painel financeiro](../components/finance-book.tsx) e o [PDF do fechamento](../lib/monthly-closing.ts) compartilham os [cálculos de caixa e resultado](../lib/finance-book.ts). O banco reserva a base gerencial para gestoras e CEO, inclusive ao devolver as versões anteriores. Versões salvas antes da inclusão dos relatórios financeiros conservam o conteúdo original.

## DRE mensal

O [menu](../components/lyvra-app.tsx) carrega a [DRE](../components/monthly-dre.tsx) sob demanda. Uma consulta a [monthly_dre](../supabase/migrations/20261223183555_automatic_revenue.sql) devolve até 12 meses de todas as unidades autorizadas. Trocar a competência cancela a consulta anterior. A escolha de unidade, indicador, categoria ou período do [gráfico](../components/dre-trend.tsx) usa a resposta local.

O [módulo da DRE](../lib/monthly-dre.ts) verifica a sequência de meses, as unidades e a soma das categorias. A DRE e o fechamento usam a mesma função [managementResult](../lib/finance-book.ts). A tela e o PDF da DRE compartilham o cálculo das colunas e do consolidado. No [beta](../lib/supabase/monthly-beta.ts), as duas telas leem as mesmas revisões fictícias da sessão.

## Calendário do Financeiro

A [visão geral](../components/lyvra-app.tsx) carrega [metas e rotinas](../components/finance-routines.tsx) sob demanda. O [modelo](../lib/finance-routines.ts) valida as respostas, trata denominadores vazios e reúne filtros e totais. O calendário é gerado por competência, sem tarefa agendada ou criação antecipada de linhas. A tabela de eventos contém apenas as mudanças. As [análises](../components/collection-review.tsx) têm leitura e gravação próprias. O [simulador do suporte](../lib/supabase/routines-beta.ts) trabalha em memória, sem chamadas para o ambiente operacional.

## Painel anual

O [componente anual](../components/annual-finance.tsx) carrega uma consulta por vez. O [resultado](../lib/annual-finance.ts) recorta a série da DRE no ano escolhido. A [inadimplência](../lib/annual-arrears.ts) lê os saldos e movimentos apurados no banco. A mudança de ano, unidade ou aba cancela a consulta anterior. O gráfico, o histórico e as exportações usam a mesma resposta validada. Consulte o [guia do painel](painel-anual.md).

## Contas a pagar

O [menu](../components/lyvra-app.tsx) carrega [Contas a pagar](contas-a-pagar.md) sob demanda. O [modelo da tela](../lib/payables.ts) confere os dados devolvidos por `accounts_payable`. A [importação da posição em aberto](../lib/payables-import.ts) lê a planilha no navegador. O banco recebe os campos da posição confirmada e controla a revisão por unidade.

O [agendador](../supabase/migrations/20261228125639_payable_schedule.sql) aciona o [serviço de consulta](../supabase/functions/clinicorp-payables/index.ts) quando há unidade elegível. As credenciais de integração ficam no servidor. A tela lê a cópia local. O [processamento](../supabase/functions/clinicorp-payables/parse.mjs) separa a previsão do Clinicorp, a classificação dos pagamentos realizados e o histórico de pedidos do STERYA. Cada fonte tem sua própria verificação de cobertura.

Os [relatórios em PDF](../lib/finance-report-pdf.ts) e [planilhas Excel](../lib/finance-excel.ts) são preparados no navegador a partir dos dados autorizados. No suporte, as simulações de [inadimplência](../lib/supabase/arrears-beta.ts), [resultado](../lib/supabase/monthly-beta.ts) e [contas](../lib/supabase/payables-beta.ts) usam dados locais.

Na opção **Simulação** do beta, [Automações](../components/payables-automation.tsx) executa a [simulação por unidade](../lib/supabase/payables-robot-beta.ts) na aba aberta. Cada unidade tem seu próprio histórico, temporizador e posição. O [processamento](../lib/payables-robot.ts) recebe um XLSX fictício em memória e devolve a posição conciliada.

## Coleta de Salto no beta

A [rota de leitura](../app/api/hub/salto/route.ts) fixa a operação `salto-beta` do Hub. A [validação da resposta](../lib/hub-payables.ts) exige o código `salto_de_pirapora`. A [ponte](../supabase/functions/lyvra-hub-native/index.ts) verifica o suporte e a sessão e chama exclusivamente `get_salto_payables_beta`. O seletor **Todas** mantém Sorocaba sem consolidar a unidade em preparação.

A [rota de execução](../app/api/clinicorp/salto/route.ts) e a de Sorocaba reutilizam o [transporte](../lib/clinicorp-payables-route.ts), a [identificação da implantação](../supabase/functions/sorocaba-xlsx-worker/index.ts) e o [coletor](../lib/sorocaba-worker.mjs). Cada rota determina as credenciais e o par de operações de reserva e conclusão. A [migração de Salto](../supabase/migrations/20261229135238_salto_payables_beta.sql) isola tabelas, agendamentos, reservas e tentativas. O único validador SQL de relatório compartilhado é uma função pura, sem consulta a tabelas.

### Conferência privada de Sorocaba

O [agendador do Supabase](../supabase/migrations/20261228161641_sorocaba_xlsx_worker.sql) chama a [rota de produção](../app/api/clinicorp/sorocaba/route.ts). A [função do Supabase](../supabase/functions/sorocaba-xlsx-worker/index.ts) verifica a identidade OIDC da Vercel antes de autorizar a execução. A reserva fornece um ticket de uso único para concluir a tentativa.

A [retomada automática](../supabase/migrations/20261229132340_sorocaba_xlsx_auto_recovery.sql) reutiliza o agendamento e o bloqueio da linha única. Se a tentativa ficar na fila sem obter a reserva, o banco calcula o intervalo antes do próximo envio. O navegador só abre após a autorização. Se o serviço falhar ao receber o resultado, o [robô](../lib/sorocaba-worker.mjs) pode reenviar a mesma conclusão com o mesmo ticket uma vez. O banco consome o ticket na primeira conclusão aceita.

O [serviço de Sorocaba](../lib/sorocaba-worker.mjs) abre um navegador temporário, usa o [coletor](../lib/clinicorp-payables-browser.mjs) para obter três XLSX e compara os totais exibidos com os do [leitor](../lib/clinicorp-payables-xlsx.ts). A [posição privada](03-dados-integracoes.md#planilhas-de-sorocaba-no-servidor) fica separada da importação manual e do fechamento.

No beta, a [tela de Sorocaba](../components/sorocaba-position.tsx) chama [POST /api/hub/sorocaba](../app/api/hub/sorocaba/route.ts). A rota exige a mesma origem e o modo beta. A [ponte do Hub](../supabase/functions/lyvra-hub-native/index.ts) confirma o suporte e consulta `get_sorocaba_payables_beta`. O [banco](../supabase/migrations/20261228180939_sorocaba_beta_hub_support.sql) valida a sessão, exige Sorocaba ativa e fixa unidade e mês. O escopo de teste do suporte é independente da unidade habitual. A rota [valida a resposta](../lib/sorocaba-position.ts) antes de exibir a captura. A consulta não aciona o coletor.

## Consulta fiscal no beta

O [painel de NFS-e](../components/nfse-sorocaba.tsx) usa a [rota do Hub](../app/api/hub/nfse/route.ts). A [rota agendada](../app/api/nfse/sorocaba/route.ts) permite que o [processador](../lib/nfse-worker.ts) consulte a próxima página mesmo com o painel fechado. A conexão mútua com o ADN acontece no servidor Node. A [ponte de serviço](../supabase/functions/nfse-sorocaba/index.ts) autentica a implantação com OIDC. [Credenciais e dados do piloto](nfse-sorocaba.md#operação-do-serviço) ficam separados da fila de emissão e envio.
