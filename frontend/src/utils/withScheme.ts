/** People paste "example.org/page" as well; the API wants the scheme. */
export function withScheme(address: string): string {
    const trimmed = address.trim();
    return trimmed === '' || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

/**
 * What is wrong with an address nobody could open, or ''. Only the certain
 * cases: the server has the last word on everything else. `webOnly` also
 * refuses other schemes, such as ftp:, which the API never takes.
 */
export function addressProblem(address: string, webOnly = false): string {
    const message = 'This is not a web address. It looks like example.org/page.';
    try {
        const { protocol, hostname } = new URL(address);
        const web = protocol === 'http:' || protocol === 'https:';
        if (!web) return webOnly ? message : '';
        return !/[.:]/.test(hostname) && hostname !== 'localhost' ? message : '';
    } catch {
        return message;
    }
}
