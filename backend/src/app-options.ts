/**
 * Options shared by every Fastify instance.
 *
 * This lives in its own tiny module because the entrypoint has to create the
 * server before the application modules are loaded - importing the whole
 * application first is what used to make the server appear too late.
 */
export const APP_OPTIONS = { logger: false as const, bodyLimit: 5 * 1024 * 1024 };
