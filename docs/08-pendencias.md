# Backlog e pendências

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
| Entrada operacional do LYVRA pelo Hub | Painel incorporado e provisionamento do primeiro acesso validados localmente | Publicar a migração e o frontend, testar uma conta aprovada no painel do Hub e acompanhar os vínculos operacionais pendentes. |
| Ordem de nomes no uso diário | A ordem alfabética está implementada nas listas de pacientes, acessos e profissionais de Diárias. Na cobrança, vale entre casos com as mesmas prioridades. | Conferir a navegação com os perfis autorizados. |
| Novos tipos na fila de aprovações | Diárias disponíveis | Integrar outros fluxos conforme suas regras de aprovação entrarem em operação |
| Regra de lembretes no dia do vencimento | Prioriza o contato confirmado na ficha. A rotina diária pode usar outro telefone do mesmo pagador após falha confirmada. Títulos com outro pagador aguardam conferência | Acompanhar a cobertura da revisão semanal, a entrega de novas tentativas e a fila **Conferir pagador**. Ver [especificação](lembretes-vencimento.md#telefone-do-boleto) |
| Integração WhatsApp Meta para disparos | Prioridade de consulta às 09h aplicada nas duas unidades, com retorno programado para 11/12 após a validação sem disparo. Bloqueio de “não mandar script” e rechecagem antes de enviar | Acompanhar a primeira execução com prioridade nas duas unidades e conferir a entrega registrada |
| [Distratos de pacientes](04-funcionalidades.md#distratos-de-pacientes) | Cadastro manual, parcelas, assinatura e histórico implementados | Conferir o primeiro uso pelo financeiro em cada unidade. A assinatura é confirmada manualmente. |
| [Renegociações](renegociacoes.md) | Acompanhamento por título e conferência implementados | Validar documentos de acordos antigos e vincular boletos ainda não emitidos. Indícios sem documentação permanecem fora dos indicadores. |
| [Retomadas de pagamento](04-funcionalidades.md#relatório-de-retomadas) | Consulta e PDFs implementados | Conferir com o financeiro os históricos em que a renegociação aparece só no texto ou o vínculo do pagamento é inconclusivo. |
| Conciliação histórica Clinicorp | Processo documentado | Continuar monitorando cobertura e divergências |
| Emissão fiscal no LYVRA | Acompanhamento da confirmação do Clinicorp | Emissão conduzida no processo fiscal |
| Rastreio de todas as rotinas e telas em produção | Não homologado nesta revisão | Executar smoke tests por papel/unidade |

Uma pendência só vira concluída com código publicado, verificação e registro no changelog.

## Controle de Entrada de Vendas
A [consulta de correspondências](entrada-de-vendas.md#conciliação-com-o-clinicorp) foi ativada e respondeu à primeira consulta do AVERA. Conferir o primeiro ciclo com um pagamento coincidente em cada unidade. Registros ambíguos ou históricos de planilha exigem conferência com os comprovantes.

- Validar no ambiente publicado um convite e uma recuperação com contas de teste autorizadas. As duas ações exigem correspondência entre o chamado, o usuário e a unidade.
