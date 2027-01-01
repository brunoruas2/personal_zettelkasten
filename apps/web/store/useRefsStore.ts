'use client';

import { create } from 'zustand';

interface RefsStore {
  /** A tela de referências está sobre os níveis. */
  open: boolean;
  /** Referência escolhida; `null` = a primeira em estudo. */
  sel: string | null;
  /** Celular: a referência escolhida ocupa a tela (senão, a estante). */
  detail: boolean;
  show: () => void;
  close: () => void;
  select: (id: string, detail: boolean) => void;
  closeDetail: () => void;
}

/** Tela de referências (spec reference-shelf). A escolha sobrevive a fechar e reabrir. */
export const useRefsStore = create<RefsStore>((set) => ({
  open: false,
  sel: null,
  detail: false,
  show: () => set({ open: true, detail: false }),
  close: () => set((s) => (s.open ? { open: false, detail: false } : s)),
  select: (sel, detail) => set({ sel, detail }),
  closeDetail: () => set({ detail: false }),
}));
