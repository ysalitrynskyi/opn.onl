import { useId } from 'react';
import { splitAddress, type SlatLimits } from './rulerText';

// The folding ruler of the home page: a long address is printed along three
// open slats, and the rest is folded into a stack whose top reads the short
// link. Every slat has the same length between its pins, neighbours share a
// pin, and the second slat and the stack lie above the slats beside them.

const LENGTH = 460; // between two pins
const HALF = 37; // half the height of a slat
const DEPTH = 9; // thickness, drawn straight down on every slat

interface Slat {
    /** The pin at the left end of the print, and the turn around it. */
    x: number;
    y: number;
    turn: number;
    /** Middle of the free part of the face, along the slat. */
    text: number;
}

interface Drawing {
    viewBox: string;
    slats: readonly [Slat, Slat, Slat];
    stack: { x: number; y: number };
    limits: SlatLimits;
    fontSize: number;
    coverSize: number;
}

/** The pin at the other end of a slat. */
function end(slat: { x: number; y: number }, turn: number, length = LENGTH) {
    const a = (turn * Math.PI) / 180;
    return { x: slat.x + length * Math.cos(a), y: slat.y + length * Math.sin(a) };
}

function wideDrawing(): Drawing {
    const first = { x: 46, y: 145 };
    const second = end(first, -12);
    const third = end(second, 10);
    const last = end(third, 38);
    return {
        viewBox: '0 0 1360 560',
        slats: [
            { ...first, turn: -12, text: 215 },
            { ...second, turn: 10, text: 230 },
            { ...third, turn: 38, text: 204 },
        ],
        stack: { x: last.x - LENGTH, y: last.y },
        limits: [27, 28, 22],
        fontSize: 20.5,
        coverSize: 28,
    };
}

function foldedDrawing(): Drawing {
    // Built from the stack upwards: the slats run right, left, right.
    const stack = { x: 45, y: 478 };
    const last = { x: stack.x + LENGTH, y: stack.y };
    const third = end(last, 28, -LENGTH);
    const secondRight = end(third, -16);
    const first = end(secondRight, 15, -LENGTH);
    return {
        viewBox: '0 -48 590 690',
        slats: [
            { ...first, turn: 15, text: 198 },
            { ...third, turn: -16, text: 232 },
            { ...third, turn: 28, text: 200 },
        ],
        stack,
        limits: [18, 19, 16],
        fontSize: 22,
        coverSize: 29,
    };
}

const DRAWINGS = { wide: wideDrawing(), folded: foldedDrawing() };

// Marks every 7.5 units, a longer one every fifth and a red one every tenth.
const marks = { small: '', middle: '', large: '' };
for (let i = 0; i <= 52; i++) {
    const at = `M${35 + i * 7.5} ${-HALF + 1}v`;
    if (i % 10 === 0) marks.large += `${at}17`;
    else if (i % 5 === 0) marks.middle += `${at}12`;
    else marks.small += `${at}7`;
}

const GRAIN = 'M-20 -14q120 -3 250 0t252 -2M10 -3q150 4 262 1t206 1M-24 8q90 3 210 0t290 2M30 22q160 -3 250 0t190 -1';

export default function Ruler({
    shape,
    address,
    short,
    measure,
    className = '',
}: {
    shape: keyof typeof DRAWINGS;
    address: string;
    /** What the top of the stack reads. */
    short: string;
    /** A line under the stack, such as how many characters were saved. */
    measure?: string;
    className?: string;
}) {
    const id = useId();
    const { viewBox, slats, stack, limits, fontSize, coverSize } = DRAWINGS[shape];
    const print = splitAddress(address, limits);
    // A self-hosted instance can have a long host name: the print shrinks to fit.
    const cover = Math.min(coverSize, 350 / (short.length * 0.6));

    const plank = (at: { x: number; y: number }, turn: number, fill: string, down: number) => (
        <rect
            transform={`translate(${at.x} ${at.y + down}) rotate(${turn})`}
            x={-HALF} y={-HALF} width={LENGTH + 2 * HALF} height={2 * HALF} rx={HALF} fill={fill}
        />
    );

    const pin = (x: number, y: number) => (
        <g transform={`translate(${x} ${y})`}>
            <circle cy="3" r="19" fill="#834516" />
            <circle r="18" fill="#ffc75b" stroke="#91571a" strokeWidth="1.5" />
            <circle r="10.5" fill="#d8902e" stroke="#9d5717" strokeWidth="1.5" />
            <path d="M-6 3L6 -3" stroke="#66380e" strokeWidth="3.5" strokeLinecap="round" />
            <path d="M-13 -8A15 15 0 0 1 4 -14.5" stroke="#fff2b2" strokeWidth="2.5" strokeLinecap="round" fill="none" />
        </g>
    );

    const face = (at: { x: number; y: number }, turn: number, light: boolean, text: string, middle: number, size: number, weight: number) => (
        <>
            {plank(at, turn, '#874216', DEPTH)}
            {plank(at, turn, '#b56828', DEPTH - 3)}
            {plank(at, turn, light ? '#ffd48b' : '#f5bc68', 0)}
            <g transform={`translate(${at.x} ${at.y}) rotate(${turn})`} fill="none">
                <path d={GRAIN} stroke="#aa530e" strokeOpacity=".16" strokeWidth="1.5" />
                <path d={`M${-HALF + 2} 0A${HALF - 2} ${HALF - 2} 0 0 1 0 ${-HALF + 2}H${LENGTH}A${HALF - 2} ${HALF - 2} 0 0 1 ${LENGTH + HALF - 2} 0`} stroke="#fff0c4" strokeWidth="2.5" />
                <path d={marks.small} stroke="#6b3a12" strokeWidth="1.5" />
                <path d={marks.middle} stroke="#321c0c" strokeWidth="2" />
                <path d={marks.large} stroke="#932e15" strokeWidth="3" />
                <text
                    x={middle} y="15" textAnchor="middle" fill="#321c0c" className="font-mono"
                    fontSize={size} fontWeight={weight} style={{ fontVariantLigatures: 'none' }}
                >
                    {text}
                </text>
            </g>
        </>
    );

    const [first, second, third] = slats;
    const secondEnd = end(second, second.turn);

    return (
        <svg viewBox={viewBox} className={`ruler overflow-visible ${className}`} aria-hidden="true">
            <defs>
                <filter id={id} x="-20%" width="140%" y="-30%" height="180%" colorInterpolationFilters="sRGB">
                    <feDropShadow dx="5" dy="17" stdDeviation="10" floodColor="#070d3a" floodOpacity=".45" />
                </filter>
            </defs>
            <g filter={`url(#${id})`}>
                <g className="ruler-swing" style={{ transformOrigin: shape === 'wide' ? `${second.x}px ${second.y}px` : `${secondEnd.x}px ${secondEnd.y}px` }}>
                    {face(first, first.turn, false, print[0], first.text, fontSize, 650)}
                    <circle cx={first.x} cy={first.y} r="9.5" fill="#8f531f" />
                    <circle cx={first.x} cy={first.y + 1} r="7" fill="#1a2a9a" />
                </g>
                {face(third, third.turn, false, print[2], third.text, fontSize, 650)}
            </g>
            <g filter={`url(#${id})`}>
                {face(second, second.turn, true, print[1], second.text, fontSize, 650)}
                {pin(second.x, second.y)}
                {pin(secondEnd.x, secondEnd.y)}
            </g>
            <g filter={`url(#${id})`}>
                {[4, 3, 2, 1].map((layer) => (
                    <g key={layer}>
                        {plank(stack, 0, '#874216', layer * 11 + DEPTH)}
                        {plank(stack, 0, layer % 2 ? '#f5bc68' : '#ffc975', layer * 11 + 3)}
                    </g>
                ))}
                {face(stack, 0, true, short, LENGTH / 2, cover, 750)}
                {pin(stack.x, stack.y)}
                {pin(stack.x + LENGTH, stack.y)}
            </g>
            {measure && (
                <text x={stack.x + LENGTH / 2} y={stack.y + 128} textAnchor="middle" fill="currentColor" fontSize={shape === 'wide' ? 23 : 27} fontWeight="600">
                    {measure}
                </text>
            )}
        </svg>
    );
}
