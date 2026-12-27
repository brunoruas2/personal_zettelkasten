import { describe, expect, it } from 'vitest';
import { applyItemOps, type ItemOp } from './PublicItems';
import cases from './publicItems.cases.json';

describe('applyItemOps', () => {
  for (const c of cases) {
    it(c.name, () => {
      expect(applyItemOps(c.body, c.ops as ItemOp[])).toEqual({ body: c.want, rejected: c.rejected });
    });
  }

  it('recusa item longo e corpo cheio', () => {
    expect(applyItemOps('', [{ op: 'add', text: 'a'.repeat(201) }]).rejected).toBe(1);
    const full = 'x'.repeat(64 * 1024);
    expect(applyItemOps(full, [{ op: 'add', text: 'Leite' }])).toEqual({ body: full, rejected: 1 });
  });
});
