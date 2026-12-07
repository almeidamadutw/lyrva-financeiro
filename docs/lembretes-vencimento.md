# Lembretes no dia do vencimento

## Regra operacional

O lembrete é preparado para o próprio dia do vencimento do boleto, no fuso `America/Sao_Paulo`. A lista de **Lembretes de boleto** combina a data da tarefa com a data de vencimento da parcela. Selecionar outro dia apresenta a simulação dos vencimentos daquele dia.

`units.payment_reminder_days_before = 0` representa essa regra. A geração de tarefas e `get_boleto_reminder_preflight` usam o mesmo dia. A [migração da regra](../supabase/migrations/20261130190246_reminders_on_due_date.sql) foi aplicada nas duas unidades. O reagendamento preserva a identidade das tarefas e o histórico encerrado, sem criar mensagens.

Uma baixa confirmada cancela o lembrete pendente e as próximas tarefas da parcela. Cancelados, quitados e exclusões manuais continuam fora do fluxo elegível. O início da régua de cobrança permanece em D+3 dias úteis.

O destinatário é o **responsável pelo pagamento do boleto** informado pelo Clinicorp naquele título e naquela unidade. O LYVRA usa `PayerName` e `PayerPhone` do título, inclusive quando o responsável é outra pessoa. Na simulação, a coluna **Responsável pelo pagamento** mostra o primeiro nome e os quatro dígitos finais do telefone. Um contato ausente ou inválido deixa o título fora da seleção. O telefone do cadastro do paciente é preservado.

## Conteúdo da mensagem

A prévia reproduz o texto aprovado de que o boleto vence hoje, com o primeiro nome do responsável pelo pagamento. O modelo inclui uma imagem no cabeçalho. O lembrete não inclui valor, número da parcela, arquivo do boleto ou link de pagamento.

O boleto e seus dados ficam para o atendimento somente quando o responsável solicitar. Isso não cria resposta automática a mensagens nesta etapa. Os valores exibidos na tabela servem apenas à conferência interna da equipe.

## Conferência do modelo na Meta

Em **Central de Suporte → Integrações → LYVRA** no CEO Club Hub, use **Conferir modelo do lembrete** no cartão de WhatsApp Business da unidade. A consulta usa a conta Meta vinculada à unidade e mostra a situação do modelo. A Central verifica o acesso do perfil e da unidade.

| Unidade | Modelo aprovado na Meta |
| --- | --- |
| Salto de Pirapora | `lembrete_boleto` |
| Sorocaba | `lembrete_boleto_vespera` |

Os dois modelos existentes são `pt_BR` e a Meta os classificou como `MARKETING`. Os dois têm o mesmo [texto](../supabase/functions/whatsapp-reminder-template-check/template.ts) com “seu boleto vence hoje”, uma variável para o primeiro nome e cabeçalho de imagem. O nome histórico de Sorocaba não interfere na data da tarefa.

A [função de consulta](../supabase/functions/whatsapp-reminder-template-check/index.ts) usa `GET /{WABA_ID}/message_templates` e a credencial criptografada do vínculo atual. Ao receber falha de acesso ou uma resposta inconclusiva, ela sinaliza indisponibilidade. A operação é sob demanda, sem gravar o resultado, alterar modelos, vincular o modelo para disparo ou criar mensagens.

## Limite desta etapa

A aba permanece em simulação com o botão de envio desabilitado. Marcar ou desmarcar altera somente a seleção desta tela. A integração de baixas do Clinicorp continua independente do WhatsApp.

As chaves legadas `boleto_d1` e `template_boleto_d1` foram preservadas. Os modelos aprovados estão associados às respectivas unidades no LYVRA. A fila de pacientes permanece em simulação.

## Fluxo técnico do piloto

A função `whatsapp-payment-reminders` consulta uma unidade por vez, com sessão ativa e acesso à unidade. A simulação reconfere no Clinicorp o identificador da parcela, o paciente, o vencimento, o valor, a situação em aberto e o contato do responsável. A consulta é agrupada pela data de lançamento no Clinicorp e segue a mesma pausa por unidade que a sincronização financeira. Se a pausa impedir uma consulta, selecione os títulos desse grupo em uma nova execução após a liberação. Resposta ambígua ou divergente deixa o boleto fora da tentativa.

O piloto usa uma seleção explícita de até cinco boletos e exige que o operador confirme que os responsáveis autorizaram o contato pelo WhatsApp. A tentativa é registrada por unidade, parcela e vencimento antes de chamar a Meta. O histórico separa o aceite da entrega. Se a resposta for incerta, o estado fica aguardando confirmação pelo webhook assinado e a tentativa continua reservada para evitar duplicidade.

Para validar a função em ambiente de homologação, aplique as migrações de fila e consulta, publique a função e atualize o webhook depois das migrações. Use `mode: "simulate"` com `unit_code: "sorocaba"` ou `"salto_de_pirapora"`. A simulação retorna o resultado da conferência e o histórico do dia. O piloto fica bloqueado por padrão. A habilitação por unidade, a validação com destinatários autorizados e o agendamento diário ficam para a homologação.

## Teste interno com imagem

No **CEO Club Hub → Central de Suporte → Integrações → LYVRA**, abra **Teste interno** no cartão de WhatsApp Business da unidade e confira o final do telefone da outra unidade. O botão **Enviar teste interno** usa o número comercial vinculado à outra unidade, o modelo aprovado da unidade de origem e a arte da Casal Odonto para o dia do vencimento. O primeiro nome usado no teste é fictício.

O LYVRA faz o upload privado da imagem à Meta antes de solicitar o envio. Cada clique gera um identificador único. Repetir uma tentativa com a mesma identificação consulta o resultado anterior. Quando a resposta da Meta é inconclusiva, o processamento aguarda um retorno e evita repetição automática.

O envio **Aceito pela Meta** pode ainda estar aguardando processamento. **Entregue** ou **Lido** confirma entrega pelo retorno assinado da Meta. Use **Atualizar status** no cartão para consultar a última tentativa. Os eventos do ensaio interno ficam em tabela própria, com o perfil que solicitou o teste quando iniciado pela interface.

## Verificação e publicação

Os cenários de validação estão em [Operação, validação e testes](07-operacao-testes.md#validação-da-regra-de-lembrete-no-vencimento). Foram aprovados 21 cenários SQL em PostgreSQL 17.5 isolado, a reaplicação idempotente da migração, os 49 testes da aplicação, TypeScript e os builds Next.js/Vinext. A conferência do banco após a aplicação encontrou as duas unidades em D0, nenhuma tarefa pendente fora do vencimento e nenhum registro de mensagem criado.

O histórico das alterações está em [CHANGELOG.md](CHANGELOG.md); o estado da publicação do frontend acompanha o commit no GitHub/Vercel. A mudança de data não equivale à homologação do envio real.

## Reversão

Manter o envio bloqueado. Se for necessário reverter a regra de data, preparar uma migração inversa a partir das versões anteriores de `sync_installment_payment_reminder` e `get_boleto_reminder_preflight`, restaurar a configuração das duas unidades e reagendar somente tarefas ainda pendentes. Preservar tarefas concluídas, aprovações e histórico. Não alterar pagamentos, parcelas ou cobrança para forçar o reagendamento. Uma reversão apenas da interface não reverte a data já aplicada no banco.
