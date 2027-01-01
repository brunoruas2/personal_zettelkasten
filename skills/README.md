# Skills AZM

Skills do agente para o **AZM-V2**. O modelo está nos zettels "Modelo teórico" e "Arquitetura geral"; se a skill divergir deles, os zettels vencem. Acessam a base só pelo MCP do Zettelkasten (`/api/mcp`, chave `zk_`) e funcionam em Claude e GitHub Copilot.

O método funciona sem IA. As skills só poupam tempo: nenhuma decide se a pessoa entendeu.

| Skill | Papel | Lê | Escreve |
|---|---|---|---|
| `azm-sessao` | Acha o que está em estudo, mergulha na fonte e usa isso como roteiro da conversa | "Estudando no momento", as referências e a fonte | átomos, glossário, referências e o ponto de parada |
| `azm-codeflow` | Documenta um comportamento de um ou mais repositórios como fluxo com zoom | repositórios locais e fluxos já gravados | um zettel por comportamento, com o commit de cada repositório |

## Onde fica cada coisa

- **O que estou estudando:** zettel "Estudando no momento", com um link `[[@…]]` por referência.
- **Onde parei:** linha `> **Parei em:**` na referência (livro ou curso).
- **O que aprendi:** um zettel por átomo, com `[[@fonte|ponto exato]]`.

Tipos: só `referencia` é necessário. `atomo` é usado se existir. O agente não cria tipos; isso é da pessoa, no painel "Tipos de zettel".

## Instalar e validar

```bash
python scripts/install_skills.py                               # pergunta agente e harness (TTY)
python scripts/install_skills.py --agent claude --harness cli  # ~/.claude/skills/
python scripts/install_skills.py --agent copilot --harness vscode --project  # .github/skills/ do repositório
python scripts/install_skills.py --dry-run --yes               # só lista; --yes usa os padrões (claude, cli)
python scripts/check_skills.py                                 # valida frontmatter, tamanho e tools citadas
python -m unittest discover scripts/tests                      # testes dos scripts
```

Flags: `--agent claude|copilot`, `--harness cli|vscode` (Claude: `cli`; Copilot: `cli` ou `vscode`), `--project` (instala no repositório em vez do usuário), `--link` (symlink em vez de cópia), `--dry-run`, `--yes`. Sem TTY o instalador nunca pergunta. Os destinos ficam numa tabela única no topo do script, com as fontes da documentação.

Ao final o instalador imprime como configurar o MCP do agente escolhido, sempre com o placeholder `<SUA_CHAVE_zk_>`; ele nunca lê, grava nem imprime uma chave real:

- **Claude:** `claude mcp add --transport http zettelkasten <URL>/api/mcp --header "Authorization: Bearer <SUA_CHAVE_zk_>"`.
- **Copilot:** bloco `mcpServers` (`type: http`, `url`, `headers`) em `~/.copilot/mcp-config.json`; no VS Code, a chave vem de variável de ambiente.

**Skills obsoletas.** O instalador remove automaticamente do destino somente as de versões anteriores (`azm-captura`, `azm-tutor`, `azm-consolidar`, `azm-trilha`, `azm-pratica`, `azm-teste` e `azm-organizar`), listando cada remoção; com `--dry-run` só lista. Qualquer outra pasta `azm-*` que não venha deste repositório é mantida e apenas avisada.

Mudou uma tool do MCP ou o zettel AZM: revisar as skills e rodar `check_skills.py`.
