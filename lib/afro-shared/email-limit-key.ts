/**
 * Key for email SENDING LIMITS only: name+1@ and name+2@ share one allowance.
 * Never use it to find, match, link or deliver to an account — those stay exact.
 */
export function emailLimitKey(email: string): string {
  return String(email).trim().toLowerCase().replace(/^([^+@]+)\+[^@]*@/, "$1@");
}
