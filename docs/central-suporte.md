# Administração do LYVRA na Central de Suporte

Abra **Central de Suporte** no LYVRA para fazer um pedido. Quem já recebeu um código continua usando as páginas de ativação e de troca de senha do LYVRA. A equipe de suporte usa **Gerenciar acessos** e **Configurar integrações** para abrir as abas correspondentes do CEO Club One.

## Acessos

Na Central, escolha **LYVRA** e a unidade. O cadastro usa o usuário de entrada do LYVRA e envia o convite à caixa de recuperação da unidade. Para acesso do tipo **Membro**, selecione a rotina da pessoa. A recuperação segue para a caixa já vinculada à conta, depois de confirmar a identidade do titular.

Para executar a alteração, selecione um chamado da mesma unidade, aprovado e **Em execução**. A Central registra a operação e o suporte registra a comprovação antes de concluir o chamado. O LYVRA também registra a operação com o identificador do chamado e do autor. A solicitação pode atualizar nome, função, rotina ou estado ativo da conta. Contas de suporte, contas com mais de uma unidade e responsáveis por rotinas financeiras têm restrições próprias. A recuperação para uma conta em mais de uma unidade é feita pela unidade da caixa responsável.

## Integrações

Na aba **Integrações** da Central, escolha **LYVRA** e a unidade.

- **Clinicorp** mostra o estado da conexão e permite validar ou alterar a associação do assinante e da clínica. Use as credenciais já cadastradas no servidor do LYVRA. A mesma validação usada no LYVRA consulta o provedor e registra a unidade e a integração juntas.
- **WhatsApp Business dos lembretes** verifica o modelo atual na Meta, associa outro modelo aprovado para o lembrete no vencimento e pode abrir o cadastro incorporado da Meta para vincular um número em coexistência. A seleção do número passa pela validação do provedor e o novo vínculo fica pendente de teste interno. A Central usa a conta de integração de cada unidade.
- **Notas fiscais (NFS-e)** mostra o estado do vínculo quando existe. O LYVRA ainda não oferece configuração de emissão automatizada.

Diagnóstico de pagamentos, conciliação manual Clinicorp e teste interno de lembretes ficam em **Sincronização e testes**, no LYVRA. Consulte [Lembretes no vencimento](lembretes-vencimento.md) para o procedimento de validação.

## Implantação coordenada

1. Aplique a migração `20261202121500_operacao_central_suporte.sql` ao banco do LYVRA no ambiente de destino.
2. Publique `central-support-admin` como Edge Function do LYVRA, com `--no-verify-jwt`. A função valida uma assinatura HMAC do servidor da Central sobre o timestamp e os bytes da requisição. Configure `CENTRAL_SUPPORT_BRIDGE_SECRET` com uma chave aleatória exclusiva deste conector e `CENTRAL_SUPPORT_BRIDGE_ACTOR_ID` com o UUID de uma conta local ativa com papel **Suporte** e vínculo com cada unidade administrada.
3. Configure na Central o endereço HTTPS da função em `CENTRAL_SUPPORT_LYVRA_ADMIN_URL` e a mesma chave em `CENTRAL_SUPPORT_LYVRA_ADMIN_SECRET`. Faça homologação com usuários e contas de teste em cada unidade.
4. Para habilitar a janela de cadastro Meta na Central, a configuração Meta do LYVRA precisa autorizar o domínio da Central. Continue usando `META_APP_SECRET` e `META_TOKEN_ENCRYPTION_KEY` no ambiente protegido de Edge Functions. A Central usa apenas o código temporário do cadastro. O LYVRA guarda a credencial num registro privado criptografado.
5. Com a Central homologada, publique os atalhos do LYVRA e as versões de `access-admin`, `access-auth`, `clinicorp-sync`, `whatsapp-embedded-signup` e `whatsapp-reminder-template-check`. Ative `CENTRAL_SUPPORT_ADMIN_ONLY=1` no ambiente de Edge Functions para fechar os atalhos anteriores de alteração. Login, resgate de código, conciliação e teste interno usam suas permissões existentes.

O serviço rejeita assinatura ausente ou expirada, unidade diferente, operação repetida ou acesso sem vínculo. A fila registra o número de operação, autor e chamado. Valores digitados nos formulários, senhas, códigos e tokens ficam fora desse registro. Se uma ação externa não confirmar resposta após o envio, confira a conta ou o modelo antes de abrir outra tentativa.

## Verificação

Em ambiente de teste, confirme leitura isolada por unidade, rejeição de alteração sem chamado e por outro papel, convite, recuperação por e-mail, alteração de conta, validação Clinicorp, estado do modelo WhatsApp e abertura do cadastro Meta. Confirme também que as duas telas de resgate de código continuam funcionando. Registre o resultado por ambiente antes de fechar a homologação.
