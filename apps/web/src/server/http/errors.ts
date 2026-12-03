// The /api/v1 error model (OpenAPI components/schemas/Error, docs/API_REFERENCE.md "Errors").
import {
  InvalidTransitionError,
  TRANSITION_ERROR_ENTITIES,
  TransitionActorError,
  type TransitionErrorEntity,
} from "@tenzen/shared";
import { ZodError } from "zod";

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION_FAILED"
  | "CONFLICT"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR";

const STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION_FAILED: 422,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL_ERROR: 500,
};

export interface ValidationIssue {
  path: string;
  code?: string;
  message: string;
}

export type ErrorDetails = {
  /** Machine reason; the contract's examples are API_ERROR_REASONS in @tenzen/shared. */
  reason?: string;
  issues?: ValidationIssue[];
  currentStatus?: string;
  attemptedAction?: string;
  /** With invalid_state_transition: the record that refused the move (ADR-008 item 9). */
  entity?: TransitionErrorEntity;
  /** With invalid_state_transition when time already ended the record (ADR-008 item 6), e.g. `expired`. */
  effectiveStatus?: string;
  retryAfterSeconds?: number;
  [k: string]: unknown;
};

export class ApiError extends Error {
  readonly status: number;
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly details?: ErrorDetails,
    readonly headers?: Record<string, string>,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = STATUS[code];
  }
}

export const unauthenticated = (reason?: string, message = "Sign in to continue.") =>
  new ApiError("UNAUTHENTICATED", message, reason ? { reason } : undefined);

export const forbidden = (reason?: string, message = "You don't have permission to do this.") =>
  new ApiError("FORBIDDEN", message, reason ? { reason } : undefined);

export const notFound = (what = "Resource") => new ApiError("NOT_FOUND", `${what} not found.`);

export const conflict = (reason: string, message: string, extra?: ErrorDetails) =>
  new ApiError("CONFLICT", message, { reason, ...extra });

export const validationFailed = (
  issues: ValidationIssue[],
  message = "Check the highlighted fields.",
) => new ApiError("VALIDATION_FAILED", message, { issues });

export function zodIssues(err: ZodError): ValidationIssue[] {
  return err.issues.map((i) => ({
    path: i.path.map(String).join("."),
    code: i.code,
    message: i.message,
  }));
}

/** Converts anything thrown inside a handler into an ApiError (unknown errors become a generic 500). */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err;
  if (err instanceof ZodError) return validationFailed(zodIssues(err));
  // ADR-010 item 2 (CTO D2): a legal move by an actor its machine row does not list is 403 `forbidden`, nothing written.
  if (err instanceof TransitionActorError) return forbidden("forbidden");
  if (err instanceof InvalidTransitionError) {
    // ADR-008 item 9: trade machines name the refusing record (`details.entity`) and, when time already ended it,
    // `details.effectiveStatus` (item 6).
    const entity = (TRANSITION_ERROR_ENTITIES as readonly string[]).includes(err.machine)
      ? (err.machine as TransitionErrorEntity)
      : undefined;
    const shown = err.effectiveStatus ?? err.from;
    return conflict(
      "invalid_state_transition",
      `This ${err.machine.replace(/_/g, " ")} can't move from ${shown.replace(/_/g, " ")} to ${err.to.replace(/_/g, " ")}.`,
      {
        currentStatus: err.from,
        attemptedAction: err.attemptedAction ?? err.to,
        ...(entity ? { entity } : {}),
        ...(err.effectiveStatus ? { effectiveStatus: err.effectiveStatus } : {}),
      },
    );
  }
  return new ApiError(
    "INTERNAL_ERROR",
    "Something went wrong. Quote the error reference to support.",
  );
}

export function errorBody(err: ApiError, requestId: string) {
  return {
    error: {
      code: err.code,
      message: err.message,
      ...(err.details ? { details: err.details } : {}),
      requestId,
    },
  };
}
