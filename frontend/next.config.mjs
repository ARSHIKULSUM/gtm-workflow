/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Proxy /api/* to the backend so the browser never makes a cross-origin request.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET || 'http://127.0.0.1:4000';
    return [{ source: '/api/:path*', destination: target + '/api/:path*' }];
  },
};

export default nextConfig;
