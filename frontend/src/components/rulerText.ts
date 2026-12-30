/** The slats that lie open, in reading order, and how many characters fit on each. */
export type SlatLimits = readonly [number, number, number];

/**
 * Break an address over the open slats of the ruler. It breaks after a joint
 * of the address itself (/ ? & = - .), and inside a word only when that word is
 * longer than a slat. Whatever does not fit is folded away in the stack.
 */
export function splitAddress(address: string, limits: SlatLimits): string[] {
    const plain = address.trim().replace(/^https?:\/\//i, '');
    const words = plain.match(/[^/?&=\-.]*[/?&=\-.]|[^/?&=\-.]+$/g) ?? [];
    const slats: string[] = [];

    for (const limit of limits) {
        let slat = '';
        for (let word = words[0]; word !== undefined; word = words[0]) {
            if (slat.length + word.length <= limit) {
                slat += word;
                words.shift();
                continue;
            }
            if (slat === '') {
                slat = word.slice(0, limit);
                words[0] = word.slice(limit);
            }
            break;
        }
        slats.push(slat);
    }
    return slats;
}
