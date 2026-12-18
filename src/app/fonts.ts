import { Rubik } from 'next/font/google';

// The app's typeface. globals.css maps --font-app to Tailwind's font-sans.
export const appFont = Rubik({
  variable: '--font-app',
  subsets: ['latin'],
});
