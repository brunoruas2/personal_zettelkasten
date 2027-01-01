import { describe, expect, it } from 'vitest';
import type { Link } from '../models/Link';
import { buildShelf, partAtStop, plainStop, readReference, setStopPoint, setStudying, shelfRows, studyList, withParts } from './Shelf';

const ref = (id: string) => ({ id, title: id });
const link = (sourceId: string, targetId: string, type?: Link['type']) => ({ sourceId, targetId, ...(type && { type }) }) as Link;

describe('readReference', () => {
  it('lê ponto, endereço e ordem dos links', () => {
    const r = readReference('SICP', '[[@Programming]]\n\n> **Parei em:** SICP 1.1, tópico 1.1.4\n\nLivro: https://x.dev/sicp.\n[[Cap 1]] [[Cap 2|dois]]');
    expect(r.stop).toBe('SICP 1.1, tópico 1.1.4');
    expect(r.url).toBe('https://x.dev/sicp');
    expect(r.links.map((l) => l.title)).toEqual(['Programming', 'Cap 1', 'Cap 2']);
  });

  it('template vazio, links e título repetido não são anotação', () => {
    expect(readReference('SICP 1.2', '[[@Structure and Interpretation]]\n\n## Captura\n\n## Minha síntese\n\n## Testes').written).toBe(false);
    expect(readReference('Databases', `[[@TYCS]]\n\nDatabases\n\nLink: https://a.dev/${'x'.repeat(200)}`).written).toBe(false);
    expect(readReference('SICP 1.1', `## Captura\n\n- ${'texto próprio '.repeat(10)}`).written).toBe(true);
    expect(readReference('Diagrama', '![](zk:draw/abc)').written).toBe(true);
  });
});

describe('setStopPoint', () => {
  const body = '[[@Programming]]\n\n> **Parei em:** antigo\n\nTexto com $& e\nlinhas.';
  it('troca só a linha', () => {
    expect(setStopPoint(body, 'novo $& ponto')).toBe('[[@Programming]]\n\n> **Parei em:** novo $& ponto\n\nTexto com $& e\nlinhas.');
  });
  it('cria depois dos links do topo, antes da lista de partes', () => {
    expect(setStopPoint('[[@TYCS]]\n\n[[SICP]]', 'x')).toBe('[[@TYCS]]\n\n> **Parei em:** x\n\n[[SICP]]');
    expect(setStopPoint('Texto', 'x')).toBe('> **Parei em:** x\n\nTexto');
    expect(setStopPoint('', 'x')).toBe('> **Parei em:** x');
    expect(setStopPoint('[[@A]]', 'x')).toBe('[[@A]]\n\n> **Parei em:** x');
  });
  it('vazio remove a linha; quebra de linha não entra', () => {
    expect(setStopPoint(body, ' ')).toBe('[[@Programming]]\n\nTexto com $& e\nlinhas.');
    expect(setStopPoint('Texto', '')).toBe('Texto');
    expect(setStopPoint('', 'a\nb')).toBe('> **Parei em:** a b');
  });
  it('o que grava é o que lê', () => {
    expect(readReference('', setStopPoint(body, '[[@Do Zero ao Júnior]], aula 2')).stop).toBe('[[@Do Zero ao Júnior]], aula 2');
    expect(plainStop('[[@Do Zero ao Júnior]], [[X|aula 2]]')).toBe('Do Zero ao Júnior, aula 2');
  });
});

describe('lista em estudo', () => {
  const body = '[[^KnowSys]]\n\n- [[@Livro longo|SICP]]\n- [[@Mapa]]\n\nRodapé';
  it('lê só fontes, na ordem, com rótulo', () => {
    expect(studyList(body)).toEqual([{ title: 'Livro longo', alias: 'SICP' }, { title: 'Mapa' }]);
  });
  it('acrescenta depois da última e não repete', () => {
    expect(setStudying(body, 'Curso', true)).toBe('[[^KnowSys]]\n\n- [[@Livro longo|SICP]]\n- [[@Mapa]]\n- [[@Curso]]\n\nRodapé');
    expect(setStudying(body, 'mapa', true)).toBe(body);
    expect(setStudying('', 'Curso', true)).toBe('- [[@Curso]]');
  });
  it('tira só a linha do link', () => {
    expect(setStudying(body, 'livro longo', false)).toBe('[[^KnowSys]]\n\n- [[@Mapa]]\n\nRodapé');
  });
  it('não apaga linha com outro texto nem aceita título que quebra o link', () => {
    expect(setStudying('- [[@Mapa]] até março', 'Mapa', false)).toBeNull();
    expect(setStudying('', 'a [b]', true)).toBeNull();
  });
});

describe('estante', () => {
  const refs = ['TYCS', 'Programming', 'SICP', 'Cap 1', 'Cap 2', 'Cap 10', 'Arch', 'OS', 'Solta'].map(ref);
  const links = [
    link('Programming', 'TYCS', 'source-ref'),
    link('TYCS', 'Programming'),
    link('SICP', 'Programming', 'parent-ref'),
    link('Programming', 'SICP'),
    ...['Cap 1', 'Cap 2', 'Cap 10'].map((c) => link(c, 'SICP', 'source-ref')),
    link('TYCS', 'Arch'),
    link('OS', 'TYCS', 'source-ref'),
    link('OS', 'nota fora da estante'),
  ];

  it('aninha por declaração e, sem ela, por quem lista', () => {
    const s = buildShelf(refs, links, new Map([['TYCS', ['OS', 'Programming', 'Arch']]]));
    expect(s.children.get('TYCS')).toEqual(['OS', 'Programming', 'Arch']);
    expect(s.children.get('SICP')).toEqual(['Cap 1', 'Cap 2', 'Cap 10']);
    expect(s.roots).toEqual(['Solta', 'TYCS']);
    expect(withParts(s, 'Programming')).toEqual(['Programming', 'SICP', 'Cap 1', 'Cap 2', 'Cap 10']);
  });

  it('linhas: esconde folhas, guarda trilhas e avulsas', () => {
    const s = buildShelf(refs, links, new Map([['TYCS', ['Programming', 'Arch', 'OS']]]));
    const { rows, loose } = shelfRows(s, new Set(['OS', 'Solta']));
    expect(rows.map((r) => [r.id, r.depth, r.rails, r.last, r.open])).toEqual([
      ['TYCS', 0, [], true, true],
      ['Programming', 1, [], false, true],
      ['SICP', 2, [1], true, false],
      ['OS', 1, [], true, false],
    ]);
    expect(loose).toEqual(['Solta']);
  });

  it('dois pais: vence quem lista de volta', () => {
    const s = buildShelf(['A', 'B', 'x'].map(ref), [link('x', 'A', 'source-ref'), link('x', 'B', 'source-ref'), link('B', 'x')], new Map());
    expect(s.parent.get('x')).toBe('B');
  });

  it('ciclo não some com ninguém', () => {
    const s = buildShelf(['a', 'b', 'c'].map(ref), [link('a', 'b', 'source-ref'), link('b', 'c', 'source-ref'), link('c', 'a', 'source-ref')], new Map());
    expect(s.roots).toHaveLength(1);
    expect(withParts(s, s.roots[0]).sort()).toEqual(['a', 'b', 'c']);
  });
});

describe('partAtStop', () => {
  const sicp = ['SICP 1 Intro - Building Abstractions', 'SICP 1.1 - The Elements of Programming', 'SICP 1.2 - Procedures'];
  it('marca a mais específica', () => {
    expect(partAtStop('SICP 1.1, tópico 1.1.4 (Compound Procedures)', sicp)).toBe(1);
    expect(partAtStop('SICP 1.10', sicp)).toBe(-1);
    expect(partAtStop('SICP 1.1.4', sicp)).toBe(-1);
    expect(partAtStop('', sicp)).toBe(-1);
  });
  it('acha título inteiro e dentro de link', () => {
    expect(partAtStop('Circuito 1, Volta 2, Dando olhos aos Agentes (MCP)', ['Dando memória aos Agentes', 'Dando olhos aos Agentes'])).toBe(1);
    expect(partAtStop('[[@Do Zero ao Júnior]], Hardware', ['Do Júnior ao Sênior', 'Do Zero ao Júnior'])).toBe(1);
  });
});
