import type { Metadata, Viewport } from 'next';
import './globals.css';
import { AppProvider } from '@/components/providers';
import { AppShell } from '@/components/shell';

export const metadata: Metadata = {
  title: 'MEDFLOW INTELLIGENCE — операционная платформа амбулаторной сети',
  description:
    'Прогноз неявок, 7-дневный прогноз спроса, подбор слотов из листа ожидания и контроль человека. Демо на синтетических данных.',
  applicationName: 'MEDFLOW INTELLIGENCE',
  icons: { icon: '/favicon.svg' },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#0f766e',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ru">
      <body>
        <AppProvider>
          <AppShell>{children}</AppShell>
        </AppProvider>
      </body>
    </html>
  );
}
