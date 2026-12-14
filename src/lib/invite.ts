/** The link people share. */
export function inviteUrl(appUrl: string, code: string): string {
  return new URL(`/i/${code}`, appUrl).toString();
}
