'use client';

import dynamic from 'next/dynamic';
import { useEffect } from 'react';

// IndexedDB não existe no SSR.
const Levels = dynamic(() => import('../components/levels/Levels').then((m) => m.Levels), {
  ssr: false,
  loading: () => <div className="fixed inset-0 bg-[#05070d]" />,
});

/**
 * `/` abre sempre o ZK//OS (Foco → Mesa → Mapa). A galáxia foi removida
 * (change remover-galaxia): `?ui=` é ignorado e a escolha antiga
 * (`zettel_ui`) é apagada.
 */
export default function Home() {
  useEffect(() => {
    try {
      localStorage.removeItem('zettel_ui');
    } catch {
      // Armazenamento bloqueado: nada a limpar.
    }
  }, []);
  return <Levels />;
}
