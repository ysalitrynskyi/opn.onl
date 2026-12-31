export type Trend = 'more' | 'fewer' | 'same' | 'level';

/**
 * How a period that ends today compares with the full period of `days` before
 * it. Today is not over: early in the day a steady link has a day's clicks
 * less, which is no fall. A gap that one usual day would close is `level`.
 */
export function trendOf(recent: number, previous: number, days: number): Trend {
    if (recent > previous) return 'more';
    if (recent === previous) return 'same';
    return recent + previous / days >= previous ? 'level' : 'fewer';
}
