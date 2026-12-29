export class HttpError extends Error {
  status: number;
  /** Extra fields sent with a 4xx answer next to `message` (for example `{ location: "required" }`). */
  details?: Record<string, unknown>;

  constructor(status: number, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.details = details;
  }
}
