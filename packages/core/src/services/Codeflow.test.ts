import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { linkNotes, parseCodeflow, type Codeflow } from './Codeflow';

const flow = (diagram: string, steps = '', repos = '- **Site** (azul): edita. `web` @ `a1`\n- **API** (verde): grava. `api` @ `b2`') =>
  `Resumo.\n\n## Repositórios\n\n${repos}\n\n## Fluxo\n\n\`\`\`mermaid\nsequenceDiagram\n${diagram}\n\`\`\`\n\n${steps}`;

const TWO = `  box rgb(191, 219, 254) Site
    participant S as Tela
    participant F as Fila local
  end
  box rgb(167, 243, 208) API
    participant A as Serviço
  end
`;

const FULL = flow(
  `${TWO}  S->>F: 1. Guarda para depois
  F->>A: 2. Reenvia o que ficou
  A-->>S: 3. Confirma
  A->>A: 4. Limpa`,
  `## 1. Guarda para depois

Minha anotação no passo 1.

## 2. Reenvia o que ficou

Contrato: \`PUT /api/zettels/{id}\`. Uma por vez.

### 2.1 Envia em ordem

Texto da parte.

**Site** · \`web\` › \`lib/sync.ts\` › \`drainQueue\`

\`\`\`ts
for (const op of queue) {
  ## 9. isto é código, não seção
  await send(op)
}
\`\`\`

- \`await send(op)\`: espera a resposta.
  Continua aqui.
- Nota sem trecho.

Depois das notas.

### 2.2 Grava

\`\`\`go
semOrigem()
\`\`\`

## 7. Seção sem mensagem

Solta.

## Deixado de fora

- Logs: não mudam o fluxo.
`,
);

const parsed = (b: string): Codeflow => {
  const f = parseCodeflow(b);
  if (!f) throw new Error('não reconhecido');
  return f;
};

describe('parseCodeflow', () => {
  it('lê aplicações, participantes e mensagens', () => {
    const f = parsed(FULL);
    expect(f.summary).toBe('Resumo.');
    expect(f.apps).toEqual([
      { name: 'Site', color: 'azul', unread: false, repo: 'web', commit: 'a1', role: 'edita.' },
      { name: 'API', color: 'verde', unread: false, repo: 'api', commit: 'b2', role: 'grava.' },
    ]);
    expect(f.participants.map((p) => [p.name, p.app])).toEqual([['Tela', 0], ['Fila local', 0], ['Serviço', 1]]);
    expect(f.steps.map((s) => [s.n, s.from, s.to])).toEqual([[1, 0, 1], [2, 1, 2], [3, 2, 0], [4, 2, 2]]);
  });

  it('lê contrato, partes, origem, trecho e notas', () => {
    const s = parsed(FULL).steps[1];
    expect(s.contract).toBe('PUT /api/zettels/{id}');
    expect(s.title).toBeNull();
    expect(s.parts.map((p) => p.id)).toEqual([null, '2.1', '2.2']);
    expect(s.parts[0].blocks).toEqual([{ kind: 'md', text: 'Uma por vez.' }]);
    const [text, code, after] = s.parts[1].blocks;
    expect(text).toEqual({ kind: 'md', text: 'Texto da parte.' });
    expect(code).toMatchObject({
      kind: 'code',
      lang: 'ts',
      origin: { app: 'Site', repo: 'web', file: 'lib/sync.ts', symbol: 'drainQueue' },
      notes: ['`await send(op)`: espera a resposta.\n  Continua aqui.', 'Nota sem trecho.'],
    });
    expect(code.kind === 'code' && code.code).toContain('## 9. isto é código');
    expect(after).toEqual({ kind: 'md', text: 'Depois das notas.' });
    expect(s.parts[2].blocks[0]).toMatchObject({ kind: 'md' });
  });

  it('passo sem seção não tem detalhe', () => {
    expect(parsed(FULL).steps[2].parts).toEqual([]);
  });

  it('não perde nenhuma linha de texto', () => {
    const f = parsed(FULL);
    const shown = JSON.stringify(f);
    for (const t of ['Resumo.', 'Minha anotação no passo 1.', 'Uma por vez.', 'Texto da parte.', 'Continua aqui.', 'Nota sem trecho.', 'Depois das notas.', 'semOrigem()', 'Seção sem mensagem', 'Solta.', 'Logs: não mudam']) {
      expect(shown).toContain(t);
    }
    expect(f.rest.startsWith('## 7. Seção sem mensagem')).toBe(true);
    expect(f.rest).toContain('## Deixado de fora');
  });

  it('CRLF dá o mesmo resultado', () => {
    expect(parseCodeflow(FULL.replace(/\n/g, '\r\n'))).toEqual(parseCodeflow(FULL));
  });

  it('título da seção diferente da mensagem é mantido', () => {
    expect(parsed(flow(`${TWO}  S->>A: 1. Envia`, '## 1. Envia agora\n\nx')).steps[0].title).toBe('Envia agora');
  });

  it('aplicação não lida é cinza, com ou sem cor na box', () => {
    const f = parsed(
      flow('  box rgb(191, 219, 254) Site\n  participant S\n  end\n  box rgb(212, 212, 216) Operadora (código não lido)\n  participant O as Operadora\n  end\n  S->>O: 1. Cobra', '',
        '- **Site** (azul): edita. `web` @ `a1` + alterações locais\n- **Operadora** (cinza, código não lido): cobra.'),
    );
    expect(f.apps[0].role).toBe('edita. + alterações locais');
    expect(f.apps[1]).toMatchObject({ name: 'Operadora', color: 'cinza', unread: true, repo: null });
    expect(f.apps).toHaveLength(2);
  });

  it('uma aplicação só dispensa a box', () => {
    const f = parsed(flow('  participant A\n  participant B\n  A->>B: 1. Vai', '', '- **Site**: tudo. `web` @ `a1`'));
    expect(f.participants.map((p) => p.app)).toEqual([0, 0]);
  });

  it('fora do formato devolve null', () => {
    expect(parseCodeflow('texto comum')).toBeNull();
    expect(parseCodeflow('```mermaid\nsequenceDiagram\n  A->>B: 1. Oi\n```')).toBeNull();
    expect(parseCodeflow(flow(`${TWO}  loop sempre\n  S->>A: 1. Envia\n  end`))).toBeNull();
    expect(parseCodeflow(flow(`${TWO}  Note over S: oi\n  S->>A: 1. Envia`))).toBeNull();
    expect(parseCodeflow(flow(`${TWO}  S->>A: sem número`))).toBeNull();
    expect(parseCodeflow(flow(`${TWO}  S->>A: 1. Um\n  A->>S: 1. Repetido`))).toBeNull();
    expect(parseCodeflow(flow(TWO))).toBeNull();
    expect(parseCodeflow(FULL.replace('## Repositórios', '## Repos'))).toBeNull();
  });

  it('reconhece o exemplo da skill azm-codeflow (contrato)', () => {
    const skill = readFileSync(resolve(__dirname, '../../../../skills/azm-codeflow/SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const example = /````markdown\n([\s\S]*?)\n````/.exec(skill)?.[1] ?? '';
    const f = parsed(example);
    expect(f.apps.map((a) => a.name)).toEqual(['Site', 'API']);
    const step = f.steps[1];
    expect(step.contract).toBeTruthy();
    const code = step.parts.flatMap((p) => p.blocks).find((b) => b.kind === 'code');
    if (code?.kind !== 'code') throw new Error('sem trecho');
    expect(linkNotes(code.code, code.notes).notes).toEqual(['a', 'b']);
  });
});

describe('linkNotes', () => {
  it('casa pela crase inicial, uma linha livre por vez', () => {
    const r = linkNotes('return\nx()\nreturn', ['`return`: um', 'solta', '`return`: dois', '`nada`: três']);
    expect(r.notes).toEqual(['a', null, 'b', null]);
    expect([...r.lines]).toEqual([[0, 'a'], [2, 'b']]);
  });
});
