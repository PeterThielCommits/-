/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // The embedded PostgreSQL (PGlite) and the pg driver must stay outside the bundler:
  // PGlite ships a wasm binary that cannot be inlined into a server chunk.
  experimental: {
    serverComponentsExternalPackages: ['@electric-sql/pglite', 'pg'],
  },
  eslint: {
    // Linting runs as a separate CI step (`npm run lint`) so a style warning never blocks a demo deploy.
    ignoreDuringBuilds: true,
  },
  async headers() {
    return [
      {
        source: '/api/:path*',
        headers: [
          { key: 'cache-control', value: 'no-store' },
          { key: 'x-content-type-options', value: 'nosniff' },
          { key: 'referrer-policy', value: 'no-referrer' },
        ],
      },
    ];
  },
};

module.exports = nextConfig;
