# Backlog e pendências

## Conferências de janeiro de 2027

- Acompanhar o avanço das leituras históricas de checkouts após a atualização dos dois meses recentes.
- Revisar no Clinicorp os [valores zerados](contas-a-pagar.md#contas-em-aberto-com-valor-zerado) sinalizados na primeira posição válida do mês.
- Conferir no beta a primeira captura do mês e verificar no Clinicorp as pendências de fornecedor da competência anterior. Salto exige identificação inequívoca da unidade, configuração da conta restrita e primeira coleta acompanhada antes de ativar a recorrência.
- Conferir a regularização da cobrança do WhatsApp Business de cada unidade na Meta, o aviso por data e a próxima entrega autorizada. Manter a revisão de pagador e as reservas anteriores.

## Diárias / Pagamentos de Profissionais

A aba cobre folha mensal por unidade e profissional, assinatura de presença no tablet, regras versionadas, cálculo de entregas e procedimentos por item, conferência financeira, bloqueio de duplicidade, registro do pagamento por dia e histórico.

| Item | Estado |
| --- | --- |
| Desempenho da régua e da conciliação | Manutenção automática ajustada para tarefas e casos de cobrança | Medir a fila por unidade após o autovacuum e investigar a conciliação e o filtro de vencimento com planos de execução. |
| Relatórios PDF da folha e do resumo por profissional | Implementados. Uso descrito em [Telas e funcionalidades](04-funcionalidades.md#baixar-relatórios-financeiros) |
| Assinatura de presença no tablet | Implementada no código. A conferência no tablet da clínica faz parte da [homologação](07-operacao-testes.md#assinatura-de-presença-no-tablet). |
| Cadastro da tabela aprovada por unidade e vigência | A configurar no ambiente da clínica |
| Agenda ou cadastro de profissionais do Clinicorp como referência | Evolução futura |
| Anexar folha digitalizada ou comprovante | Evolução futura. A interface guarda referência textual do comprovante |
| Fechamento em lote e estorno de lançamento pago | Evolução futura. O fechamento atual é a conferência dos totais da competência com baixas individuais |

## Outras pendências

| Item | Estado | Próxima ação |
| --- | --- | --- |
| [Perfil Financeiro](06-regras-permissoes.md#perfil-financeiro) | A unificação de Lembretes, Cobranças e Notas fiscais aguarda homologação | [Conferir o acesso pelo Hub](07-operacao-testes.md#validar-o-perfil-financeiro) em contas novas e antigas, o isolamento por unidade e a preservação das aprovações e da autoria, sem disparos reais. |
| Entrada operacional do LYVRA pelo Hub | [Favoritos encaminhados ao aplicativo no Hub](07-operacao-testes.md#abertura-do-painel-pelo-ceo-club-hub) | Validar o acesso autenticado aos favoritos e acompanhar vínculos operacionais pendentes. O controle de sessões no banco é independente. |
| [Rodapé do menu](04-funcionalidades.md#acessos-e-suporte) | Atalhos duplicados removidos do painel incorporado e conferidos com sessões simuladas | [Conferir no Hub](07-operacao-testes.md#conferir-o-rodapé-do-menu) o acesso à Central de Suporte, o retorno à área de trabalho e a saída. |
| Ordem de nomes no uso diário | A ordem alfabética está implementada nas listas de pacientes, acessos e profissionais de Diárias. Na cobrança, vale entre casos com as mesmas prioridades. | Conferir a navegação com os perfis autorizados. |
| Novos tipos na fila de aprovações | Diárias disponíveis | Integrar outros fluxos conforme suas regras de aprovação entrarem em operação |
| Regra de lembretes no dia do vencimento | Prioriza o contato confirmado na ficha. A rotina diária pode usar outro telefone do mesmo pagador após falha confirmada. O Financeiro aprova cada boleto com outro pagador individualmente. A fonte precisa de confirmação nas últimas 12 horas | Acompanhar a cobertura da revisão semanal, a entrega de novas tentativas e a fila **Conferir pagador**. Ver [especificação](lembretes-vencimento.md#telefone-do-boleto) |
| Integração WhatsApp Meta para disparos | Prioridade de consulta às 09h aplicada nas duas unidades, com retorno programado para 11/12 após a validação sem disparo. Bloqueio de “não mandar script” e rechecagem antes de enviar | Acompanhar a primeira execução com prioridade nas duas unidades e conferir a entrega registrada |
| [Distratos de pacientes](04-funcionalidades.md#distratos-de-pacientes) | Cadastro manual, parcelas, assinatura e histórico implementados | Conferir o primeiro uso pelo financeiro em cada unidade. A assinatura é confirmada manualmente. |
| [Metas e rotinas](04-funcionalidades.md#metas-e-rotinas) | Calendário, auditoria e indicadores da carteira atual disponíveis | Homologar o calendário com as unidades. Feriados móveis e locais, análise automática de encargos evitáveis e séries históricas das metas permanecem pendentes. |
| [Ações até hoje e filtros](04-funcionalidades.md#ações-até-hoje) | Sugestões de prazo, filtros de cobrança e seleção de canal disponíveis nas carteiras | [Homologar com o Financeiro](07-operacao-testes.md#validar-as-ações-de-cobrança) a fila por unidade, as datas combinadas, os saldos incompletos, o canal do atendimento nas duas fichas e o PDF filtrado. Conferir o tratamento dos registros antigos com canal padrão. |
| [Carteiras e AR](renegociacoes.md#carta-de-ar-e-protesto) | Separação por quantidade de vencidos e registro manual por canal implementados | [Homologar com o Financeiro](07-operacao-testes.md#carteiras-de-cobrança-e-renegociação) os totais por unidade, a mudança após baixa e o bloqueio da carta física após visualização. |
| [Renegociações](renegociacoes.md) | Acompanhamento por título e conferência implementados | Validar documentos de acordos antigos e vincular boletos ainda não emitidos. Indícios sem documentação permanecem fora dos indicadores. |
| [Retomadas de pagamento](04-funcionalidades.md#relatório-de-retomadas) | Consulta e PDFs implementados | Conferir com o financeiro os históricos em que a renegociação aparece só no texto ou o vínculo do pagamento é inconclusivo. |
| Conciliação histórica Clinicorp | Processo documentado | Continuar monitorando cobertura e divergências |
| Emissão fiscal no LYVRA | Acompanhamento da confirmação do Clinicorp | Emissão conduzida no processo fiscal |
| Rastreio de todas as rotinas e telas em produção | Não homologado nesta revisão | Executar smoke tests por papel/unidade |

Uma pendência só vira concluída com código publicado, verificação e registro no changelog.

## Controle de Entrada de Vendas
A [consulta de correspondências](entrada-de-vendas.md#conciliação-com-o-clinicorp) foi ativada e respondeu à primeira consulta do AVERA. Conferir o primeiro ciclo com um pagamento coincidente em cada unidade. Registros ambíguos ou históricos de planilha exigem conferência com os comprovantes.

- Validar no ambiente publicado um convite e uma recuperação com contas de teste autorizadas. As duas ações exigem correspondência entre o chamado, o usuário e a unidade.

## Pacientes e tarefas

- Validar a paginação, os alertas da visão geral e a duração da primeira leitura em uma sessão real do Financeiro nas duas unidades. Os testes locais usam dados sintéticos.
- O cadastro manual depende de `import_patients`, restrita ao serviço na [migração da fonte operacional](../supabase/migrations/20260921180344_make_clinicorp_the_only_operational_source.sql). Para novos cadastros, use o Clinicorp e aguarde a sincronização. A nova consulta não altera permissões de gravação.

## Acompanhamento dos lembretes

Verificar o primeiro ciclo de consulta das 6h ou 18h e, quando houver uma decisão real da equipe, acompanhar o histórico do boleto aprovado. [O teste de aprovação](07-operacao-testes.md#validar-a-aprovação-por-boleto) usa dados fictícios.

## Checkouts

- A primeira exportação de **Pagamentos parciais** permitiu comparar a [classificação automática](03-dados-integracoes.md#classificação-automática) com a lista de Salto. Conferir uma amostra independente de Sorocaba quando disponível. A cobertura integral do relatório permanece sem confirmação, sobretudo em lançamentos antigos com várias parcelas.
- Acompanhar a carga histórica pelo menor mês em cada unidade. Verificar o primeiro retorno de uma marcação real de contrato na ficha do NEZVA, sem cadastrar documentos fictícios em produção.

## Métricas e beta

- Acompanhar o primeiro pedido manual aceito em **Atualizar pagamento no LYVRA** após a [migração de áreas](03-dados-integracoes.md#ações-da-equipe). Pedidos anteriores sem histórico de autoria, emissões automáticas e tarefas antigas sem registro de conclusão individual não podem ser atribuídos pelo responsável da fila.

- Homologar a navegação com uma sessão real de suporte no Hub e conferir a primeira conclusão manual de tarefa. A ausência de autoria anterior limita os totais históricos.
- A [consulta real de Sorocaba](05-fluxos.md#testar-a-automação-de-sorocaba) é separada da simulação. Validações de produção, leitura posterior de anexos e parte das alterações de acordos continuam fora da simulação.

## Fechamento mensal

- A [conferência geral](04-funcionalidades.md#fechamento-mensal) está implementada. Homologar com sessão da equipe, comparando os recebimentos de cada unidade com o extrato da mesma competência antes de confirmar o primeiro fechamento real.
- As abas de [despesas, caixa e resultado](04-funcionalidades.md#despesas-gerais) usam os relatórios do Clinicorp. Homologar os totais diários e as categorias com a equipe. Revisar as divergências de entradas e os lançamentos profissionais externos indicados na tela. Conferir se o histórico importado cobre os meses esperados desde janeiro de 2026.
- Para validar o resultado gerencial, conferir os custos ainda ausentes e os pagamentos sem competência. Uma despesa paga depois pode mudar a posição atual de uma competência já fechada. Comparar com a versão salva antes de decidir sobre reabertura.
- A carteira mostra a posição na data da consulta. O banco preserva as versões que a gestão fechar. Não há reconstrução retroativa dos saldos do último dia de cada mês. A baixa em lote de diárias permanece separada.

## DRE mensal

- Verificar em Sorocaba e Salto de Pirapora se a equipe marca como executados todos os procedimentos realizados. Conferir datas, descontos, cancelamentos e orçamentos aprovados em meses anteriores. A [receita automática](03-dados-integracoes.md#receita-automática-do-clinicorp) pode ficar abaixo do total dos serviços prestados quando faltam registros de execução.
- Homologar a [DRE gerencial](04-funcionalidades.md#dre-mensal) com a gestão de cada unidade. Conferir a receita reconhecida, os ajustes, o agrupamento das categorias do Clinicorp e os pagamentos sem competência.
- Validar o [comparativo](05-fluxos.md#comparar-as-unidades-na-dre) e o PDF com sessões reais de uma e duas unidades. Conferir eventuais diferenças entre a posição atual e o histórico antes de reabrir uma competência.

## Painel anual

- Homologar o [resultado anual](painel-anual.md) com a gestão em cada unidade. Conferir os acumulados com a posição atual da DRE, inclusive nos meses com ajustes posteriores ao fechamento.
- Confirmar as leituras válidas da [carteira em atraso](inadimplencia-anual.md) na virada de dezembro de 2026 para janeiro de 2027. Sem a leitura de dezembro, a abertura de janeiro fica pendente. Conferir títulos em análise e eventuais entradas e saídas entre leituras antes de avaliar a cobertura da recuperação.

## Contas a pagar e compras

- Homologar as [previsões e despesas pagas](contas-a-pagar.md) com os relatórios do Clinicorp de Sorocaba e Salto de Pirapora. Verificar a cobertura de custos fixos e variáveis e a conciliação com o fechamento.
- Fora do beta, a posição detalhada de contas em aberto ainda depende de arquivo por unidade. Conferir as colunas do relatório da equipe, os saldos parciais, os juros e as multas. Uma posição sem títulos válidos preserva a anterior.
- A [coleta agendada de Sorocaba](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) já conseguiu ler os três relatórios com o LYVRA fechado. A conferência dos lançamentos da primeira amostra confirmou o campo Fornecedor vazio na origem. O [alerta de cadastro incompleto](contas-a-pagar.md#cadastro-incompleto) considera a posição atual. A retomada da coleta após falha de comunicação refletiu os pagamentos conferidos no Clinicorp. A [retomada automática](contas-a-pagar.md#retomada-automática) foi testada em ambiente isolado. Acompanhar os ciclos regulares, a próxima indisponibilidade natural do serviço e a virada do mês no [beta](07-operacao-testes.md#validar-a-automação-de-sorocaba).
- Confirmar na origem como identificar cada parcela e seu saldo residual antes de atualizar a lista da equipe. A exportação não traz esses campos explicitamente. A [estrutura de Salto no beta](contas-a-pagar.md#automação-de-salto-no-beta) está pronta para simulação. Faltam confirmar a conta restrita e o título da unidade, configurar o acesso e comparar as três exportações reais. Acompanhar a primeira captura e o ciclo posterior com o LYVRA fechado antes de considerar a coleta homologada.
- Validar com a equipe o [vínculo de compras do STERYA](03-dados-integracoes.md#compras-do-sterya) em cada unidade e a conferência da referência no Clinicorp. A presença de um pedido no LYVRA, por si só, não comprova o lançamento da despesa ou o pagamento.

## NFS-e de Sorocaba

A primeira consulta com o certificado da clínica e a execução posterior com a tela fechada dependem da conexão autorizada no beta. [Compare um período conhecido](nfse-sorocaba.md#implantação-e-conferência) com a fonte fiscal, sobretudo substituições, cancelamentos, notas antigas e pagamentos de terceiros. A cobertura do histórico municipal e os vínculos com boletos precisam dessa validação. Salto e a alteração da fila do Financeiro ficam fora do piloto.

## Validação dos relatórios na virada de mês

Conferir no [diagnóstico do coletor](07-operacao-testes.md#como-localizar-um-xlsx-recusado) a etapa de eventuais recusas. Não considerar o último arquivo atualizado até a conciliação de uma nova posição.
