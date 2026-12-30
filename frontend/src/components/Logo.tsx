interface LogoProps {
    className?: string;
    iconOnly?: boolean;
    showFull?: boolean;
    /** White, for cobalt and ink grounds. */
    inverted?: boolean;
}

export default function Logo({ className = "h-8", iconOnly = false, showFull = false, inverted = false }: LogoProps) {
    const dot = inverted ? undefined : 'text-primary-600';

    return (
        <div className={`flex items-center gap-2.5 ${className}`}>
            <img
                src="/logo.png"
                alt="opn.onl logo"
                className={`h-7 w-auto ${inverted ? 'brightness-0 invert' : ''}`}
            />

            {!iconOnly && (
                <span className={`font-display text-2xl font-extrabold tracking-tightest leading-none select-none ${inverted ? 'text-white' : 'text-ink'}`}>
                    {showFull ? (
                        <>OPeN<span className={dot}>.</span>ONLine</>
                    ) : (
                        <>opn<span className={dot}>.</span>onl</>
                    )}
                </span>
            )}
        </div>
    );
}
