# Documentação oficial | LYVRA

A documentação acompanha o código e as migrações do repositório `lyrva-financeiro`. Consulte o [histórico](CHANGELOG.md) para identificar as alterações e validações de cada versão.

1. [Objetivo e escopo](01-visao-geral.md)
2. [Arquitetura](02-arquitetura.md)
3. [Banco, Clinicorp e integrações](03-dados-integracoes.md)
4. [Módulos e telas](04-funcionalidades.md), incluindo [Distratos](04-funcionalidades.md#distratos-de-pacientes), o [relatório de retomadas](04-funcionalidades.md#relatório-de-retomadas) e os [relatórios em PDF das carteiras e de Diárias](04-funcionalidades.md#baixar-relatórios-financeiros)
5. [Fluxos operacionais](05-fluxos.md), incluindo [como trabalhar com o perfil Financeiro](05-fluxos.md#rotina-do-financeiro)
6. [Regras e permissões](06-regras-permissoes.md), com o [escopo por unidade do Financeiro](06-regras-permissoes.md#perfil-financeiro)
7. [Instalação, testes e publicação](07-operacao-testes.md)
8. [Pendências e requisitos novos](08-pendencias.md)
9. [Histórico da documentação](CHANGELOG.md)
10. [Política de atualização](CONTRIBUTING.md)

## Navegação e avisos

- [NFS-e real de Sorocaba no beta](nfse-sorocaba.md) explica como conectar o certificado, conferir notas emitidas e comparar os boletos do Clinicorp. Veja [como operar o piloto](07-operacao-testes.md#piloto-de-nfs-e-de-sorocaba).

- [Métricas da equipe](03-dados-integracoes.md#ações-da-equipe) detalha o que entra na contagem do Hub. Veja [como consultar o LYVRA](05-fluxos.md#consultar-as-métricas-do-lyvra) e [como validar os totais](07-operacao-testes.md#homologar-métricas-e-beta).

- [Contas a pagar](contas-a-pagar.md) reúne a previsão de caixa, os pagamentos do Clinicorp, a posição em aberto e a conferência de compras do STERYA. Veja [como conferir uma unidade](05-fluxos.md#conferir-contas-e-compras) e [como validar a integração](07-operacao-testes.md#validar-contas-a-pagar).
- [Automação de Salto no beta](contas-a-pagar.md#automação-de-salto-no-beta) tem [simulação por unidade](05-fluxos.md#testar-a-automação-de-salto) e [preparação do serviço de leitura](07-operacao-testes.md#preparar-a-coleta-de-salto). A ativação depende da conferência no Clinicorp.
- [Automação de Sorocaba no beta](contas-a-pagar.md#automação-de-sorocaba-no-beta) permite ao [suporte do Hub](06-regras-permissoes.md#contas-a-pagar-e-compras) consultar a captura real do Clinicorp, conferir o alerta de [cadastro incompleto](contas-a-pagar.md#cadastro-incompleto) e testar a simulação separadamente. Veja [como consultar](05-fluxos.md#testar-a-automação-de-sorocaba).
- [Conferência privada de Sorocaba](contas-a-pagar.md#conferência-privada-de-sorocaba) compara três planilhas do Clinicorp no servidor. Consulte a [retomada automática](contas-a-pagar.md#retomada-automática) quando o serviço de dados ficar indisponível. Veja as [permissões da conta de leitura](06-regras-permissoes.md#conta-de-leitura-de-sorocaba). Consulte as [regras dos arquivos](03-dados-integracoes.md#planilhas-de-sorocaba-no-servidor), a [operação](07-operacao-testes.md#operar-a-conferência-privada-de-sorocaba) e as [pendências de homologação](08-pendencias.md#contas-a-pagar-e-compras).
- [Painel anual](painel-anual.md) compara o resultado de cada unidade e o consolidado. A aba [Inadimplência](inadimplencia-anual.md) mostra separadamente os recebimentos confirmados e as demais baixas da carteira. Confira [os acessos](06-regras-permissoes.md#acesso-ao-painel-anual) e [como validar a virada do ano](07-operacao-testes.md#validar-o-painel-anual).
- [Metas e rotinas](04-funcionalidades.md#metas-e-rotinas) fica em **Visão geral**. Consulte o [passo a passo](05-fluxos.md#conferir-as-rotinas-e-registrar-análises) e os [critérios da apuração](06-regras-permissoes.md#metas-e-calendário-do-financeiro).
- [Filtros de cobrança](04-funcionalidades.md#filtros-de-cobrança) e [Ações até hoje](04-funcionalidades.md#ações-até-hoje) ajudam a organizar as duas carteiras. Veja [como registrar o canal da tentativa](05-fluxos.md#3-cobrança-e-negociação), [quando o contato é liberado](06-regras-permissoes.md#prazos-e-próxima-ação) e [como validar a fila](07-operacao-testes.md#validar-as-ações-de-cobrança).
- [Receita automática do Clinicorp](03-dados-integracoes.md#receita-automática-do-clinicorp) usa o mês de execução dos procedimentos de cada unidade. Veja [como interpretar o resultado](04-funcionalidades.md#lucro-líquido), [tratar uma pendência](clinicorp-financial-recovery.md#conferir-a-dre-com-o-clinicorp) e [testar a integração](07-operacao-testes.md#validar-a-receita-automática).
- [DRE mensal](04-funcionalidades.md#dre-mensal) compara gastos, resultado e margem de Sorocaba e Salto de Pirapora. Veja [como comparar as unidades](05-fluxos.md#comparar-as-unidades-na-dre), [quem tem acesso](06-regras-permissoes.md#acesso-à-dre) e [como validar a consulta](07-operacao-testes.md#validar-a-dre-mensal).
- [Despesas gerais, Fluxo de caixa e Lucro líquido](04-funcionalidades.md#despesas-gerais) ficam em **Fechamento mensal**. Veja [como conferir a base do mês](05-fluxos.md#conferir-a-base-do-mês), [como interpretar divergências do Clinicorp](clinicorp-financial-recovery.md#conferência-dos-relatórios-mensais) e [como validar a importação](07-operacao-testes.md#validar-despesas-caixa-e-resultado).
- [Fechamento mensal](04-funcionalidades.md#fechamento-mensal) reúne os [critérios por área](03-dados-integracoes.md#competência-do-fechamento), o [passo a passo](05-fluxos.md#conferir-e-fechar-o-mês), as [permissões](06-regras-permissoes.md#fechamento-por-unidade) e a [validação operacional](07-operacao-testes.md#validar-o-fechamento-mensal).

- [Modo beta](04-funcionalidades.md#modo-beta) e [registro das ações da equipe](03-dados-integracoes.md#ações-da-equipe). Veja [como testar pelo Hub](05-fluxos.md#testar-com-a-conta-de-suporte).

- [Entrada pelo Hub](07-operacao-testes.md#abertura-do-painel-pelo-ceo-club-hub). Os favoritos operacionais abrem o aplicativo dentro da área de trabalho.
- [Menu e identificação da conta](04-funcionalidades.md#acessos-e-suporte). Use a navegação do Hub para pedir suporte, voltar à área de trabalho ou sair.
- Para os sistemas do CEO Club, um status de divergência deve explicar o motivo registrado ao passar o mouse, focar com teclado ou tocar. Se faltar a justificativa, indique o que conferir sem presumir a causa.

## Documentos especializados preservados
- Em [Checkouts](05-fluxos.md#conferir-checkouts), veja como consultar as pendências por unidade, distinguir as [origens da classificação](04-funcionalidades.md#checkouts) e conferir a observação e o contrato de prestação de serviço.
- Consulte [qual carteira abrir](04-funcionalidades.md#régua-de-cobrança), [como registrar carta de AR e protesto](renegociacoes.md#carta-de-ar-e-protesto) e [como validar a separação das carteiras](07-operacao-testes.md#carteiras-de-cobrança-e-renegociação).
- [Renegociações](renegociacoes.md) explica o registro de acordos, a conferência do histórico desde janeiro de 2026 e a leitura dos indicadores.
- [Conferência financeira Clinicorp](clinicorp-financial-recovery.md): detalhes do processamento de histórico, identidade, limites e reconciliação.
- [Lembretes no dia do vencimento](lembretes-vencimento.md): [aprovação por boleto](lembretes-vencimento.md#aprovar-o-lembrete-de-um-boleto), [consulta a cada 12 horas](lembretes-vencimento.md#conferência-de-pagamento-a-cada-12-horas), envio diário e entrega.

**Escopo da revisão:** documentação, não homologação operacional. Uma página, rotina ou migração presente no código não comprova que a API externa e os dados da instância estejam corretos.

- [Conciliação da Entrada Programada](entrada-de-vendas.md) descreve a consulta de pagamentos para o CRC no AVERA.

- [Pacientes e tarefas do financeiro](04-funcionalidades.md#pacientes-e-tarefas-do-financeiro) inclui a conferência das divergências de NFS-e e a busca por unidade.

## Recuperação das rotinas financeiras

Consulte o [aviso de cobrança da Meta](lembretes-vencimento.md#aviso-de-cobrança-da-meta), a [conferência sem pagamentos](contas-a-pagar.md#mês-sem-exportação-de-pagamentos) e o [roteiro de recuperação dos checkouts](07-operacao-testes.md#recuperação-dos-checkouts-e-dos-relatórios).

Veja [como localizar um XLSX recusado](07-operacao-testes.md#como-localizar-um-xlsx-recusado) sem registrar conteúdo financeiro.

Consulte a [conferência de valores zerados](contas-a-pagar.md#contas-em-aberto-com-valor-zerado) na leitura automática das contas a pagar.
