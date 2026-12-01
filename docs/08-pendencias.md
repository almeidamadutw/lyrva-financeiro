# Backlog e pendências

## Diárias / Pagamentos de Profissionais

A aba cobre folha mensal por unidade e profissional, regras versionadas, cálculo de entregas e procedimentos por item, conferência manual das assinaturas, bloqueio de duplicidade, registro do pagamento por dia e histórico.

| Item | Estado |
| --- | --- |
| Desempenho da régua e da conciliação | Manutenção automática ajustada para tarefas e casos de cobrança | Medir a fila por unidade após o autovacuum e investigar a conciliação e o filtro de vencimento com planos de execução. |
| Relatórios PDF da folha e do resumo por profissional | Implementados. Uso descrito em [Telas e funcionalidades](04-funcionalidades.md#baixar-relatórios-financeiros) |
| Cadastro da tabela aprovada por unidade e vigência | A configurar no ambiente da clínica |
| Agenda ou cadastro de profissionais do Clinicorp como referência | Evolução futura |
| Anexar folha digitalizada ou comprovante | Evolução futura. A interface guarda referência textual do comprovante |
| Fechamento em lote e estorno de lançamento pago | Evolução futura. O fechamento atual é a conferência dos totais da competência com baixas individuais |

## Outras pendências
| Item | Estado | Próxima ação |
| --- | --- | --- |
| Novos tipos na fila de aprovações | Diárias disponíveis | Integrar outros fluxos conforme suas regras de aprovação entrarem em operação |
| Regra de lembretes no dia do vencimento | Implementada e validada; migração aplicada nas duas unidades | Acompanhar a publicação do frontend pelo commit no GitHub/Vercel. O envio WhatsApp continua na etapa seguinte. Ver [especificação](lembretes-vencimento.md) |
| Integração WhatsApp Meta para disparos | Envio em simulação. A conferência do modelo por unidade consulta a Meta em **Integrações** | Ter o modelo D0 aprovado nas duas contas, vinculá-lo ao envio, implementar o disparo no servidor e validar duplicidade, baixas e retornos antes da ativação |
| Conciliação histórica Clinicorp | Processo documentado | Continuar monitorando cobertura e divergências |
| Emissão fiscal automatizada | Não considerada ativa | Desenhar integração segura e homologação |
| Rastreio de todas as rotinas e telas em produção | Não homologado nesta revisão | Executar smoke tests por papel/unidade |

Uma pendência só vira concluída com código publicado, verificação e registro no changelog.

## Controle de Entrada de Vendas
O [fluxo implementado](entrada-de-vendas.md) usa confirmação manual de baixas. A conferência de registros históricos das planilhas depende dos comprovantes da clínica.
