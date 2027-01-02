# Operação, validação e testes

## Requisitos
Node.js >= 22.13.0. Os comandos fazem parte do fluxo Vinext/Vite previsto em `package.json`.

```bash
npm run dev
npm run lint
npm test
```

`npm test` chama build e testes `tests/*.test.mjs`. Os scripts de instalação verificada e build têm lógica própria em `scripts/`; utilizar o fluxo documentado para o ambiente antes de forçar instalações concorrentes.

## Checklist de homologação
- Abrir com cada papel: membro, gestora, CEO e suporte.
- Validar filtro por unidade e perfis em frontend, funções e RLS.
- Simular uma parcela paga, atrasada, cancelada e divergente em ambiente de testes.
- Confirmar que pagamento informado não contabiliza baixa.
- Verificar as abas Todos/Hoje/Promessas/Negociações/Protestados.
- Conciliar notas fiscais com dados externos sem emissão duplicada.
- Testar logs, retentativas, limites e pausa do worker Clinicorp.
- Verificar que mensagens Meta não são disparadas indevidamente.

## Mudanças em integrações
Ler `docs/clinicorp-financial-recovery.md`, preservar checkpoints e executar testes do trabalhador antes de deploy. Migrações devem ser revisadas e reversões planejadas.

## Validação da regra de lembrete no vencimento

Em banco isolado e com dados fictícios, conferir vencimentos de ontem, hoje e amanhã, a fronteira do dia em São Paulo, ambas as unidades e o acesso por perfil. A tarefa e a pré-conferência devem usar o mesmo dia do vencimento. Verificar pagamento, cancelamento, exclusão manual, preservação do histórico encerrado e repetição do reagendamento sem duplicação.

Na interface, selecionar cada data e conferir que a lista não inclui vencimentos de outro dia. A prévia deve dizer que o boleto vence hoje, sem valor, número da parcela, arquivo ou link. O botão de envio continua desabilitado; a seleção da simulação não grava mensagens. Não usar envio real para validar esta etapa.

Inclua um boleto cujo responsável seja diferente do paciente. Confira o contato do responsável informado no próprio título, o primeiro nome na prévia e o telefone mascarado na lista. O título deve permanecer sem seleção quando faltar um contato válido do responsável, ainda que exista um telefone no cadastro do paciente. Verifique também que a consulta de responsáveis respeita o escopo de unidade e que baixas e cancelamentos ficam fora da simulação de envio.

O teste `tests/run-payment-reminder-due-day.mjs` monta um banco em memória com as fixtures sintéticas de `tests/fixtures/`, carrega as funções reais versionadas, aplica a migração duas vezes e executa `tests/payment-reminder-due-day.sql`. Instale `@electric-sql/pglite@0.3.14` em uma pasta de ferramentas fora da aplicação e informe o caminho do módulo:

```bash
LYVRA_PGLITE_MODULE=/caminho/das/ferramentas/node_modules/@electric-sql/pglite/dist/index.js node tests/run-payment-reminder-due-day.mjs
```

As fixtures são exclusivas do banco isolado; não devem ser executadas em produção. Autenticação e vínculos usam contas fictícias locais, sem substituir uma auditoria completa de RLS. O teste confere 21 cenários e idempotência, incluindo a data de São Paulo com a sessão em outro fuso.

Registrar os resultados efetivamente executados em [CHANGELOG.md](CHANGELOG.md). O estado do frontend deve ser conferido pelo commit publicado no GitHub/Vercel. A conclusão da regra de data não homologa o disparo WhatsApp. O plano de reversão está em [Lembretes no vencimento](lembretes-vencimento.md#reversão).

A regressão `tests/financial-read-scope.sql` confere, em transação de leitura revertida, que a consulta de tarefas retorna os mesmos IDs autorizados pelas unidades de cada perfil, incluindo conta desconhecida e sessão sem identidade.

A regressão de escopo verifica os acessos; ela não substitui a conciliação financeira de toda a carteira.

## Validação da consulta de modelo do WhatsApp

- Aplique as migrações de `whatsapp_reminder_template_credentials` e `map_verified_whatsapp_reminder_templates` antes de implantar `whatsapp-reminder-template-check`. A função valida a sessão com o Supabase Auth e usa `META_TOKEN_ENCRYPTION_KEY` para abrir, somente no servidor, a credencial criptografada cadastrada no vínculo da unidade.
- Rode `node --test tests/whatsapp-reminder-template.test.mjs` com Node.js 22.13 ou posterior. Para verificar o escopo do RPC em PostgreSQL isolado, execute `node tests/run-whatsapp-reminder-template-credentials.mjs` com `LYVRA_PGLITE_MODULE` conforme o teste de lembretes acima.
- Confira o [modelo já aprovado em cada unidade](lembretes-vencimento.md#conferência-do-modelo-na-meta) com uma conta autorizada em **Integrações**. Nos **Lembretes de boleto**, confira a prévia do texto e a indicação de imagem. Confira também a recusa sem sessão e o bloqueio de uma unidade sem vínculo com a gestora. O envio permanece em simulação.

## Envio diário de lembretes

1. Rode os testes dos lembretes, incluindo `tests/run-payment-reminder-daily-scheduler.mjs` com o mesmo `LYVRA_PGLITE_MODULE` usado nos testes de PostgreSQL isolado. Verifique o bloqueio quando a frase **não mandar script** está em qualquer nome vindo do Clinicorp, a expiração do token, a reserva concorrente e a janela no fuso de São Paulo. O teste do agendador usa uma fila HTTP simulada e verifica os tokens por unidade e o bloqueio antes de `starts_on`.
2. Aplique primeiro `payment_reminder_daily_dispatch`, depois `schedule_daily_payment_reminders`. Aplique a função `whatsapp-payment-reminders-daily` e a revisão de `whatsapp-payment-reminders` que compartilha a conferência. A tarefa `lyvra_payment_reminders_daily` e as unidades começam desativadas.
3. Execute `private.enqueue_payment_reminder_daily_request(unidade, 'simulate')` com acesso de manutenção. Consulte a resposta agregada da requisição em `net._http_response` pelo ID retornado. Confira que o histórico de disparos e o número de tentativas seguem iguais. A simulação respeita a pausa do Clinicorp. Um grupo adiado por pausa pode ser consultado depois que a unidade liberar nova leitura.
4. Registre a autorização de cada unidade em `private.payment_reminder_daily_authorizations` e vincule à configuração em `private.payment_reminder_daily_units`. Use `starts_on` para a primeira data que terá a janela completa a partir das 09h em São Paulo. Ative a tarefa `lyvra_payment_reminders_daily` e confira a programação em **Lembretes de boleto**. Após o primeiro ciclo, consulte as tentativas e a confirmação de entrega registrada pela Meta.
5. Para pausar a operação, desative a unidade em `private.payment_reminder_daily_units` ou desative `lyvra_payment_reminders_daily` no `pg_cron`. Preserve as reservas, o histórico e o cron do Clinicorp.

A [migração de prioridade](../supabase/migrations/20261210130659_prioritize_daily_payment_reminders.sql) organiza o acesso compartilhado ao Clinicorp. Execute `tests/run-payment-reminder-source-priority.mjs` com `LYVRA_PGLITE_MODULE` para verificar as duas unidades, a janela de São Paulo, o bloqueio de “não mandar script”, a pausa de consultas e a retomada da sincronização. Para uma publicação sem envio naquele dia, programe `starts_on` para o próximo dia de operação e valide apenas em `simulate`. Compare o histórico de tentativas antes e depois da conferência.

### Revisão semanal dos contatos

1. Aplique a [fila de atualização](../supabase/migrations/20261210140545_clinicorp_patient_reminder_contacts.sql) e publique `clinicorp-reminder-contacts`. A função usa a chave interna do agendador do LYVRA e os acessos do Clinicorp de cada unidade para consultar `/patient/get` por ID.
2. Aplique a [seleção pelo cadastro](../supabase/migrations/20261210140628_use_clinicorp_patient_reminder_contact.sql) e publique `whatsapp-payment-reminders` e `whatsapp-payment-reminders-daily` juntos, fora de uma execução de envio. O backend consulta o CPF somente para conferir a identidade do pagador. A tela recebe somente o primeiro nome e o final do telefone confirmados.
3. Ative `lyvra_clinicorp_reminder_contacts_queue` e `lyvra_clinicorp_reminder_contacts`. A fila reinscreve os cadastros conforme envelhece a última conferência. As consultas de rotina ocorrem entre 18h10 e 8h, no horário de São Paulo, com intervalos por unidade e prioridade para vencimentos próximos. A função administrativa `private.queue_clinicorp_reminder_contacts()` prepara a primeira fila. `private.dispatch_clinicorp_reminder_contacts(patient_unit_id)` permite verificação de um vínculo exato e faz apenas leitura do Clinicorp.
4. Rode `tests/run-clinicorp-reminder-contact-jobs.mjs` e `tests/run-payment-reminder-patient-contact.mjs` com o mesmo `LYVRA_PGLITE_MODULE`. Verifique os totais conferidos e a idade dos contatos por unidade em `private.clinicorp_patient_reminder_contacts`, os pendentes em `private.clinicorp_patient_reminder_contact_jobs` e o histórico de disparos. Teste um pagador diferente no filtro **Conferir pagador** e confirme que o sistema o mantém em revisão.

### Telefone do boleto na rotina diária

1. Rode o teste em PostgreSQL isolado `tests/run-payment-reminder-boleto-fallback.mjs` e os testes `tests/whatsapp-reminder-clinicorp.test.mjs` e `tests/whatsapp-payment-reminder-daily.test.mjs`. Confira a reserva única, a falha de entrega, o outro pagador, o telefone igual e o telefone alterado na consulta ao vivo.
2. Aplique a [migração de telefone alternativo](../supabase/migrations/20261211153136_allow_verified_boleto_reminder_fallback.sql) e publique as funções `whatsapp-payment-reminders-daily` e `whatsapp-payment-reminders`. A migração começa com a alternativa desativada por unidade. Confira a captura da origem do telefone e a autenticação das funções antes da ativação.
3. Ative `boleto_fallback_enabled` nas unidades autorizadas. Confira as contagens e o histórico com o modo `simulate`, que preserva o número de tentativas. Para pausar só a alternativa, desative esse campo.

## Homologação de envio interno do WhatsApp

- Aplique as migrações `whatsapp_reminder_internal_tests` e `apply_whatsapp_delivery_status`. Implante `whatsapp-webhook` e `whatsapp-reminder-internal-test`. O retorno da Meta precisa do segredo de aplicativo `META_APP_SECRET` e da assinatura `X-Hub-Signature-256`. A verificação GET existente do webhook continua disponível.
- Guarde a arte aprovada para o vencimento no bucket privado `whatsapp-reminder-media`, no objeto `lembrete-vencimento.png`. Confira as duas unidades e os números comerciais no cartão antes de enviar o [teste interno](lembretes-vencimento.md#teste-interno-com-imagem).
- Rode os testes `whatsapp-reminder-image.test.mjs`, `whatsapp-reminder-internal-test.test.mjs` e `whatsapp-webhook-delivery.test.mjs`. Em produção, confira que a Meta aceitou a solicitação, que o callback foi associado ao teste certo e que a imagem e o texto chegaram no WhatsApp da outra unidade. A aprovação operacional exige confirmação de entrega.

## Publicação de Diárias

1. Execute o build e os testes da aplicação. Valide `tests/professional-pay.sql` após aplicar as migrações de Diárias em um banco isolado. Os lançamentos de teste são sintéticos e a transação usa rollback.
2. Aplique a migração aditiva antes de publicar a interface. Para liberar Diárias a uma conta de Financeiro ou Suporte, registre em `private.professional_pay_operators` as unidades ativas já atribuídas à conta. Confira o acesso pelo RPC `get_professional_pay_units` no contexto dessa conta.
3. Cadastre os profissionais e as regras aprovadas nas unidades em que trabalham, com as vigências correspondentes. Os valores são dados operacionais e ficam no ambiente da clínica.
4. Para reverter a publicação da interface, restaure a versão anterior e mantenha as tabelas e o histórico já registrado.

### Assinatura de presença no tablet

1. Em banco isolado, rode `node tests/run-professional-attendance-signature.mjs` com `LYVRA_PGLITE_MODULE` configurado como nos testes de lembretes. Confira o registro da assinatura, a repetição sem trocar a evidência e o acesso por unidade. Use os cenários da folha para verificar conferência, aprovação, baixa e cancelamento. Aplique a [migração da assinatura](../supabase/migrations/20261210171736_professional_attendance_tablet_signature.sql) antes da publicação da interface.
2. Com um cadastro de teste em unidade autorizada, abra **Diárias** e assine pelo tablet com o dedo. Limpe o campo, assine novamente e confirme. Confira **Presença confirmada** na folha e a imagem em **Ver dia**. Confira também a captura com caneta, quando disponível, e a recusa de envio com o campo vazio.
3. Troque de unidade e confirme que os dias e assinaturas correspondem ao cadastro selecionado. Com outra conta de teste, confira que a imagem é restrita à unidade autorizada. Revise o valor e confirme o visto do financeiro antes de enviar a diária para **Aprovações**.

## Controle de Entrada de Vendas

Confira a ausência da tela de vendas em todos os perfis do LYVRA. A operação fica no AVERA. Para validar a integração de recebimentos, siga os passos abaixo.

1. Aplique a [migração de correspondência de pagamentos](../supabase/migrations/20261217151000_match_programmed_entry_receipts.sql). O serviço do AVERA usa uma chave aleatória de 32 bytes representada por 64 caracteres hexadecimais. Somente o serviço envia essa sequência no cabeçalho `x-avera-receipts-key`. Mantenha o segredo no cofre do AVERA. Configure como proprietário a única linha de `private.avera_receipts_auth`, com o SHA-256 em 32 bytes do texto da chave em UTF-8. Preserve o sigilo em logs e scripts.
2. Rode `node tests/run-programmed-entry-receipts.mjs` com PGlite acessível pelo Node ou com `LYVRA_PGLITE_MODULE` apontando para `dist/index.js`. O teste isolado usa dados fictícios e reaplica a migração para conferir a preservação da configuração.
3. Na ativação, confira a leitura nas duas unidades e a ausência de baixas duplicadas. O serviço depende da importação do Clinicorp e da rotina do AVERA. Siga o [roteiro de conferência](entrada-de-vendas.md#conciliação-com-o-clinicorp).
4. Para interromper novas consultas, suspenda a rotina no AVERA, revogue a execução da função para `anon` e invalide a credencial privada. Revise à parte as baixas que já foram registradas.

## Conferência das retomadas

Aplique a [migração de consulta](../supabase/migrations/20261215131138_collection_payment_returns.sql) antes de publicar o botão. Execute `node --test tests/collection-returns.test.mjs` e `node tests/run-collection-returns.mjs` com `LYVRA_PGLITE_MODULE` conforme o teste de lembretes. O segundo teste usa PostgreSQL isolado, 20 pacientes fictícios e aplica a migração duas vezes.

Verifique a seleção de unidade, o intervalo pelo primeiro pagamento, a busca e os PDFs separados de confirmadas e casos para conferir. A consulta anterior exclui quem voltou à régua. Na aba nova, confirme que o pagamento do primeiro boleto permanece visível mesmo com outra dívida em aberto. A cobertura depende do registro do acordo e da sincronização do Clinicorp. Para reverter, restaure a interface anterior e então remova a função pública e a privada da migração. Nenhum registro financeiro depende delas.

## Conferência dos relatórios em PDF

Use dados fictícios de duas unidades. Em cada carteira, baixe o PDF com busca, período e etapa definidos. Confira o primeiro e o último título de uma fila com mais de 200 pacientes, os grupos fechados, o total conferido, os títulos em conferência e a coluna de AR e protesto em renegociações. Troque a unidade e confirme que o arquivo só traz a seleção atual. Em Diárias, confira uma folha mensal individual, o resumo de todos os profissionais e a opção Arquivados com a mesma competência.

## Publicar os controles do LYVRA no Hub

1. Aplique a migração `verify_hub_integration_bridge` e publique `hub-integrations` com a verificação JWT do gateway desativada. A função valida sua própria credencial em todas as chamadas.
2. Configure um token independente no servidor do Hub. No LYVRA, use `HUB_INTEGRATIONS_SECRET` nos segredos da Edge Function ou grave só o SHA-256 hexadecimal em `private.hub_integration_bridge_config.token_hash` com acesso administrativo. A interface web recebe somente os resultados.
3. Confirme a origem HTTPS do Hub e o redirecionamento OAuth nas configurações do Facebook Login for Business. Homologue os cartões das duas unidades, uma sessão sem acesso, consulta e histórico do Clinicorp e os retornos da Meta. Valide a entrega do teste no contato interno autorizado antes de trocar os menus.
4. Valide o histórico e os controles de contas pela Central, com chamado aprovado de teste para o usuário e as unidades corretas. Valide a ativação e a recuperação no Hub e a entrada operacional de uma conta comum no LYVRA.
5. Depois da publicação da Central, publique o LYVRA. Confira os redirecionamentos de `/suporte`, `/acessos`, `/integracoes`, `/ativar-acesso`, `/nova-senha` e `/meta-whatsapp-review`. Atualize os links dos modelos de convite e de recuperação no Supabase Auth. Publique as Edge Functions legadas atualizadas com `LYVRA_CENTRAL_SUPPORT_ENABLED=true` para impedir o uso técnico direto dos controles migrados.

A rotina automática de importação e o webhook continuam sob os respectivos projetos Supabase. A conexão e os envios da Meta são homologados separadamente do build e da leitura de status.

## Abertura do painel pelo CEO Club Hub

Abra o [LYVRA no Hub](https://cc-one-hub.vercel.app/espaco/?app=lyvra). Ao usar a raiz do site, o login ou um favorito do painel, verifique se o endereço permanece no Hub. Faça a conferência também com uma sessão anterior e em uma janela privada. Só a sessão incorporada abre o painel dentro do Hub. Se o navegador negar o cookie particionado, a entrada avisa o Hub para evitar um ciclo de redirecionamentos. A opção de suporte conserva os atalhos da Central. As páginas públicas de privacidade e os endpoints técnicos têm rotas independentes.

`/hub/entrar` encaminha à autenticação central com PKCE. A função `lyvra-hub-native` valida a autorização do Hub e abre a sessão nativa. `/hub/callback` retorna ao painel. A conferência de sessão ocorre nas rotas privadas antes de fornecer ao navegador o token temporário usado pelo Supabase.

Na área de trabalho, o Hub abre o painel do LYVRA dentro da própria página. O início incorporado envia o desafio PKCE ao Hub e usa cookies de fluxo e sessão particionados, reservados a essa modalidade. O painel permite incorporação apenas pela origem HTTPS de produção do Hub. O retorno para a área de trabalho e as ações de suporte usam essa mesma origem.

Aplique a [migração de provisionamento](../supabase/migrations/20261209145021_lyvra_hub_finish_profiles_after_auth_metadata.sql) antes de testar o primeiro acesso a partir do Hub. Ela confirma o vínculo administrativo depois de o Supabase Auth gravar os metadados da conta. Valide a abertura pelo Hub em um navegador com suporte a cookies particionados, o acesso às unidades aprovadas, o retorno à área de trabalho e a revogação da sessão.

O modo de homologação instala a migração com `private.lyvra_hub_cutover.required = false`. Confira o redirecionamento, a sessão real em um perfil autorizado e suas unidades, a revogação e os fluxos de notas fiscais, recebimentos e cobrança. A desativação das sessões legadas no banco fica pendente enquanto houver contas operacionais sem vínculo aprovado ou serviços dependentes que ainda aceitem sessões legadas. A homologação do acesso independe da rotina de lembretes.

### Conferir o rodapé do menu

1. Abra o LYVRA pelo Hub com uma conta de teste. No computador e no menu lateral do celular, confirme as iniciais, o nome e a área da conta. O rodapé deve ficar sem links ou botões de suporte, retorno e saída. Confira as iniciais com a barra recolhida.
2. Verifique as rotinas autorizadas e use a navegação do Hub para pedir suporte, voltar à área de trabalho e sair. Mantenha os testes de [entrada e encerramento da sessão](../tests/rendered-html.test.mjs).
3. Em ambiente isolado, monte o [painel](../components/lyvra-app.tsx) com `hubManaged={false}` e uma sessão simulada. Confira **Falar com suporte** e **Sair do LYVRA**, incluindo o retorno à tela de login. O acesso direto por favorito continua redirecionando ao Hub.

Essa alteração de interface dispensa migração. Para revertê-la, publique a versão anterior do painel.

## Validar o perfil Financeiro

Em ambiente isolado, use perfis e títulos fictícios e simule os serviços externos. Para a implantação, aplique a migração de compatibilidade de áreas antes de habilitar o novo cadastro pelo Hub. Atualize as funções afetadas e a interface em conjunto.

1. Crie uma conta de **Financeiro** com uma unidade. Confira o papel `membro` e a área `financeiro`. Abra o painel pelo Hub e confira as [três rotinas](05-fluxos.md#rotina-do-financeiro) sem trocar de conta.
2. Repita com uma conta de cada área anterior e com uma conta de duas unidades. Confira os vínculos e a autoria dos registros antigos e novos.
3. Confira vencimentos sem disparar mensagens, registre um contato de teste e anexe um comprovante fictício de envio de NFS-e autorizada. Verifique que os horários da rotina, os destinatários e os responsáveis pelas carteiras permanecem inalterados.
4. Teste as restrições na interface e no servidor. A conta de membro deve ficar sem acesso a unidades não concedidas, aprovações, painel da direção e administração de suporte. Confira **Diárias** com e sem a autorização específica. Uma conta inativa deve ser recusada.

Em caso de reversão, suspenda o provisionamento de novas contas do Financeiro e restaure as versões compatíveis do painel e dos serviços. Preserve a compatibilidade de leitura com a nova área enquanto houver contas vinculadas a ela. Mantenha os vínculos por unidade e o histórico de autoria.

## Validar distratos

Aplique a [migração](../supabase/migrations/20261216181242_patient_terminations.sql) antes da publicação. Rode `npm test` e, com PGlite disponível, `node tests/run-patient-terminations.mjs`. A variável `LYVRA_PGLITE_MODULE` aceita o caminho do módulo instalado em outro diretório. O [teste de banco](../tests/run-patient-terminations.mjs) usa um PostgreSQL isolado e dados fictícios.

Em homologação, confira cadastro sem valor, recebimento à vista, estorno parcelado, reabertura, quitação com assinatura pendente e filtros por unidade. Se houver conflito de edição, atualize a lista e confira as baixas antes de repetir a mudança. Para reverter, publique a versão anterior da interface e preserve as duas tabelas e o histórico. Se for preciso suspender os registros, revogue a execução das funções de gravação pública e privada para o papel autenticado.

## Carteiras de cobrança e renegociação

Antes da interface, aplique as migrações de [carteiras](../supabase/migrations/20261223124703_collection_portfolio_page.sql) e [AR e protesto](../supabase/migrations/20261223125016_collection_notices.sql). Os testes abaixo usam dados fictícios em banco isolado. Aponte `LYVRA_PGLITE_MODULE` para `dist/index.js` do PGlite antes de executá-los.

```bash
node tests/run-collection-portfolio.mjs
node tests/run-collection-notices.mjs
node --test tests/collection-portfolio.test.mjs tests/collection-notices.test.mjs tests/lyvra-release.test.mjs
```

1. Confira a restrição por conta e unidade. Teste dois vencidos em meses diferentes, um aguardando D+3. Filtre um único mês e confira a carteira, o subtotal e o [PDF](#conferência-dos-relatórios-em-pdf). Simule uma baixa e confira a mudança de carteira.
2. Registre falhas nos canais digitais. Teste a liberação da carta física e o bloqueio após visualização, inclusive tardia. Confira a atualização após recarregar a ficha, o conflito entre duas abas e o bloqueio de um encaminhamento após resposta.
3. Simule as etapas de protesto em um único boleto. Confira a situação do outro título e o histórico. Não envie mensagens, cartas ou pedidos reais.

Para reverter, suspenda as gravações de AR e protesto nas funções pública e privada `record_collection_notice`, preserve a tabela e o histórico e restaure uma interface compatível. As regras de transição pertencem à nova rotina de AR e protesto. A função anterior de interação e a importação histórica continuam independentes.

### Validar as ações de cobrança

1. Com as migrações das carteiras, de AR e de [renegociações](#renegociações-e-histórico) instaladas, aplique a [consulta de acompanhamento](../supabase/migrations/20261223185723_collection_followup.sql) e a [gravação do canal no editor de acordos](../supabase/migrations/20261223185724_renegotiation_channel.sql) antes de publicar a interface.
2. Execute `node --test tests/collection-followup.test.mjs tests/support-beta.test.mjs`. Em banco isolado com o PGlite configurado, execute `node tests/run-collection-followup.mjs` e `node tests/run-renegotiations.mjs`. Verifique a seleção de títulos elegíveis, os limites de 500 e 501 casos por chamada, a restrição por perfil e unidade e a preservação da promessa após uma anotação.
3. No [beta](04-funcionalidades.md#modo-beta), compare os exemplos de um, dois, três e quatro vencidos. Confira a separação das unidades para o mesmo paciente, o prazo de três dias úteis, os [marcos seguintes](06-regras-permissoes.md#prazos-e-próxima-ação) e o acompanhamento individual após 90 dias. Use dados fictícios para testar uma promessa futura, um retorno vencido, um pagamento informado e uma resposta ao AR. As sugestões devem respeitar o histórico e não gerar envios.
4. Na carteira e no editor de acordos, confira se o canal escolhido fica salvo no contato. Verifique uma tentativa sem resposta, uma anotação posterior e um acordo fechado. Confira o canal da última tentativa e a autoria no histórico. Verifique se fechar o acordo preserva a data da tentativa anterior.
5. Compare os filtros de saldo por paciente e por título com vencimentos em meses diferentes. Simule um valor em conferência, limites invertidos e datas de início e fim iguais. Confira a lista, o subtotal e o [PDF](#conferência-dos-relatórios-em-pdf). Verifique as duas opções de limpeza dos filtros. Em produção, limite a validação à leitura autorizada.

Para reverter a atualização da fila, restaure a interface anterior. A consulta anterior de contexto continua disponível e a gravação aceita o formato antigo de contato. Se necessário, revogue a execução de `public.get_collection_followup(bigint[])` e `private.collection_followup(bigint[])` para `authenticated` após a troca da interface. Preserve as interações, os acordos e os registros de AR e protesto.

## Renegociações e histórico

Aplique [acompanhamento](../supabase/migrations/20261222163300_renegotiation_tracking.sql) antes da interface e depois [histórico](../supabase/migrations/20261222163646_renegotiation_history.sql). Inclua a [consulta dos indícios](../supabase/migrations/20261222165207_renegotiation_review_signals.sql) para habilitar os filtros de baixa e atraso. Em conexão administrativa, execute `select private.ra_import_history()` uma vez para carregar as pistas. A consulta pode ser repetida para buscar novos indícios, preservando decisões anteriores. Ela não roda a cada abertura da aba.

Com PGlite 0.3.14, informe o caminho de dist/index.js em LYVRA_PGLITE_MODULE e execute `node tests/run-renegotiations.mjs`. Esse teste usa dados sintéticos. Execute também `npm test` e `npx next build`. Verifique unidade, perfil, recebimentos, impedimento de duplicidade e correções antes de disponibilizar. Em reversão mantenha os registros privados, suspenda as gravações e restaure uma interface compatível. O gatilho da régua impede concluir acordos sem ficha correspondente.

## Validar a consulta de pacientes e as tarefas

Aplique [a migração de paginação](../supabase/migrations/20261222170310_patient_directory_page.sql) antes de publicar a tela. Execute `node --test tests/invoice-reason.test.mjs tests/lyvra-release.test.mjs` e `node tests/run-patient-directory-page.mjs` com PGlite disponível em `LYVRA_PGLITE_MODULE`. Verifique o filtro de unidade, a segunda página e uma falha seguida de nova tentativa. Confira o acesso a **Tarefas** pelo sino e o motivo fiscal por mouse, toque, teclado e detalhes. Use dados de teste e não solicite baixa real. Em caso de reversão, restaure o frontend anterior antes de retirar a função de leitura.

## Validar a aprovação por boleto

1. Com `LYVRA_PGLITE_MODULE` configurado, execute `node tests/run-payment-reminder-boleto-fallback.mjs` e `node --test tests/*reminder*.test.mjs`. As fixtures cobrem reaplicação, isolamento por perfil e unidade, consentimento, expiração, consulta solicitada manualmente, alteração de pagador e telefone, título pago e reserva única.
2. Aplique a [migração de conferência](../supabase/migrations/20261222170819_reminder_payment_refresh_and_payer_approval.sql), confira a agenda `0 9,21 * * *` em GMT e publique `whatsapp-payment-reminders-daily` antes da interface. Verifique os arquivos compartilhados de validação da função. Preserve a autenticação pelo token de uso único do agendador.
3. Confira os totais de decisões e tentativas por unidade. Use dados fictícios em ambiente isolado para aprovar ou cancelar. Uma aprovação real pode liberar o envio no próximo ciclo da janela automática.

## Checkouts do Financeiro

1. No LYVRA, aplique a [estrutura](../supabase/migrations/20261223130754_checkout_review.sql) e as migrações de [consulta](../supabase/migrations/20261223130937_checkout_patient_lookup_online.sql) e [atualização incremental](../supabase/migrations/20261223131136_checkout_changes_online.sql). Aguarde a validação de ambos os índices. Os agendamentos temporários de construção se removem após a execução.
2. Publique a função `clinicorp-checkout-sync` com os três arquivos da pasta, `index.ts`, `estimates.mjs` e `production.mjs`. O gateway aceita os métodos de autenticação internos, verificados pela função e pelo banco. Valide uma janela por unidade e ative a [rotina a cada dois minutos](../supabase/migrations/20261223131346_checkout_worker_schedule.sql). A rotina escolhe um mês por unidade e ciclo. Prioriza o mês atual a cada 15 minutos, o anterior a cada três horas e preenche os meses anteriores até janeiro de 2016. Os demais meses voltam à fila após 24 horas. Pausas ou erros da API podem atrasar o processo. Confira `private.checkout_sources`, `private.checkout_windows` e o status das rotinas.
3. Somente no projeto AVERA, aplique o [agendamento da ficha do NEZVA](../supabase/bridges/avera/20261223130729_nezva_checkout_contracts.sql). Ele cria uma credencial exclusiva no Vault. Provisione apenas seu resumo SHA-256 dos bytes UTF-8 em `private.checkout_contract_auth.token_sha256` no LYVRA. Mantenha o segredo original fora de scripts, logs e repositórios. Verifique o trabalho `nezva-checkout-contracts` e as confirmações de envio em `private.nezva_checkout_deliveries`.
4. Execute `npm test` e, com `LYVRA_PGLITE_MODULE` configurado, `node tests/run-checkout-review.mjs` e `node tests/run-checkout-contracts.mjs`. Verifique permissões, período, boletos futuros, valor parcial, troca de unidade e assinatura referente a outro orçamento. Use dados sintéticos para gravações.
5. Para suspender a importação, desative `private.checkout_sources.enabled` nas unidades afetadas e pause `lyvra_checkout_sync` no LYVRA. O job de documentos pode ser pausado de forma independente no AVERA. Preserve as tabelas de eventos.

### Ativar e testar a classificação automática

Depois das migrações de [priorização de meses](../supabase/migrations/20261223132043_checkout_report_months.sql) e de [conciliação do relatório](../supabase/migrations/20261223132309_checkout_report.sql), aplique a [migração de classificação automática](03-dados-integracoes.md#classificação-automática). Para reavaliar os orçamentos já carregados nas unidades ativas, somente o administrador do banco pode executar a consulta abaixo.

```sql
select private.refresh_checkout_signals(unit_id, null, null)
from private.checkout_sources
where enabled;
```

Em ambiente de teste, simule as duas origens automáticas em unidades diferentes, uma referência ao próprio cabeçalho sem orçamento, um dia financeiro incompleto e um cancelamento. Confira o filtro de origem, a data do último checkout e a preservação das decisões manuais. Quando houver relatório da unidade, valide se a rotina impede a abertura automática de casos com último checkout anterior à conferência. Verifique que uma diferença sem evidência suficiente fica em **Para conferir**.

### Validação da exportação de Pagamentos parciais

A exportação é uma referência opcional para conferência pontual. A sincronização periódica independe dessa etapa.

1. Confira as colunas **Lançamento**, **Pagamento** e **Paciente** e a unidade de origem. Verifique a unicidade na base. Não versione a planilha ou seus dados. A fila de prioridade aceita o primeiro dia dos meses ainda ausentes em cada unidade.
2. Em ambiente administrativo, use `private.import_checkout_report` somente para uma exportação conferida. A rotina espera unidade, data de conferência, sal aleatório hexadecimal de uso único e uma lista de linhas com datas ISO em `posted` e `paid`. Os campos `full_key` e `short_key` são os resumos SHA-256 em hexadecimal do sal concatenado ao nome normalizado, com e sem o código numérico entre parênteses ao final. A normalização usa minúsculas, NFD e apenas letras de a a z e dígitos. Não registre o sal nem os dados individuais.
3. Confirme o total por unidade e os casos sem orçamento. A rotina não encerra registros pela ausência na planilha. A integração de orçamentos continua a retirar os casos em que o total de lançamentos alcançou o valor esperado. O [teste isolado](../tests/run-checkout-review.mjs) cobre repetição, ambiguidade, visibilidade e o lançamento sem orçamento.

## Homologar métricas e beta

Para a versão detalhada, aplique a [migração de áreas](../supabase/migrations/20261228134000_lyvra_team_activity_details.sql) após rotinas e contas a pagar. A versão do Hub deve reconhecer as dimensões antes de receber os novos agregados. Em base isolada, teste duas solicitações de atualização aceitas no mesmo dia, a recusa de uma terceira sem autorização e um disparo automático. Verifique o crédito de uma única conferência manual. Compare o total antes e depois de uma notificação de leitura da Meta. A validação não requer envios reais. Em caso de reversão, restaure as definições anteriores de [consulta](../supabase/migrations/20261223190625_routine_metrics.sql) e [atualização](../supabase/migrations/20261222170819_reminder_payment_refresh_and_payer_approval.sql), preservando o histórico privado.

1. Aplique a [migração de métricas](../supabase/migrations/20261223142141_lyvra_hub_team_metrics.sql) e publique a ponte `lyvra-hub-native` antes da interface. Preserve a configuração do diretório e da autenticação da ponte.
2. Execute `npm test` e, com o módulo local de PGlite disponível, `node tests/run-hub-team-metrics.mjs`. Para usar o módulo de outro diretório, informe o caminho absoluto em `LYVRA_PGLITE_MODULE`. O [teste em PostgreSQL isolado](../tests/run-hub-team-metrics.mjs) cobre permissões, fuso, intervalo, autoria, unidade e deduplicação.
3. Valide [a sessão e o isolamento](../tests/support-beta.test.mjs) com conta comum e suporte. Confira as abas, a troca de unidade e a saída. Faça os testes com dados fictícios e confirme que a contagem do Hub ficou igual.
4. Para reverter, publique primeiro a interface anterior e depois a ponte anterior. Suspenda as consultas do Hub antes de revogar a execução de `public.hub_team_metrics` para `anon`. Preserve o histórico das tarefas.

Ao publicar os canais de cobrança, aplique a [atualização das métricas](../supabase/migrations/20261223185726_collection_metrics.sql) junto com o formulário e recarregue as sessões. Confira a preservação do período anterior, as quatro opções de canal, a primeira tentativa com autoria e a contagem única de protesto no teste isolado. Em caso de reversão, restaure a definição anterior de `lyvra_metrics.daily` e preserve o marco de transição.

## Validar o fechamento mensal

1. Aplique o [índice de recebimento](../supabase/migrations/20261223162049_monthly_receipt_index.sql) e a [RPC de fechamento](../supabase/migrations/20261223162201_monthly_closing.sql) antes da interface. Para a revisão dos checkouts, instale o [índice concorrente](../supabase/migrations/20261223162747_checkout_treatment_online.sql), confira `indisvalid` em `pg_index` e a remoção dos dois agendamentos temporários. Aplique a [consulta de orçamentos](../supabase/migrations/20261223162915_checkout_monthly_lookup.sql). Confira a atualização de `checkout_windows.checked_at` e `checkout_sources.last_error` por unidade.
2. Rode `npm test`, `npx tsc --noEmit` e `npx next build --webpack`. Com PGlite instalado ou `LYVRA_PGLITE_MODULE` apontando para o módulo, rode `node tests/run-monthly-closing.mjs` e `node tests/run-checkout-review.mjs`. As [provas de isolamento](../tests/run-monthly-closing.mjs) incluem duas unidades, limite de datas, fila fiscal de mais de 50 itens, repetição da requisição, permissões, conflito de valores e reabertura.
3. Execute o [fluxo pelo beta](05-fluxos.md#conferir-e-fechar-o-mês) e confira o PDF, inclusive o histórico após reabrir. Em produção, valide em leitura com a equipe e o extrato. Não crie fechamentos fictícios.
4. Para retirar o recurso, publique a interface anterior, revogue a execução das funções pública e privada `monthly_closing` do papel autenticado e preserve eventos e versões. A otimização de checkouts é independente. Para revertê-la, restaure somente `private.apply_checkout_window` da [versão anterior](../supabase/migrations/20261223134210_checkout_automatic.sql), mantendo os dados e as decisões manuais.

### Validar despesas, caixa e resultado

Revisão de 23/12/2026. O roteiro abaixo se aplica à ampliação do fechamento mensal.

1. Depois das dependências do fechamento e dos checkouts, aplique as migrações da [fila mensal](../supabase/migrations/20261223164438_clinicorp_month_books.sql), do [agendamento](../supabase/migrations/20261223164617_month_book_schedule.sql), da [base gerencial](../supabase/migrations/20261223165147_finance_book.sql), da [revisão de entradas](../supabase/migrations/20261223165512_month_book_review.sql) e do [corte de calendário](../supabase/migrations/20261223165854_month_book_cutoff.sql), na ordem. Coordene a ativação de `lyvra_monthly_finance` com a publicação da [função mensal](../supabase/functions/clinicorp-monthly-finance/index.ts) e dos contratos do banco. A função usa a autenticação interna do agendador e as conexões do Clinicorp por unidade. Mantenha as credenciais somente no servidor.
2. Confira em ambiente de teste que apenas `service_role` pode reservar e finalizar janelas. Verifique isolamento entre unidades, vencimento da reserva, nova tentativa após erro e pausa por HTTP 429. A [conferência dos relatórios](clinicorp-financial-recovery.md#conferência-dos-relatórios-mensais) descreve os prazos e as condições de rejeição.
3. Execute `node --test tests/clinicorp-monthly-finance.test.mjs tests/monthly-beta.test.mjs` e `node tests/run-monthly-closing.mjs` com o PGlite indicado acima. Compare o [processamento dos relatórios](../tests/clinicorp-monthly-finance.test.mjs), as [regras no banco](../tests/run-monthly-closing.mjs) e a [simulação local](../tests/monthly-beta.test.mjs). Verifique pagamentos de outra competência, falta de competência, importação parcial, exclusão de lançamento profissional externo e divergência de entradas nos dois sentidos.
4. No beta, teste filtros, gráfico por dia e PDF. Com a gestão, confira a distinção entre ajuste de receita vazio e zero, saldo inicial negativo, ajustes com motivo e reabertura. Em sessão de Financeiro, verifique se a base da gestão fica oculta na resposta, no histórico e no PDF. Confira no ambiente operacional apenas por leitura, sem gerar pagamentos ou fechamentos de teste.
5. Para diagnosticar um mês, confira a data de cobertura, o último sucesso, o erro e os indicadores de revisão. A consulta abaixo dispensa os movimentos e os dados de pessoas.

```sql
select unit_id, period, through_day, checked_at, last_error, retry_at, pause_until,
       coalesce(payload ? 'incomeReview', false) as review_income,
       coalesce(payload ? 'excludedAccount', false) as excluded_account
from private.clinicorp_month_books
order by unit_id, period desc;
```

Para interromper apenas essa importação, suspenda o agendamento `lyvra_monthly_finance`. Preserve relatórios, revisões e eventos. Se for necessário voltar à interface anterior, mantenha a restrição de acesso à base da gestão nas versões salvas. Restaurar uma função de leitura antiga sem essa proteção pode expor os campos gerenciais do histórico.

## Validar a DRE mensal

Revisão de 23/12/2026.

1. Após as [migrações do fechamento](#validar-despesas-caixa-e-resultado), aplique a [migração da DRE](../supabase/migrations/20261223175048_monthly_dre.sql). A função pública usa os privilégios do chamador e a função privada valida o acesso. Antes da publicação, configure também a [receita automática](#validar-a-receita-automática).
2. Execute `npm test`, `npx tsc --noEmit` e `npx next build --webpack`. Com o PGlite configurado, rode `node tests/run-monthly-closing.mjs`. Confira [a autorização e o agrupamento por competência](../tests/run-monthly-closing.mjs) e [o beta](../tests/monthly-beta.test.mjs). Inclua perfil inativo, área incompatível, vínculo único, acesso às duas unidades e competência inválida.
3. No beta, siga [o roteiro de comparação](05-fluxos.md#comparar-as-unidades-na-dre). Confira o gráfico e o PDF com uma e duas unidades, meses em curso, resultados negativos, receita automática e ajuste de receita zero. Compare a margem consolidada com a divisão dos totais. Ao filtrar uma categoria, confira se os ajustes gerais permanecem apenas na apuração global.
4. Em produção, valide por leitura os gastos e o resultado de cada unidade contra **Posição atual** no fechamento. Confira as datas da última importação e as ressalvas da [conciliação](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp). Não registre ajustes ou fechamentos de teste.

Para desativar a DRE, retire a tela e seu atalho publicando a interface anterior. Revogue a execução de `public.monthly_dre(date)` e `private.monthly_dre(date)` do papel `authenticated`. Preserve as tabelas, o histórico, as funções de fechamento e o agendamento financeiro compartilhado.

### Validar a receita automática

1. Após as migrações de [checkouts](#checkouts-do-financeiro) e da DRE, aplique a [gravação da produção](../supabase/migrations/20261223182914_clinicorp_production.sql). Publique [clinicorp-checkout-sync](../supabase/functions/clinicorp-checkout-sync/index.ts) com `estimates.mjs` e `production.mjs`, mantendo a autenticação interna. Aplique a [apuração automática](../supabase/migrations/20261223183555_automatic_revenue.sql) antes da interface.
2. Mantenha o agendamento existente `lyvra_checkout_sync`. A fila volta aos meses de aprovação com orçamentos ativos ainda sem leitura de produção. Confira a cobertura e as [pendências por unidade](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp). Um plano antigo pode receber uma execução nova quando a respectiva janela de aprovação voltar à fila.
3. Rode `node --test tests/clinicorp-production.test.mjs tests/monthly-beta.test.mjs tests/monthly-dre.test.mjs`. Com o PGlite configurado, execute `node tests/run-checkout-review.mjs` e `node tests/run-monthly-closing.mjs`. Em ambiente isolado, teste aprovação anterior à execução, desconto, fuso de São Paulo, nova leitura do mesmo orçamento, duplicidade, falha, valor zero e mês sem execuções. Confira o isolamento por unidade e por perfil.
4. No beta, edite apenas um custo e confira se a receita continua automática. Salve uma receita manual de zero e depois [restaure o cálculo automático](05-fluxos.md#conferir-a-base-do-mês). Compare a DRE, o fechamento e os PDFs. Verifique que as versões salvas permanecem intactas. Em produção, compare somente totais e contagens, sem expor dados individuais.

Em caso de reversão, restaure a interface e as definições anteriores de [`mc_finance`](../supabase/migrations/20261223165854_month_book_cutoff.sql) e [`monthly_dre`](../supabase/migrations/20261223175048_monthly_dre.sql) no mesmo procedimento. Preserve a sincronização de checkouts, as revisões e as versões salvas. Retornar apenas à tela antiga pode gravar a receita automática como um ajuste manual durante a edição da base.

## Validar metas e rotinas

1. Aplique na ordem as três migrações de [dados de metas e rotinas](03-dados-integracoes.md#dados-de-metas-e-rotinas). Confira a recusa das três consultas sem identidade e a ausência de acesso direto às tabelas pelo cliente.
2. Execute `npm test`, `npx tsc --noEmit`, `npx next build --webpack` e o ESLint dos arquivos alterados. Com PGlite local, execute `node tests/run-finance-routines.mjs`, `node tests/run-collection-goals.mjs` e `node tests/run-hub-team-metrics.mjs`.
3. No beta, conclua e reabra em uma unidade. Confira o histórico e os PDFs e mantenha a outra unidade inalterada. Abra um título, registre uma análise e confirme que o histórico de contatos e o saldo foram preservados. A amostra de metas do beta é independente.
4. Com perfis de teste, verifique unidade única, troca de mês, prazo futuro, virada de semana, concorrência e falhas de leitura. Em caso de reversão, restaure a interface anterior e a função de métricas anterior. Preserve as tabelas de histórico.

## Validar o painel anual

1. Confira as dependências da [DRE mensal](#validar-a-dre-mensal) e aplique a [migração da carteira](../supabase/migrations/20261228125250_annual_arrears.sql) antes de expor a consulta. Verifique a primeira leitura de cada unidade e o trabalho `lyvra_annual_arrears` no pg_cron. A [operação da carteira](inadimplencia-anual.md#operação) explica a janela de virada.
2. Em homologação, confira uma sessão de gestão com uma unidade e outra com duas. Verifique que Financeiro e suporte técnico não obtêm os dados reais pelas consultas. No beta do suporte, confirme a identificação fictícia nos dois formatos de arquivo.
3. Em **Resultado anual**, abra um período até março e compare os três meses com a DRE de cada unidade. Teste uma competência sem receita e outra com receita zero. Confirme o cálculo da margem consolidada, os avisos, os totais e o atalho para a competência.
4. Em **Inadimplência**, confira a passagem de dezembro para janeiro com dados sintéticos. Simule falta de leitura na virada, acordo com desconto, recebimento confirmado e cancelamento. Confira que os meses futuros não afetam os totais. Compare os indicadores, as datas de leitura, o PDF e o Excel com o [histórico selecionado](painel-anual.md).
5. Em caso de reversão, restaure a interface anterior. Se a coleta apresentar erro, suspenda o trabalho da carteira e preserve as leituras para análise. Uma virada perdida deixa lacuna no histórico.

## Validar contas a pagar

1. Confira as fontes de checkout e o livro mensal por unidade. Aplique a [migração de contas](../supabase/migrations/20261228125622_accounts_payable.sql). No STERYA, confira a função `lyvra_purchases`, a autorização de cada unidade e o vínculo com a empresa do Clinicorp.
2. Aplique a [validação de valores ausentes](../supabase/migrations/20261228130009_payable_partial_forecast.sql). Configure no servidor as credenciais do Clinicorp, a chave do agendador e a autorização dedicada do STERYA conforme o [guia de Contas a pagar](contas-a-pagar.md). Publique o [serviço](../supabase/functions/clinicorp-payables/index.ts) antes de ativar o [agendamento](../supabase/migrations/20261228125639_payable_schedule.sql). O trabalho `lyvra_payable_reports` verifica a elegibilidade a cada dez minutos. A reserva de execução e o horário da próxima tentativa controlam a frequência efetiva por unidade.
3. Confira as datas e os indicadores de falha em `private.ap_feeds`. Teste a previsão na mudança de mês, a comparação de sete e 30 dias, a classificação ausente e os totais por dia e categoria em relação ao fechamento. Uma chamada bem-sucedida ao serviço pode incluir uma fonte com falha. Confira cada [origem dos dados](03-dados-integracoes.md#dados-de-contas-a-pagar).
4. Em **Simulação** no beta, teste um CSV e um XLSX fictícios, conta parcialmente paga, unidade incorreta, duplicidade e revisão concorrente. Confira que a posição válida permanece após uma tentativa rejeitada. Simule conferência e reabertura de compra. Em ambiente isolado, teste também resposta paginada incompleta, leitura vencida e ausência de autorização da unidade.
5. Em caso de reversão, suspenda `lyvra_payable_reports` e restaure a interface e o serviço anteriores. Para interromper a integração de compras, revogue a autorização da unidade no STERYA. Preserve os históricos de posições e conferências.

### Testes isolados

Execute os testes dos dois módulos com dados sintéticos. Os dois últimos comandos usam PGlite. Se o módulo estiver fora do projeto, defina `LYVRA_PGLITE_MODULE` com o caminho do arquivo de entrada local.

```sh
node --test tests/annual-finance.test.mjs tests/payables*.test.mjs
node tests/run-annual-arrears.mjs
node tests/run-accounts-payable.mjs
```

## Validar a automação de Sorocaba

1. Após a [configuração da coleta](#operar-a-conferência-privada-de-sorocaba), aplique a [migração da consulta beta](../supabase/migrations/20261228175623_sorocaba_payables_beta.sql) e o [ajuste do suporte global](../supabase/migrations/20261228180939_sorocaba_beta_hub_support.sql). Publique a [ponte do Hub](../supabase/functions/lyvra-hub-native/index.ts) antes da [rota](../app/api/hub/sorocaba/route.ts) e da tela.
2. Siga o [roteiro do suporte](05-fluxos.md#testar-a-automação-de-sorocaba). Verifique que uma conta comum, uma sessão vencida, uma troca de escopo ou a desativação de Sorocaba bloqueiam a leitura. Com o suporte global e uma sessão operacional de outra unidade, confirme a consulta de Sorocaba sem alterar o perfil. **Todas** deve mostrar apenas Sorocaba. Ao escolher Salto, confirme que a nova consulta usa apenas a rota de Salto.
3. Com dados de teste, confira o alerta [Cadastro incompleto](contas-a-pagar.md#cadastro-incompleto) com filtros ativos. **Ver sem fornecedor** deve limpar a seleção anterior e focar a lista. Simule duas baixas sucessivas, mantendo o total do relatório e retirando uma ocorrência por vez. Na última, confira a remoção do alerta e do filtro. Simule pausa, atraso, tentativa expirada e falha de validação com a última captura preservada. Na virada do mês em São Paulo, aguarde uma captura do novo mês. Confira que a releitura não dispara o robô.
4. Em **Simulação**, confira saldo parcial, baixa repetida, pausa da recorrência e preservação da lista diante de uma omissão. Recarregar limpa as tentativas simuladas. A captura real, a posição da outra unidade, o caixa e a DRE devem permanecer iguais.
5. Para reverter somente a consulta, restaure a interface, a rota e a ponte anteriores. Preserve a coleta e as posições privadas.

Para os testes isolados do [banco](../tests/run-sorocaba-xlsx.mjs) e do [navegador](../tests/run-clinicorp-payables-browser.mjs), instale `@electric-sql/pglite`, `playwright` e `@sparticuz/chromium` no diretório local de testes. Os cenários usam dados fictícios e dispensam login no Clinicorp. Rode `npm run build` antes dos testes da rota. Para o último comando, prepare `node_modules/.bin/next build --webpack` e mantenha `node_modules/.bin/next start --hostname 127.0.0.1 --port 3164` no mesmo ambiente local.

```sh
node --test tests/payables*.test.mjs tests/clinicorp-payables*.test.mjs tests/sorocaba-worker.test.mjs tests/sorocaba-beta-access.test.mjs
LYVRA_PGLITE_MODULE=../qa/node_modules/@electric-sql/pglite/dist/index.js node tests/run-sorocaba-xlsx.mjs
LYVRA_PGLITE_MODULE=../qa/node_modules/@electric-sql/pglite/dist/index.js node tests/run-sorocaba-payables-beta.mjs
LYVRA_BROWSER_QA=../qa node tests/run-clinicorp-payables-browser.mjs
LYVRA_BROWSER_QA=../qa node tests/run-sorocaba-position-browser.mjs
```

## Operar a conferência privada de Sorocaba

A [coleta agendada](contas-a-pagar.md#conferência-privada-de-sorocaba) funciona com o LYVRA fechado. Os passos de instalação abaixo se aplicam a um ambiente novo. Para acompanhar uma rotina ativa, consulte o estado e o histórico do passo 4.

1. Aplique a [migração original](../supabase/migrations/20261228161641_sorocaba_xlsx_worker.sql) e a de [retomada automática](../supabase/migrations/20261229132340_sorocaba_xlsx_auto_recovery.sql). Em um ambiente novo, confirme `enabled = false` em `private.sorocaba_xlsx_state`. Publique a [função do Supabase](../supabase/functions/sorocaba-xlsx-worker/index.ts) e verifique a identidade OIDC da [rota de produção da Vercel](../app/api/clinicorp/sorocaba/route.ts). Somente a execução autorizada pode obter o ticket de uso único.
2. Com a coleta desligada, teste a comunicação com `select private.dispatch_sorocaba_xlsx(true)`. O diagnóstico abre uma página vazia sem entrar no Clinicorp e só aceita resultados de disponibilidade. Consulte `latest` na tabela de estado. O valor `ready` indica navegador disponível e variáveis presentes, `credentials_missing` indica falta de configuração e `unavailable` indica falha no serviço. Se o navegador não iniciar, a resposta ao diagnóstico traz em `X-Lyvra-Probe` um código de etapa ou de falha, sem dados de acesso. O diagnóstico não altera a posição, o último sucesso nem o contador de falhas de coleta.
3. Confira as [permissões da conta de leitura](06-regras-permissoes.md#conta-de-leitura-de-sorocaba) e teste as três exportações no navegador. Se aparecer “Usuário sem permissão”, verifique a entrada Geral de Relatórios antes de revisar a senha. Defina `LYVRA_SOROCABA_XLSX_USER` e `LYVRA_SOROCABA_XLSX_PASSWORD` como variáveis privadas de produção na Vercel e faça nova implantação. Mantenha os valores fora do cliente, dos logs e do repositório.
4. Somente após autorização, o operador habilita `enabled` para acompanhar a primeira execução. O cron `lyvra_sorocaba_xlsx` verifica a elegibilidade nos minutos 07, 17, 27, 37, 47 e 57 de cada hora. A proteção de 55 minutos entre solicitações normais mantém a coleta aproximadamente horária. Verifique `latest`, `last_success`, `next_try`, `startup_failures`, `failures` e `history` na tabela de estado. Compare os totais da [posição mensal](03-dados-integracoes.md#planilhas-de-sorocaba-no-servidor) com as três consultas no Clinicorp.
5. Se o banco ou o envio da solicitação falhar antes da reserva, confira `phase = queued` e `retry_minutes` no histórico. O servidor tenta novamente após cerca de 10, 20, 40 e depois 60 minutos, conforme a disponibilidade do agendador. A tentativa vencida perde a validade antes da próxima. Não zere contadores nem reative a rotina durante essa espera.
6. Se a conclusão falhar com HTTP 502, 503, 504 ou expirar, o robô pode reenviar o resultado uma vez após um segundo com o mesmo ticket, se houver tempo de execução. Uma resposta negada ou um ticket já consumido encerra a operação. A nova tentativa de gravação não abre o navegador.
7. Três falhas de coletas já autorizadas, sem sucesso entre elas, pausam a rotina. Credenciais ausentes, bloqueio de acesso, desafio de autenticação ou unidade incorreta pausam de imediato. Para interromper manualmente, defina `enabled = false`. Preserve a última posição válida. Corrija a causa e, com autorização, zere `failures` antes de reativar.

O beta alerta sobre possível desatualização quando a coleta está pausada, a captura é de um dia anterior ou tem pelo menos duas horas. Também sinaliza uma tentativa ainda pendente ao fim dos oito minutos de validade. A tela verifica esses prazos a cada leitura, sem alterar o agendamento.

Para diagnosticar `timeout`, verifique os horários do cron e os códigos HTTP de `claim_sorocaba_xlsx` e `finish_sorocaba_xlsx`. A expiração pode ser registrada só na próxima chamada do agendador. Um erro 503 na etapa inicial pode impedir que o robô chegue ao Clinicorp. Se houver uma pausa confirmada, confira o motivo e use o diagnóstico do passo 2 antes de retomar. A atualização do agendamento preserva pausas existentes. Para voltar ao horário anterior, restaure a expressão `17 * * * *` do mesmo trabalho. Para reverter também a regra, restaure somente a definição original de `private.end_sorocaba_xlsx`, mantendo as permissões restritas e os dados privados. Não registre cabeçalhos de acesso, parâmetros privados ou conteúdo das contas.

## Preparar a coleta de Salto

A [estrutura de Salto](02-arquitetura.md#coleta-de-salto-no-beta) funciona com duas condições independentes para a recorrência. A primeira instalação deixa `enabled = false` em `private.salto_xlsx_state` e `active = false` no trabalho `lyvra_salto_xlsx`. Reaplicar a migração preserva os controles existentes.

1. Com a estrutura de Sorocaba e a sessão do Hub instaladas, aplique a [migração de Salto](../supabase/migrations/20261229135238_salto_payables_beta.sql). Confira os dois controles e a ausência de capturas criadas pela instalação. Preserve a agenda de Sorocaba.
2. Publique [a lista de operações da coleta](../supabase/functions/sorocaba-xlsx-worker/policy.ts) com a função `sorocaba-xlsx-worker` e a [ponte do Hub](../supabase/functions/lyvra-hub-native/index.ts) com as dependências compartilhadas. Mantenha a verificação OIDC do serviço de coleta e a autenticação da ponte. Publique as [rotas de leitura](../app/api/hub/salto/route.ts) e [execução](../app/api/clinicorp/salto/route.ts).
3. Em **Salto de Pirapora**, siga o [teste de simulação](05-fluxos.md#testar-a-automação-de-salto). Confira que a conta sem vínculo de suporte recebe recusa. Uma resposta marcada como Sorocaba, uma sessão vencida ou a troca de unidade deve limpar a lista anterior.
4. Para testar a comunicação sem abrir o Clinicorp, com o robô de Salto desligado, execute `select private.dispatch_salto_xlsx(true)`. Confira a conclusão em `private.salto_xlsx_state`. O diagnóstico abre apenas uma página vazia. `credentials_missing` indica configuração incompleta ou incompatível, `ready` indica navegador e configuração disponíveis. Nenhum desses resultados comprova um login ou uma coleta.
5. Confirme a [conta somente de leitura](06-regras-permissoes.md#conta-de-leitura-de-salto) e a identificação da clínica. Defina em produção as variáveis privadas `LYVRA_SALTO_XLSX_USER`, `LYVRA_SALTO_XLSX_PASSWORD` e `LYVRA_SALTO_XLSX_TITLE`. Use o título exato exibido após login na página do relatório, incluindo o prefixo `CLINICORP - `. Se o título for genérico ou indistinguível do de Sorocaba, mantenha a coleta desligada. Publique novamente e repita o diagnóstico. Não grave segredos nem planilhas no repositório.
6. Na homologação, compare **Todos**, **Pago** e **Contas a Pagar** do mesmo mês de Salto, validando colunas, datas, quantidades, somas e fornecedores vazios. Com autorização e o agendamento ainda inativo, habilite apenas o coletor de Salto para uma coleta acompanhada pelo servidor. Use `private.dispatch_salto_xlsx()`. Confira `last_success`, `latest`, a competência em `private.salto_xlsx_reports` e os totais no beta. Se a conferência falhar, desligue a coleta e investigue.
7. Só depois de validar a primeira captura, ative o trabalho existente de Salto e confira o próximo ciclo com o LYVRA fechado. Ele verifica a elegibilidade nos minutos 02, 12, 22, 32, 42 e 52. O intervalo normal entre coletas é aproximadamente uma hora. A [recuperação](contas-a-pagar.md#retomada-automática) e o histórico são independentes dos de Sorocaba. Para suspender Salto, desative apenas esse trabalho e o respectivo `enabled`, mantendo a última posição privada.

O [teste isolado](../tests/run-salto-payables-beta.mjs) instala as duas unidades em uma base temporária e verifica permissões, dupla instalação, tokens, falhas e manutenção dos totais. Execute junto com os [testes de Sorocaba](#validar-a-automação-de-sorocaba).

```sh
LYVRA_PGLITE_MODULE=../qa/node_modules/@electric-sql/pglite/dist/index.js node tests/run-salto-payables-beta.mjs
```

## Piloto de NFS-e de Sorocaba

Siga o [roteiro de implantação](nfse-sorocaba.md#implantação-e-conferência). O validador de identidade da própria função substitui a verificação JWT padrão do gateway exclusivamente na função `nfse-sorocaba`. A rotação do segredo de serviço exige desconectar a credencial e autorizar a conexão novamente. Se a consulta receber limite de frequência, respeite a espera, inclusive ao trocar o certificado.

```sh
node --test tests/nfse-*.test.mjs
LYVRA_PGLITE_MODULE=../qa/node_modules/@electric-sql/pglite/dist/index.js node tests/run-nfse-sorocaba.mjs
```

Para suspender as novas consultas, use **Desconectar** no beta. Para manutenção, também é possível pausar o trabalho `lyvra_nfse_sorocaba_beta` sem apagar o histórico.

## Recuperação dos checkouts e dos relatórios

Aplique as migrações de 02/01/2027 em ordem. Verifique a [janela de execução](../supabase/migrations/20270102210637_checkout_recovery_window.sql), a [ordem das competências](../supabase/migrations/20270102210739_checkout_recent_first.sql) e os [totais do lote](../supabase/migrations/20270102210952_checkout_bulk_reconciliation.sql). O limite de 50 segundos é local à função pública de aplicação da janela. O relógio do mês corrente continua em 15 minutos, o do mês anterior em três horas e os demais em 24 horas. A fila prioriza o mês anterior quando sua leitura vence. Confira os horários de checkout_sources e checkout_windows por unidade. Só considere o mês atualizado após a transação concluir sem erro.

Para reproduzir sem dados reais, rode node tests/run-checkout-recovery.mjs e node tests/run-reminder-billing-notice.mjs com PGlite. Rode os testes do coletor e do navegador descritos acima. Verifique falha de cobrança e troca de data sem disparar mensagens. A gravação de uma captura admite duas repetições por falha transitória com o mesmo ticket e o tempo restante da rota. Não repita o login.

Para reverter, restaure as definições anteriores das duas funções privadas de checkout e o limite original com ALTER FUNCTION public.apply_checkout_window(uuid,date,jsonb,integer) RESET statement_timeout seguido de NOTIFY pgrst, 'reload schema'. Restaure a versão anterior da interface e do coletor antes de remover as funções v2 pública e privada, nessa ordem. Preserve os comprovantes, históricos e posições salvas.

## Como localizar um XLSX recusado

Em caso de invalid_report após uma consulta autorizada, confira X-Lyvra-Probe na resposta do serviço. O prefixo xlsx seguido de all, open ou paid identifica o relatório. O último trecho indica qual verificação recusou a planilha, como supplier para fornecedor, sum para soma ou occurrence para lançamento sem correspondência. O diagnóstico não traz valores nem conteúdo das células e não dispensa a conferência no Clinicorp. Corrija a origem ou o leitor antes da próxima validação. Para reverter, restaure o leitor e o serviço da versão anterior juntos.

## Conferir valores zerados no beta

Execute `node --test tests/clinicorp-payables-xlsx.test.mjs` e `node tests/run-sorocaba-xlsx.mjs`. Confira a aceitação de um lote misto, inclusive com repetições, e a rejeição de um lote todo zerado. Confirme que a posição anterior permanece em caso de divergência e que o painel destaca as linhas para revisão. Ao reverter, mantenha o leitor de posições compatível com linhas já coletadas.
