/** A failure from an external provider that carries retry semantics. */
export class IntegrationError extends Error {
  readonly provider: string;
  readonly statusCode?: number;
  readonly retryable: boolean;
  readonly detail?: string;

  constructor(opts: {
    provider: string;
    message: string;
    statusCode?: number;
    retryable?: boolean;
    detail?: string;
  }) {
    super(opts.message);
    this.name = 'IntegrationError';
    this.provider = opts.provider;
    this.statusCode = opts.statusCode;
    this.retryable = opts.retryable ?? false;
    this.detail = opts.detail;
  }
}

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NotFoundError';
  }
}

export function toErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
