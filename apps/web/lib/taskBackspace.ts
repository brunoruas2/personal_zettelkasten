import { Extension } from '@tiptap/core';
import { Plugin, Selection, type EditorState, type Transaction } from '@tiptap/pm/state';

/**
 * Backspace num item de tarefa vazio: apaga o item e leva o cursor ao fim da
 * linha anterior. O padrão (`liftListItem`) deixaria um parágrafo órfão fora da
 * lista, partindo-a em duas. Devolve `false` fora desse caso.
 */
export function deleteEmptyTaskItem(
  state: EditorState,
  dispatch?: (tr: Transaction) => void,
): boolean {
  const { selection } = state;
  const { $from } = selection;
  if (!selection.empty || $from.depth < 3 || $from.parent.type.name !== 'paragraph') return false;
  if ($from.parent.content.size > 0) return false;

  const itemDepth = $from.depth - 1;
  const item = $from.node(itemDepth);
  if (item.type.name !== 'taskItem' || item.childCount !== 1) return false;

  const previous = Selection.findFrom(state.doc.resolve($from.before(itemDepth)), -1, true);
  if (!previous) return false;

  if (dispatch) {
    // Item único: sai a lista inteira, que não pode ficar vazia.
    const depth = $from.node(itemDepth - 1).childCount === 1 ? itemDepth - 1 : itemDepth;
    const tr = state.tr.delete($from.before(depth), $from.after(depth));
    tr.setSelection(Selection.near(tr.doc.resolve(previous.from), -1));
    dispatch(tr.scrollIntoView());
  }
  return true;
}

export const TaskBackspace = Extension.create({
  name: 'taskBackspace',
  priority: 102,
  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        if (!deleteEmptyTaskItem(this.editor.state)) return false;
        // Logo após digitar `[ ] `, o Backspace desfaz a regra de entrada.
        return this.editor.commands.undoInputRule()
          || deleteEmptyTaskItem(this.editor.state, this.editor.view.dispatch);
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      new Plugin({
        props: {
          handleDOMEvents: {
            // Teclado de celular nem sempre gera o keydown do Backspace.
            beforeinput: (view, event) => {
              if ((event as InputEvent).inputType !== 'deleteContentBackward') return false;
              if (!deleteEmptyTaskItem(view.state, view.dispatch)) return false;
              event.preventDefault();
              return true;
            },
          },
        },
      }),
    ];
  },
});
