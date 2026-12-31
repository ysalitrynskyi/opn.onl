import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '../test/test-utils';
import ReportLinkDialog from './ReportLinkDialog';

describe('ReportLinkDialog backdrop', () => {
    function open() {
        const onClose = vi.fn();
        render(<ReportLinkDialog code="abc123" onClose={onClose} />);
        const backdrop = screen.getByRole('dialog').parentElement!;
        return { onClose, backdrop };
    }

    it('keeps the report when a selection that began inside ends outside', () => {
        const { onClose, backdrop } = open();
        // The browser sends such a click to the two ends' common parent: the backdrop.
        fireEvent.pointerDown(screen.getByRole('textbox', { name: /details/i }));
        fireEvent.click(backdrop);
        expect(onClose).not.toHaveBeenCalled();
    });

    it('closes on a click that began on the backdrop', () => {
        const { onClose, backdrop } = open();
        fireEvent.pointerDown(backdrop);
        fireEvent.click(backdrop);
        expect(onClose).toHaveBeenCalledTimes(1);
    });
});
