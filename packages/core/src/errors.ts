// Errors thrown for programming and configuration mistakes. Outcomes of a request (refusals, invalid requests,
// network failures, HTTP responses) are returned as results, not thrown: see `ExecutionResult`.

export type CoreErrorCode =
  | "invalid_api_key_format"
  | "invalid_base_url"
  | "invalid_connection"
  | "key_environment_mismatch"
  | "invalid_specification"
  | "unknown_operation"
  | "invalid_request_input";

export class CoreError extends Error {
  readonly code: CoreErrorCode;
  constructor(code: CoreErrorCode, message: string) {
    super(message);
    this.name = "CoreError";
    this.code = code;
  }
}
