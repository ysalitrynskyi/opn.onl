import { useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import type { RoutingRule } from './types';
import { sharesConditions } from './routingRules';
import { field, iconButton, label, quietButton, textButton } from './controls';

const DEVICES = ['', 'Mobile', 'Tablet', 'Desktop'];
const MAX_WEIGHT = 1000;

type Direction = 'up' | 'down';

/**
 * Controlled editor for a link's smart-routing rules. Pure presentation — the
 * parent owns the array (and the persistence). The order of the list is the
 * priority the parent saves, so the controls here only have to reorder it.
 */
export default function RoutingRulesEditor({
    rules,
    onChange,
}: {
    rules: RoutingRule[];
    onChange: (rules: RoutingRule[]) => void;
}) {
    const listRef = useRef<HTMLDivElement>(null);
    const focusAfterMove = useRef<string | null>(null);

    // The moved rule changes position, so the button the user pressed now sits
    // on a different rule; put focus on the moved rule's own button instead.
    useEffect(() => {
        if (!focusAfterMove.current) return;
        listRef.current
            ?.querySelector<HTMLButtonElement>(`[data-move="${focusAfterMove.current}"]`)
            ?.focus();
        focusAfterMove.current = null;
    }, [rules]);

    const update = (i: number, patch: Partial<RoutingRule>) =>
        onChange(rules.map((r, idx) => (idx === i ? { ...r, ...patch } : r)));
    const remove = (i: number) => onChange(rules.filter((_, idx) => idx !== i));
    const add = () => onChange([...rules, { destination_url: '', weight: 1 }]);
    const move = (i: number, direction: Direction) => {
        const target = direction === 'up' ? i - 1 : i + 1;
        if (target < 0 || target >= rules.length) return;
        const next = [...rules];
        [next[i], next[target]] = [next[target], next[i]];
        // Keep the focus on the same arrow unless the rule just reached the end it points at.
        const atEnd = direction === 'up' ? target === 0 : target === rules.length - 1;
        const focused: Direction = atEnd ? (direction === 'up' ? 'down' : 'up') : direction;
        focusAfterMove.current = `${target}-${focused}`;
        onChange(next);
    };
    // Neighbours with identical conditions are an A/B split (see routingRules.ts).
    const inSplit = (i: number) =>
        (i > 0 && sharesConditions(rules[i - 1], rules[i])) ||
        (i < rules.length - 1 && sharesConditions(rules[i], rules[i + 1]));

    return (
        <div ref={listRef} className="space-y-3">
            <div className="space-y-1 text-muted">
                <p className="font-semibold text-ink">First matching rule wins.</p>
                <p>
                    Rules are checked from top to bottom. Leave a field blank to match anything — a
                    rule with everything blank is the catch-all default. The link's own URL is the
                    final fallback. Neighbouring rules with identical conditions split the traffic
                    between them by weight (A/B).
                </p>
            </div>

            {rules.map((r, i) => (
                <div key={i} className="space-y-3 border-t border-line2 pt-3">
                    <div className="flex items-center justify-between">
                        <span className="inline-flex items-center gap-2 font-semibold text-ink">
                            Rule {i + 1}
                            {inSplit(i) && (
                                <span className="font-normal text-muted">
                                    A/B split
                                </span>
                            )}
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <button
                                type="button"
                                data-move={`${i}-up`}
                                aria-label={`Move rule ${i + 1} up`}
                                disabled={i === 0}
                                onClick={() => move(i, 'up')}
                                className={iconButton}
                            >
                                <ArrowUp className="h-5 w-5" aria-hidden="true" />
                            </button>
                            <button
                                type="button"
                                data-move={`${i}-down`}
                                aria-label={`Move rule ${i + 1} down`}
                                disabled={i === rules.length - 1}
                                onClick={() => move(i, 'down')}
                                className={iconButton}
                            >
                                <ArrowDown className="h-5 w-5" aria-hidden="true" />
                            </button>
                        </span>
                    </div>
                    <div className="grid gap-3 min-[420px]:grid-cols-2">
                        <label className="block min-w-0">
                            <span className={label}>Device</span>
                            <select
                                value={r.match_device ?? ''}
                                onChange={(e) => update(i, { match_device: e.target.value || null })}
                                className={field}
                            >
                                {DEVICES.map((d) => (
                                    <option key={d} value={d}>{d || 'Any'}</option>
                                ))}
                            </select>
                        </label>
                        <label className="block min-w-0">
                            <span className={label}>OS</span>
                            <input
                                value={r.match_os ?? ''}
                                onChange={(e) => update(i, { match_os: e.target.value || null })}
                                placeholder="Any (e.g. iOS)"
                                className={field}
                            />
                        </label>
                        <label className="block min-w-0">
                            <span className={label}>Country (ISO)</span>
                            <input
                                value={r.match_country ?? ''}
                                onChange={(e) => update(i, { match_country: e.target.value.toUpperCase() || null })}
                                placeholder="Any (e.g. US)"
                                maxLength={2}
                                className={field}
                            />
                        </label>
                        <label className="block min-w-0">
                            <span className={label}>Language</span>
                            <input
                                value={r.match_lang ?? ''}
                                onChange={(e) => update(i, { match_lang: e.target.value.toLowerCase() || null })}
                                placeholder="Any (e.g. en)"
                                maxLength={3}
                                className={field}
                            />
                        </label>
                    </div>
                    <label className="block min-w-0">
                        <span className={label}>Destination URL</span>
                        <input
                            value={r.destination_url}
                            onChange={(e) => update(i, { destination_url: e.target.value })}
                            placeholder="https://…"
                            className={`${field} font-mono`}
                        />
                    </label>
                    <div className="flex items-center justify-between">
                        {inSplit(i) ? (
                            <label className="inline-flex items-center gap-2 font-semibold text-ink">
                                Weight (A/B)
                                <WeightInput weight={r.weight ?? 1} onChange={(weight) => update(i, { weight })} />
                            </label>
                        ) : (
                            <span />
                        )}
                        <button
                            type="button"
                            onClick={() => remove(i)}
                            className={`${textButton} !text-danger`}
                        >
                            <Trash2 className="h-5 w-5" aria-hidden="true" /> Remove
                        </button>
                    </div>
                </div>
            ))}

            <button
                type="button"
                onClick={add}
                className={quietButton}
            >
                <Plus className="h-5 w-5" aria-hidden="true" /> Add rule
            </button>
        </div>
    );
}

/**
 * Keeps the text as typed until the field is left, so it can be emptied before
 * a new number goes in. The rule gets a valid weight all along.
 */
function WeightInput({ weight, onChange }: { weight: number; onChange: (weight: number) => void }) {
    const [typed, setTyped] = useState<string | null>(null);
    return (
        <input
            type="number"
            min={1}
            max={MAX_WEIGHT}
            value={typed ?? weight}
            onChange={(e) => {
                setTyped(e.target.value);
                onChange(Math.min(MAX_WEIGHT, Math.max(1, parseInt(e.target.value, 10) || 1)));
            }}
            onBlur={() => setTyped(null)}
            className={`${field} !w-24`}
        />
    );
}
