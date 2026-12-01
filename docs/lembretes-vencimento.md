# Lembretes no dia do vencimento

## Regra operacional

O lembrete é preparado para o próprio dia do vencimento do boleto, no fuso `America/Sao_Paulo`. A lista de **Lembretes de boleto** combina a data da tarefa com a data de vencimento da parcela. Selecionar outro dia apresenta a simulação dos vencimentos daquele dia.

`units.payment_reminder_days_before = 0` representa essa regra. A geração de tarefas e `get_boleto_reminder_preflight` usam o mesmo dia. A [migração da regra](../supabase/migrations/20261130190246_reminders_on_due_date.sql) foi aplicada nas duas unidades. O reagendamento preserva a identidade das tarefas e o histórico encerrado, sem criar mensagens.

Uma baixa confirmada cancela o lembrete pendente e as próximas tarefas da parcela. Cancelados, quitados e exclusões manuais continuam fora do fluxo elegível. O início da régua de cobrança permanece em D+3 dias úteis.

## Conteúdo da mensagem

A prévia avisa que o boleto vence hoje, com o primeiro nome, a unidade e a data. O lembrete automático não inclui valor, número da parcela, arquivo do boleto ou link de pagamento.

O boleto e seus dados ficam para o atendimento somente quando o paciente solicitar. Isso não cria resposta automática a mensagens nesta etapa. Os valores exibidos na tabela servem apenas à conferência interna da equipe.

## Conferência do modelo na Meta

Em **Integrações → WhatsApp Business**, use **Conferir modelo do lembrete** no cartão da unidade. A consulta usa a conta Meta vinculada àquela unidade e mostra se o modelo está aprovado, em análise, reprovado, inativo, com conteúdo diferente ou indisponível. A interface requer acesso à área de Integrações. O servidor valida a sessão, o perfil e, para gestoras, o vínculo com a unidade.

O modelo previsto nesta etapa é `lembrete_boleto_vencimento`, em `pt_BR`, categoria `UTILITY`. Seu [texto](../supabase/functions/whatsapp-reminder-template-check/template.ts) segue a prévia da aba. As variáveis de posição são primeiro nome, nome da unidade e data de vencimento. Na Meta, use somente o corpo, com exemplos fictícios para as três variáveis. A conferência considera aprovado o modelo com o texto e as variáveis esperadas. Um modelo de véspera ou com componentes extras exige revisão.

A [função de consulta](../supabase/functions/whatsapp-reminder-template-check/index.ts) usa `GET /{WABA_ID}/message_templates` e a credencial criptografada do vínculo atual. Ao receber falha de acesso ou uma resposta inconclusiva, ela sinaliza indisponibilidade. A operação é sob demanda, sem gravar o resultado, alterar modelos, vincular o modelo para disparo ou criar mensagens.

## Limite desta etapa

A aba permanece em simulação com `sendingLocked = true`; o botão de envio fica desabilitado. Marcar ou desmarcar não cria mensagens nem novas exclusões. A integração existente de baixas do Clinicorp continua independente do WhatsApp.

As chaves legadas `boleto_d1` e `template_boleto_d1` foram preservadas. O resultado da conferência na Meta é independente do status salvo do vínculo. Vincular um modelo para envio, implementar o disparo no servidor, evitar duplicidade e acompanhar entrega ou falha continuam pendentes. Não é necessária confirmação de leitura para considerar uma mensagem entregue.

## Verificação e publicação

Os cenários de validação estão em [Operação, validação e testes](07-operacao-testes.md#validação-da-regra-de-lembrete-no-vencimento). Foram aprovados 21 cenários SQL em PostgreSQL 17.5 isolado, a reaplicação idempotente da migração, os 49 testes da aplicação, TypeScript e os builds Next.js/Vinext. A conferência do banco após a aplicação encontrou as duas unidades em D0, nenhuma tarefa pendente fora do vencimento e nenhum registro de mensagem criado.

O histórico das alterações está em [CHANGELOG.md](CHANGELOG.md); o estado da publicação do frontend acompanha o commit no GitHub/Vercel. A mudança de data não equivale à homologação do envio real.

## Reversão

Manter o envio bloqueado. Se for necessário reverter a regra de data, preparar uma migração inversa a partir das versões anteriores de `sync_installment_payment_reminder` e `get_boleto_reminder_preflight`, restaurar a configuração das duas unidades e reagendar somente tarefas ainda pendentes. Preservar tarefas concluídas, aprovações e histórico. Não alterar pagamentos, parcelas ou cobrança para forçar o reagendamento. Uma reversão apenas da interface não reverte a data já aplicada no banco.
