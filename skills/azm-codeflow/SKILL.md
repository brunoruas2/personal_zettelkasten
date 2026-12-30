---
name: azm-codeflow
description: Documenta um comportamento de um sistema como fluxo com zoom, num zettel do Zettelkasten (AZM). Lê o código de um ou mais repositórios locais e escreve diagrama de sequência, passos em linguagem comum e só os trechos de código que importam, dizendo a aplicação, o repositório e o commit de cada um. Use quando a pessoa quiser entender ou documentar um fluxo de um repositório ou de um sistema distribuído, mergulhar em um passo já documentado, ou atualizar um fluxo depois de commits novos.
---

# azm-codeflow

Um zettel = **um comportamento** ("salvar sem internet", "fechar um pedido"), lido em dois níveis: primeiro a lógica, depois o código que a prova. Você lê o código e grava direto; a pessoa ajusta depois.

Leia o código com as ferramentas de arquivo e Git do seu ambiente. Acesse a base só pelas tools do MCP do Zettelkasten, citadas pelo nome (`search_zettels`, `read_zettel`...).

## Regras de autoria

- Não peça aprovação para criar ou editar o diagrama: grave e relate.
- Nunca renomeie nem apague zettel sem confirmação da pessoa.
- Nunca edite `## Minha síntese` nem marque ou desfaça o nível `internalizado` (reservados à pessoa).
- Nunca entregue a resposta de um exercício que a pessoa deve resolver.
- Edite por trecho (`edit_zettel` com `old_string`/`new_string`); corpo inteiro só ao criar. O texto que a pessoa acrescentou fica.
- Se o servidor recusar algo, relate a razão e não contorne.

## 1. Preparar

1. Se a pessoa pediu "o repositório" sem dizer qual comportamento, liste de 3 a 5 comportamentos principais e pergunte por qual começar. Se já disse, siga sem perguntar.
2. `search_zettels` pelo comportamento. Já existe? Vá para **Ajustar** ou **Atualizar**; não crie outro.
3. Ache os repositórios locais do fluxo. Em cada um, anote o commit (`git rev-parse --short HEAD`) e veja se há alteração sem commit (`git status --short`).
4. Não consegue ler nenhum repositório do fluxo? Diga isso e pare. Não invente.

## 2. Ler o código

- Comece no **gatilho real** (clique, rota, evento, agendamento) e siga as chamadas até o efeito final: gravação, resposta ou mensagem.
- Leia o corpo das funções. Nome de arquivo ou de função não prova o que ela faz.
- Procure o que contraria o esperado: o que acontece na falha, o que repete, o que é descartado, qual ordem importa.
- Ao chegar em outra aplicação (HTTP, fila, evento), ache o outro lado no repositório dela e continue.

**Aplicação ≠ repositório.** Um monorepo tem várias aplicações num commit só. Cada aplicação tem sua cor.

**Repositório que não está na máquina:** a aplicação entra no diagrama como "(código não lido)", em cinza, só com o que o contrato da chamada prova.

## 3. Escolher o que mostrar

- De 3 a 7 passos. Passou disso, separe uma parte em outro zettel e ligue os dois por `[[título]]`.
- **Código só onde ele importa:** regra de negócio, decisão, tratamento de falha, ordem. Passo que só repassa fica sem código.
- Log, mapeamento, injeção e configuração ficam fora. Se tocam o fluxo, cite em `## Deixado de fora` com o motivo.

## 4. Escrever

Título = o comportamento, curto.

**O app lê este formato** e o abre como fluxo interativo (lógica, passos, código). Siga-o à risca: fora dele, a pessoa vê só o texto corrido. Ordem fixa do corpo:

1. Resumo em uma ou duas frases.
2. `## Repositórios`: uma linha por aplicação, como `- **Site** (azul): papel no fluxo.` seguida de repositório `@` commit, cada um entre crases (veja o exemplo). Código não lido: `- **Operadora** (cinza, código não lido): papel.` Sempre, mesmo com uma só. Se havia alteração sem commit nos arquivos lidos, acrescente "+ alterações locais". Nunca grave o caminho absoluto da máquina.
3. `## Fluxo`: `sequenceDiagram` em Mermaid.
4. `## 1. Frase` por passo, com a **mesma numeração e o mesmo texto** da mensagem no diagrama.
5. `## Deixado de fora`.

**Diagrama**
- Mensagem numerada e em linguagem comum: "2. Sem rede: guarda para depois", nunca "2. enqueue()". Sem `;` nem `#` no texto: quebram o Mermaid.
- Só `participant … as …`, `box … end` e mensagens. Nada de `loop`, `alt`, `par`, `note` ou `activate`: a condição vai na frase ou nas partes do passo.
- Toda mensagem tem número, sem repetir.
- Duas ou mais aplicações: uma `box` por aplicação, com o **mesmo nome** de `## Repositórios`. Cores na ordem de entrada no fluxo:

| Cor | Valor na `box` |
|---|---|
| azul | `rgb(191, 219, 254)` |
| verde | `rgb(167, 243, 208)` |
| laranja | `rgb(254, 215, 170)` |
| violeta | `rgb(221, 214, 254)` |
| rosa | `rgb(251, 207, 232)` |
| amarelo | `rgb(254, 240, 138)` |
| cinza (código não lido) | `rgb(212, 212, 216)` |

- A cor de uma aplicação não muda nas atualizações.

**Passo**
- O título diz a lógica. Lendo só o diagrama e os títulos, o fluxo precisa fazer sentido.
- Embaixo, uma ou duas frases: o que acontece e **por quê**. Se houver partes, use `### 2.1 Frase`, `### 2.2 Frase`.
- Passo que cruza aplicações traz o **contrato** (rota, fila ou evento) numa linha própria no começo: `Contrato: PUT /api/pedidos`. Se o código importa, mostre quem envia e quem recebe.

**Trecho**
- Antes dele, sozinha na linha, a origem: **Aplicação** · `repositório` › `caminho/arquivo` › `símbolo`. Sem número de linha, que muda a cada commit. **Um símbolo só por trecho**, sem nada depois dele: código de duas funções vira duas partes (`### 2.1`, `### 2.2`), cada uma com a sua origem, o seu trecho e as suas notas.
- Curto, até umas 15 linhas. Marque cada corte com um comentário: `// … avisa no console`.
- Logo depois dele, uma lista com uma nota por ponto importante. Comece a nota com um pedaço **idêntico** da linha, entre crases: o app realça a linha e liga as duas.
- **Confira cada linha citada com o arquivo antes de gravar.** Fora os cortes marcados, o texto é idêntico.
- Nunca copie senha, chave, token ou dado de cliente.
- Linha de código com dois colchetes seguidos viraria link na base: troque por um comentário de corte.

Grave com `create_zettel`, sem `type` (nenhum tipo do AZM serve para isto) e com tags em kebab-case, por exemplo o nome do sistema.

### Exemplo (recortado)

````markdown
A edição fica no aparelho na hora. O que não chegou ao servidor espera numa fila e é reenviado quando a rede volta.

## Repositórios

- **Site** (azul): onde a pessoa edita. `zettelkasten` @ `cb92d79`
- **API** (verde): valida e grava. `zettelkasten` @ `cb92d79`

## Fluxo

```mermaid
sequenceDiagram
  box rgb(191, 219, 254) Site
    participant S as Sincronização
    participant F as Fila local
  end
  box rgb(167, 243, 208) API
    participant A as Serviço
  end
  S->>F: 1. Sem rede: guarda para depois
  S->>A: 2. Reenvia o que ficou guardado
```

## 2. Reenvia o que ficou guardado

Contrato: `PUT /api/zettels/{id}`. Uma falha passageira não para o laço: as operações seguintes são enviadas mesmo assim.

**Site** · `zettelkasten` › `apps/web/lib/sync.ts` › `drainQueue`

```ts
if (isPermanent(err)) {
  // … avisa no console
  continue
}
remaining.push(op)
```

- `continue`: o servidor recusou de vez; repetir não adianta, então descarta.
- `remaining.push(op)`: falha passageira; guarda para a próxima volta da rede.

## Deixado de fora

- Imagens e desenhos: cada um tem a sua fila, em outro fluxo.
````

## 5. Ajustar

Pedidos como "mergulha no passo 3", "tira o passo 2" ou "mostra o outro lado": `read_zettel`, volte ao código e edite só aquele ponto. Mudou a quantidade de passos? Renumere o diagrama **e** os subtítulos.

## 6. Atualizar depois de commits novos

1. `read_zettel` e pegue o commit anotado de cada repositório.
2. Em cada um, `git diff <anotado>..HEAD -- <arquivos citados>`. Commit anotado não existe mais (rebase, clone raso)? Releia o fluxo inteiro.
3. **Releia também o fluxo desde o gatilho**: o diff não mostra passo que nasceu em outro arquivo.
4. Edite por trecho:

| O que mudou | O que fazer |
|---|---|
| Nada | só avança o commit |
| Código, mesma lógica | troca o trecho |
| Lógica | corrige diagrama, título, explicação e trecho |

5. Anote o commit novo só nos repositórios que você releu.

## Relatório final

Em português e curto: o título criado ou alterado, os passos que mudaram e, **em destaque, o que mudou de lógica**. Diga também qual aplicação ficou como "código não lido" e qualquer recusa do servidor.
