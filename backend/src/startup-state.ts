/**
 * State of the application start-up.
 *
 * The entrypoint starts the HTTP server first and loads the application in the
 * background, so there is a short window in which a request arrives before the
 * application is ready. The API reads this state to answer that window with a
 * clear answer instead of an empty 404.
 */
export const startup = {
  /** True once the application is loaded and serving requests. */
  ready: false,
  /** The reason the application could not start, when it could not. */
  error: null as string | null,
};
