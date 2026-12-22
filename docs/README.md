# Documentação oficial | LYVRA

Repositório: `lyrva-financeiro`. Referência do código e migrações: `main` inspecionada em 2026-11-11.

1. [Objetivo e escopo](01-visao-geral.md)
2. [Arquitetura](02-arquitetura.md)
3. [Banco, Clinicorp e integrações](03-dados-integracoes.md)
4. [Módulos e telas](04-funcionalidades.md), incluindo [Distratos](04-funcionalidades.md#distratos-de-pacientes), o [relatório de retomadas](04-funcionalidades.md#relatório-de-retomadas) e os [relatórios em PDF da Régua e de Diárias](04-funcionalidades.md#baixar-relatórios-financeiros)
5. [Fluxos operacionais](05-fluxos.md), incluindo [como trabalhar com o perfil Financeiro](05-fluxos.md#rotina-do-financeiro)
6. [Regras e permissões](06-regras-permissoes.md), com o [escopo por unidade do Financeiro](06-regras-permissoes.md#perfil-financeiro)
7. [Instalação, testes e publicação](07-operacao-testes.md)
8. [Pendências e requisitos novos](08-pendencias.md)
9. [Histórico da documentação](CHANGELOG.md)
10. [Política de atualização](CONTRIBUTING.md)

## Documentos especializados preservados
- [Renegociações](renegociacoes.md) explica o registro na régua, a conferência do histórico desde janeiro de 2026 e a leitura dos indicadores.
- [Conferência financeira Clinicorp](clinicorp-financial-recovery.md): detalhes do processamento de histórico, identidade, limites e reconciliação.
- [Lembretes no dia do vencimento](lembretes-vencimento.md): regra de data, seleção do telefone, envio diário e conferência da entrega.

**Escopo da revisão:** documentação, não homologação operacional. Uma página, rotina ou migração presente no código não comprova que a API externa e os dados da instância estejam corretos.

- [Entrada de Vendas e conciliação com o AVERA](entrada-de-vendas.md) reúne as regras de baixa automática e conferência pela equipe.
