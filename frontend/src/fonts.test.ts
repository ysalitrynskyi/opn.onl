import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error: plain JavaScript config without types
import tailwind from '../tailwind.config.js';

// The @fontsource-variable packages register their faces as "<Name> Variable".
// Asking for the name without that suffix is not an error anywhere: the browser
// quietly draws every page in the fallback font.
const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

const registered = [...read('src/main.tsx').matchAll(/import '(@fontsource[^']+\.css)'/g)].flatMap(([, path]) => {
    const file = `node_modules/${path}`;
    expect(existsSync(resolve(process.cwd(), file)), file).toBe(true);
    return [...read(file).matchAll(/font-family:\s*'([^']+)'/g)].map(([, name]) => name);
});

const firstFamily = (stack: string) => stack.split(',')[0].trim().replace(/^["']|["']$/g, '');

describe('web fonts', () => {
    it('main.tsx registers at least one family', () => {
        expect(registered.length).toBeGreaterThan(0);
    });

    it.each(Object.entries(tailwind.theme.extend.fontFamily as Record<string, string[]>))(
        'tailwind font-%s starts with a registered family',
        (_, stack) => {
            expect(registered).toContain(firstFamily(stack[0]));
        },
    );

    it('every font stack in index.css starts with a registered family', () => {
        const stacks = [...read('src/index.css').replace(/@font-face \{[^}]*\}/g, '').matchAll(/(?:--font-[a-z]+|font-family):\s*([^;]+);/g)]
            .map(([, stack]) => stack)
            .filter((stack) => !stack.startsWith('var('));
        expect(stacks.length).toBeGreaterThan(0);
        for (const stack of stacks) expect(registered).toContain(firstFamily(stack));
    });
});
