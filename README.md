# Painel da república

**Acessar o site: https://tazin9.github.io/republica-4a/**

Site estático (GitHub Pages) para acompanhar as contas da casa, o aluguel, a escala de limpeza e os bidones de água.

**Nenhum dado fica neste repositório.** Os dados ficam numa planilha Google privada. O site conversa com um Google Apps Script ligado à planilha, que só responde para quem entra com usuário e senha.

## Como funciona

```
navegador (docs/)  ──POST──>  Apps Script (apps-script/Code.gs)  ──>  planilha privada
                    usuário+senha → token assinado (30 dias)
```

- `docs/`: o site. `config.js` guarda só o endereço do Apps Script, que não é segredo.
- `apps-script/Code.gs`: o backend. Fica dentro da planilha (Extensões > Apps Script) e é publicado como app da Web executando como o dono da planilha.

## Segurança

- Não existe cadastro. Só entra quem está na aba `moradores` com tipo `morador` **e** tem senha definida pelo menu "🔐 Acessos" da planilha.
- As senhas ficam como hash com sal nas propriedades do script, nunca na planilha nem aqui.
- O token de login é assinado com uma chave guardada no script. Trocar a senha, remover o acesso ou usar "Desconectar todos os aparelhos" invalida os tokens antigos.
- Depois de 5 senhas erradas seguidas, o usuário fica bloqueado por 15 minutos.

## Abas esperadas na planilha

`moradores`, `config`, `servicos`, `meses`, `aluguel`, `contas`, `depositos`, `limpeza`, `bidones` (os cabeçalhos estão em `ABAS` no `Code.gs`).
