import { Zen_Maru_Gothic } from 'next/font/google';
import './local-theme.css';

const zenMaru = Zen_Maru_Gothic({
  variable: '--font-zen-maru',
  subsets: ['latin'],
  weight: ['500', '700'],
  display: 'swap',
});

export default function LocalEditionLayout({ children }: { children: React.ReactNode }) {
  return <div className={`${zenMaru.variable} local-theme min-h-screen`}>{children}</div>;
}
