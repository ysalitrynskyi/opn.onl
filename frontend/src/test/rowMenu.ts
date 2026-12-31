import { fireEvent, screen } from '@testing-library/react';

/**
 * An action from a dashboard row's "More" menu, by its full name, for example
 * 'Edit link abc123'. With a pattern, the first row that has such an action.
 * Opens the menu when it is closed.
 */
export function rowAction(name: string | RegExp): HTMLElement {
    const triggers = typeof name === 'string'
        ? [screen.getByRole('button', { name: `More for ${name.split(' ').at(-1)}` })]
        : screen.getAllByRole('button', { name: /^More for / });
    for (const trigger of triggers) {
        if (trigger.getAttribute('aria-expanded') !== 'true') fireEvent.click(trigger);
        const item = screen.queryByRole('menuitem', { name });
        if (item) return item;
        fireEvent.click(trigger);
    }
    throw new Error(`no row has the action ${name}`);
}

/** The same, once the rows have loaded. */
export async function findRowAction(name: string | RegExp): Promise<HTMLElement> {
    await screen.findAllByRole('button', { name: /^More for / });
    return rowAction(name);
}
