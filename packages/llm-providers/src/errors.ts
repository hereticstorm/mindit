export interface ProviderErrorOptions {
  provider: string;
  status?: number;
  details?: string;
  cause?: unknown;
}

export class ProviderError extends Error {
  readonly provider: string;
  readonly status?: number;
  readonly details?: string;

  constructor(message: string, options: ProviderErrorOptions) {
    super(message, { cause: options.cause });
    this.name = "ProviderError";
    this.provider = options.provider;
    this.status = options.status;
    this.details = options.details;
  }

  static async fromResponse(response: Response, provider: string): Promise<ProviderError> {
    let details: string | undefined;
    try {
      details = (await response.text()).slice(0, 500) || undefined;
    } catch {
      details = undefined;
    }
    return new ProviderError(`${provider} returned ${response.status}`, {
      provider,
      status: response.status,
      details,
    });
  }
}
