# Lembretes no dia do vencimento

## Regra operacional

O lembrete é preparado para o próprio dia do vencimento do boleto, no fuso `America/Sao_Paulo`. A lista de **Lembretes de boleto** combina a data da tarefa com a data de vencimento da parcela. Selecionar outro dia apresenta a simulação dos vencimentos daquele dia.

`units.payment_reminder_days_before = 0` representa essa regra. A geração de tarefas e `get_boleto_reminder_preflight` usam o mesmo dia. A [migração da regra](../supabase/migrations/20261130190246_reminders_on_due_date.sql) foi aplicada nas duas unidades. O reagendamento preserva a identidade das tarefas e o histórico encerrado, sem criar mensagens.

Uma baixa confirmada cancela o lembrete pendente e as próximas tarefas da parcela. Cancelados, quitados e exclusões manuais continuam fora do fluxo elegível. O início da régua de cobrança permanece em D+3 dias úteis.

O recado **não mandar script** no nome do paciente ou do responsável no Clinicorp bloqueia o lembrete. O LYVRA reconhece a frase com ou sem parênteses e ignora diferenças de maiúsculas, acentos e espaços. A regra vale na conferência, na seleção da rotina e na nova consulta ao Clinicorp antes do envio.

O LYVRA prioriza o celular da **ficha do paciente no Clinicorp**, pelo vínculo exato de identificação e unidade. A coluna **Contato para lembrete** mostra o primeiro nome e o final do telefone. Boletos com outro pagador ou identidade inconclusiva aparecem em **Conferir pagador** e ficam bloqueados até a conferência.

### Aprovar o lembrete de um boleto

1. Em **Lembretes de boleto**, escolha a data e abra **Conferir pagador**. A aprovação está disponível para a equipe do Financeiro com acesso à unidade do título. A janela vai de hoje até 31 dias à frente, respeitando o encerramento do envio na data de vencimento.
2. Compare paciente, pagador, unidade, vencimento e valor com o lançamento do Clinicorp. Confira o final do celular da ficha do paciente. Se os dados estiverem incompletos ou o consentimento for incerto, mantenha o bloqueio.
3. Selecione **Aprovar envio automático** no boleto, confirme a autorização para o WhatsApp indicado e use **Confirmar aprovação**. O LYVRA salva a decisão individual e atualiza a situação na lista geral. A aprovação não vale para outras parcelas.
4. O envio fica a cargo da rotina do vencimento. Se a janela de hoje já estiver aberta, a fila pode processar o título no próximo ciclo. A consulta ao Clinicorp continua obrigatória. Quando o pagador é diferente do paciente, o lembrete aprovado usa exclusivamente o celular da ficha do paciente.

Cada aprovação registra o usuário, o horário, a unidade, o título, o vencimento, os quatro dígitos finais do celular e uma identificação da versão conferida. A rotina bloqueia a aprovação se o título, os dados do pagador ou o contato da ficha divergirem dessa versão. O telefone do terceiro permanece fora do envio. Continuam valendo o bloqueio por “não mandar script”, a exclusão manual e a reserva contra duplicidade.

### Conferência de pagamento a cada 12 horas

Às 6h e às 18h em São Paulo, a fila financeira prioriza a consulta dos lançamentos de boletos com tarefas de lembrete de hoje e dos dois próximos dias, inclusive lançamentos antigos. O processamento respeita o intervalo de consultas e as pausas do Clinicorp. O ciclo agenda consultas de pagamento, sem criar mensagens.

Com mais de 12 horas desde a última verificação da fonte, o lembrete fica bloqueado. O Financeiro pode usar **Atualizar pagamento no LYVRA** para priorizar uma nova consulta ao Clinicorp, com intervalo mínimo de dez minutos por unidade e data de lançamento para solicitações manuais. A lista se atualiza a cada minuto. Se o boleto já tiver autorização, a rotina de envio poderá prosseguir após a conferência.

A rotina diária consulta o título ao vivo antes de cada tentativa. Se decorrer um minuto entre o início da consulta e o envio, ela bloqueia a tentativa. Um pagamento confirmado, o cancelamento, divergências no título ou uma resposta inconclusiva também impedem o envio.

### Telefone do boleto

Na rotina diária, o telefone do boleto pode ser usado em uma única nova tentativa após o WhatsApp devolver a falha de entrega `131026` para o celular da ficha. O telefone do boleto precisa ser válido e diferente do número da primeira tentativa.

A rotina confere ao vivo o boleto em aberto, o telefone e o CPF ou CNPJ do pagador no Clinicorp. O documento deve coincidir com o do paciente. A regra **não mandar script** e as demais exclusões continuam valendo. Enquanto a entrega estiver incerta ou aguardando confirmação, o LYVRA aguarda o retorno do WhatsApp. A tentativa original e a alternativa ficam no histórico.

A revisão semanal consulta os cadastros vinculados a boletos em aberto nas duas unidades. Ela usa lotes pequenos, começa pelos vencimentos próximos e compartilha o intervalo de consultas do Clinicorp. A revisão atualiza o contato confirmado por unidade e o telefone geral no LYVRA quando só há um vínculo ativo para o paciente. A revisão funciona apenas com consultas de cadastro e não cria mensagens.

## Conteúdo da mensagem

A prévia reproduz o texto aprovado de que o boleto vence hoje, com o primeiro nome do paciente da ficha confirmada. O modelo inclui uma imagem no cabeçalho. O lembrete não inclui valor, número da parcela, arquivo do boleto ou link de pagamento.

O boleto e seus dados ficam para o atendimento somente quando o responsável solicitar. Isso não cria resposta automática a mensagens nesta etapa. Os valores exibidos na tabela servem apenas à conferência interna da equipe.

## Conferência do modelo na Meta

Em **Central de Suporte → Integrações → LYVRA** no CEO Club Hub, use **Conferir modelo do lembrete** no cartão de WhatsApp Business da unidade. A consulta usa a conta Meta vinculada à unidade e mostra a situação do modelo. A Central verifica o acesso do perfil e da unidade.

| Unidade | Modelo aprovado na Meta |
| --- | --- |
| Salto de Pirapora | `lembrete_boleto` |
| Sorocaba | `lembrete_boleto_vespera` |

Os dois modelos existentes são `pt_BR` e a Meta os classificou como `MARKETING`. Os dois têm o mesmo [texto](../supabase/functions/whatsapp-reminder-template-check/template.ts) com “seu boleto vence hoje”, uma variável para o primeiro nome e cabeçalho de imagem. O nome histórico de Sorocaba não interfere na data da tarefa.

A [função de consulta](../supabase/functions/whatsapp-reminder-template-check/index.ts) usa `GET /{WABA_ID}/message_templates` e a credencial criptografada do vínculo atual. Ao receber falha de acesso ou uma resposta inconclusiva, ela sinaliza indisponibilidade. A operação é sob demanda, sem gravar o resultado, alterar modelos, vincular o modelo para disparo ou criar mensagens.

## Conferência e envio piloto

A prévia de **Lembretes de boleto** permite revisar a lista. Para o piloto, selecione um boleto que vence hoje em uma unidade e use **Conferir no Clinicorp**. A conferência mostra se o título segue em aberto e se o responsável informado no próprio boleto continua válido.

O envio manual do piloto exige autorização para o boleto e a confirmação do operador de que o responsável aceitou receber o WhatsApp. Depois da tentativa, consulte o histórico no mesmo boleto. **Aceito pela Meta** indica que a solicitação entrou no WhatsApp. **Entregue** ou **Lido** depende do retorno da Meta.

## Envio automático

A rotina começa às **09h no horário de São Paulo**, no dia do vencimento. Entre 09h e 18h, o LYVRA processa em grupos conforme o limite de consultas do Clinicorp. Uma pausa da integração pode adiar a conferência para mais tarde no mesmo dia.

A partir das **08h59**, Sorocaba e Salto de Pirapora dão preferência aos lembretes nas novas consultas ao Clinicorp da unidade. A fila pode usar o primeiro acesso disponível às 09h. A sincronização financeira continua aplicando lotes já baixados e volta a consultar o Clinicorp quando a unidade não tem lote de lembretes pronto ou em conferência. Enquanto uma consulta está em andamento ou a unidade está em pausa, o agendador espera o próximo ciclo antes de reservar um lote de lembretes.

A liberação por unidade depende do registro interno da declaração de autorização dos responsáveis. As exclusões manuais e o recado no Clinicorp continuam como bloqueios. A tela de **Lembretes de boleto** mostra o estado da rotina de cada unidade e o resultado de envio de cada boleto. Uma confirmação inconclusiva fica no histórico para verificar a resposta do WhatsApp. A fila reserva o boleto antes do envio e evita repetição no vencimento.

O [procedimento de publicação](07-operacao-testes.md#envio-diário-de-lembretes) descreve a conferência do agendamento, a validação sem disparo e a pausa operacional.

## Fluxo técnico do piloto

A função `whatsapp-payment-reminders` consulta uma unidade por vez, com sessão ativa e acesso à unidade. A simulação reconfere no Clinicorp o identificador da parcela, o paciente, o vencimento, o valor, a situação em aberto e a identidade do pagador. A reserva compara o contato confirmado na ficha com o contato selecionado na prévia. A consulta do boleto é agrupada pela data de lançamento no Clinicorp e segue a mesma pausa por unidade que a sincronização financeira. Resposta ambígua ou divergente deixa o boleto fora da tentativa.

O piloto autoriza um boleto de uma unidade vinculada, na data do vencimento e pelo prazo de até 30 minutos. A autorização é invalidada se o telefone do responsável mudar. A tentativa é registrada por unidade, parcela e vencimento antes de chamar a Meta. Se a resposta for incerta, o estado fica aguardando confirmação pelo webhook assinado e a tentativa continua reservada para evitar duplicidade.

Para publicar o piloto, aplique as migrações de fila e consulta antes de publicar a função e atualizar o webhook. A autorização exclusiva fica vazia por padrão em `private.payment_reminder_pilot_permit`. O responsável pelo piloto só autoriza o título confirmado pelo operador e pelo destinatário. O contato vinculado à autorização é comparado novamente no momento da reserva. Use `mode: "simulate"`, `unit_code` e o identificador da tarefa em `task_ids` para conferir e consultar o histórico daquele boleto. A consulta preserva a pausa compartilhada do Clinicorp antes de outra conferência ou do envio.

## Teste interno com imagem

No **CEO Club Hub → Central de Suporte → Integrações → LYVRA**, abra **Teste interno** no cartão de WhatsApp Business da unidade e confira o final do telefone da outra unidade. O botão **Enviar teste interno** usa o número comercial vinculado à outra unidade, o modelo aprovado da unidade de origem e a arte da Casal Odonto para o dia do vencimento. O primeiro nome usado no teste é fictício.

O LYVRA faz o upload privado da imagem à Meta antes de solicitar o envio. Cada clique gera um identificador único. Repetir uma tentativa com a mesma identificação consulta o resultado anterior. Quando a resposta da Meta é inconclusiva, o processamento aguarda um retorno e evita repetição automática.

O envio **Aceito pela Meta** pode ainda estar aguardando processamento. **Entregue** ou **Lido** confirma entrega pelo retorno assinado da Meta. Use **Atualizar status** no cartão para consultar a última tentativa. Os eventos do ensaio interno ficam em tabela própria, com o perfil que solicitou o teste quando iniciado pela interface.

## Verificação e publicação

Os cenários de validação estão em [Operação, validação e testes](07-operacao-testes.md#validação-da-regra-de-lembrete-no-vencimento). Foram aprovados 21 cenários SQL em PostgreSQL 17.5 isolado, a reaplicação idempotente da migração, os 49 testes da aplicação, TypeScript e os builds Next.js/Vinext. A conferência do banco após a aplicação encontrou as duas unidades em D0, nenhuma tarefa pendente fora do vencimento e nenhum registro de mensagem criado.

O histórico das alterações está em [CHANGELOG.md](CHANGELOG.md); o estado da publicação do frontend acompanha o commit no GitHub/Vercel. A mudança de data não equivale à homologação do envio real.

## Reversão

Para pausar o disparo, desative a unidade ou o cron diário conforme [o procedimento de operação](07-operacao-testes.md#envio-diário-de-lembretes). Uma pausa preserva as confirmações, o histórico e a sincronização financeira. Se for necessário reverter também a data do lembrete, prepare uma migração inversa para as funções `sync_installment_payment_reminder` e `get_boleto_reminder_preflight` e reagende apenas as tarefas ainda pendentes.

## Aviso de cobrança da Meta

Em **Lembretes de boleto**, selecione a data de vencimento e a unidade. Quando a última tentativa válida falhou com o código 131042, a lista e o aviso por unidade identificam a falha na cobrança da conta empresarial de WhatsApp. O aviso registra o retorno daquele envio. Para verificar a situação atual, o responsável pela conta deve consultar **Cobrança e pagamentos** na Meta.

Antes de qualquer novo contato, confira se há pagamento ou cancelamento no Clinicorp e se o prazo do lembrete continua válido. Não troque o número do paciente por causa de uma falha de cobrança da clínica. Casos com outro pagador permanecem na conferência.
