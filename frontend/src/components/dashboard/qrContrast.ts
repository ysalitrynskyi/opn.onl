/** Below this a camera may not tell the code from the white around it. */
export const MIN_QR_CONTRAST = 3;

/** WCAG contrast ratio of a `#rrggbb` colour against white: 1 (white) to 21 (black). */
export function contrastOnWhite(hex: string): number {
    const [r, g, b] = [1, 3, 5].map(at => {
        const channel = parseInt(hex.slice(at, at + 2), 16) / 255;
        return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    return 1.05 / (0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05);
}
