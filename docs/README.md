# Documentação oficial | LYVRA

Repositório: `lyrva-financeiro`. Referência do código e migrações: `main` inspecionada em 2026-11-11.

1. [Objetivo e escopo](01-visao-geral.md)
2. [Arquitetura](02-arquitetura.md)
3. [Banco, Clinicorp e integrações](03-dados-integracoes.md)
4. [Módulos e telas](04-funcionalidades.md), incluindo [relatórios em PDF da Régua e de Diárias](04-funcionalidades.md#baixar-relatórios-financeiros)
5. [Fluxos operacionais](05-fluxos.md)
6. [Regras e permissões](06-regras-permissoes.md)
7. [Instalação, testes e publicação](07-operacao-testes.md)
8. [Pendências e requisitos novos](08-pendencias.md)
9. [Histórico da documentação](CHANGELOG.md)
10. [Política de atualização](CONTRIBUTING.md)

## Documentos especializados preservados
- [Conferência financeira Clinicorp](clinicorp-financial-recovery.md): detalhes do processamento de histórico, identidade, limites e reconciliação.
- [Lembretes no dia do vencimento](lembretes-vencimento.md): regra de data, conteúdo da mensagem, preparação da lista e bloqueio dos disparos nesta etapa.
- [Administração na Central de Suporte](central-suporte.md): gestão de contas, Clinicorp, WhatsApp Business e implantação coordenada.

**Escopo da revisão:** documentação, não homologação operacional. Uma página, rotina ou migração presente no código não comprova que a API externa e os dados da instância estejam corretos.

- [Controle de Entrada de Vendas](entrada-de-vendas.md)
