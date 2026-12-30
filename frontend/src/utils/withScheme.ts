/** People paste "example.org/page" as well; the API wants the scheme. */
export function withScheme(address: string): string {
    const trimmed = address.trim();
    return trimmed === '' || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
