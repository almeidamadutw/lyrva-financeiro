# Fluxos passo a passo

## Rotina do Financeiro

1. Na área de trabalho do **CEO Club Hub**, abra **LYVRA** com sua própria conta. Para novos acessos operacionais, o responsável pelo cadastro seleciona o perfil **Financeiro** e as unidades autorizadas.
2. Confira a unidade antes de abrir uma tarefa. Ao trocar de unidade, confira também o paciente e o título. Para despesas e compras, consulte [Contas a pagar](#conferir-contas-e-compras).
3. No mesmo menu, escolha [Checkouts](#conferir-checkouts) para conferir lançamentos parciais, **Lembretes de boleto** para conferir vencimentos, **Régua de cobrança** ou **Renegociações** para acompanhar atrasos ou **Notas fiscais** para conferir a emissão e registrar o envio com comprovante.
4. Registre as ações com a conta de quem as executou. Se faltar uma unidade, solicite a conferência do vínculo pelo Hub.
5. Confira seu nome e sua área no [rodapé do menu do LYVRA](04-funcionalidades.md#acessos-e-suporte). Para abrir um chamado, use a Central de Suporte do Hub e escolha LYVRA. Para trocar de aplicativo ou encerrar a sessão, use o menu do Hub.

## 1. Conferir pacientes e unidade
1. Entre com perfil autorizado.
2. Selecione **Sorocaba** ou **Salto de Pirapora**.
3. Abra **Pacientes** e procure antes de cadastrar.
4. Confira identidade e informações financeiras; não confie em coincidência de nome.
5. Se importar planilha, revise cada unidade incerta antes de confirmar.

## 2. Lembrete de boleto
1. Abra **Visão geral → Tarefas** para consultar a agenda ou **Lembretes de boleto** para conferir os títulos.
2. Em **Lembretes de boleto**, selecione a data para conferir apenas os boletos que vencem nesse dia. A regra é o próprio dia do vencimento, no fuso de São Paulo.
3. Revise internamente destinatário, unidade, vencimento e situação no Clinicorp. O valor da tabela serve para a conferência da equipe.
4. Confira a prévia: ela lembra que o boleto vence hoje, sem valor, número da parcela, arquivo ou link. O boleto e seus dados ficam para o atendimento somente se o paciente pedir.
5. A caixa **Simular** apenas controla a prévia. Títulos pagos, cancelados ou excluídos ficam fora do envio.
6. Para outro pagador, use **Conferir pagador → Aprovar envio automático** após validar o lançamento e o consentimento para o celular da ficha. [Confira o procedimento](lembretes-vencimento.md#aprovar-o-lembrete-de-um-boleto).
7. Se a consulta tiver mais de 12 horas, use **Atualizar pagamento no LYVRA** e aguarde a sincronização antes de decidir.

O [fluxo técnico do piloto](lembretes-vencimento.md#fluxo-técnico-do-piloto) descreve a reconferência no Clinicorp, as permissões, a seleção e o histórico do disparo.

Na [rotina diária](lembretes-vencimento.md#telefone-do-boleto), quando o WhatsApp devolve falha de entrega no celular da ficha, o LYVRA confere se o boleto oferece um contato alternativo do mesmo pagador. A equipe acompanha o resultado no histórico do dia.

## 3. Cobrança e negociação

1. Selecione a unidade. Abra **Régua de cobrança** para um vencido ou **Renegociações → Para renegociar** para dois ou mais.
2. Em **Carteira**, busque o nome ou filtre o vencimento. Em **Para renegociar**, filtre por **Exatamente 2 vencidos**, **Exatamente 3 vencidos** ou **4 ou mais vencidos**. Para localizar uma notificação, use **Carta de AR e protesto**. **Limpar** restaura a carteira atual com todos os meses.
3. Abra [Filtros de cobrança](04-funcionalidades.md#filtros-de-cobrança). Para organizar o dia, selecione a responsável, o intervalo de atraso e o saldo mínimo. Em **Para renegociar**, escolha entre o total do paciente na unidade e o valor de cada boleto. Confira o subtotal da seleção e o saldo de toda a carteira.
4. Em [Ações até hoje](04-funcionalidades.md#ações-até-hoje), confira o histórico, a última cobrança e a próxima ação. Para localizar alguém sem tentativa registrada no título, use **Sem cobrança**. Se constar contato em outro boleto, verifique o histórico do paciente na mesma unidade antes de abordar novamente.
5. Escolha **Negociar** na régua ou expanda o paciente e selecione **Abrir ficha** em renegociações. Aguarde a conferência do boleto. Após a tentativa, escolha **Ligação**, **WhatsApp**, **E-mail** ou **Presencial** conforme o canal usado. Selecione o resultado, anote o ocorrido e informe a data combinada quando houver. A promessa de pagamento exige uma data. Clique em **Registrar** e confira o canal e o resultado no histórico.
6. Acompanhe quem aguarda resposta em **Hoje** e pagamentos combinados em **Promessas**. Para conferir envios e respostas de uma notificação, consulte o [fluxo de AR e protesto](renegociacoes.md#carta-de-ar-e-protesto). Para exportar a seleção, clique em [Baixar PDF](04-funcionalidades.md#baixar-relatórios-financeiros).
7. Após uma baixa confirmada, atualize a carteira. Se restar um vencido, ele aparece na régua. Sem vencidos, o paciente sai das duas listas daquela unidade.

### Consultar quem voltou a pagar

1. Registre **Em negociação** no contato. Para fechar, escolha **Renegociação concluída**, confira os boletos e a data prometida conforme o [passo a passo](renegociacoes.md#como-registrar-um-acordo).
2. Selecione a unidade e abra o [Relatório de retomadas](04-funcionalidades.md#relatório-de-retomadas). Ajuste as datas pelo primeiro pagamento.
3. Confira **Confirmadas** e escolha **Baixar PDF**. Para analisar os registros incompletos, selecione **Histórico a conferir** e confronte a data do registro e o pagamento com o histórico do paciente. O PDF dessa lista traz o motivo da conferência.

## 4. Nota fiscal
1. Abra **Notas fiscais**.
2. Procure o paciente. A busca consulta todos os meses até você escolher um mês da baixa. A lista começa nos boletos que o Clinicorp confirmou como pagos.
3. Confira o valor, a data da baixa e o tempo aguardando emissão. Se a NF estiver em aberto, faça a emissão no Clinicorp. Quando houver pendência fiscal, confira o documento no Clinicorp.
4. Após o retorno de autorização do Clinicorp, o LYVRA exibe **Emitida** e a data de emissão.
5. Depois de enviar o PDF ao paciente, selecione **Marcar como enviado** e anexe uma imagem do envio em PNG, JPEG ou WebP. Consulte a data, o responsável e a imagem no **Histórico de envio**.

## 5. Acompanhamento de integração
1. No CEO Club Hub, abra **Central de Suporte → Integrações** e escolha **LYVRA**.
2. No cartão do Clinicorp da unidade, use **Validar conexão**, **Ler últimos 7 dias**, **Sincronizar Clinicorp** ou **Consultar histórico**.
3. Para WhatsApp, escolha **Conectar WhatsApp Business**, mantenha a coexistência no celular e confira o modelo. Use **Enviar teste interno** e **Atualizar status** para verificar a entrega.
4. A equipe financeira pode conferir o indicador de sincronização do Clinicorp no LYVRA. Consulte [a conciliação financeira](clinicorp-financial-recovery.md) antes de alterar o trabalhador.

## 6. Conferir a folha e registrar a diária

1. Abra **Diárias** no menu lateral e escolha a unidade e o mês de trabalho. Se a liberação acabou de ser feita, recarregue a página.
2. Cadastre o profissional uma vez na unidade e informe a forma de remuneração e a data inicial da regra. Nas competências seguintes, selecione o cadastro já salvo. Para um reajuste, abra **Regra de remuneração** e salve a nova vigência.
3. Na competência atual, selecione a unidade e clique em **Assinar diária**. Escolha o profissional e confira a data e a unidade antes de passar o tablet. O profissional assina com o dedo ou a caneta, depois toca em **Confirmar presença**. A folha mostra o comparecimento na hora. O financeiro pode abrir **Ver dia** e clicar em **Ver assinatura** para consultar a imagem.
4. Para entrega ou procedimento, clique em **Calcular valores** abaixo do valor do dia. Selecione a entrega tabelada ou informe o procedimento. Quando houver histórico para aquele procedimento, confira o valor sugerido e ajuste se necessário. Informe a quantidade e clique em **Incluir** para cada item. Confira o total e use **Adicionar à diária**.
5. Descreva os procedimentos ou entregas conferidos no campo abaixo do valor. Use **Salvar pendência** para um dia que ainda precisa de conferência. Confira o valor e registre o visto do financeiro. Com a assinatura do profissional já registrada e o visto do financeiro, clique em **Validar comparecimento** para enviar a diária à fila de aprovações.
6. Revise **A pagar para o profissional** e **A pagar na unidade** na competência. Os totais indicam a parcela que aguarda aprovação. Depois da aprovação e do pagamento efetivo, abra o dia e use **Registrar pagamento** com a data e a referência do comprovante, quando houver.
7. Para corrigir um dia validado, use **Reabrir dia** e informe o motivo. Use **Cancelar lançamento** para retirar um registro indevido. O histórico do dia mostra quem fez cada ação.

Para usar a folha física, selecione o profissional, clique em **Lançar** na linha da data e confirme a assinatura do profissional e o visto do financeiro no formulário.

Para cadastrar ou alterar a tabela de entregas, abra **Regra de remuneração**, escolha **Por entrega**, informe a vigência e use **Incluir valor padrão**.

Para uma diária com preço conforme o serviço, escolha **Valor fixo por serviço do dia** na **Regra de remuneração** e cadastre os serviços com seus valores. No lançamento, selecione **Serviço do dia** e confira o valor preenchido. Se o valor estiver indefinido, selecione **A confirmar**, anote o caso na observação e salve como pendência.

Para retirar um profissional da lista ativa, selecione-o na unidade e use **Arquivar profissional**. Para consultar a folha depois, escolha a competência, abra **Arquivados** e selecione o profissional. Se ele voltar à unidade, selecione **Reativar profissional** para usar o cadastro existente.

Para revisar a competência de toda a equipe da unidade, selecione **Todos** em **Profissional**. Na linha da pessoa que precisa de conferência, clique em **Abrir folha**.

## 7. Acompanhar o financeiro pela direção

1. Entre com um perfil **CEO** para abrir o **Painel da direção**.
2. Use o filtro de unidade para acompanhar os indicadores consolidados ou de uma unidade.
3. Confira as notas emitidas e atrasadas da competência e os lembretes no vencimento em aberto no dia. Use os atalhos para abrir as respectivas rotinas.
4. Em **Desempenho da cobrança**, ajuste o mês e o período para consultar renegociações e boletos quitados. Confira os avisos de cobertura da conciliação antes de interpretar os valores.

## 8. Decidir na fila de aprovações

1. Com um perfil **CEO** ou **Gestora**, abra **Aprovações** no menu. Selecione uma unidade para revisar apenas os lançamentos dela.
2. Clique em **Revisar** na diária e confira data, profissional, tipo de serviço, valor e os detalhes disponíveis.
3. Clique em **Aprovar diária** para liberar o registro de pagamento. Para solicitar ajuste, use **Devolver para correção** e informe o motivo. O financeiro precisa conferir e validar a diária novamente para reenviá-la.
4. Consulte **Histórico deste dia** na folha individual para verificar a decisão, a pessoa responsável e a data.

## Controle de Entrada de Vendas

O CRC acompanha as vendas e registra alterações no **AVERA → Entrada Programada**. O LYVRA mantém a [consulta de pagamentos do Clinicorp](entrada-de-vendas.md#conciliação-com-o-clinicorp) para a conciliação automática.

## Acompanhar um distrato

1. Em [Distratos](04-funcionalidades.md#distratos-de-pacientes), cadastre o acerto. Para parcelar, escolha **Parcelado** e informe a quantidade. O primeiro vencimento sugere datas mensais. Ajuste valores e datas conforme o acordo.
2. Clique em **Salvar distrato**. Localize o paciente pelo nome e confira a unidade e a data do cancelamento.
3. Clique em **Abrir**, marque **Pago** ou **Estornado** em cada parcela confirmada e, se souber, informe a data. Clique em **Salvar alterações**. Confira a quantidade baixada e o saldo restante.
4. Atualize a assinatura quando o documento voltar assinado. O distrato fica **Concluído** com assinatura confirmada e saldo zero.
5. Para corrigir uma baixa, desmarque a parcela, confirme a reabertura e salve. Para mudar o total, o tipo de acerto ou a quantidade de parcelas após uma baixa, reabra todas as parcelas baixadas e salve antes de ajustar o acordo.

## Conferir pendências da visão geral

1. Em **Resumo**, abra o motivo da divergência pelo aviso ou pelo menu de detalhes. Confira no Clinicorp antes de tentar emitir outra nota.
2. Em **Tarefas**, selecione a unidade, consulte os prazos e conclua a tarefa depois da execução. Para aprovar um pagador, use **Lembretes de boleto**.
3. Em **Pacientes**, busque o nome e confira a unidade antes de solicitar a baixa. Após a solicitação, use **Baixa solicitada** até a confirmação no Clinicorp.

## Conferir checkouts

1. Em **LYVRA → Checkouts**, escolha a unidade. O sistema consulta o Clinicorp automaticamente, sem precisar de planilha. Confira o início do histórico e a última atualização do mês por unidade. **Atualizar lista** relê os dados já sincronizados.
2. Na lista **Em aberto**, confira a [origem](04-funcionalidades.md#checkouts), as datas e o valor localizado. O checkout pode incluir boletos a vencer. Em **Para conferir**, verifique no Clinicorp se a entrada foi confirmada e se os boletos previstos foram gerados. Se faltar o orçamento, procure pelo paciente, unidade e data de lançamento.
3. Selecione **Conferir** para ler a observação do próprio orçamento. A assinatura na ficha do NEZVA é uma referência para aquele paciente na unidade. Confira se o contrato de prestação de serviço assinado corresponde ao orçamento. A nota promissória é outro documento.
4. Escolha a situação do contrato e clique em **Salvar no LYVRA**. Se o documento ainda não foi conferido, mantenha **A conferir**.
5. Confirme a situação do checkout no Clinicorp. Registre **Em aberto** ou **Concluído** na ficha e salve. Para corrigir, reabra a ficha na lista correspondente e altere a opção. Um aviso de alteração simultânea exige nova conferência.

Quando os lançamentos vinculados cobrem o orçamento, ele sai das três listas após a atualização das fontes. As ações da tela registram a conferência interna. A confirmação financeira e a geração de boletos continuam no Clinicorp.

## Testar com a conta de suporte

1. Entre pelo Hub e abra o LYVRA. Selecione **Modo beta**. Confira a faixa de teste antes de preencher formulários.
2. Use apenas exemplos fictícios ao testar alterações. Para consultar contas reais, siga o [roteiro de Sorocaba](#testar-a-automação-de-sorocaba). Para consultar notas emitidas, use o [formulário de conexão do certificado](nfse-sorocaba.md#conectar-pelo-hub) em **Notas fiscais → NFS-e real · Sorocaba**. A conexão e o histórico de notas persistem ao sair do beta. Troque a unidade e experimente as abas. Confira o resultado de uma alteração em Checkouts ou Aprovações sem sair da página. Em **Contas a pagar**, simule a conferência de uma compra. Em **Painel anual**, teste os filtros e confira a identificação do beta nos arquivos.
3. Selecione **Sair do beta** para voltar ao papel e às unidades do cadastro original. Recarregar a página também apaga os exemplos editados.
4. Para consultar a atividade da equipe, abra **Métricas** no Hub e filtre por LYVRA. Os testes beta ficam fora dos totais.

## Consultar as métricas do LYVRA

1. No Hub, abra **Métricas**, escolha LYVRA, período, unidade e colaboradora.
2. Compare o gráfico por dia com os tipos de ação. Abra o registro de ações para consultar área, resultado e canal disponíveis.
3. Em cobrança, uma promessa com canal identificado é uma ação. Contatos antigos podem aparecer sem canal. Nas rotinas, reabrir e concluir novamente um item conserva a primeira conclusão.
4. Em lembretes, compare apenas as solicitações manuais e aprovações. A lista de envios automáticos e os retornos da Meta ficam no LYVRA.

## Conferir e fechar o mês

1. Entre pelo Hub, abra **LYVRA → Fechamento mensal** e selecione Sorocaba ou Salto de Pirapora. Confira o mês. O mês atual permite consultar e baixar a prévia.
2. Em **Conferência**, compare os recebimentos com o extrato da mesma unidade e período no Clinicorp. Verifique a cobertura e as pendências de cada área.
3. Em **Despesas gerais**, confira os pagamentos por categoria e filtre os que estão sem competência. Em **Fluxo de caixa**, compare os dias de movimento com os relatórios da unidade. Se houver alerta, siga a [conferência dos relatórios mensais](clinicorp-financial-recovery.md#conferência-dos-relatórios-mensais). Corrija os lançamentos no Clinicorp, aguarde a importação automática e clique em **Atualizar**.
4. Em **Lucro líquido**, veja a [receita automática](04-funcionalidades.md#lucro-líquido) sem precisar confirmá-la. Se houver uma pendência, confira os registros de execução no Clinicorp. A gestão pode [ajustar a base](#conferir-a-base-do-mês) em caso de exceção. Quando faltar a receita, ainda é possível fechar o mês sem lucro apurado se os demais requisitos estiverem atendidos.
5. Após a virada do mês, a gestão pode usar **Fechar mês**. Confira o valor recebido, as saídas e as pendências, marque a confirmação e registre uma observação opcional, sem dados de pacientes. Confirme o fechamento.
6. Em caso de correção, selecione o fechamento vigente e use **Reabrir mês**. Registre o motivo. Faça os ajustes necessários, confira a posição atual e feche uma nova versão. A anterior fica disponível no histórico.
7. Para testar, use **Modo beta**, escolha um mês anterior e repita o fluxo com os exemplos fictícios. A simulação tem dados próprios e reinicia ao recarregar a página.

### Conferir a base do mês

1. Na posição atual de um mês aberto, com o relatório disponível e sem falha ou divergência de entradas, acesse **Fluxo de caixa** ou **Lucro líquido** e clique em **Conferir base do mês**. Confirme a unidade e o mês no formulário.
2. Se souber o saldo no início do mês, informe-o em reais. É o único campo que aceita valor negativo. Deixe em branco para acompanhar somente o movimento acumulado.
3. Para manter a receita automática, deixe **Receita reconhecida no mês** em branco. Se precisar corrigir a competência, informe o **total** da receita da unidade naquele mês, já com descontos e cancelamentos. Ele substitui a soma automática. Digitar zero registra uma receita de zero. Para remover uma correção, limpe o campo ou clique em **Voltar ao automático** e depois em **Salvar base**.
4. Em **Custos adicionais**, inclua apenas o que falta nas despesas da competência. Confira, por exemplo, se folha, impostos e taxas já entraram. Em **Excluir das despesas**, informe o valor das saídas que devem ficar fora do resultado, como retiradas de sócios. Os ajustes mantêm o movimento de caixa original.
5. Justifique os ajustes sem incluir dados de pacientes. Clique em **Salvar base** e confira o cálculo atualizado. Se outra pessoa tiver salvo uma revisão enquanto o formulário estava aberto, feche a janela, atualize e confira a nova base antes de editar.

## Comparar as unidades na DRE

1. Abra **LYVRA → DRE mensal** ou clique em **Ver DRE atual** no [Fechamento mensal](#conferir-e-fechar-o-mês). Confirme a competência, a data da consulta e os avisos de cada unidade.
2. Com acesso às duas unidades, use **Comparar**, **Sorocaba** ou **Salto**. Compare as entradas, saídas e o resultado de caixa. Para analisar a rentabilidade, confira a receita por competência, o resultado líquido e a [margem consolidada](04-funcionalidades.md#demonstração-do-resultado). Em **Demonstração do resultado**, clique no grupo desejado ou em **Expandir categorias**.
3. Em **Evolução mensal**, escolha o indicador e o período. Para investigar um gasto, selecione **Gastos por competência** e uma categoria. Toque na barra, passe o mouse ou use as setas do teclado para ver os valores. Selecione um mês anterior e clique em **Ver este mês** para abrir a DRE daquela competência.
4. Se precisar revisar a base, use **Ver receita e ajustes** no cartão da unidade. O atalho abre **Lucro líquido** no mês e unidade escolhidos. Siga [Conferir a base do mês](#conferir-a-base-do-mês) e use **Ver DRE atual** para voltar. Se aparecer **Ver fechamento**, confira a versão salva ou as pendências antes de decidir sobre uma correção.
5. Use **Atualizar** para reler a posição local ou **Baixar PDF** para exportar o [demonstrativo e a evolução](04-funcionalidades.md#evolução-mensal). Para recuperar o relatório de uma versão fechada, use o histórico em **Fechamento mensal**.

## Conferir as rotinas e registrar análises

1. Em **Visão geral → Metas e rotinas**, escolha a competência e confira a unidade de cada cartão. Comece por **Hoje** ou **Pendentes até hoje**.
2. Execute a rotina na origem correspondente. Para contas a pagar e a receber, confira os títulos no Clinicorp. Para registrar o saldo de abertura ou fechar o mês, use **Fechamento mensal**.
3. Clique em **Concluir** na linha da unidade correta. Para corrigir uma marcação, use **Reabrir**. Confira a autoria e o horário em **Histórico**. Reabrir a rotina não reabre um fechamento financeiro.
4. Consulte as metas do mês corrente. Use os atalhos da unidade para abrir a régua ou as renegociações. Para revisar pacientes com mais de 90 dias, use o atraso mínimo de 91 dias em ambas as carteiras.
5. Confira o título e o histórico. Em **Análise individual do boleto**, clique em **Registrar análise**. O registro só vale para o boleto escolhido. Se também houve contato, registre separadamente o resultado e o canal.
6. Volte a **Metas e rotinas** para consultar a posição atual. Para a reunião, baixe o PDF da seleção de rotinas ou das metas. No beta, as metas usam uma amostra fixa e os registros de teste duram apenas a sessão.

## Conferir contas e compras

1. Abra **LYVRA → Contas a pagar** e confirme a unidade. Em **Previsão**, confira a data dos dados e compare as entradas e saídas para os próximos sete e 30 dias. Se faltar uma leitura, confira a integração antes de tomar o valor como disponível.
2. Em **Pagas**, selecione o mês. Compare o total com **Fechamento mensal → Despesas gerais** da mesma unidade e data de corte. Para revisar a classificação de uma despesa, confira o lançamento no Clinicorp.
3. Em **Em aberto**, selecione uma única unidade e prepare a posição completa no formato do [guia de importação](contas-a-pagar.md). Use o saldo restante dos títulos parcialmente pagos. Confira quantidade, valor total e vencimentos antes de confirmar. Uma nova posição substitui a lista exibida da unidade. Se houver conflito de revisão, atualize e confira o arquivo novamente.
4. Filtre as vencidas e as que vencem hoje. Confira juros e multas na origem quando o relatório não trouxer os valores. Depois de uma baixa no Clinicorp, importe uma nova posição completa para atualizar essa lista.
5. Em **Compras STERYA**, confira a unidade, o código, a data e a referência do pedido. Localize o lançamento no Clinicorp e registre a referência correspondente no LYVRA. Se precisar corrigir um vínculo, reabra a conferência e registre a referência certa. Se a leitura estiver desatualizada ou com falha, aguarde a sincronização antes de registrar a conferência.

## Testar a automação de Sorocaba

1. Com a conta de suporte global, entre pelo Hub e abra o **LYVRA em modo beta**. Selecione **Sorocaba** ou **Todas**. A leitura real cobre somente Sorocaba.
2. Abra **Automações** ou **Contas a pagar → Em aberto**. Em **Clinicorp real**, confira o horário da última captura válida do mês e os avisos da coleta. Compare os totais e as quantidades de contas abertas e pagas com o relatório.
3. Busque pela descrição, categoria ou fornecedor e filtre por fornecedor e vencimento. Confira a quantidade e o subtotal da seleção.
4. No alerta [Cadastro incompleto](contas-a-pagar.md#cadastro-incompleto), use **Ver sem fornecedor**. A tela limpa a busca e os filtros anteriores e leva à lista das contas sem vínculo. Confira o campo **Fornecedor** em cada lançamento no Clinicorp. Use **Ver todas** ou **Limpar filtros** para voltar à lista completa.
5. **Atualizar leitura** relê a captura salva. A tela faz isso também a cada cinco minutos e ao voltar à aba. A [coleta do servidor](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) segue seu próprio horário.
6. Após um pagamento, confirme que a leitura é posterior à baixa. Procure o lançamento por descrição, vencimento e valor na lista sem filtros. Confira o pagamento no Clinicorp e a variação das pagas, considerando inclusões e outras mudanças. Se a tela indicar [nova tentativa automática](contas-a-pagar.md#retomada-automática), aguarde uma captura válida. Se indicar pausa, verifique o motivo com o suporte. Não repita o pagamento.

## Testar a automação de Salto

1. Pelo Hub, abra o **LYVRA em modo beta** com suporte global. Selecione **Salto de Pirapora** e entre em **Automações**.
2. Confira o nome da unidade em **Clinicorp real**. Antes da ativação, **Em preparação** indica o que falta. Um diagnóstico de disponibilidade não confirma leitura de contas.
3. Selecione **Testar com dados fictícios**. Siga o roteiro abaixo. Ao mudar de unidade, a recorrência simulada da unidade anterior para. Ao retornar, confira se o histórico e os exemplos correspondem à seleção.

### Testar com dados fictícios

1. Em **Automações**, escolha **Simulação** e mantenha o cenário **Ciclo normal**.
2. Clique em **Sincronizar agora** e depois em **Ver contas em aberto**. Procure **Dental Piloto Beta** em Sorocaba ou **Dental Salto Beta** em Salto e confira R$ 2.000,00. Volte pelo atalho de **Em aberto** e repita a leitura. O saldo passa para R$ 1.500,00. Na terceira leitura, o título sai da lista após a quitação simulada. A quarta leitura mantém a baixa sem duplicá-la.
3. Para testar a recorrência, escolha 1, 15 ou 60 minutos e mantenha a aba aberta. O ciclo automático usa o cenário normal. Para simular uma falha, escolha um cenário de erro, como **Título ausente**, e clique em **Simular falha**. Confira a tentativa no histórico e confirme em **Em aberto** que a lista permaneceu igual. A recorrência pausa em caso de falha ou ao trocar de unidade.
4. Recarregue a página para reiniciar o [piloto](contas-a-pagar.md#automação-de-sorocaba-no-beta) com a recorrência desligada.

A simulação não altera a captura real. Fora do beta, a equipe continua usando a [posição importada](#conferir-contas-e-compras) nas duas unidades.

## Comparar resultados e inadimplência no ano

1. Com acesso de gestão, abra **LYVRA → Painel anual** e confira a unidade. Se tiver acesso às duas, use **Todas as unidades** para comparar os cartões e conferir o consolidado.
2. Em **Resultado anual**, escolha o ano, o último mês e o indicador. Alterne entre **Mês a mês** e **Acumulado no ano**. Abra **Conferências e ajustes** quando houver ressalvas. Para investigar um valor, clique no mês em **Posição mensal** e confira a [DRE](#comparar-as-unidades-na-dre).
3. Em **Inadimplência**, selecione o período. No histórico, confira se o saldo final de cada mês passa para a abertura do mês seguinte. Ao conferir janeiro, compare com dezembro do ano anterior. Se faltar uma leitura, consulte as [regras de cobertura](inadimplencia-anual.md#cobertura-e-limites).
4. Compare **Novos atrasos** e **Recebido**. Examine renegociações, descontos, cancelamentos e ajustes separadamente para explicar a variação da carteira.
5. Para enviar à conferência interna, confira o filtro superior e escolha **Baixar PDF** ou **Baixar Excel**. O [guia do painel](painel-anual.md) detalha o alcance dos arquivos.

## Conferência após uma interrupção

1. Em Checkouts, selecione cada unidade e confira o horário da leitura. Confira o mês atual e o anterior antes de revisar períodos antigos.
2. Em Contas a pagar, separe [mês sem pagamentos](contas-a-pagar.md#mês-sem-exportação-de-pagamentos) de posição desatualizada. Verifique a competência e os totais.
3. Em Lembretes de boleto, abra o dia e confira o [aviso por unidade](lembretes-vencimento.md#aviso-de-cobrança-da-meta). Uma falha de cobrança da conta empresarial não libera reenvio.

## Revisar contas com valor zerado

Abra as contas a pagar da unidade, procure os itens com aviso de valor zerado e compare o vencimento e a descrição no Clinicorp. Se o valor estiver incorreto, o responsável deve conferir o documento de origem e validar a próxima leitura.
