import { describe, expect, it } from 'vitest';
import { formatLink, isLinkClosedAhead, parseLinks, rewriteLinkTitle } from './LinkParser';

describe('rewriteLinkTitle', () => {
  it('reescreve link comum', () => {
    expect(rewriteLinkTitle('veja [[Velho]] aqui', 'Velho', 'Novo')).toBe('veja [[Novo]] aqui');
  });

  it('preserva o ^ de parent-ref e o rótulo', () => {
    expect(rewriteLinkTitle('[[^Velho]] e [[Velho|texto]]', 'Velho', 'Novo')).toBe(
      '[[^Novo]] e [[Novo|texto]]',
    );
  });

  it('ignora caixa ao casar e não toca em outros títulos', () => {
    expect(rewriteLinkTitle('[[velho]] [[Velhote]]', 'Velho', 'Novo')).toBe('[[Novo]] [[Velhote]]');
  });

  it('trata metacaracteres de regex no título antigo', () => {
    expect(rewriteLinkTitle('[[C++ (v2)]]', 'C++ (v2)', 'Rust')).toBe('[[Rust]]');
  });
});

describe('link de fonte', () => {
  it('reconhece o prefixo @ com e sem rótulo', () => {
    expect(parseLinks('[[@SICP 1.1|SICP 1.1.3]] [[^Pai]] [[X]]')).toMatchObject([
      { target: 'SICP 1.1', alias: 'SICP 1.1.3', type: 'source-ref', isParentRef: false },
      { target: 'Pai', type: 'parent-ref', isParentRef: true },
      { target: 'X', isParentRef: false },
    ]);
    expect(parseLinks('[[X]]')[0].type).toBeUndefined();
  });

  it('renomeia mantendo o @ e o rótulo', () => {
    expect(rewriteLinkTitle('[[@A|p. 3]] [[@A]] [[@AB]]', 'A', 'B')).toBe('[[@B|p. 3]] [[@B]] [[@AB]]');
  });

  it('formatLink é o inverso do parser', () => {
    for (const raw of ['[[X]]', '[[^X]]', '[[@X|p. 3]]']) {
      const p = parseLinks(raw)[0];
      expect(formatLink(p.target, p.type, p.alias)).toBe(raw);
    }
    expect(formatLink('X', 'source-ref', ' X ')).toBe('[[@X]]');
    expect(formatLink('^X', 'source-ref')).toBe('[[@X]]');
  });

  it('formatLink recusa o que quebraria a sintaxe', () => {
    for (const bad of ['', ' @ ', 'a]b', 'a|b']) expect(formatLink(bad)).toBeNull();
    expect(formatLink('X', undefined, 'a]b')).toBeNull();
  });
});

it('isLinkClosedAhead distingue link fechado de link em digitação', () => {
  for (const closed of ['mas]]', ']]', 'mas|rótulo]] e mais']) expect(isLinkClosedAhead(closed)).toBe(true);
  for (const open of ['', ' resto da linha', ' e [[Outro]]', ' ]', '\nlinha]]']) expect(isLinkClosedAhead(open)).toBe(false);
});
