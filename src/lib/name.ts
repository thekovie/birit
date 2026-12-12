export const NAME_MAX = 30;

// Bidi overrides and isolates, zero-width space and BOM can hide or reorder text. ZWJ/ZWNJ stay: emoji and Filipino/Indic scripts need them.
const INVISIBLE = /[‪-‮⁦-⁩​﻿]/g;

export type NameResult = { ok: true; name: string } | { ok: false; reason: string };

/** Display names and party names: Unicode kept (ñ, emoji), identity is never the name, so duplicates are fine. */
export function parseName(input: string, max = NAME_MAX): NameResult {
  const name = input.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();
  if (/\p{Cc}/u.test(name)) return { ok: false, reason: "That contains a character we can’t use." };
  const length = [...name].length;
  if (length === 0) return { ok: false, reason: "Type a name." };
  if (length > max) return { ok: false, reason: `Keep it to ${max} characters or fewer.` };
  return { ok: true, name };
}
