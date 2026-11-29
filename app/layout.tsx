import './globals.css';
export const metadata = { title: 'ffpng', description: 'Every format. Every conversion. One browser.' };
const theme = `try{if(localStorage.getItem('ffpng:theme')==='"light"')document.documentElement.classList.remove('dark')}catch(e){}`;
export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: theme }} /></head>
      <body>{children}</body>
    </html>
  );
}
