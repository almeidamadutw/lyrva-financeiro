# Renegociações

**Para renegociar** abre com os pacientes que têm dois ou mais boletos vencidos em aberto na unidade selecionada. A lista inclui todos os meses. Em **Acordos e histórico**, acompanhe as propostas e os acordos registrados. O período inicial desse histórico começa em **01/01/2026**, inclusive para dívidas que venceram antes disso.

A aba [Ações até hoje](04-funcionalidades.md#ações-até-hoje) e os [filtros de cobrança](04-funcionalidades.md#filtros-de-cobrança) ajudam a selecionar os títulos da carteira. Os prazos de notificação, proposta, AR e análise jurídica são orientações para a equipe. O histórico mostra as ações registradas. A fila não envia notificações nem encaminha títulos a protesto.

## Carta de AR e protesto

Em **Para renegociar**, expanda o paciente, escolha um boleto liberado e clique em **Abrir ficha → Carta de AR e protesto**. Escolha a **Etapa a registrar** e clique em **Salvar registro**. O LYVRA guarda o canal, o horário, o responsável e a observação opcional. A equipe realiza os envios fora do sistema.

1. Para separar um atendimento pendente, escolha **Colocar na fila de AR**. Se já fez o envio, escolha **Registrar envio** no canal usado. Para envio por WhatsApp e e-mail, salve um registro por canal. **WhatsApp Sorocaba**, **WhatsApp Salto** e **E-mail** têm registros independentes.
2. Se o canal estiver bloqueado ou indisponível, registre essa opção. Após enviar, registre **Sem retorno**, **Visualizado** no WhatsApp ou **Paciente respondeu**, conforme o que verificou. Uma tentativa sem resultado registrado continua pendente.
3. A opção **Carta física** aparece para registro de envio somente após falha explícita nos três canais digitais. Se o paciente visualizou em um dos WhatsApps, dispense a carta física. Se já postou, registre o resultado quando conhecido.
4. Com WhatsApp visualizado ou carta física sem retorno, confira se houve resposta. Se o paciente não respondeu e a equipe decidiu encaminhar o título, selecione **Colocar este boleto na fila de protesto** e marque **Conferi que o paciente não respondeu**. Depois do encaminhamento, escolha **Registrar envio para protesto**. Use **Registrar protesto confirmado** apenas após a confirmação.
5. Registre também respostas tardias. Elas pausam encaminhamentos pendentes. Se já houve envio para protesto, confira o andamento com a equipe. O histórico preserva o envio.

O AR vale para a dívida do paciente na unidade. Cada boleto tem seu próprio protesto. Para acompanhar a etapa atual, use o filtro **Carta de AR e protesto**. Ele distingue **Enviar carta de AR**, **Carta de AR enviada**, **Enviar para protesto**, **Enviado para protesto**, **Protestado**, **Paciente respondeu** e **Sem registro**.

## Como registrar um acordo

Na ficha de cobrança e em **Acordos e histórico → Registrar contato**, escolha o canal de cada nova tentativa. Contatos antigos podem aparecer como **Ligação**, padrão das versões que não pediam o canal. O filtro conserva o histórico original. Em caso de dúvida, consulte a anotação do atendimento.

1. Escolha o boleto na [carteira correspondente](04-funcionalidades.md#régua-de-cobrança) e registre **Em negociação** com a anotação do contato. Para acompanhar a proposta, abra a ficha em **Renegociações → Acordos e histórico**. Em **Registrar contato**, escolha o **Canal do contato**, descreva o atendimento, informe o valor oferecido se houver e clique em **Salvar contato**.
2. Quando o paciente aceitar, escolha **Fechar acordo** na ficha. A opção **Renegociação concluída** em qualquer carteira abre a mesma conferência. Selecione apenas os boletos vencidos incluídos no acordo. O fechamento fica no histórico como acordo e não conta como outra tentativa de cobrança. Aguarde a validação de cada um no Clinicorp.
3. Informe o valor total oferecido, a data prometida pelo paciente para o primeiro pagamento e as parcelas. O primeiro vencimento contratual pode ser diferente da data prometida.
4. Vincule os boletos novos do paciente na mesma unidade. Se ainda não tiverem sido emitidos, monte o cronograma, revise os centavos e os vencimentos. Assim que estiverem disponíveis, abra **Vínculos a conferir** e selecione cada boleto pelo identificador, valor e vencimento. O cronograma local não emite boletos.
5. Confira a soma antes de concluir. A operação encerra os casos de origem selecionados. As demais dívidas do paciente permanecem independentes. A trava vale para cada boleto original e cada novo boleto vinculado, inclusive depois de uma baixa.
6. Para uma baixa manual, confira o recebimento integral e informe a data e a justificativa na parcela. Use **Desfazer baixa manual** para corrigir um lançamento. O histórico identifica quem fez cada operação. Essa baixa vale no acompanhamento do LYVRA e não altera o Clinicorp, as notas, os lembretes ou os lançamentos bancários.

## Acompanhamento e alertas

O primeiro boleto fica em **Aguardando** até o fim da data combinada, no horário de São Paulo. No dia seguinte, sem baixa, entra em **1º boleto não pago**. Uma confirmação posterior substitui o atraso pela data efetiva. O mesmo critério usa o vencimento de cada parcela seguinte. Se a segunda vencer sem baixa, o primeiro boleto continua pago e o acordo aparece em **Outras parcelas em atraso**.

As carteiras sinalizam os atrasos dos acordos mesmo quando a parcela não consta no filtro mensal. Os avisos são internos. Um pagamento de outro contrato, uma promessa ou o desaparecimento de um título não confirmam a baixa. Divergências de identificação, cancelamentos e estornos pedem conferência. Uma parcela ainda sem vínculo precisa de associação ao título para ter baixa automática. Ao receber a confirmação, o sistema prioriza o Clinicorp e não soma novamente uma baixa manual.

## Recuperar históricos externos

Use **Indícios com baixa** para localizar boletos com recebimento após o indício e **Indícios com atraso** para revisar os vencidos. Esses filtros podem se sobrepor quando há várias parcelas. As listas e os arquivos ficam separados do caixa. Em **Histórico a conferir**, confira o motivo da seleção, as datas e os boletos. Uma prorrogação de vencimento pode ser apenas uma correção. Para o mesmo boleto prorrogado, escolha a linha de vencimento original como origem e a referência atual como parcela do acordo. Só confirme com evidência do acordo, data, valor, promessa e boletos corretos. Descarte um indício incorreto com justificativa. Se faltarem documentos, mantenha a ficha para conferência.

Para acordos ausentes da lista, escolha **Localizar no Clinicorp**, pesquise o nome e verifique a unidade e os títulos. A consulta acessa os dados sincronizados. Só a confirmação cria um acordo. O conferente fica registrado no histórico. Sem identificação documentada do negociador, o acordo permanece sem autoria.

## Gestão e relatórios

- Filtre por unidade, responsável, paciente e data do contato ou acordo. A data do primeiro pagamento seleciona acordos retomados. Uma pessoa pode ter mais de um acordo com títulos distintos.
- Os valores separam a dívida vencida, o total acordado, o que foi recebido e o saldo por acordo. O painel acompanha todas as parcelas com baixa dos acordos selecionados. A evolução mensal usa a data efetiva de cada baixa.
- A taxa de retomada divide os acordos com primeiro boleto pago pelos acordos fechados selecionados. A recuperação financeira compara o recebido acumulado à dívida original. As propostas em andamento e os indícios não entram nas receitas.
- Baixe PDF ou Excel da lista filtrada. O **Relatório de retomadas** das carteiras mostra uma linha por acordo com primeiro boleto pago. A consulta anterior fica separada para conferência, pois não identificava o primeiro boleto com segurança.
