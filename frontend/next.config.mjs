/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // "/api/*" is NOT proxied here: a rewrite in next.config.mjs is resolved while
  // the app is built, and a Vercel service binding is only available at runtime.
  // The proxy in app/api/[...path]/route.ts forwards those calls to the backend
  // service using the bound BACKEND_URL instead.
};

export default nextConfig;
