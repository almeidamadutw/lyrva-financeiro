# Regras de negócio e permissões

## Perfis
O código declara `membro`, `gestora`, `ceo` e `suporte`. O conjunto de telas é filtrado pelo perfil/área operacional; a permissão real também deve ser aplicada pelo backend e por RLS. Cada usuário acessa unidades autorizadas.

### Perfil Financeiro

- O perfil **Financeiro** mantém o papel interno `membro`. Ele reúne as rotinas de Lembretes, Cobranças e Notas fiscais nas unidades ativas concedidas à conta. Os [códigos anteriores de área](03-dados-integracoes.md#perfil-operacional-do-financeiro) continuam válidos para os membros dessas rotinas.
- A mesma conta pode consultar vencimentos, trabalhar a régua e anexar o comprovante de envio de uma nota autorizada. Cada ação mantém o registro de quem a realizou. Só o Financeiro ativo e vinculado à unidade pode [aprovar outro pagador](lembretes-vencimento.md#aprovar-o-lembrete-de-um-boleto) ou solicitar uma nova consulta de pagamento na lista. A autorização se restringe ao boleto e ao celular da ficha conferida.
- O perfil não concede poderes de Gestora, CEO ou Suporte. As decisões em **Aprovações** continuam restritas a Gestora e CEO. **Diárias** preserva a liberação específica da conta por unidade.

## Parcela e cobrança
- O lembrete é preparado para **o próprio dia do vencimento (D0)**, no fuso `America/Sao_Paulo`. A tarefa, a lista e a pré-conferência usam a mesma data. A rotina diária só envia para unidades autorizadas e dentro da janela configurada.
- A [alternativa de telefone do boleto](lembretes-vencimento.md#telefone-do-boleto) exige falha de entrega confirmada, número diferente e CPF ou CNPJ do mesmo pagador. O telefone alternativo é conferido apenas no servidor. A interface mostra somente os quatro últimos dígitos.
- O lembrete ao paciente não inclui valor, número da parcela, arquivo ou link de pagamento. Esses dados e o boleto ficam para o atendimento somente quando o paciente solicitar. A tabela interna pode mostrar o valor para conferência da equipe.
- O início da cobrança permanece em **D+3 dias úteis**. Preparar o lembrete de vencimento não altera as carteiras, os prazos nem o histórico de cobrança.
- A [carteira](04-funcionalidades.md#régua-de-cobrança) considera todos os vencidos em aberto na mesma unidade, inclusive os que aguardam D+3. Esses boletos contribuem para o saldo quando conferidos e aguardam a liberação para contato. Um vencido em cada unidade representa dois vínculos na régua, mesmo na visão consolidada.
- Pagamento informado por telefone **não** é baixa confirmada.
- Pagamento efetivo do Clinicorp requer marcadores de confirmação e identidade da parcela.
- Cancelados, quitados e status externos conflitantes exigem conferência e não cobrança automática.
- Um título pago cancela tarefas futuras de cobrança e lembrete daquele título.

### Prazos e próxima ação

O primeiro contato respeita a data de liberação registrada no caso, em **D+3 dias úteis**. Os demais prazos usam dias corridos a partir do vencimento, sempre respeitando a data de liberação. O relógio segue São Paulo. A [fila de ações](04-funcionalidades.md#ações-até-hoje) orienta a equipe. Nenhuma dessas sugestões envia mensagem ou carta, registra contato, cria acordo ou encaminha um boleto a protesto.

| Prazo | Orientação interna |
| --- | --- |
| D+3 úteis | Iniciar a primeira cobrança. |
| D+7 | Retomar a cobrança ou iniciá-la se ainda faltar a primeira tentativa. |
| D+15 | Ligar para o paciente. |
| D+30 | Avaliar a necessidade de notificação formal. |
| D+45 | Rever a proposta de renegociação. |
| D+60 | Conferir o histórico e os canais da carta com AR. |
| D+90 | Revisar a documentação e o contrato com o jurídico. Após 90 dias, acompanhar o caso individualmente. |

A data combinada de retorno ou promessa prevalece sobre o calendário sugerido. Um pagamento informado aguarda a confirmação no Clinicorp. Um saldo sem conferência, uma negociação, um acordo vinculado, um contato em outro boleto ou uma etapa de AR ou protesto exigem acompanhamento próprio. Confira a situação na ficha. Uma tentativa registrada na faixa atual permite avançar para o próximo prazo quando não houver uma dessas situações.

O filtro de responsável não muda a atribuição do caso nem concede acesso à unidade. A equipe só registra interações nas unidades autorizadas e com o título conferido. Os prazos preservam as condições específicas de [carta de AR e protesto](#carta-de-ar-e-protesto).

### Carta de AR e protesto

As carteiras exigem conta ativa de membro, gestora ou CEO com vínculo à unidade. Suporte fica fora desse acesso. Para registrar [AR e protesto](renegociacoes.md#carta-de-ar-e-protesto) em **Para renegociar**, o servidor também confere a permissão de cobrança, a existência de pelo menos dois vencidos, o prazo do boleto escolhido e a validação desse título no Clinicorp nos últimos cinco minutos.

A carta física exige falta de retorno ou indisponibilidade registrada nos dois WhatsApps e no e-mail. Visualização no WhatsApp dispensa a carta física. Resposta em qualquer canal interrompe novos encaminhamentos. O envio para protesto e a confirmação são registros distintos por boleto. Na régua de um vencido, o resultado **Título protestado** continua disponível.

### Retomadas de pagamento

O acesso exige perfil financeiro ou de gestão ativo, unidade autorizada e ausência de papel de suporte. A gravação também exige permissão operacional na régua. Consultas e alterações validam a unidade no servidor. O usuário autenticado registra o contato e o fechamento. A autoria do acordo antigo fica separada da pessoa que o conferiu.

Uma baixa manual precisa de data e justificativa. O primeiro boleto pago identifica a retomada por acordo. As parcelas seguintes alimentam os recebimentos e atrasos. A restrição de uso único vale para os títulos de origem e destino dentro da unidade. Veja [Renegociações](renegociacoes.md).

## Unidade e identidade
- Separação obrigatória por unidade.
- Identificação por ID externo/CPF quando aplicável; não associar parcelas apenas por coincidência de valores e datas.
- Valores divergentes ficam com sinalização de conferência, sem mascarar indicadores parciais.

## Auditoria
Registrar ator, momento e desfecho de contato. Alterações de acesso e correções financeiras devem ser rastreáveis e respeitar autorização.

## Fiscal
A emissão exige que o Clinicorp devolva o status de autorização e a identificação da NFS-e vinculada ao mesmo paciente e unidade. A situação permanece em aberto enquanto aguarda confirmação. A marcação manual de emissão é bloqueada.

A conferência usa boletos com pagamento confirmado no Clinicorp. A data da baixa vem da confirmação, com a data de recebimento como alternativa quando a confirmação veio sem data. Os dias aguardando emissão são contados desde a baixa, no calendário de São Paulo. A NFS-e é vinculada pela referência exata da parcela, pelo paciente e pela unidade. O histórico de negociação pertence ao boleto.

O registro de **Enviado ao paciente** exige uma NFS-e autorizada e um print do PDF enviado. Os membros do Financeiro, a Gestora ou o CEO registram o envio nas unidades atribuídas. O histórico guarda usuário, horário e comprovante em armazenamento privado. A evidência fica vinculada ao identificador da NF autorizada. Os perfis financeiros consultam somente as unidades a que têm acesso.

## Diárias e pagamentos de profissionais

- Gestora e CEO acessam o módulo nas unidades ativas que já têm atribuídas. Membros do Financeiro e contas de Suporte operam Diárias nas unidades atribuídas que também tenham liberação para essa conta em `private.professional_pay_operators`. As tabelas e RPCs verificam esse acesso no banco.
- A fila de **Aprovações** e a decisão de aprovar são restritas aos perfis ativos **Gestora** e **CEO** nas unidades que cada conta acessa. Uma aprovação libera a baixa e registra responsável e data. A validação do comparecimento envia o lançamento à fila.
- Cada profissional tem uma linha por data e unidade. Um dia em branco indica ausência de lançamento. Uma pendência pode registrar os vistos já conferidos e fica fora do total a pagar.
- O cadastro fica ativo entre competências. Arquivar ou reativar exige acesso ao módulo na unidade. Novos lançamentos exigem cadastro ativo. Os lançamentos já existentes continuam disponíveis para conferência, aprovação e registro de pagamento.
- A assinatura no tablet registra o comparecimento na data atual do fuso de São Paulo. A sessão deve ter acesso a Diárias na unidade e o cadastro do profissional precisa estar ativo. Uma nova assinatura é aceita em um dia em branco ou em um lançamento pendente. A primeira assinatura fica vinculada ao dia, inclusive no histórico de um lançamento cancelado. A consulta à imagem exige acesso ao mesmo módulo e unidade.
- A assinatura preenche o visto do profissional. A validação da diária exige o visto do financeiro e a conferência do valor. A conferência pela folha física exige registrar os dois vistos no formulário. O sistema seleciona a regra vigente na data. Na modalidade diária, planejamento selecionado tem prioridade, seguido da diária especial de sábado, quando configurada, e da diária comum. Procedimento e entrega exigem valor e descrição do serviço.
- O banco recalcula os itens da calculadora e confere o total enviado. Em entregas tabeladas, cada valor unitário precisa corresponder à regra vigente. Entregas sem tabela e pendências antigas por procedimento com valor avulso mantêm a opção manual.
- **Valor fixo por serviço do dia** aceita um serviço tabelado por lançamento diário na unidade. O valor independe da quantidade de atendimentos e é conferido pela regra vigente no banco. Dias sem serviço com valor confirmado podem ficar pendentes e ficam fora do valor a pagar e da fila de aprovação até a validação.
- Procedimentos sugerem o último valor unitário validado ou pago do mesmo nome para o profissional naquela unidade. Um valor ajustado passa a ser sugerido após validação. Pendências e cancelamentos ficam fora das sugestões.
- Alterações de regra preservam a versão aplicada em cada diária validada. Se a regra mudar durante uma conferência, o responsável precisa reabrir o dia e conferir o novo valor.
- O estado **Pago** exige um lançamento validado, aprovado e com a data efetiva do pagamento. O pagamento é realizado fora do módulo. Lançamentos pagos antes da implantação ficam preservados para auditoria. Os lançamentos validados ainda em aberto entram na fila. Reabrir um lançamento exige motivo, remove a aprovação anterior e requer nova conferência do visto financeiro.

## Controle de Entrada de Vendas
O serviço de conciliação chama `match_programmed_entry_receipts` pela API com o papel `anon` e uma credencial adicional do AVERA. A função valida a credencial contra o resumo SHA-256 privado antes de consultar qualquer pagamento. Sem configuração válida, o acesso é recusado. A chave pública do projeto por si só não permite a consulta. A função só lê as correspondências exatas. Confira as [permissões da equipe](entrada-de-vendas.md).

## Central de Suporte do CEO Club Hub

O acesso operacional pelo Hub troca um código de uso único por uma sessão do LYVRA, preservando o UUID nativo usado na auditoria. O LYVRA confere o perfil ativo e a correspondência de papel e unidades antes de abrir o painel. A sessão local permanece vinculada ao acesso do Hub, com renovação curta e revogação local. O navegador recebe somente o token de acesso temporário para consultas autorizadas ao Supabase.

Durante a homologação, as contas legadas continuam disponíveis. O corte exige vínculos aprovados para os perfis ativos, teste com uma sessão real e a mesma verificação de sessão nos serviços que utilizam o token do LYVRA fora do PostgREST.

O servidor da Central valida a sessão ativa do suporte. O LYVRA verifica uma credencial dedicada da Central e aplica o escopo de unidades a cada ação. A referência do operador identifica a conta do Hub. O teste interno exige as duas unidades porque o envio usa o contato comercial da outra unidade. O destinatário, o conteúdo e o arquivo são definidos no servidor. Os papéis operacionais do financeiro continuam próprios do LYVRA.

Convite e recuperação de contas operacionais pelo Hub exigem um chamado aprovado em execução para o mesmo usuário e as unidades solicitadas. A ação e o resultado são registrados no chamado. Os códigos continuam restritos à caixa responsável pela unidade. O usuário conclui a ativação ou troca de senha na área de acesso do Hub.

## Distratos

- Membros, gestoras e direção com perfil ativo só podem ler e registrar distratos nas unidades ativas vinculadas à conta. O servidor verifica a permissão a cada operação. Suporte e acesso anônimo ficam bloqueados. A unidade de um cadastro salvo é fixa.
- Um acerto com valor exige forma de pagamento e de 1 a 360 parcelas positivas. Os centavos excedentes vão para as primeiras parcelas. A soma deve corresponder ao total. A baixa é individual e o saldo soma as parcelas em aberto.
- As datas de cancelamento, assinatura e baixa não podem ser futuras. Apenas parcelas em aberto com vencimento anterior ao dia atual de São Paulo contam como vencidas. Sem valor a acertar, basta a assinatura para concluir.
- O registro manual não executa transação bancária, não muda a régua de cobrança e não dispara mensagens.

## Pacientes e conferência

A consulta paginada usa `security invoker` e mantém as políticas de acesso por unidade. O papel anônimo não tem permissão para executar a função. O motivo fiscal é informativo. Consultar o aviso ou concluir uma tarefa não confirma um pagamento, não emite nota e não autoriza o envio de um lembrete.

## Conferência de checkout

A leitura e as marcações exigem conta ativa, unidade autorizada e perfil CEO, Gestora ou Financeiro, incluindo as áreas operacionais anteriores. Suporte fica sem acesso. O banco confere a revisão e registra autor, campo, horário e alteração. O contrato do orçamento exige conferência própria. Ausência de marcação na ficha do NEZVA significa que a assinatura ainda precisa de conferência.

Uma diferença de valor isolada não basta para abrir o caso. Além da [classificação automática](03-dados-integracoes.md#classificação-automática), a lista **Em aberto** aceita confirmação do Financeiro ou correspondência validada com o relatório. A rotina respeita a alteração manual da situação. Conferir o contrato, por si só, não muda a classificação. A equipe pode corrigir a situação sem perder a referência ao relatório. A conferência preserva pagamentos, cobranças, acordos, notas fiscais e documentos originais.

## Suporte e produtividade

A autorização do beta depende de `user.isSupport` verdadeiro no Hub e da correspondência com a sessão nativa. A aplicação faz uma nova validação ao entrar e a cada minuto durante o teste. A URL, o nome e o papel local isolado não concedem acesso. A simulação não altera concessões, não recebe o token financeiro e não envia arquivos, mensagens ou solicitações de baixa ao Clinicorp.

O Hub autoriza cada consulta da equipe. O banco do LYVRA exige a credencial do conector mesmo com chave pública, valida a unidade e o vínculo ativo de cada pessoa e exclui o papel nativo de suporte. O Hub também exclui contas de suporte com outro papel nativo. A leitura direta dos registros privados de tarefas e de pedidos de atualização de pagamento fica bloqueada. O pedido de atualização exige a sessão autenticada e os controles da fila para unidade, tarefa e vencimento. A contagem utiliza a autora autenticada, sem inferir autoria pela pessoa responsável pela fila.

## Fechamento por unidade

| Perfil | Ações |
| --- | --- |
| Financeiro, incluindo perfis financeiros anteriores | Consultar a conferência, as despesas e o movimento de caixa nas unidades autorizadas. Conferir versões e baixar o PDF. Diárias dependem da permissão específica, inclusive em versões fechadas. |
| Gestora e CEO | Consultar também os saldos inicial e final, a base gerencial e o lucro líquido. Revisar a base e confirmar o fechamento nas unidades vinculadas. A reabertura exige motivo. Somente a gestão vê os textos internos. |
| Suporte no beta | Simular o fluxo completo localmente. O perfil de suporte técnico não recebe autorização de fechamento real. |

A confirmação exige competência encerrada no horário de São Paulo, cobertura dos dias de lançamento, recebimentos sem conflitos identificados, acesso aos blocos e checkouts sincronizados após o fim do mês sem erro ativo. O relatório de caixa da unidade deve cobrir o mês até o último dia e vir de uma consulta iniciada após a virada do mês em São Paulo, sem falha ou divergência de entradas em análise. Pendências de trabalho, como boletos vencidos ou diárias aguardando aprovação, podem constar do relatório. A conferência humana do extrato continua necessária. Se os valores ou a revisão mudarem, atualize antes de tentar novamente.

O registro preserva o relatório daquela consulta. Ele não paga diárias, altera títulos, emite notas, envia mensagens ou interrompe a sincronização.

### Base gerencial e histórico

- O banco confere a sessão ativa, a unidade e o papel de gestão para salvar a base. O mês precisa estar aberto. Cada alteração gera uma nova revisão com autoria e data. O servidor recusa uma revisão desatualizada.
- O cálculo automático por unidade dispensa a confirmação mensal da receita. A confirmação do fechamento continua a cargo da gestão. Cada versão mantém os dados disponíveis quando foi salva, inclusive as anteriores à automação.
- O saldo inicial e a substituição manual da receita são opcionais. A substituição vale só para a unidade e o mês escolhidos. Zero é um valor explícito. Salvar o campo vazio restabelece a apuração automática, sem alterar o caixa ou o Clinicorp. Apenas o saldo inicial pode ser negativo. Custos adicionais ou exclusões maiores que zero exigem justificativa de até 400 caracteres. As exclusões têm como limite o total das despesas identificadas para a competência. Se uma atualização posterior reduzir esse total abaixo das exclusões, revise a base para voltar a apurar o resultado.
- O banco retira a base gerencial das respostas aos demais perfis, inclusive no histórico. A geração do PDF usa os dados autorizados para quem consulta. A importação do Clinicorp continua independente dos ajustes e segue restrita ao serviço.

## Acesso à DRE

A [consulta da DRE](../supabase/migrations/20261223183555_automatic_revenue.sql) exige sessão autenticada, perfil ativo de gestora ou CEO e área `management`. O servidor aplica `checkout_units` e `ra_allowed` para cada unidade ativa. Quem tem vínculo com uma unidade vê apenas essa unidade, inclusive no PDF. A comparação e o consolidado exigem acesso às duas.

O perfil comum do Financeiro e o suporte técnico não podem consultar a DRE real. No [modo beta](04-funcionalidades.md#modo-beta), o suporte testa o fluxo com dados fictícios. A DRE é somente leitura. Revisões de receita, custos e exclusões seguem as [regras do fechamento](#base-gerencial-e-histórico). A consulta omite autoria, justificativas, saldo inicial, procedimentos individuais e conteúdo das versões salvas. A [tabela de produção](03-dados-integracoes.md#receita-automática-do-clinicorp) tem acesso direto revogado para os perfis do aplicativo. A sincronização usa as funções restritas ao serviço.

## Metas e calendário do Financeiro

O Financeiro, a gestora e a CEO consultam e registram apenas nas respectivas unidades autorizadas. O suporte simula as funções no beta. O relógio de referência é o de São Paulo. Conclusão e reabertura exigem uma unidade, uma data já alcançada e a versão atual do item. O histórico conserva as ações anteriores. Marcar uma rotina apenas atesta o trabalho no calendário, sem pagar contas, enviar relatórios ou alterar o fechamento.

O calendário diário inclui fins de semana. A regra de primeiro dia útil pula sábados, domingos e os feriados fixos de 1º de janeiro, 1º de maio e 2 de novembro que podem coincidir com o primeiro dia de semana. Confira feriados locais e móveis separadamente. O último dia é o último dia corrido do mês.

| Objetivo de 100% | Critério verificável |
| --- | --- |
| Pacientes acompanhados | Pacientes com ao menos um boleto liberado e registro de acompanhamento com autoria em título aberto elegível. Inclui análise, interação de cobrança ou evento de AR e protesto associado. |
| Dois ou mais vencidos | Pacientes com ao menos um boleto liberado e dois ou mais vencidos em aberto na unidade. O numerador exige análise explícita em título elegível desde segunda-feira. |
| Mais de 90 dias | Pacientes com um título elegível além de 90 dias e análise explícita em pelo menos um desses títulos desde o respectivo 91º dia. |
| Contatos com canal | Tentativas e contatos registrados com autoria no mês e canal de atendimento válido, sobre o total dessas tentativas e contatos salvos, inclusive em títulos já fechados. |

As três primeiras metas contam cada paciente uma vez por unidade. Os pacientes que ainda aguardam liberação de todos os títulos aparecem à parte. Uma análise exige título aberto com saldo conferido. A primeira análise do dia no boleto preserva a autoria mesmo que outra pessoa clique depois. Ela mantém a situação, o saldo e a próxima ação. As metas ficam sem resultado quando o denominador é zero. Uma única pendência impede mostrar 100%.

A equipe confere os contatos feitos fora do sistema, a quitação dos acordos, a evolução da inadimplência e a classificação dos encargos evitáveis. A ausência de registros não comprova que houve zero encargos ou que todas as ações externas foram registradas.

## Acesso ao painel anual

As duas abas do [Painel anual](painel-anual.md) seguem o [acesso à DRE](#acesso-à-dre). A gestora e a CEO consultam as unidades autorizadas. O consolidado exige as duas unidades no filtro e na resposta do servidor. A sessão do Financeiro comum fica fora dessa consulta. O suporte testa com os exemplos do beta. Os arquivos seguem as mesmas permissões da tela.

- A margem acumulada divide o resultado líquido acumulado pela receita acumulada. Se faltar um valor, fica pendente o indicador que depende dele. Receita zero deixa a margem indisponível.
- A [carteira em atraso](inadimplencia-anual.md) considera os boletos vencidos verificados na unidade. O saldo final incorpora novos atrasos, deduz recebimentos, renegociações, descontos e cancelamentos e aplica ajustes com sinal. Entre meses, somam-se somente os movimentos. No consolidado da mesma data de referência, somam-se os saldos das unidades.
- Apenas a recuperação com recebimento comprovado entra em **Recebido**. Um acordo, desconto ou ajuste não comprova entrada de dinheiro. Os saldos automáticos da carteira são independentes das versões aprovadas em **Fechamento mensal**.

## Contas a pagar e compras

A [consulta de contas](03-dados-integracoes.md#dados-de-contas-a-pagar) usa `checkout_units` para limitar o acesso do Financeiro, da gestora e da CEO às unidades ativas autorizadas. O suporte usa o beta. O saldo atual de caixa fica restrito à gestão e exige saldo de abertura, dados até hoje e ausência de falha ou divergência de entradas.

- Confirmar uma posição ou conferir uma compra exige uma única unidade e a revisão atual. O banco registra autoria e horário. Uma gravação concorrente exige nova leitura.
- A posição de contas em aberto substitui a anterior para consulta e preserva as revisões. Repetir a mesma lista na mesma ordem no mesmo dia de São Paulo evita uma revisão duplicada. Uma lista vazia é recusada. Juros e multa em branco ficam indisponíveis. Zero informado vale como zero.
- Para conferir ou reabrir um pedido, a última leitura da unidade deve ter menos de 24 horas, estar sem falha e incluir esse pedido. A conferência exige uma referência. A reabertura preserva a versão anterior e permite uma nova conferência.
- Nenhuma dessas ações realiza pagamentos ou altera o Clinicorp, o STERYA, as despesas do fechamento ou a DRE. As tabelas de posição, compras, previsões e classificações têm acesso direto revogado para os clientes.

A [consulta real de Sorocaba](05-fluxos.md#testar-a-automação-de-sorocaba) exige modo beta, suporte global confirmado pelo Hub, sessão válida e unidade Sorocaba ativa. A cada leitura, o servidor revalida a identidade, o perfil e as unidades operacionais da sessão. A unidade habitual do perfil pode ser outra. Esse acesso mantém as permissões fora do beta intactas. **Todas** mantém o escopo em Sorocaba. A [consulta de Salto](05-fluxos.md#testar-a-automação-de-salto) exige o mesmo suporte global e a unidade Salto de Pirapora ativa. A resposta de uma unidade não pode preencher a outra.

O acesso é somente de leitura. As funções `get_sorocaba_payables_beta` e `get_salto_payables_beta` são restritas ao servidor. O navegador não escolhe o mês nem envia comandos ao robô. A consulta não concede acesso à DRE real.

A simulação usa dados fictícios, dispensa credenciais do Clinicorp e não grava em produção. Falha de validação ou omissão de um título do mês preserva toda a posição anterior.

### Conta de leitura de Salto

Use uma conta dedicada à consulta de Salto, com as mesmas [permissões mínimas](#conta-de-leitura-de-sorocaba) verificadas para Sorocaba. Confirme o nome exato da unidade no título da página autenticada. A [configuração de Salto](07-operacao-testes.md#preparar-a-coleta-de-salto) é independente. A rota rejeita o título conhecido de Sorocaba e não recorre às credenciais de outra unidade. A simulação dispensa qualquer conta de leitura.

### Conta de leitura de Sorocaba

No Clinicorp, abra **Usuários e Permissões → Configurações de permissão** na conta dedicada de Sorocaba. Em **Relatórios**, mantenha apenas **Geral** e **Financeiro - Contas a Pagar**. A primeira opção libera a entrada no menu. A segunda libera o relatório. Mantenha o módulo operacional Financeiro e todos os outros grupos desmarcados. Depois de salvar, reabra o cadastro e verifique o menu pela conta dedicada. O único relatório disponível deve ser **Contas a Pagar**.

A [conferência privada](02-arquitetura.md#conferência-privada-de-sorocaba) exige conta dedicada com leitura autorizada em Sorocaba. O Supabase valida a identidade OIDC da implantação de produção da Vercel e restringe a conclusão a um ticket de uso único. As tabelas privadas ficam fora do acesso direto dos clientes. O suporte não recebe credenciais, sessão ou planilhas pela interface. Um desafio de acesso interrompe a tentativa sem nova submissão de senha. A [retomada automática](contas-a-pagar.md#retomada-automática) não habilita uma conta pausada, não libera uma unidade inativa e não substitui a autorização para cada execução. A falha de comunicação antes de uma reserva preserva as falhas anteriores de coletas já iniciadas.

## Certificado fiscal do beta

O [piloto de Sorocaba](nfse-sorocaba.md) exige suporte global confirmado pelo Hub e sessão nativa válida. A rota fixa o emissor no servidor. Não aceita um CNPJ, uma unidade ou um cursor enviados pelo navegador. A ativação exige consentimento explícito e primeira consulta válida. A desconexão elimina a credencial do cofre e invalida a reserva em curso. Cada conexão e desconexão registra a conta e o horário. Somente o processador com a autorização de uso único pode recuperar a credencial para consulta agendada. O beta não permite emissão, cancelamento nem baixa financeira.

## Consulta de falhas e recuperação

A consulta de falha de cobrança exige perfil ativo e acesso à unidade dentro da mesma janela da consulta original. A função pública usa os privilégios de quem chama. O cálculo privado restringe os resultados ao mesmo escopo. Nenhum novo acesso a mensagens, payloads ou números de telefone foi concedido.

A atualização de checkouts continua restrita ao serviço. O limite de 50 segundos vale exclusivamente para a chamada de gravação de janela, abaixo dos 60 segundos da requisição. A coleta de contas a pagar mantém as contas separadas, a pausa por falha de autenticação e o bloqueio por unidade divergente.

## Valor zerado na consulta automática

O valor zero em uma linha exige conciliação e saldo total em aberto positivo. O alerta mantém as permissões do beta e não autoriza baixas, alterações de caixa ou edições no Clinicorp.
