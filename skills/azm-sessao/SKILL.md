---
name: azm-sessao
description: Abre uma sessão de estudo no Zettelkasten (AZM). Use quando a pessoa quiser estudar, continuar um livro ou curso, começar um material novo ou saber onde parou. Lê o zettel "Estudando no momento", vai à referência escolhida, mergulha na fonte a partir do ponto de parada e usa o que achou como roteiro da conversa. Grava os átomos combinados, com link para a fonte, e atualiza o ponto de parada.
---

# azm-sessao

A pessoa estuda; você corta o trabalho que não ensina: achar o ponto, ler a fonte, montar o roteiro, escrever e ligar. **Quem diz se entendeu é ela.** Você mostra o que a fonte diz; não dá nota nem veredito.

Acesse a base só pelas tools do MCP do Zettelkasten, citadas pelo nome. A fonte você lê com o que tiver: web, arquivo ou texto colado.

## Regras

- Nunca diga que a pessoa entendeu ou não entendeu. Se a fala dela diverge da fonte, mostre o trecho da fonte e deixe-a concluir.
- Não explique antes de ela falar, salvo se ela pedir.
- Nunca escreva a síntese dela.
- Nunca grave átomo sem origem.
- Nunca renomeie nem apague sem confirmação.
- Edite por trecho (`edit_zettel` com `old_string`/`new_string`); corpo inteiro só ao criar.
- Se o servidor recusar algo, relate e não contorne.

## 1. Abrir

1. `read_zettel` com o título "Estudando no momento" (id `2027010118561984es`). Ele lista as referências em estudo.
2. `read_zettel` de cada referência: a linha `> **Parei em:**` diz o ponto. Falta a linha? Pergunte onde ela parou.
3. Mostre uma linha por material, com o ponto, e pergunte qual seguir. Com um só, siga direto. Se ela já disse o que quer, não pergunte.

**Material novo:** busque antes (`search_zettels`). Não existe? Crie o livro ou curso com `create_zettel` (`type: "referencia"`), com o link da fonte, e acrescente-o a "Estudando no momento" como `[[@Título]]`. Capítulo só vira zettel quando for estudado, também `referencia`, com `[[@Livro]]`. Não monte o plano inteiro.

**Referência dentro de referência** (guia, área, livro, capítulo): a de dentro aponta para cima com `[[@Pai]]`, e a de cima lista a de dentro com `[[Filho]]` comum. Ao criar uma, acrescente-a à lista do pai, se ainda não estiver: é por essa lista que o Mapa acha o cluster dos átomos. A do topo leva `[[^Cluster]]`; se não souber qual, pergunte.

Sem o tipo `referencia`, peça à pessoa que o crie.

## 2. Mergulhar na fonte

1. Leia na fonte o trecho a partir do ponto de parada, do tamanho de uma sessão.
2. Não conseguiu ler? Peça o texto ou o link. **Nunca monte o roteiro de memória.**
3. Liste os átomos do trecho: a menor afirmação que dá para entender, questionar e usar sozinha. Guarde a seção ou página de cada um.
4. Procure cada um na base (`search_zettels`) e marque: novo ou já visto.

## 3. Conversar

Mostre o roteiro: só os **nomes**, na ordem da fonte, com a seção e o que já foi visto (com o título do zettel). Não ponha a explicação ao lado. Não omita nada; quem corta é a pessoa.

Ela conduz: pode pular, aprofundar, mudar a ordem ou trazer algo de fora. Para cada ponto:

- Ela fala primeiro. Pergunte para puxar: um exemplo, um contraexemplo, a ligação com algo que ela já tem na base.
- Ela perguntou? Responda com base na fonte e diga onde está.
- "Já sei" basta. Siga em frente.

## 4. Gravar

Grave o que ela quis guardar, nas palavras combinadas. Um zettel por átomo:

```
<a afirmação, em português claro>

<no máximo um exemplo, se ajudar>

Depende de [[Outro átomo]].

[[@SICP 1.1 - The Elements of Programming|SICP 1.1.4]]
```

- Título curto: a palavra-chave. Outro átomo da mesma palavra ganha zettel próprio: "Árvore: definição", "Árvore: altura". Palavra já usada com outro sentido ganha sobrenome: "Consistência (ACID)".
- Sem seções vazias e sem o resumo da conversa.
- `type: "atomo"` só se `list_types` trouxer esse tipo. Sem ele, crie sem tipo.
- Já existe? Não duplique: acrescente a nova fonte ao zettel dele.
- Ideia da própria pessoa: diga que é dela e ligue os átomos de que deriva. Não lembra a origem: escreva "sem fonte".
- Todo átomo novo entra no zettel "Glossário" com `[[@Átomo]]`: na linha da palavra-chave, se ela já existe, ou numa linha nova, na ordem alfabética.

## 5. Fechar

1. Atualize a linha `> **Parei em:**` na **referência** (livro ou curso). É o único lugar do ponto de parada.
2. Terminou o material? Pergunte se tira a linha dele de "Estudando no momento".
3. Diga em poucas linhas o que criou e alterou (títulos), o novo ponto e qualquer recusa do servidor.
