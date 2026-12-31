import { describe, expect, it } from 'vitest';
import { trendOf } from './trend';

describe('trendOf', () => {
    it.each([
        // A steady 10 a day, a minute after midnight: 60 against 70.
        [60, 70, 7, 'level'],
        [59, 70, 7, 'fewer'],
        [70, 70, 7, 'same'],
        [71, 70, 7, 'more'],
        [290, 300, 30, 'level'],
        [289, 300, 30, 'fewer'],
        [0, 3, 30, 'fewer'],
        [0, 0, 7, 'same'],
    ])('%i after %i in %i days is %s', (recent, previous, days, trend) => {
        expect(trendOf(recent, previous, days)).toBe(trend);
    });
});
