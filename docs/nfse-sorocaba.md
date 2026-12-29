# Consulta de NFS-e de Sorocaba no beta

O piloto permite ao suporte global consultar as notas de serviço emitidas pela clínica de Sorocaba que já chegaram ao Ambiente de Dados Nacional (ADN). O Clinicorp fornece os boletos para comparação. A rotina preserva a fila fiscal do Financeiro, os pagamentos e os registros de envio. O piloto não emite nem cancela notas.

## Conectar pelo Hub

1. Entre pelo **CEO Club Hub** com o perfil de suporte autorizado, abra o LYVRA e selecione **Modo beta**. Escolha **Sorocaba** ou **Todas**. Nas duas opções, a consulta real se limita a Sorocaba. Em Salto, apenas a simulação fica disponível.
2. Abra **Notas fiscais → NFS-e real · Sorocaba**. A guia **Simulação** continua usando exemplos fictícios.
3. Confira o final do CNPJ exibido. Se houver divergência, interrompa a configuração e confira o cadastro da unidade. O servidor fixa o CNPJ da consulta.
4. No formulário **Conectar certificado de Sorocaba**, selecione o arquivo `.pfx` da clínica de até 256 KB e informe a senha. Use esses dados apenas no formulário seguro do LYVRA. Mantenha o arquivo e a senha fora de conversas, chamados e capturas de tela.
5. Leia a autorização para guardar os dados no cofre e consultar as notas em segundo plano. Se estiver autorizado, marque a opção e selecione **Conectar certificado**. A primeira consulta ao ADN precisa ser bem-sucedida para ativar a rotina.
6. Confira a validade do certificado, o horário da leitura e a próxima consulta. O agendamento funciona com o LYVRA fechado. **Atualizar leitura** mostra o que o servidor já importou, sem disparar uma nova consulta à Receita.

Para interromper a sincronização, selecione **Desconectar → Confirmar desconexão**. A ação remove a credencial do cofre, mantém as notas importadas e preserva o ponto de leitura do ADN. Para trocar o certificado, desconecte o anterior e refaça a conexão. Fechar a tela ou sair do beta mantém a rotina ativa.

## Conferir o mês

O filtro usa o mês de **emissão**, que pode ser diferente da competência. Os totais de valor consideram apenas notas ativas. As notas canceladas ou substituídas permanecem identificadas no histórico. A tela exibe até 50 registros por página, sem nome, documento do tomador, XML ou chave completa de acesso.

| Indicação | Interpretação |
| --- | --- |
| Possível vínculo | Uma única nota ativa e um único boleto pago coincidem em documento do tomador e do pagador, valor exato e data. A baixa coincide com a emissão ou a competência. |
| Vínculo ambíguo | Há mais de uma combinação possível. Confira os registros na origem. |
| Sem correspondência | O LYVRA não encontrou um boleto que atenda a todos os critérios. Uma baixa em outro dia ou uma nota emitida ao responsável pode explicar a diferença. |
| Sem comparação | A nota está cancelada ou substituída, ou falta o documento do tomador para comparar. |

As indicações servem para conferência. Nenhuma delas dá baixa ou libera o envio de nota ao paciente. Uma lista vazia ou incompleta pode refletir a carga do histórico ou o tempo de compartilhamento do município. Antes de concluir que falta uma emissão, consulte o [Portal Nacional](https://www.nfse.gov.br/EmissorNacional) e, se preciso, a [Nota Fiscal Sorocabana](https://notafiscal.sorocaba.sp.gov.br/).

## Operação do serviço

- A [tela](../components/nfse-sorocaba.tsx) usa `POST /api/hub/nfse`. A rota exige mesma origem, modo beta e confirmação de suporte pelo Hub. O banco verifica a sessão nativa, o perfil, as unidades e a situação de Sorocaba. O [contrato de leitura](../lib/nfse-beta.ts) limita os campos que podem chegar à tela.
- A função `nfse-sorocaba` valida a identidade OIDC da implantação de produção do LYVRA na Vercel. Somente o servidor chama a função de banco `nfse_sorocaba_beta`. A credencial recebe proteção AES-256-GCM no serviço e fica no Vault do Supabase. A auditoria registra a conexão e a desconexão. Não grave corpos de requisições em registros de diagnóstico.
- O trabalho `lyvra_nfse_sorocaba_beta` verifica a cada dois minutos se há uma consulta agendada. A rota `POST /api/nfse/sorocaba` recebe uma autorização de uso único. A reserva dura dois minutos. Só há coleta automática com credencial conectada, válida e unidade ativa.
- O [cliente do ADN](../lib/nfse-adn.ts) usa HTTPS com autenticação mútua e consulta `GET /contribuintes/DFe/{NSU}` em lote, com o CNPJ de Sorocaba. O NSU é a posição na sequência de distribuição do contribuinte. A ordem de chegada pode diferir da data de emissão.
- O [leitor](../lib/nfse-parser.ts) confere a resposta, a sequência de até 50 NSU e o XML em GZip e Base64. Limita a expansão a 1 MiB por documento e 12 MiB por lote. Exige ambiente de produção, referências coerentes e o espaço de nomes fiscal. Notas recebidas e notas de outras unidades não entram na lista. O valor vem de `vServ`, a geração de `dhProc` e a competência de `dCompet`. O banco compara os documentos por HMAC e mantém a chave de acesso na área privada.
- Os eventos de cancelamento direto, deferido e por ofício afetam a nota original. O evento de substituição e a referência `chSubstda` da nova nota identificam a substituída. A solicitação de cancelamento, por si só, não cancela a nota.
- A gravação das notas, eventos e posição do NSU ocorre numa única transação. Lote cheio permite nova consulta após dois minutos. Lote menor ou fim de fila, inclusive E2220 isolado, prevê um intervalo de 65 minutos. Esses intervalos contam até a próxima verificação elegível do agendamento.

## Implantação e conferência

1. Aplique a migração `nfse_sorocaba_beta` no LYVRA e verifique a existência de uma única configuração de Sorocaba. A identificação inicial exige pelo menos três chaves distintas de notas autorizadas do histórico e um único emitente. Se faltar essa confirmação, investigue os cadastros antes de conectar.
2. Publique a função `nfse-sorocaba` com a validação de identidade da Vercel e publique as rotas e a interface do LYVRA. Confirme a recusa de pedidos sem sessão ou autorização, inclusive fora do beta.
3. Execute os [testes de transporte](../tests/nfse-adn.test.mjs), [leitura de lotes](../tests/nfse-parser.test.mjs) e [resposta da tela](../tests/nfse-beta.test.mjs) com dados sintéticos. Verifique senha incorreta, certificado vencido, lote misto, rejeição, duplicidade, cancelamento, substituição e perda de sessão.
4. Após a primeira conexão autorizada, compare um período conhecido com a fonte fiscal. Confira número, emissão, competência, valor e situação. Aguarde uma nova leitura com o LYVRA fechado e confirme o horário ao retornar. Verifique a preservação da fila do Financeiro e a ausência de dados de Salto.

Se o certificado estiver vencido ou o acesso for negado, confira validade e autorização para o CNPJ antes de reconectar. Em caso de limite de consultas, aguarde o próximo horário. Uma resposta inválida preserva a posição anterior. Investigue o formato e o status sem registrar documentos ou avançar o NSU manualmente.

Consulte a [documentação oficial de produção](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual) e os [esquemas XML da versão 1.02](https://www.gov.br/nfse/pt-br/biblioteca/documentacao-tecnica/documentacao-atual/esquemas-xsd-v1.02-20261208.zip).
