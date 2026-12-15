import { Extension } from '@tiptap/core';
import { TextSelection, type EditorState, type Transaction } from '@tiptap/pm/state';

const LIST_TYPES = ['bulletList', 'orderedList'];

/**
 * Enter dentro do texto de um item de lista que tem sublista: o trecho depois do
 * cursor vira um item irmão logo abaixo (depois da sublista) e a sublista fica no
 * item original. O `splitListItem` padrão levaria os filhos para o item novo.
 * Devolve `false` fora desse caso, para o comportamento padrão seguir.
 */
export function splitListItemKeepChildren(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection, schema } = state;
  if (!selection.empty) return false;
  const { $from } = selection;
  const para = $from.parent;
  if (para.type.name !== 'paragraph' || $from.depth < 2) return false;

  const item = $from.node($from.depth - 1);
  if (item.type.name !== 'listItem') return false;
  if ($from.index($from.depth - 1) !== 0) return false; // só o 1º parágrafo do item

  const hasSublist = item.childCount > 1 && LIST_TYPES.includes(item.lastChild!.type.name);
  if (!hasSublist) return false;

  // Item vazio ou início do texto: padrão (sai da lista / item vazio acima).
  if (para.content.size === 0 || $from.parentOffset === 0) return false;

  const listItem = schema.nodes.listItem;
  const paragraph = schema.nodes.paragraph;
  if (!listItem || !paragraph) return false;

  if (dispatch) {
    const tail = para.content.cut($from.parentOffset);
    const itemEnd = $from.after($from.depth - 1);
    const newItem = listItem.create(null, paragraph.create(para.attrs, tail));
    const tr = state.tr;
    // De trás para frente, para as posições anteriores não se deslocarem.
    tr.insert(itemEnd, newItem);
    const removed = $from.end() - $from.pos;
    tr.delete($from.pos, $from.end());
    // itemEnd andou `removed` para trás; +2 = abertura do listItem e do parágrafo.
    tr.setSelection(TextSelection.create(tr.doc, itemEnd - removed + 2));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

export const ListEnter = Extension.create({
  name: 'listEnter',
  priority: 200,
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        return splitListItemKeepChildren(state, view.dispatch);
      },
    };
  },
});
