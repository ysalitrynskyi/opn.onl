/** False in a browser without passkeys, and on a page opened over plain http. */
export const passkeysSupported = (): boolean =>
    typeof window !== 'undefined' && window.PublicKeyCredential !== undefined;
