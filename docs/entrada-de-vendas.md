# Controle de Entrada de Vendas

O CRC opera a **Entrada Programada** no AVERA. Em 23/12/2026, a tela de vendas foi retirada do LYVRA para todos os perfis. O histórico financeiro e as consultas de baixa do AVERA continuam disponíveis.

## Indicadores de referência da antiga tela financeira

| Indicador | Critério |
| --- | --- |
| Vendas negociadas | Valor do orçamento, no mês em que a negociação foi registrada |
| Recebido | Somatório das baixas pelo dia efetivo do recebimento, com entrada e saldo em cartões próprios |
| Em aberto no mês | Boletos e valores no ato sem baixa, pelo vencimento |
| Ticket médio de entrada | Entradas confirmadas no mês ÷ número de pacientes distintos com baixa de entrada no mês |
| Meta, falta e percentual | R$ 80.000 para Salto de Pirapora, de junho a dezembro de 2026, conforme a planilha. A tela informa quando não há meta de referência |
| Faixa de entrada na venda | OK a partir de 30%, Atenção a partir de 20% e abaixo de 30%, Baixo abaixo de 20% |
| Apto para aprovação | O recebimento alcançou a entrada combinada ou o mínimo do acordo anterior. Com entrada zero, o AVERA permite registrar a aprovação interna desde o acordo, sem lançar recebimento |

A planilha **Controle de Entrada de Vendas** é referência para métricas e meta. Os cálculos usam o orçamento e as baixas do módulo. Algumas fórmulas das abas antigas referenciam colunas ou intervalos inconsistentes. O arquivo permanece como referência histórica, e seus valores requerem conferência antes de lançamento. O histórico de parcelas do Clinicorp continua no fluxo próprio de conciliação.

## Integração com o AVERA

As negociações e parcelas pertencem ao AVERA, com vínculo por orçamento e unidade. Ajustes manuais ficam no fluxo do CRC. O painel do LYVRA deixou de chamar a função de vendas. A consulta de recebimentos usada pelo serviço do AVERA continua independente.

## Conciliação com o Clinicorp

O CRC informa os valores e os vencimentos negociados. A baixa pode ocorrer automaticamente depois que o LYVRA importar o pagamento e o AVERA consultar essa informação. O acordo, mesmo sem entrada, por si só não é um recebimento.

A consulta exige a mesma unidade ativa, empresa do Clinicorp, paciente, tratamento, data de vencimento e valor integral. O título precisa estar presente, recebido e confirmado, sem cancelamento ou estorno identificado. A data usada é a do recebimento ou, se faltar, a da confirmação, entre a data do acordo e o dia atual em São Paulo.

Se houver mais de uma correspondência, valor parcial ou diferença de cadastro, a rotina deixa o caso para conferência. Compare o título no Clinicorp com os dados da parcela e consulte o histórico antes de registrar o valor integral manualmente. Corrija ou estorne uma baixa anterior somente após verificar o motivo. A consulta não faz estorno automático.
