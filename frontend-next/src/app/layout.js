import 'bootstrap/dist/css/bootstrap.min.css';
import "./globals.css";
import { AuthProvider } from '../context/AuthContext';
import Providers from '@/components/Providers';
import AppShell from '@/components/AppShell';
import { Outfit, Space_Mono, Instrument_Serif } from 'next/font/google';

const outfit = Outfit({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sans',
});

const spaceMono = Space_Mono({
  weight: ['400', '700'],
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-mono',
});

// Editorial accent face — used sparingly for italic display words.
const instrumentSerif = Instrument_Serif({
  weight: '400',
  style: ['normal', 'italic'],
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-serif',
});

export const metadata = {
  title: "Cosmic Chameleon | Voice Agent Platform",
  description: "AI-Powered Real Estate Voice Agent Platform",
};

export const viewport = {
  themeColor: '#0A0A0A',
};

export default function RootLayout({ children }) {
  return (
    <html
      lang="en"
      data-scroll-behavior="smooth"
      className={`${outfit.variable} ${spaceMono.variable} ${instrumentSerif.variable}`}
    >
      <body suppressHydrationWarning>
        <AuthProvider>
          <Providers>
            <AppShell>{children}</AppShell>
          </Providers>
        </AuthProvider>
      </body>
    </html>
  );
}
