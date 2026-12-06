import { apiErrorStatus } from "./mcp";

/** Only an account-status GET is retried, never a service action or payment. */
export function retryServiceAccountCheck(failureCount: number, error: unknown): boolean {
  if (failureCount >= 2) return false;
  const status = apiErrorStatus(error);
  return status === 502 || status === 503 || status === 504 ||
    (status === undefined && error instanceof TypeError);
}

export function serviceAccountMessage(error: unknown): string {
  switch (apiErrorStatus(error)) {
    case 401:
      return "Sign in again to check your connected services. Your draft is still here.";
    case 403:
      return "We couldn't confirm access to your services. Check your account before reconnecting.";
    case 429:
      return "Your services have been checked too often. Wait a moment before checking again.";
    default:
      return "We can't check your services right now. You can still chat, edit and publish your website.";
  }
}
