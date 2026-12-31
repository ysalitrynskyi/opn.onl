/** Fields and buttons of the app's pages and dialogs. Every one is at least 44 px high. */
const button = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-lg disabled:cursor-not-allowed disabled:opacity-60';

export const field = 'min-h-11 w-full min-w-0 rounded-lg border border-faint bg-surface px-3 text-ink disabled:opacity-70';
export const label = 'mb-1.5 block font-semibold text-ink';
export const hint = 'mt-1.5 text-[0.95rem] text-muted';
export const checkRow = 'flex min-h-11 cursor-pointer items-center gap-3 text-ink';
export const checkbox = 'h-5 w-5 shrink-0 accent-primary-600';
/** The one filled button of a view. */
export const mainButton = `${button} bg-ink px-5 font-bold text-white hover:bg-primary-900`;
export const quietButton = `${button} border border-faint bg-surface px-4 font-semibold text-ink hover:border-ink`;
export const dangerButton = `${button} bg-danger px-5 font-bold text-white hover:bg-danger/90`;
export const textButton = `${button} font-semibold text-ink underline-offset-4 hover:underline`;
export const iconButton = `${button} w-11 shrink-0 text-ink hover:bg-primary-50 hover:text-primary-600`;
