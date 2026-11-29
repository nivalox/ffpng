import './globals.css';
export const metadata = { title: 'ffpng', description: 'Every format. Every conversion. One browser.' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
