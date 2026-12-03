/**
 * State of the application start-up.
 *
 * The entrypoint starts the HTTP server first and loads the application in the
 * background, so there is a short window in which a request arrives before the
 * application is ready. The API and the entrypoint both read this state, so
 * that window is answered with a clear message instead of an empty 404.
 */
export const startup = {
  /** True once the application is loaded and serving requests. */
  ready: false,
  /** The reason the application could not start, when it could not. */
  error: null as string | null,
  /** How long the application took to load, in milliseconds. */
  loadedInMs: 0,
  /** Which module the entrypoint loaded the application from. */
  module: null as string | null,
  /** When the application started loading, in milliseconds since the epoch. */
  startedAt: 0,
  /** How long each part of the start-up took, in milliseconds. */
  timings: {
    restoreMs: 0,
    importMs: 0,
    readyMs: 0,
  },
};
