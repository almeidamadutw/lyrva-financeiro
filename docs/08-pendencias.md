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
| Migração final do suporte do LYVRA para o Hub | API e controles implementados | Homologar conexão na Meta, sincronização no Clinicorp e entrada de contas comuns pelo Hub. Ativar os controles de migração depois das verificações. |
| Ordem de nomes no uso diário | A ordem alfabética está implementada nas listas de pacientes, acessos e profissionais de Diárias. Na cobrança, vale entre casos com as mesmas prioridades. | Conferir a navegação com os perfis autorizados. |
| Novos tipos na fila de aprovações | Diárias disponíveis | Integrar outros fluxos conforme suas regras de aprovação entrarem em operação |
| Regra de lembretes no dia do vencimento | Simulação usa o responsável pelo pagamento do título exato. Regra validada nas duas unidades | Acompanhar baixas e contatos antes da ativação dos avisos. Ver [especificação](lembretes-vencimento.md) |
| Integração WhatsApp Meta para disparos | Modelos aprovados e testes internos entregues. Fluxo técnico do piloto com reconferência do Clinicorp e histórico de tentativa em revisão | Publicar em homologação, conferir a autorização dos responsáveis e validar um lote controlado. Depois, definir horário e ativar a rotina diária |
| Conciliação histórica Clinicorp | Processo documentado | Continuar monitorando cobertura e divergências |
| Emissão fiscal no LYVRA | Acompanhamento da confirmação do Clinicorp | Emissão conduzida no processo fiscal |
| Rastreio de todas as rotinas e telas em produção | Não homologado nesta revisão | Executar smoke tests por papel/unidade |

Uma pendência só vira concluída com código publicado, verificação e registro no changelog.

## Controle de Entrada de Vendas
O [fluxo implementado](entrada-de-vendas.md) usa confirmação manual de baixas. A conferência de registros históricos das planilhas depende dos comprovantes da clínica.

- Validar no ambiente publicado um convite e uma recuperação com contas de teste autorizadas. As duas ações exigem correspondência entre o chamado, o usuário e a unidade.
