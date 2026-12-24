export interface ApiErrorResponse {
  statusCode: number;
  message: string | string[];
  error?: string;
}

export interface PaginatedResponse<T> {
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

/** An update that is saved only over the values its sender was shown. */
export interface ExpectsValues {
  /**
   * Values of the record as the API last returned them, by their name in the
   * response. When one is different now, nothing is saved and the answer is a
   * ChangedMeanwhileResponse. Without it, the update replaces what is stored.
   */
  expected?: Record<string, unknown>;
}

/** The 409 for an update whose `expected` values changed meanwhile. */
export interface ChangedMeanwhileResponse extends ApiErrorResponse {
  statusCode: 409;
  error: "changed_meanwhile";
  /** The names in `expected` whose value is different now. */
  fields: string[];
}
