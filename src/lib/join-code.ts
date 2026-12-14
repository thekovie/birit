/** Crockford base32 without I, L, O, U: nothing that reads as 1, 0 or a rude word when said aloud. */
export const CODE_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export const JOIN_CODE_LENGTH = 6;
export const RECOVERY_CODE_LENGTH = 8;

/** What people type: spaces, dashes, lower case and look-alike letters are forgiven. */
export function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[\s-]/g, "")
    .replace(/[IL]/g, "1")
    .replace(/O/g, "0")
    .replace(/U/g, "V");
}

const isCode = (value: string, length: number) => value.length === length && [...value].every((ch) => CODE_ALPHABET.includes(ch));
export const isJoinCode = (value: string) => isCode(value, JOIN_CODE_LENGTH);
export const isRecoveryCode = (value: string) => isCode(value, RECOVERY_CODE_LENGTH);

/** "K7P2-QX9M": shown in groups of four so it is easy to read out and copy by eye. */
export const formatRecoveryCode = (code: string) => `${code.slice(0, 4)}-${code.slice(4)}`;
