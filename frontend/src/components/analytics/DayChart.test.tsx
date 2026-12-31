import { describe, expect, it } from 'vitest';
import { render, screen, within } from '../../test/test-utils';
import DayChart from './DayChart';

const days = (count: number) => Array.from({ length: count }, (_, i) => ({ label: `D${i + 1}`, count: i === 2 ? 9 : 1 }));

describe('DayChart', () => {
    it('says the busiest day in words and lists every day in a table', () => {
        render(<DayChart days={days(30)} />);
        expect(screen.getByText('Busiest day: D3, 9 clicks.')).toBeInTheDocument();
        expect(screen.getByRole('img')).toHaveAccessibleName('Clicks per day. Busiest day: D3, 9 clicks.');

        const table = screen.getByRole('table', { name: 'Clicks by day', hidden: true });
        expect(within(table).getAllByRole('rowheader', { hidden: true })).toHaveLength(30);
    });

    it('adds a long period up by week without losing a click', () => {
        const year = days(366);
        const { container } = render(<DayChart days={year} />);
        const cells = within(screen.getByRole('table', { name: 'Clicks by week', hidden: true })).getAllByRole('cell', { hidden: true });
        expect(cells).toHaveLength(53);
        expect(cells.reduce((sum, cell) => sum + Number(cell.textContent), 0)).toBe(year.reduce((sum, day) => sum + day.count, 0));
        expect(container.querySelectorAll('svg g')).toHaveLength(53);
        expect(screen.getByText(/Each bar is a week/)).toBeInTheDocument();
    });
});
