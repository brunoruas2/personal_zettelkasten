import type { Metadata, Viewport } from 'next';
import { Lora, JetBrains_Mono, Newsreader, Geist, Silkscreen } from 'next/font/google';
import localFont from 'next/font/local';
import './globals.css';
import './zkos.css';
import { AuthProvider } from '../providers/AuthProvider';
import { DatabaseProvider } from '../providers/DatabaseProvider';
import { ThemeProvider } from '../providers/ThemeProvider';
import { THEME_SCRIPT } from '../lib/theme';
import { FONT_SCRIPT } from '../lib/font';

const lora = Lora({ subsets: ['latin'], variable: '--font-lora', display: 'swap' });
const jetbrainsMono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-jetbrains', display: 'swap' });
// Galáxia: títulos em Newsreader, interface em Geist (design aprovado). Só os
// componentes da galáxia as usam (`font-newsreader`, `font-geist`).
const newsreader = Newsreader({ subsets: ['latin'], variable: '--font-newsreader', display: 'swap' });
const geist = Geist({ subsets: ['latin'], variable: '--font-geist', display: 'swap' });
// Tema ZK//OS (terminal): IBM VGA 8x16 em tudo; Silkscreen só em rótulos pequenos.
// `size-adjust`: a letra é larga (0,5 em); a 87% o corpo de 23px sai em 20px e o
// layout se mantém sem mexer nos tamanhos declarados. Sem o fallback do Next (Arial):
// símbolos que a fonte não tem (▶ ↵ ▾) caem no monospace de cada pilha.
const terminal = localFont({
  src: './fonts/WebPlus_IBM_VGA_8x16.woff',
  weight: '400',
  variable: '--font-terminal',
  display: 'swap',
  adjustFontFallback: false,
  declarations: [{ prop: 'size-adjust', value: '87%' }],
});
const silkscreen = Silkscreen({ subsets: ['latin'], weight: '400', variable: '--font-silkscreen', display: 'swap' });

export const metadata: Metadata = {
  title: 'Zettelkasten',
  description: 'Sua base de conhecimento pessoal',
  applicationName: 'Zettelkasten',
  appleWebApp: {
    capable: true,
    statusBarStyle: 'black-translucent',
    title: 'Zettelkasten',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  userScalable: false,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${lora.variable} ${jetbrainsMono.variable} ${newsreader.variable} ${geist.variable} ${terminal.variable} ${silkscreen.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT + FONT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
        <ThemeProvider>
          <AuthProvider>
            <DatabaseProvider>
              <main>{children}</main>
            </DatabaseProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
