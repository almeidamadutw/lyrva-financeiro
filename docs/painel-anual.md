# Painel anual do LYVRA

O painel reúne duas consultas independentes. **Resultado anual** acompanha caixa, receita, gastos e rentabilidade. **Inadimplência** acompanha os boletos em atraso e a recuperação confirmada. A consulta é somente de leitura.

Gestoras e CEO acessam as unidades autorizadas. O seletor superior restringe os cartões, gráficos, históricos e arquivos. O consolidado aparece quando a consulta inclui as duas unidades. O suporte usa o beta com dados fictícios e arquivos identificados como beta.

## Resultado anual

1. Selecione o ano e escolha o último mês em **Acumular até**. O início é janeiro e o período em curso termina na data da consulta, no horário de São Paulo.
2. Confira os cartões por unidade. O resultado de caixa é a diferença entre entradas e saídas do período, sem saldo inicial. A receita e os gastos seguem a mesma competência e os mesmos ajustes da DRE mensal.
3. Em **Evolução no ano**, escolha o indicador e compare os meses ou o acumulado desde janeiro. O resultado líquido é a receita menos os gastos. A margem é o resultado total dividido pela receita total. Receita zero ou indisponível deixa a margem sem valor.
4. Abra **Conferências e ajustes** para ver as ressalvas por unidade e mês. Uma pendência afeta o total do indicador correspondente e o consolidado. Os meses com valor disponível continuam visíveis no histórico.
5. Em **Posição mensal**, selecione uma unidade ou o consolidado e clique no mês para abrir a DRE. O painel mostra a posição atual, inclusive para meses fechados. Consulte as versões salvas em **Fechamento mensal**.

A tela usa uma consulta `monthly_dre` por carregamento e recorta a janela de 12 meses no início do ano selecionado. Alterar o último mês, o indicador ou o tipo de gráfico reutiliza a consulta carregada. **Atualizar** repete a leitura.

## Inadimplência

Selecione o ano e os meses inicial e final. O histórico permite conferir os 12 meses de 2027, inclusive os futuros. O gráfico e os acumulados consideram somente os meses decorridos. O saldo final passa à abertura do mês seguinte quando há leitura válida na virada. O acumulado usa os saldos das extremidades do período e soma apenas os movimentos.

Uma redução da carteira pode decorrer de recebimento confirmado, renegociação, desconto, cancelamento ou ajuste. Cada categoria tem coluna própria. O indicador **Recebido** ajuda a conferir a recuperação em dinheiro. Os recebimentos já considerados no caixa não devem ser somados novamente ao resultado.

Consulte as [regras da carteira](inadimplencia-anual.md) para interpretar a primeira leitura, as lacunas no histórico e as diferenças entre a posição verificada e a base do Clinicorp.

## Arquivos e conferência

**Baixar PDF** e **Baixar Excel** incluem todas as unidades do filtro superior e o período selecionado. A seleção do gráfico e os botões de detalhamento afetam apenas a visualização. Para exportar uma única unidade, use o seletor superior. Sem dados no período, as exportações ficam desabilitadas.

Os [testes do painel](../tests/annual-finance.test.mjs) cobrem a separação entre anos, o escopo das unidades, os relatórios, a margem consolidada, as pendências e a continuidade dos saldos.

```sh
node --test tests/annual-finance.test.mjs
```
