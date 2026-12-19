import type { ServerEvent } from "@landrop/protocol";

export type PairFailReason = Extract<ServerEvent, { type: "pair:failed" }>["reason"];

/** What can go in the code box: the digits typed or pasted, up to 6; anything else is dropped. */
export const codeDigits = (input: string): string => input.replace(/[^0-9]/g, "").slice(0, 6);

/**
 * The six code cells after `typed` goes into cell `at` (typed, pasted or filled in by the system): a whole code fills
 * every cell, anything shorter goes in from that cell on, replacing what was there. `focus` is the cell to go to next.
 */
export function fillCode(code: string, at: number, typed: string): { code: string; focus: number } {
  const digits = typed.replace(/[^0-9]/g, "");
  if (digits.length >= 6) return { code: digits.slice(0, 6), focus: 5 };
  const next = (code.slice(0, at) + digits + code.slice(at + digits.length)).slice(0, 6);
  return { code: next, focus: Math.min(at + digits.length, 5) };
}

export const triesLeftText = (n: number): string => `That code doesn't match. ${n} ${n === 1 ? "try" : "tries"} left.`;

/** Why a pairing stopped, for the toast. */
export function pairFailedText(reason: PairFailReason, name: string): string {
  switch (reason) {
    case "declined":
      return `${name} declined`;
    case "mismatch":
      return "The codes didn't match, so nothing was paired";
    case "tries":
      return "Too many wrong codes, so pairing stopped";
    case "expired":
      return "The pairing request ran out of time";
    case "cancelled":
      return `Pairing with ${name} was cancelled`;
    case "outdated":
      return `${name} needs the latest AirVite. Update it there, then try again.`;
    case "unreachable":
      return `Lost ${name}: it went offline or left this Wi-Fi, so pairing stopped.`;
  }
}
