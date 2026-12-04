# Fluxos passo a passo

## 1. Conferir pacientes e unidade
1. Entre com perfil autorizado.
2. Selecione **Sorocaba** ou **Salto de Pirapora**.
3. Abra **Pacientes** e procure antes de cadastrar.
4. Confira identidade e informações financeiras; não confie em coincidência de nome.
5. Se importar planilha, revise cada unidade incerta antes de confirmar.

## 2. Lembrete de boleto
1. Abra **Jornada financeira** ou **Lembretes de boleto**.
2. Em **Lembretes de boleto**, selecione a data para conferir apenas os boletos que vencem nesse dia. A regra é o próprio dia do vencimento, no fuso de São Paulo.
3. Revise internamente destinatário, unidade, vencimento e situação no Clinicorp. O valor da tabela serve para a conferência da equipe.
4. Confira a prévia: ela lembra que o boleto vence hoje, sem valor, número da parcela, arquivo ou link. O boleto e seus dados ficam para o atendimento somente se o paciente pedir.
5. Títulos pagos, cancelados ou excluídos não devem receber lembrete. O envio continua bloqueado nesta etapa; marcar ou desmarcar apenas simula a seleção.

## 3. Cobrança e negociação
1. Após o prazo previsto, abra **Régua de cobrança**.
2. Use **Todos** para localizar quem aguarda o primeiro contato. Os pacientes com um boleto vencido na unidade ficam na carteira da Duda e aparecem primeiro. Dentro de cada carteira, os casos aparecem pela data de entrada na régua. Para a mesma data, os nomes aparecem de A a Z.
3. Para localizar pacientes com dois boletos vencidos antes de avisá-los, escolha **Exatamente 2 vencidos** no filtro **Boletos vencidos**. Ajuste unidade e período; use **Todos** para o primeiro contato ou **Hoje** para acompanhar quem aguarda resposta. **Limpar** restaura todos os vencimentos e carteiras.
4. Abra o caso, confira a conciliação e registre contato, canal, resultado e próxima ação.
5. Casos aguardando resposta aparecem em **Hoje**; datas combinadas em **Promessas**.
6. Registre renegociação somente com contexto da parcela e sem confundir promessa com quitação.
7. Uma baixa confirmada remove o título elegível da régua; revisar divergências antes de decidir.

## 4. Nota fiscal
1. Abra **Notas fiscais**.
2. Digite parte do nome em **Buscar paciente**. Se quiser consultar o histórico, selecione **Todas as competências**.
3. Confira a situação da nota na unidade selecionada. Notas em processamento seguem em aberto.
4. O LYVRA atualiza a situação por sincronização após a confirmação da autorização no Clinicorp.

## 5. Acompanhamento de integração
1. Abra **Integrações** e/ou o indicador de sincronização do Clinicorp.
2. Consulte falhas, limites, unidades e título em conferência.
3. Priorize diagnóstico; não forçar união de registros com identidade ambígua.
4. Consulte [documento especializado](clinicorp-financial-recovery.md) antes de alterar o trabalhador.

## 6. Conferir a folha e registrar a diária

1. Abra **Diárias** no menu lateral e escolha a unidade e o mês de trabalho. Se a liberação acabou de ser feita, recarregue a página.
2. Cadastre o profissional uma vez na unidade e informe a forma de remuneração e a data inicial da regra. Nas competências seguintes, selecione o cadastro já salvo. Para um reajuste, abra **Regra de remuneração** e salve a nova vigência.
3. Com a folha física em mãos, selecione o profissional e clique em **Lançar** na linha do dia. Confirme a assinatura do profissional e o visto do financeiro.
4. Para entrega ou procedimento, clique em **Calcular valores** abaixo do valor do dia. Selecione a entrega tabelada ou informe o procedimento. Quando houver histórico para aquele procedimento, confira o valor sugerido e ajuste se necessário. Informe a quantidade e clique em **Incluir** para cada item. Confira o total e use **Adicionar à diária**.
5. Descreva os procedimentos ou entregas conferidos no campo abaixo do valor. Use **Salvar pendência** para um dia que ainda precisa de conferência. Com os dois vistos, confira o valor e clique em **Validar comparecimento** para enviar a diária à fila de aprovações.
6. Revise **A pagar para o profissional** e **A pagar na unidade** na competência. Os totais indicam a parcela que aguarda aprovação. Depois da aprovação e do pagamento efetivo, abra o dia e use **Registrar pagamento** com a data e a referência do comprovante, quando houver.
7. Para corrigir um dia validado, use **Reabrir dia** e informe o motivo. Use **Cancelar lançamento** para retirar um registro indevido. O histórico do dia mostra quem fez cada ação.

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
Siga o [passo a passo da negociação e da confirmação de recebimentos](entrada-de-vendas.md).

## Acesso e suporte

Entre na Área de acesso do CEO Club Hub e selecione Financeiro na lateral. Para ativar a conta ou trocar a senha, informe o código do suporte no Hub. A Central de Suporte reúne os chamados, os acessos e os controles de integração Clinicorp e WhatsApp. O botão Voltar ao Hub retorna à área de trabalho.
