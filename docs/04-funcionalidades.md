# Telas e funcionalidades

Menu identificado em `components/lyvra-app.tsx`:

| Tela | Objetivo | Estado |
| --- | --- | --- |
| Visão geral | Indicadores e prioridades do financeiro | Implementada no frontend |
| [Visão geral → Metas e rotinas](#metas-e-rotinas) | Acompanhar as entregas da unidade e análises da carteira | Financeiro, gestão e direção |
| Visão geral → Tarefas | Acompanhar a antiga Jornada financeira por prazo e responsável | Acessível também pelo sino |
| [Contas a pagar](#contas-a-pagar) | Conferir previsão, pagamentos, títulos em aberto e compras do STERYA | Financeiro, gestão e direção |
| [Painel anual](#painel-anual) | Comparar resultado e inadimplência por unidade e período | Gestora e CEO |
| Lembretes de boleto | Conferir boletos que vencem na data selecionada | Regra do próprio dia, conferência individual e rotina diária por unidade |
| [Checkouts](05-fluxos.md#conferir-checkouts) | Acompanhar lançamentos parciais e orçamentos que exigem conferência | Conciliação automática por unidade, observação e situação do contrato |
| Notas fiscais | Conferir os boletos pagos, a emissão da NFS-e e o envio ao paciente | Uma lista com filtros por paciente, mês da baixa, situação da nota, negociação e envio |
| [Renegociações](renegociacoes.md) | Atender pacientes com dois ou mais vencidos, registrar AR e protesto e acompanhar acordos | Implementada |
| Régua de cobrança | Acompanhar o único boleto vencido de cada paciente na unidade | Implementada |
| Gráficos | Para renegociar, dívida renegociada, quitados em atraso | Implementada com critérios descritos no README |
| Diárias | Conferir folha de ponto mensal, regras de remuneração, pendências e pagamentos de profissionais | Implementada para perfis autorizados por unidade |
| Pacientes | Buscar, conferir cadastro e situação financeira | Implementada |
| Importar planilha | Entrada assistida de registros com conferência | Presente no sistema |

Em **Pacientes** e na lista de profissionais de **Diárias**, os nomes aparecem de A a Z, seguindo o português brasileiro.

### Financeiro

Com o perfil **Financeiro**, a equipe alterna entre **Contas a pagar**, **Lembretes de boleto**, **Checkouts**, **Régua de cobrança**, **Renegociações** e **Notas fiscais** no mesmo menu. O filtro de unidade delimita os registros disponíveis. Os acessos anteriores continuam compatíveis. Veja [como operar](05-fluxos.md#rotina-do-financeiro) e [quais ações exigem outra permissão](06-regras-permissoes.md#perfil-financeiro).

### Lembretes de boleto

A lista reúne os boletos com vencimento na data selecionada e oferece a prévia do lembrete para o próprio dia. **Conferir no Clinicorp** consulta a situação e a identidade do pagador. A rotina diária prioriza o celular da ficha e pode usar o [telefone do boleto](lembretes-vencimento.md#telefone-do-boleto) após confirmar o pagador. Outro pagador fica no filtro **Conferir pagador**. O Financeiro pode [aprovar o envio automático por boleto](lembretes-vencimento.md#aprovar-o-lembrete-de-um-boleto). Após 12 horas sem confirmação da fonte, a lista oferece **Atualizar pagamento no LYVRA**. O [piloto](lembretes-vencimento.md#conferência-e-envio-piloto) habilita a tentativa para um único boleto autorizado e exibe a confirmação de entrega.

O valor continua disponível para conferência interna na tabela. A mensagem ao paciente não inclui valor, número da parcela, arquivo ou link de pagamento. O boleto e seus dados ficam para o atendimento quando o paciente solicitar. Veja [a regra e os limites](lembretes-vencimento.md).

### Checkouts

A tela abre em **Em aberto**. O filtro **Todas as origens** separa os registros conforme a indicação em cada ficha.

| Filtro | Como interpretar |
| --- | --- |
| Cálculo do LYVRA | **Parcial identificado pelo LYVRA** indica que o sistema cruzou o orçamento e os lançamentos. Confirme no Clinicorp se houver dúvida. |
| Sinal do Clinicorp | **Parcial sinalizado pelo Clinicorp** indica que a fonte marcou o lançamento como parcial. |
| Relatório | A ficha mostra a data da conferência e as datas registradas no relatório de Pagamentos parciais. |
| Equipe | A equipe registrou a situação diretamente no LYVRA. |
| Triagem | **Para conferir** reúne os casos sem checkout localizado, com dados insuficientes ou enviados para revisão. |

**Concluídos** permite corrigir a situação enquanto houver diferença na fonte. A busca aceita paciente ou número do orçamento. Os filtros incluem mês da aprovação, observação e contrato. Sem orçamento localizado, vale o mês do lançamento e a observação aparece como **indisponível**, separada de **Sem observação**.

### Régua de cobrança

| Boletos vencidos em aberto por paciente na unidade | Onde acompanhar | Responsável padrão |
| --- | --- | --- |
| Um | **Régua de cobrança** | Duda |
| Dois ou mais | **Renegociações → Para renegociar** | Daiane |

O topo mostra o saldo de todos os meses da carteira, os pacientes e os boletos. Os títulos **Em conferência** entram na contagem e ficam fora da soma até a validação. Nesse caso o saldo é parcial. Em **Para renegociar**, expanda o paciente para ver cada boleto. O total do paciente continua visível mesmo quando só parte dos boletos corresponde aos filtros.

**Carteira** inclui os vencidos que aguardam o prazo de contato. As outras abas mostram os casos liberados. **Primeiro contato** reúne quem ainda aguarda a primeira abordagem e **Hoje** mostra quem aguarda resposta. Em caso de empate na data de entrada, os nomes aparecem de A a Z. **Promessas** segue a data combinada, **Negociações** prioriza atualizações recentes e **Protestados** reúne títulos com protesto registrado.

A **Conciliação geral do Clinicorp** abrange ambas as carteiras nas unidades e no período selecionados. A busca por paciente e os filtros de cobrança e etapa se aplicam à lista, aos subtotais e ao PDF da seleção.

#### Filtros de cobrança

Em **Filtros de cobrança**, combine os critérios na carteira aberta. Os limites incluem o primeiro e o último valor ou dia informados. **Limpar filtros de cobrança** remove apenas esses critérios.

| Critério | Como interpretar |
| --- | --- |
| Dias de atraso e **Etapa por atraso** | Os dias corridos partem do vencimento do boleto. A faixa indica o [prazo de acompanhamento](06-regras-permissoes.md#prazos-e-próxima-ação), que começa após a liberação em D+3 úteis. |
| Saldo do paciente | Usa todos os boletos vencidos em aberto na mesma unidade, inclusive fora do mês selecionado. Com limite de valor preenchido, um saldo incompleto fica fora da seleção. |
| Saldo do boleto | Compara cada título individualmente. Se houver limite de valor, somente boletos com saldo conferido podem entrar. |
| Responsável | Usa a pessoa cadastrada no caso. Se esse nome faltar, vale a responsável padrão da carteira. A autoria da última tentativa pode ser de outra pessoa. |
| Última cobrança e canal | Considera os boletos liberados e a última tentativa humana de cada um. Selecione **Com cobrança** ou **Sem cobrança**, um período ou o canal. Uma tentativa sem resposta também conta. **Sem cobrança** limpa o período e o canal da última tentativa. |
| Próxima ação | Filtre pelo período ou por **Até hoje**, **Atrasada**, **Hoje**, **Futura** ou **Sem data**. As opções de ações vencidas ou do dia exigem boleto liberado e saldo conferido. **Sem data** limpa o período da próxima ação. |

Em **Para renegociar**, use **Filtrar saldo por → Paciente na unidade** para localizar uma dívida distribuída entre dois meses. Escolha **Boleto** para analisar só as parcelas que atingem o valor mínimo. Na régua de um vencido, os dois valores coincidem.

#### Ações até hoje

**Ações até hoje** reúne os boletos liberados e conferidos com uma ação prevista para hoje ou em atraso, da data mais antiga para a mais recente. O número na aba conta pacientes por unidade. A aba **Hoje** continua mostrando quem aguarda resposta. Uma data combinada pode coincidir com uma sugestão da régua. A ficha indica a próxima ação aplicável, sem criar uma tentativa a cada prazo já vencido. Em **Ver etapas da régua**, confira os prazos calculados para aquele boleto.

A quantidade de vencidos em aberto do paciente na unidade orienta a abordagem. Um boleto indica cobrança **Preventiva**, dois indicam **Intensiva · telefone**, três indicam **Notificação e renegociação** e quatro ou mais indicam **Recuperação individual**. A orientação considera todos os meses da carteira. Veja [como avaliar cada prazo](06-regras-permissoes.md#prazos-e-próxima-ação).

### Gráficos
Não somar indicadores com bases distintas. Consultar critérios no README original e `lib/collection-analytics.ts`.

### Painel da direção

A tela inicial do perfil **CEO** mostra o acompanhamento de notas fiscais da competência atual, lembretes no vencimento em aberto hoje e desempenho de cobrança. O filtro de unidade serve para a leitura consolidada ou por unidade atribuída. Os gráficos abrem no mês atual e permitem trocar o período.

### Aprovações

Tela da direção e das gestoras para revisar os lançamentos que exigem decisão. A fila começa com as diárias conferidas e mostra profissional, unidade, data e valor. Em **Revisar**, a gestora ou a direção pode aprovar para pagamento ou devolver ao financeiro com o motivo. O Painel da direção tem um atalho para a fila.

### Diárias

A tela mostra os dias da competência por profissional e unidade. Permite cadastrar regras, registrar o comparecimento, conferir o valor, registrar o pagamento já efetuado e consultar o histórico do dia. O resumo mostra **A pagar na unidade** e **A pagar para o profissional** em cartões separados. O valor pago ao profissional aparece abaixo do filtro individual.

**Assinar diária** permite ao profissional assinar com o dedo ou a caneta no tablet. O LYVRA atualiza a folha com **Presença confirmada** e deixa o lançamento pendente de conferência pelo financeiro. Abra **Ver dia** e clique em **Ver assinatura** para consultar a imagem. Uma pendência que ainda precisa do visto do profissional mostra **Aguardando assinatura**. A conferência pela folha física também está disponível.

O cadastro é feito uma vez por unidade e continua disponível nas próximas competências. **Arquivar profissional** retira o cadastro da lista ativa. **Arquivados** permite abrir as folhas anteriores, concluir lançamentos existentes e reativar o cadastro quando necessário. Os totais da unidade incluem os lançamentos dos profissionais arquivados.

No filtro **Profissional**, **Todos** mostra uma linha por profissional da unidade selecionada, com dias pendentes, valor a pagar e valor pago na competência. A opção **Abrir folha** leva aos lançamentos daquele profissional. A troca entre o resumo e a folha individual usa os dados já carregados.

Em remuneração por entrega ou procedimento, o botão **Calcular valores** fica abaixo do campo de valor e abre uma janela sobre o lançamento. A calculadora soma os itens conferidos por quantidade e transfere o total para a diária. Entregas usam valores da regra vigente. Procedimentos podem sugerir um valor de uma validação anterior.

Em **Valor fixo por serviço do dia**, selecione o serviço realizado no lançamento. A folha exibe o serviço e preenche o valor tabelado. Use **A confirmar** e **Salvar pendência** se ainda faltar definir o serviço ou o valor.

## Controle de Entrada de Vendas

O CRC acompanha as vendas e registra alterações no **AVERA → Entrada Programada**. O LYVRA mantém a [consulta de pagamentos do Clinicorp](entrada-de-vendas.md#conciliação-com-o-clinicorp) para a conciliação automática.

## Relatório de retomadas

Em qualquer carteira, abra **Relatório de retomadas**. A seleção começa em 01/01/2026. A lista confirmada considera cada acordo com primeiro boleto pago, mostra a origem da baixa e permanece visível mesmo que outro boleto entre na régua. A leitura anterior fica em uma lista separada para conferência. Veja os [critérios](06-regras-permissoes.md#retomadas-de-pagamento) e as [opções de exportação](renegociacoes.md#gestão-e-relatórios).

## Baixar relatórios financeiros

No [Painel anual](painel-anual.md), **Baixar PDF** e **Baixar Excel** usam o período e as unidades do filtro superior. Alterar o indicador do gráfico ou a unidade detalhada no histórico afeta apenas a tela. O Excel de resultado inclui o resumo e uma planilha de detalhes mensais.

Na **Régua de cobrança** ou em **Para renegociar**, selecione a unidade, o período e a etapa. Use a busca por nome e os [filtros de cobrança](#filtros-de-cobrança) e clique em **Baixar PDF**. O arquivo inclui uma linha por boleto da seleção, mesmo nos grupos fechados ou além do primeiro lote exibido. O cabeçalho informa os filtros, as quantidades de pacientes e boletos, o saldo conferido e as pendências de conferência. As linhas mostram a responsável, a etapa por atraso, a situação, a última cobrança e a próxima ação. **Para renegociar** inclui a etapa de AR e protesto de cada boleto. Em **Negociações**, a última interação apresenta data, resultado e autoria quando disponíveis.

Em **Diárias**, escolha a unidade e a competência. Selecione um profissional para baixar a folha do mês com os dias, as assinaturas, a situação e os valores. A opção **Todos** gera o resumo por profissional e distingue os valores que aguardam aprovação. **Arquivados** permite exportar o grupo arquivado. O PDF é gerado no navegador a partir dos registros carregados com as permissões da sessão.

## Suporte e integrações no CEO Club Hub

A Central de Suporte permite testar a conexão com o Clinicorp, consultar a amostra de pagamentos dos últimos sete dias, sincronizar pagamentos e notas fiscais e consultar o histórico. Os cartões de WhatsApp oferecem conexão por coexistência, conferência de modelo e teste interno com acompanhamento do status. Cada ação usa a unidade escolhida. Após homologar os dois provedores e os acessos, a publicação do LYVRA pode substituir as telas locais pelo atalho do Hub.

### Acessos e suporte

No LYVRA aberto pelo CEO Club Hub, o rodapé do menu mostra as iniciais, o nome e a área da pessoa. Ao recolher o menu, ficam as iniciais. Use os controles do Hub para solicitar suporte, voltar à área de trabalho ou sair da conta. A área **Diárias** segue disponível às contas com liberação por unidade.

O componente em modo autônomo conserva **Falar com suporte** e **Sair do LYVRA**. A ativação e a recuperação de senha continuam no Hub. Veja [como conferir a navegação](07-operacao-testes.md#conferir-o-rodapé-do-menu).

## Distratos de pacientes

Em **Distratos → Novo distrato**, preencha unidade, nome, data e motivo do cancelamento. Marque **Paciente já assinou o distrato** quando tiver a confirmação. A data da assinatura é opcional. A equipe registra a assinatura já feita fora do sistema.

Escolha **Paciente paga à clínica**, **Clínica estorna ao paciente** ou **Sem valor a acertar**. Se houver valor, informe o total, a forma de pagamento e a condição à vista ou parcelada. Para acompanhar o acordo, veja [como baixar parcelas](05-fluxos.md#acompanhar-um-distrato).

A lista está em ordem alfabética. A busca por nome e os filtros de acerto e situação também atualizam os saldos a receber e a estornar e as contagens de distratos sem assinatura e concluídos. A atualização manual recarrega alterações de outros usuários.

## Pacientes e tarefas do financeiro

Em **Visão geral**, **Resumo** mostra os indicadores e **Tarefas** reúne a antiga Jornada financeira. A equipe acompanha lembretes, cobranças, promessas, notas e conferências por vencimento e responsável. O perfil CEO encontra as mesmas opções no **Painel da direção**. O sino continua abrindo a régua para as cobranças.

Na tabela de pendências, posicione o ponteiro em **Com divergência**, navegue com Tab ou toque no aviso. O motivo também aparece em **Ver detalhes**. Quando faltam informações, confira a autorização, a unidade e o paciente no Clinicorp.

**Pacientes** consulta 50 vínculos por vez. A busca por nome ignora acentos e maiúsculas e considera todas as páginas. Os filtros separam ativos, baixas solicitadas e quitados. Falhas oferecem **Tentar novamente** e uma busca sem resultados informa que o filtro está vazio.

## Atividade no Hub

Em **Métricas**, escolha LYVRA para consultar a [atividade financeira por área](03-dados-integracoes.md#ações-da-equipe). O envio manual de um lembrete é contabilizado como solicitação. Consulte o status de entrega na aba de lembretes. A atualização de pagamento registra um pedido aceito para conferência. A confirmação da baixa continua no Clinicorp.

## Modo beta

No LYVRA aberto pelo Hub, o **Suporte** encontra **Modo beta** no topo do painel. A faixa de teste identifica o modo beta. Todas as abas do menu ficam disponíveis, incluindo Aprovações e Diárias. Em Visão geral, alterne entre **Ver Direção** e **Ver Financeiro**. Os exemplos são fictícios. A opção [Clinicorp real](#automações-no-beta) exibe dados reais somente para leitura na unidade habilitada. Em Salto, indica a preparação da coleta. Em **Notas fiscais**, a aba [NFS-e real · Sorocaba](nfse-sorocaba.md) consulta os documentos da unidade depois de conectar o certificado. A simulação continua sendo a opção inicial. A simulação permite testar as telas e parte das gravações, como conferir um checkout, registrar um distrato e revisar uma diária. A conferência de ações reais da equipe fica em **Métricas** no Hub.

## Fechamento mensal

Acesse **Fechamento mensal** pelo menu do LYVRA. Escolha uma unidade e a competência. Se o filtro global estiver em todas, a tela destaca a primeira unidade disponível. Os botões com setas mudam o mês.

- Em **Conferência**, veja despesas pagas, variação do caixa e, para a gestão, o resultado gerencial. A seção de recebimentos separa o valor bruto, as confirmações sem recebimento e os itens a conferir. A cobertura informa dias de lançamento consultados no Clinicorp.
- Os seis cartões detalham cobrança, renegociações, notas de boletos, checkouts, distratos e diárias. Veja [as datas de cada indicador](03-dados-integracoes.md#competência-do-fechamento).
- **Atualizar** refaz a leitura local. **Baixar PDF** exporta o resultado selecionado e identifica prévia, versão ou simulação. O complemento traz caixa, previsões e despesas por categoria. A apuração gerencial aparece apenas para quem tem acesso. O PDF omite observações internas.
- Depois de fechar, a tela exibe a versão salva. Use **Versão do relatório** para consultar a posição atual ou outra versão. Um aviso indica diferenças nas cifras e nos demais indicadores. O histórico informa quem fechou ou reabriu e quando.

### Despesas gerais

Confira o total pago, a previsão de saídas e a categoria de maior valor. Selecione uma categoria para filtrar os pagamentos ou use **Ver todas**. No filtro de competência, escolha o próprio mês, outros meses ou **Sem competência**. O subtotal acompanha os filtros. O total no topo continua mostrando todas as saídas pagas no período.

A tabela agrupa os valores por data de pagamento, categoria e competência. Um item com competência **Pendente** entra no caixa do dia em que foi pago e fica fora do resultado por competência até a identificação no Clinicorp.

### Fluxo de caixa

A variação do caixa é a diferença entre entradas e saídas realizadas. Passe o mouse, toque ou use o teclado nas barras de **Movimento diário** para conferir cada dia com movimento. O extrato mostra a variação diária e o acumulado. Para a gestão, quando há saldo inicial informado, o extrato mostra o saldo após cada dia e o saldo final do mês.

As previsões ficam fora da variação. **Formas de entrada** apresenta os valores disponíveis no relatório do Clinicorp. O traço indica informação ausente. Quando a soma das formas difere das entradas do fluxo, o painel mostra quanto ficou sem detalhamento ou acima do total, sem atribuir a diferença a uma forma específica. O caixa pode incluir juros e multas e segue a data do movimento. Compare os recebimentos brutos da aba **Conferência** separadamente.

Se o resumo e o fluxo do Clinicorp divergirem sobre as entradas e os lançamentos confirmarem um dos dois totais, a prévia mostra ambos os valores e usa a soma diária dos lançamentos. O saldo final e o lucro ficam pendentes, e o mês aguarda conciliação para fechar. Veja [como conferir os alertas](clinicorp-financial-recovery.md#conferência-dos-relatórios-mensais).

### Lucro líquido

O LYVRA soma automaticamente os valores com desconto dos procedimentos marcados como executados no Clinicorp em cada unidade. A gestão já pode ver a receita do mês e os custos sem confirmar um valor. Um procedimento vendido em outubro, executado em novembro e pago em dezembro gera receita em novembro e entrada de caixa em dezembro.

A [receita automática](03-dados-integracoes.md#receita-automática-do-clinicorp) depende das execuções registradas. Se a equipe registrar só parte dos procedimentos, o total também será parcial. A gestão pode substituir a receita de uma unidade e mês em caso de exceção.

O resultado é a receita reconhecida menos as despesas da competência e os custos adicionais, mais os valores excluídos. A margem corresponde ao resultado dividido pela receita, em percentual, quando a receita é positiva.

Sem execuções registradas ou com a leitura incompleta, a receita automática e o resultado ficam **Pendentes** até a regularização ou o ajuste manual. Quando há execuções registradas e o total é zero, o LYVRA calcula o resultado e deixa a margem sem valor. O mesmo vale para um ajuste manual de zero. O painel indica prévia parcial quando faltam meses do histórico, existem pagamentos sem competência no mês ou houve exclusão de lançamento profissional externo. Compare a cobertura e as despesas antes de [conferir a base do mês](05-fluxos.md#conferir-a-base-do-mês).

## DRE mensal

Na **DRE mensal**, a gestão vê os gastos por competência, a variação percentual frente ao mês anterior, a receita reconhecida, o resultado líquido e a margem. A variação fica indisponível se faltar um dos valores ou se o gasto anterior for zero. Com acesso às duas unidades, **Comparar** mostra Sorocaba, Salto de Pirapora e o consolidado. Também é possível selecionar uma unidade por vez.

### Demonstração do resultado

A tabela usa a mesma receita de **Lucro líquido**, com a origem identificada por unidade. O caixa aparece à parte. As entradas e saídas seguem o dia de movimento e o resultado de caixa é a diferença entre ambas. As vendas do Clinicorp servem de referência. Somar vendas ou recebimentos à receita de serviços duplicaria valores. **Expandir categorias** revela as categorias originais do Clinicorp dentro de cada grupo de despesas. Os nomes sem correspondência ficam em **Outras categorias**. Os grupos organizam a leitura e preservam os valores da origem.

| Indicador | Cálculo |
| --- | --- |
| Gastos após ajustes | Despesas da competência mais custos adicionais, menos exclusões. |
| Resultado líquido | Receita reconhecida menos os gastos após ajustes. Um valor negativo indica prejuízo. |
| Margem líquida | Resultado dividido pela receita reconhecida positiva, em percentual. |
| Margem consolidada | Soma dos resultados dividida pela soma das receitas das duas unidades, em percentual, quando a receita total é positiva. |

Se faltar um valor em uma unidade, o indicador consolidado correspondente fica pendente. Receita zero permite apurar resultado, mas deixa a margem da unidade sem valor. Confira os avisos de [dados parciais ou pendentes](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp). **Mês fechado** indica o estado do fechamento. A DRE sempre apresenta a posição atual.

### Evolução mensal

O gráfico mostra até 3, 6 ou 12 meses, terminando na competência escolhida e respeitando o início do histórico em janeiro de 2026. O período inicial é de seis meses. Escolha o indicador conforme a pergunta.

- **Receita por competência** inclui o valor dos serviços registrados ou o total ajustado pela gestão.
- **Entradas de caixa** e **Resultado de caixa** permitem acompanhar o movimento da unidade mesmo quando faltam registros de execução.
- **Gastos por competência** inclui os ajustes da gestão quando todas as categorias estão selecionadas. Ao escolher uma categoria, o gráfico mostra apenas os valores dessa categoria antes dos ajustes gerais.
- **Despesas pagas** segue a saída de caixa e inclui pagamentos sem competência.
- **Resultado líquido** e **Margem líquida** acompanham a apuração gerencial.

As listras identificam valores parciais. O contorno tracejado indica ausência de dado. A diferença entre unidades é absoluta, em reais ou em pontos percentuais para a margem.

**Baixar PDF** inclui os dados de caixa, o demonstrativo da competência, os grupos e categorias e os avisos. A evolução mostra entradas, resultado de caixa, receita por competência, gastos, resultado líquido e margem. A indicação **(ajuste)** identifica uma substituição manual na receita da unidade ou de pelo menos uma unidade no consolidado. O arquivo segue as unidades e a duração selecionadas. O filtro de categoria e a escolha de indicador afetam apenas o gráfico. O asterisco na evolução identifica meses em curso ou com ressalvas.

## Metas e rotinas

O calendário de **Visão geral → Metas e rotinas** exibe os compromissos de cada unidade desde 23/12/2026. **Tarefas** continua reunindo as tarefas dos títulos e avisos individuais. A barra de cada unidade compara as rotinas concluídas com os prazos do mês até hoje, inclusive quando a seleção mostra apenas uma parte.

| Quando | O que conferir |
| --- | --- |
| Diariamente | Contas a pagar e a receber, execução da régua e registro dos atendimentos |
| Segunda-feira | Carteira de inadimplentes, análise de pacientes com ao menos dois vencidos e vencimentos dos próximos sete dias |
| Sexta-feira | Apresentação dos resultados da semana |
| Primeiro dia útil do mês | Saldo inicial, próximos 30 dias de vencimentos e apresentação do fechamento anterior à direção |
| Último dia do mês | Conferência e fechamento do mês |

A seleção inclui **Hoje**, **Em atraso**, **Pendentes até hoje**, **Mês inteiro**, **Concluídas** e **Histórico**. O PDF de rotinas acompanha a seleção. No mês corrente, **Baixar metas em PDF** inclui o total, a parcela acompanhada, o percentual e quantos casos faltam para atingir cada meta. A consulta de mês anterior traz o calendário e o histórico. As metas de cobrança refletem a carteira atual e ficam visíveis no mês vigente. Confira [os critérios](06-regras-permissoes.md#metas-e-calendário-do-financeiro).

A ficha de um boleto liberado na **Régua de cobrança** ou em **Renegociações → Para renegociar** permite [registrar a análise](05-fluxos.md#conferir-as-rotinas-e-registrar-análises). A seção fica separada da negociação. O histórico de análises é próprio do boleto.

## Contas a pagar

O [guia de Contas a pagar](contas-a-pagar.md) detalha as quatro consultas. Confira a unidade, a data de leitura e os avisos de cada origem antes de comparar valores.

| Aba | O que conferir |
| --- | --- |
| **Previsão** | Entradas e saídas previstas pelo Clinicorp para sete e 30 dias, incluindo hoje. O intervalo maior já contém o menor. |
| **Pagas** | Despesas pagas no mês, por dia e categoria. Quando a classificação do Clinicorp confere com o livro mensal, a tela distingue custos fixos e variáveis. |
| **Em aberto** | Última posição importada por unidade. Confira os vencimentos, o saldo restante, os juros e as multas informados na planilha. Os filtros separam as vencidas, as de hoje e as próximas contas. |
| **Compras STERYA** | Pedidos comprados ou recebidos. A equipe confere o registro correspondente no Clinicorp e guarda a referência no LYVRA. |

Uma conta pode aparecer no arquivo de títulos e na previsão do Clinicorp. As duas visões são independentes e somá-las pode duplicar valores. Veja [como conferir contas e compras](05-fluxos.md#conferir-contas-e-compras).

### Automações no beta

Em **Automações** ou **Contas a pagar → Em aberto**, o suporte autorizado encontra duas opções.

- **Clinicorp real** abre por padrão. **Todas** mantém a consulta de Sorocaba. Ao selecionar **Salto de Pirapora**, a tela mostra [Em preparação](contas-a-pagar.md#automação-de-salto-no-beta) enquanto a coleta está desativada e não há leitura. Traz a última captura válida do mês, o estado da coleta e as quantidades e valores das contas abertas, pagas e do relatório completo. A lista detalha as abertas por descrição, vencimento, categoria, fornecedor e valor. Quando há contas abertas sem fornecedor, o alerta [Cadastro incompleto](contas-a-pagar.md#cadastro-incompleto) mostra a quantidade e o subtotal. Use **Ver sem fornecedor** para [conferir os campos vazios](05-fluxos.md#testar-a-automação-de-sorocaba).
- **Simulação** usa exemplos fictícios. Em **Automações**, teste leituras imediatas ou recorrentes, cenários de erro e as dez últimas tentativas. Em **Em aberto**, teste a importação de uma posição.

A [coleta do servidor](contas-a-pagar.md#conferência-privada-de-sorocaba) continua com o LYVRA fechado. O aviso informa quando o robô tentará novamente sozinho. Em caso de pausa, confira o motivo indicado antes de [retomar a coleta](contas-a-pagar.md#retomada-automática). A posição real fica separada da simulação, da importação da equipe e da DRE.

## Painel anual

O [Painel anual](painel-anual.md) reúne duas consultas da gestão com comparação por unidade, gráfico e histórico mensal. **Todas as unidades** permite comparar Sorocaba e Salto de Pirapora quando a sessão autoriza as duas. Os cartões mostram os acumulados e os avisos indicam onde falta informação.

- **Resultado anual** acompanha entradas, saídas, resultado de caixa, receita, gastos, resultado líquido e margem. Escolha o ano e o último mês do acumulado. Em **Posição mensal**, o nome do mês abre a DRE correspondente.
- **Inadimplência** mostra a abertura, os novos atrasos, o recebido, as renegociações, os descontos, os cancelamentos, os ajustes e o saldo final. Escolha os meses inicial e final. O histórico de 2027 inclui janeiro a dezembro, com identificação dos meses futuros e dos períodos sem leitura. Confira [quando uma baixa conta como recuperação](inadimplencia-anual.md).

A opção **Atualizar** repete a leitura local. Os [arquivos PDF e Excel](#baixar-relatórios-financeiros) seguem o escopo da sessão. O histórico de versões fechadas continua em **Fechamento mensal**.

## Alertas operacionais do Financeiro

Em [Lembretes de boleto](lembretes-vencimento.md#aviso-de-cobrança-da-meta), o retorno 131042 destaca as falhas de cobrança da Meta por unidade e por tarefa. Em [Contas a pagar](contas-a-pagar.md#mês-sem-exportação-de-pagamentos), a conferência do mês sem pagamentos exige igualdade entre os relatórios completo e de abertas. A atualização dos checkouts dá prioridade ao mês corrente e, quando vencida a leitura, ao anterior.

## Conferência de contas zeradas

O [painel de contas a pagar](../components/sorocaba-position.tsx) destaca a quantidade com valor zerado e identifica cada registro na lista para conferência na origem.
