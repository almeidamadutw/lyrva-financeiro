# Contas a pagar

A [aba do LYVRA](../components/accounts-payable.tsx) separa o que está previsto, o que foi pago e os títulos que ainda exigem atenção. O Financeiro, a gestora e a CEO consultam as unidades autorizadas no topo da tela. No beta, o suporte autorizado também pode consultar a captura real de Sorocaba.

## Previsão e pagamentos

- **Previsão** mostra as entradas, as saídas e a diferença previstas pelo Clinicorp. Os dois intervalos começam hoje em São Paulo. A janela de 30 dias já inclui a de sete. Compare as janelas sem somá-las.
- Cada indicador precisa estar disponível para todas as unidades da seleção antes da soma. Se o Clinicorp enviar um valor nulo para uma janela, o campo e os cálculos que dependem dele ficam com traço. Uma falha de leitura ou uma previsão de outro dia impede o uso da previsão da unidade. O horário da última leitura fica no rodapé.
- O **caixa apurado** aparece para a gestão quando há abertura no fechamento, o livro alcança hoje e os recebimentos estão conferidos. A variação prevista é calculada à parte.
- **Pagas** permite escolher mês, dia, categoria e tipo de custo. O valor por unidade indica a cobertura do mês antes dos filtros. A tabela usa os pagamentos efetivos já conciliados no livro mensal. A classificação precisa conferir até o centavo em cada combinação de data e categoria. Um traço em lançamentos indica que o detalhamento ainda não pôde ser validado.
- **Atualizar** consulta a cópia do LYVRA. As leituras externas são automáticas. Os botões de PDF e Excel respeitam os filtros do relatório. Os arquivos do suporte levam a indicação de beta.

## Automação de Sorocaba no beta

Com sessão ativa de suporte global no Hub, abra **Automações** ou **Contas a pagar → Em aberto**. Em **Sorocaba** ou **Todas**, a opção inicial **Clinicorp real** mostra somente Sorocaba. Para testar a outra unidade, selecione [Salto de Pirapora](#automação-de-salto-no-beta) no topo.

[Confira a captura](05-fluxos.md#testar-a-automação-de-sorocaba) do mês vigente em São Paulo. A tela distingue os totais do relatório, das pagas e das abertas. Se a coleta falhar, confira o aviso e a data da última captura válida. **Atualizar leitura** relê o que já está no LYVRA, assim como a atualização a cada cinco minutos e ao voltar à aba.

Se o resumo indicar [cadastro incompleto](#cadastro-incompleto), confira os lançamentos antes de atribuir um fornecedor.

Em **Simulação**, o XLSX fictício fica em memória. A recorrência começa desligada e só funciona com a aba aberta. Uma falha ou troca de unidade pausa as leituras simuladas. Recarregar a página reinicia a simulação.

Na simulação, um título ausente do mês sem confirmação de baixa impede a atualização de toda a lista. As [regras do relatório](03-dados-integracoes.md#relatório-de-sorocaba-no-beta) preservam os demais meses. As leituras de teste não alteram o caixa, a DRE nem os dados reais.

## Automação de Salto no beta

Entre com o suporte pelo Hub, escolha **Salto de Pirapora** e abra **Automações** ou **Contas a pagar → Em aberto**. **Clinicorp real** consulta somente a posição de Salto. **Todas** continua exibindo a posição de Sorocaba com um aviso sobre o escopo.

O estado **Em preparação** indica que ainda falta [validar a conta e os relatórios](07-operacao-testes.md#preparar-a-coleta-de-salto). Sem captura, a tela omite os valores. Clique em **Testar com dados fictícios** para [simular o ciclo](05-fluxos.md#testar-a-automação-de-salto). Os testes e o histórico de Salto ficam separados dos de Sorocaba.

Após a ativação, o resumo real usará a última leitura válida de Salto no mês, com horários, filtros, totais e [aviso de cadastro incompleto](#cadastro-incompleto). Os dados da simulação não entram no relatório, na lista oficial, no caixa ou na DRE.

### Cadastro incompleto

O alerta mostra quantas contas em aberto vieram sem fornecedor e quanto elas somam. Esse valor já faz parte do total em aberto. O cálculo considera o mês inteiro, mesmo com filtros na lista. **Ver sem fornecedor** leva à lista das pendências. **Ver todas** ou **Limpar filtros** restaura a lista completa.

Confira o campo **Fornecedor** no lançamento do Clinicorp. O LYVRA mantém o campo vazio quando a exportação não informa o nome. Verifique se o vínculo se aplica à despesa. O alerta, por si só, não indica erro de pagamento.

Após uma nova coleta válida, saem do alerta as contas que receberam fornecedor ou deixaram de constar em aberto. Quando não há mais contas sem fornecedor, o alerta some e a seleção **Sem fornecedor** é desfeita. Para [conferir uma baixa](05-fluxos.md#testar-a-automação-de-sorocaba), considere também as contas novas do período.

## Conferência privada de Sorocaba

O [serviço no servidor](02-arquitetura.md#conferência-privada-de-sorocaba) compara os [três relatórios do Clinicorp](03-dados-integracoes.md#planilhas-de-sorocaba-no-servidor) do mês corrente. A [coleta agendada](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) funciona mesmo com o LYVRA fechado.

O XLSX não traz identificador estável por parcela nem saldo residual explícito. O valor exibido é o do relatório. A leitura não deduz baixas e fica separada da posição manual, do caixa e da DRE. A equipe continua usando a importação abaixo nas duas unidades. Somar as duas fontes pode duplicar valores.

### Retomada automática

Se o serviço de dados ficar indisponível antes da autorização para iniciar, o robô da unidade habilitada volta a tentar por conta própria. As tentativas ficam espaçadas em cerca de 10, 20, 40 e depois 60 minutos. Quando consegue a autorização, ele consulta o Clinicorp e confere os três arquivos como de costume. A coleta volta ao ritmo de aproximadamente uma vez por hora. Tudo funciona com o LYVRA fechado.

Uma falha temporária ao salvar admite até duas novas tentativas de gravar o mesmo resultado e o mesmo ticket, sem outro login. A posição só muda após uma gravação válida. Em caso de atraso, confira o horário da última leitura antes de usar os totais.

Uma pausa manual, um bloqueio de acesso ou a identificação de unidade incorreta exige revisão. Três falhas de coletas que já receberam autorização também pausam a rotina. O [roteiro de operação](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) explica como distinguir os casos.

## Importar uma posição em aberto

Fora do beta, a relação de títulos em aberto por fornecedor depende da importação. A lista importada serve para conferência e mantém a data de importação. Pode haver pagamentos posteriores à lista. Confira o Clinicorp antes de agir.

1. No Clinicorp, obtenha a lista completa de contas em aberto de uma única unidade com o saldo restante de cada parcela. Retire totais e informações de pacientes. Em **Em aberto**, selecione a unidade de destino e use **Baixar modelo** para consultar os cabeçalhos.
2. Selecione um CSV ou XLSX simples, com uma aba, até 2 MB, 80 colunas e 1.000 linhas de dados. No CSV, prefira ponto e vírgula como separador. Use a primeira linha para os títulos das colunas. Remova colunas opcionais que não tenham valores, especialmente Unidade e Situação.
3. Confira na prévia a unidade, os títulos, o total e a posição anterior. O [leitor local](../lib/payables-import.ts) descarta títulos identificados como pagos ou cancelados. Para pagamentos parciais, use só o saldo que falta. Uma lista sem títulos válidos preserva a posição anterior.
4. Marque a confirmação da lista completa e escolha **Salvar posição**. A lista substitui a posição exibida da unidade. O banco preserva as anteriores e a tela mostra os dez recibos mais recentes. Se outra pessoa tiver alterado a lista, atualize e confira a nova posição antes de prosseguir.
5. Filtre por fornecedor, título, categoria, natureza e vencimento. Os cartões consideram a busca e o tipo de custo. O seletor de vencimento refina a tabela, o subtotal e a exportação. Juros e multa são informativos. Só é possível somá-los se todas as linhas filtradas trouxerem o campo. Eles não são somados novamente ao saldo.

| Campo | Como preencher |
| --- | --- |
| Fornecedor | Obrigatório. Nome do fornecedor com até 120 caracteres. |
| Vencimento | Obrigatório. Use DD/MM/AAAA ou AAAA-MM-DD. |
| Saldo em aberto | Obrigatório e positivo. Informe em reais, já com encargos aplicáveis. |
| Unidade | Se a coluna existir, todas as linhas devem corresponder à seleção. |
| ID do título | Use identificadores distintos para parcelas iguais. Se faltar, o sistema usa a linha como referência. |
| Categoria e Tipo de custo | Categoria da despesa e classificação fixa ou variável, se conhecida. |
| Juros e Multa | Valores monetários, nunca percentuais. Em branco significa desconhecido. |
| Situação | Se a coluna existir, a situação precisa ser reconhecida em cada linha. |

## Compras STERYA

O evento de compra de um pedido aprovado faz o pedido aparecer para conferência. O recebimento posterior do material atualiza o mesmo pedido. O código de compra aparece quando fornecido em formato compatível. Os dados do STERYA não trazem valor financeiro, fornecedor ou vencimento para esta consulta.

Em **Compras STERYA**, localize a compra pelo código. Confira o lançamento correspondente no Clinicorp, preencha o código e selecione **Conferir**. A referência é manual e aceita até 100 letras sem acento, dígitos, ponto, hífen, barra ou sublinhado. Em **Conferidas**, use **Reabrir** para corrigir um vínculo. As duas ações registram horário, autoria e revisão. A tela aguarda uma leitura sem erro no próprio dia. O servidor também exige que a compra esteja na leitura válida das últimas 24 horas.

O LYVRA não faz pagamentos, não dá baixa no Clinicorp e não altera o STERYA. Importações e conferências não geram novas despesas no caixa, na previsão nem na DRE.

## Operação

O [agendamento](../supabase/migrations/20261228125639_payable_schedule.sql) verifica a cada dez minutos se há unidade liberada. O [serviço](../supabase/functions/clinicorp-payables/index.ts) reserva a unidade por até 110 segundos, lê compras em ciclos de aproximadamente 30 a 40 minutos e renova a previsão após três horas ou na mudança do dia. Falhas, reservas e limites da fonte podem adiar a leitura. A classificação é retomada uma competência por ciclo, com prioridade para a competência atual.

As credenciais por unidade e a chave de execução permanecem no servidor. O serviço usa as variáveis de credenciais do Clinicorp já existentes. Em `system_secrets`, usa `clinicorp_auto_sync_key`, `sterya_purchase_anon` e `sterya_purchase_token`. No STERYA, autorize somente a empresa vinculada à unidade, com o resumo SHA-256 do segredo na tabela privada de autorizações. Nunca inclua o segredo no cliente, nos relatórios ou nos registros de execução.

Veja os [contratos de leitura](03-dados-integracoes.md#dados-de-contas-a-pagar), os [testes de operação](07-operacao-testes.md#validar-contas-a-pagar) e o [teste PostgreSQL isolado](../tests/run-accounts-payable.mjs).

## Mês sem exportação de pagamentos

A coleta consulta os três filtros. Se **Pago** não disponibilizar uma exportação após a espera, o serviço verifica de novo a unidade, o período, todos os filtros, a ausência do botão, a disponibilidade de **Listar** e a ausência de um total positivo. Só aceita zero se **Todos** e **Contas a Pagar** tiverem lançamentos idênticos nas 12 colunas, inclusive repetições, com totais e categorias conferidos nas duas abas. Uma posição sem nenhuma conta em aberto continua bloqueada. Um arquivo inválido, um download interrompido ou uma diferença de fornecedor impede a atualização.

A virada do mês não comprova a quitação de contas antigas. Para conferir um fornecedor em branco, consulte o mês original e identifique o lançamento por descrição, valor e vencimento no Clinicorp. Não presuma um fornecedor para impostos.

## Contas em aberto com valor zerado

No beta, a leitura automática mantém a conta com zero numérico quando o lançamento também consta em **Todos**, as categorias fecham e a soma em aberto é positiva. A lista mostra **Valor zerado · conferir no Clinicorp**. A conta entra na quantidade e permanece em aberto até a próxima posição validada. Se o saldo do conjunto inteiro for zero ou faltar um valor, o serviço preserva a última posição válida. A importação manual mantém suas regras.
