# Arquitetura técnica

## Stack identificada
- React 19, Next.js/Vinext, Vite, TypeScript e Tailwind.
- Supabase (Postgres, autenticação, RLS e Edge Functions).
- Trabalhadores de integração Clinicorp e sincronização financeira.
- Interface modular em `components/`; helpers em `lib/`.
- Scripts de instalação, build, testes e diagnóstico no projeto.

## Camadas
```text
app/page.tsx                    # entrada do app
components/lyvra-app.tsx        # shell e menu
components/financial-journey.tsx
components/collections-journey-real.tsx
components/collection-analytics.tsx
components/payment-reminder-review.tsx
components/nf-workbook-import.tsx
components/clinicorp-sync-status.tsx
lib/collection-contact.ts
lib/collection-analytics.ts
supabase/functions/
  clinicorp-financial-sync/     # reconciliação durável
  clinicorp-auto-sync/          # conciliação periódica
  clinicorp-sync/               # integração de recebimentos
  access-auth/ e access-admin/ # identidade/administração
  whatsapp-webhook/             # infraestrutura de mensagens
supabase/migrations/            # contratos e políticas SQL
tests/                          # testes automáticos
```

## Separação de responsabilidades
- A fila de notas fiscais e os contadores do painel são carregados ao abrir **Visão geral** ou **Notas fiscais**. A atualização periódica acompanha a tela visível e agrupa os eventos de foco enquanto há uma leitura em andamento.
- Frontend apresenta tarefas/estados; não deve ser fonte autoritativa de baixa.
- Backend/banco controla elegibilidade, identidade do título, pagamentos e acesso.
- Clinicorp é consultado por unidade e o resultado é reconciliado conservadoramente.
- Rotinas podem operar em cadências distintas; consultar [conferência Clinicorp](clinicorp-financial-recovery.md) antes de alterar o trabalhador.

## Segurança
Segredos de API somente em ambiente protegido. Revisões de banco precisam preservar RLS, vínculos de unidade e rastreabilidade.

## Entrada pelo CEO Club Hub

O Hub chama `/api/hub/start`. O aplicativo cria o desafio PKCE e valida o retorno em `/api/hub/callback`. O vínculo corresponde ao UUID do perfil local. O servidor consulta o Hub a cada operação e usa a sessão do usuário local nas políticas RLS. O navegador recebe somente cookies criptografados, HttpOnly, Secure e particionados.

Na Vercel do aplicativo, configure `CEO_HUB_ORIGIN` com a origem HTTPS do Hub, `CEO_HUB_CLIENT_SECRET` com o mesmo segredo de aplicativo do registro central (ao menos 32 caracteres) e `SUPABASE_SERVICE_ROLE_KEY` do projeto local. Os valores privilegiados são exclusivos do servidor. Cadastre as duas URLs HTTPS exatas no registro do Hub.

A migração `hub_native_session_gate` passa a exigir que as sessões autenticadas do PostgREST estejam registradas pelo servidor após a conferência do vínculo. Aplique a migração e as Edge Functions correspondentes em homologação antes da virada. O hook consulta os parâmetros do `authenticator` e interrompe a aplicação se outro hook já estiver configurado ali. Ao usar configuração externa do PostgREST, confirme o hook efetivo. Teste um acesso liberado, outro revogado, uma sessão antiga e o retorno no navegador utilizado pela equipe.
