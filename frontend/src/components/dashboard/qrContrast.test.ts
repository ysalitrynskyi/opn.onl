import { expect, it } from 'vitest';
import { contrastOnWhite } from './qrContrast';

it('gives the WCAG contrast with white', () => {
    expect(contrastOnWhite('#000000')).toBeCloseTo(21, 5);
    expect(contrastOnWhite('#ffffff')).toBeCloseTo(1, 5);
    // #767676 is the well-known lightest gray that passes 4.5 to 1.
    expect(contrastOnWhite('#767676')).toBeCloseTo(4.54, 2);
    expect(contrastOnWhite('#ffd400')).toBeCloseTo(1.43, 2);
});
