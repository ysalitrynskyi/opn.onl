import type { Locator, Page } from '@playwright/test';

/** The one field of the dashboard. */
export function addressField(page: Page): Locator {
    return page.locator('#create-url');
}

export function shortenButton(page: Page): Locator {
    return page.getByRole('button', { name: 'Shorten', exact: true });
}

/** Password, dates, folder and the rest; offered once there is an address. */
export function moreOptions(page: Page): Locator {
    return page.getByRole('button', { name: 'Password, dates and more' });
}

/** The rows of the link list, or the one row of `code`. */
export function linkRows(page: Page, code?: string): Locator {
    const rows = page.locator('.link-row');
    return code === undefined ? rows : rows.filter({ has: page.getByRole('button', { name: `More for ${code}`, exact: true }) });
}

/** Pick an action from the "More" menu of one row, for example 'Edit link'. */
export async function chooseRowAction(row: Locator, name: string): Promise<void> {
    await row.getByRole('button', { name: /^More for / }).click();
    await row.getByRole('menuitem', { name }).click();
}
