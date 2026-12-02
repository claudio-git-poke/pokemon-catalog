/** @type {import('next').NextConfig} */
const nextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: 'https',
        hostname: '**',
      },
    ],
  },
  // Pagine tolte per semplificare la consultazione: i vecchi indirizzi portano alla pagina più vicina.
  async redirects() {
    return [
      { source: '/varianti', destination: '/identifica', permanent: false },
      { source: '/mancanti', destination: '/carte?foto=missing', permanent: false },
      { source: '/automazione', destination: '/completezza', permanent: false },
      { source: '/copertura', destination: '/completezza', permanent: false },
    ]
  },
}

export default nextConfig
