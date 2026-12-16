// Public interface of the EasyInvoice API Core. Everything not exported here is internal.

export { ApiKey } from "./credentials.ts";
export { CoreError, type CoreErrorCode } from "./errors.ts";
export { DEFAULT_ENVIRONMENT, ENVIRONMENTS, HTTP_METHODS, isWriteMethod, type Environment, type HttpMethod } from "./types.ts";
export {
  createConnection,
  resolveProfile,
  toProfile,
  validateBaseUrl,
  isLoopbackHost,
  DEFAULT_TIMEOUT_MS,
  DEFAULT_MAX_RESPONSE_BYTES,
  type Connection,
  type ConnectionProfile,
  type ResolvedProfile,
} from "./connection.ts";
export {
  loadSpecification,
  OperationRegistry,
  type ContractInfo,
  type MediaTypeInfo,
  type OperationFilter,
  type OperationInfo,
  type OperationMatch,
  type OperationStatus,
  type ParameterInfo,
  type RequestBodyInfo,
  type ResponseInfo,
  type SpecificationType,
} from "./openapi.ts";
export { ContractValidator, type ValidationIssue, type ValidationResult } from "./validation.ts";
export {
  evaluatePolicy,
  classifyPath,
  type ExecutionContext,
  type ExecutionMode,
  type NegativeAuth,
  type PolicyDecision,
  type Refusal,
  type RefusalCode,
} from "./policy.ts";
export {
  ApiClient,
  parseErrorEnvelope,
  type ApiClientOptions,
  type ApiErrorInfo,
  type ApiResponse,
  type ExecuteOptions,
  type ExecutionResult,
  type PreparedRequest,
  type PrepareOptions,
  type QueryValue,
  type RequestBody,
  type RequestInput,
  type ResponseBody,
  type TransportErrorCode,
} from "./client.ts";
export {
  getIdentity,
  getCapabilities,
  parseIdentity,
  parseCapabilities,
  capabilityStatus,
  type CapabilitiesSummary,
  type CapabilityBlocker,
  type CapabilityState,
  type Identity,
  type IdentityOutcome,
} from "./identity.ts";
export { REDACTED, maskApiKey, redactText, redactHeaders, redactUrl, redactValue } from "./redact.ts";
export { toDiagnostic, type DiagnosticBody, type DiagnosticOptions, type DiagnosticRecord, type DiagnosticResponse } from "./diagnostics.ts";
export { describeResult, expectStatus, skipped, type SkipReason, type TestResult, type TestStatus } from "./testing.ts";
