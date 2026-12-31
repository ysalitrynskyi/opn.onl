import { Link } from 'react-router-dom';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const GITHUB = 'https://github.com/ysalitrynskyi/opn.onl';

export default function About() {
    return (
        <>
            <SEO
                title="About"
                description="About opn.onl: an open-source, privacy-first URL shortener built with Rust and React, free to use here or on your own server."
                url="/about"
                card="about"
            />
            <PageHead title={<>Open source, <span className="text-sand">and yours.</span></>}>
                opn.onl makes long addresses short. You can use it here, or take the whole program and run it yourself.
            </PageHead>
            <section className="page-frame grid gap-x-[7%] gap-y-8 py-14 lg:grid-cols-[4fr_8fr] lg:py-24">
                <h2 className="section-title">What we hold to</h2>
                <dl className="facts">
                    <div>
                        <dt>Your links are your business</dt>
                        <dd>We count clicks so that you can see them. We do not follow people across other sites, sell data or show ads. <Link to="/privacy" className="underline underline-offset-4">What is stored, and for how long</Link></dd>
                    </div>
                    <div>
                        <dt>Nothing is hidden</dt>
                        <dd>The server, these pages and the way your data is handled are all in the <a href={GITHUB} target="_blank" rel="noreferrer" className="underline underline-offset-4">public source code</a>.</dd>
                    </div>
                    <div>
                        <dt>A link opens at once</dt>
                        <dd>The server is written in Rust and answers a short link itself, without loading a page in between. Only you can put one there.</dd>
                    </div>
                    <div>
                        <dt>Free means free</dt>
                        <dd>Every account has every feature. There is no paid version to move to.</dd>
                    </div>
                </dl>
            </section>
            <section className="page-frame grid gap-x-[7%] gap-y-4 pb-20 lg:grid-cols-[4fr_8fr] lg:pb-32">
                <h2 className="section-title">Who makes it</h2>
                <div className="max-w-[34em] text-lg lg:text-xl">
                    <p>Yevhen Salitrynskyi started opn.onl and looks after it. Anyone can report a fault or send a change on GitHub.</p>
                    <p className="mt-3 flex flex-wrap gap-x-7">
                        <Link to="/contact" className="text-link text-primary-600">Write to us</Link>
                        <a href={GITHUB} target="_blank" rel="noreferrer" className="text-link text-primary-600">Open GitHub</a>
                    </p>
                </div>
            </section>
        </>
    );
}
