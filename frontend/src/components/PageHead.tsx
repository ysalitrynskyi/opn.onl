import type { ReactNode } from 'react';

/** The cobalt opening of a public page: its heading, one plain sentence, and what to do. */
export default function PageHead({ title, children, action }: { title: ReactNode; children?: ReactNode; action?: ReactNode }) {
    return (
        <section className="on-dark bg-primary-600 text-white">
            <div className="page-frame pb-12 pt-8 lg:pb-20 lg:pt-14">
                <h1 className="max-w-[14em] text-balance text-[clamp(2.6rem,7vw,6rem)] leading-[0.98]">{title}</h1>
                {children && <p className="mt-5 max-w-[34em] text-lg leading-snug sm:text-xl lg:text-2xl">{children}</p>}
                {action && <div className="mt-7 flex flex-wrap items-center gap-x-7 gap-y-3">{action}</div>}
            </div>
        </section>
    );
}
