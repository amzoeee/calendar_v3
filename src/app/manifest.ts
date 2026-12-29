import type { MetadataRoute } from 'next';

/** Gives Android its home screen icon. Opens in the browser, as a bookmark would. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'trackurtime',
    short_name: 'trackurtime',
    start_url: '/',
    display: 'browser',
    background_color: '#16111c',
    theme_color: '#16111c',
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
