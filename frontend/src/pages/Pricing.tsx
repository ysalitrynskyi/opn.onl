import { Link } from 'react-router-dom';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const GITHUB = 'https://github.com/ysalitrynskyi/opn.onl';

export default function Pricing() {
    return (
        <>
            <SEO
                title="Pricing"
                description="opn.onl is free and open source, with every feature included. Use it here, or run it on your own server."
                url="/pricing"
                card="pricing"
            />
            <PageHead title={<>Every feature costs <span className="text-sand">nothing.</span></>}>
                There is one kind of account and it is free. We never ask for a card.
            </PageHead>

            <section className="page-frame grid gap-x-[7%] gap-y-14 py-14 lg:grid-cols-2 lg:py-24">
                <div>
                    <h2 className="section-title">Use it here</h2>
                    <p className="mt-4 max-w-[28em] text-lg text-muted">Sign up and start. We run the server and keep it up to date.</p>
                    <dl className="facts mt-8">
                        <div><dt>Price</dt><dd>$0</dd></div>
                        <div><dt>Links</dt><dd>As many as you need. One internet address can make up to 100 an hour, to stop abuse.</dd></div>
                        <div><dt>Features</dt><dd><Link to="/features" className="underline underline-offset-4">All of them</Link>, with teams and the API.</dd></div>
                    </dl>
                    <Link to="/register" className="button-main mt-8">Create a free account</Link>
                </div>
                <div>
                    <h2 className="section-title">Run it yourself</h2>
                    <p className="mt-4 max-w-[28em] text-lg text-muted">The same program on your own server and your own domain.</p>
                    <dl className="facts mt-8">
                        <div><dt>Price</dt><dd>$0 for the program. The server is yours to pay for.</dd></div>
                        <div><dt>Links</dt><dd>You set the limits.</dd></div>
                        <div><dt>License</dt><dd>AGPL-3.0. Read the code, change it, and share your changes under the same license.</dd></div>
                    </dl>
                    <a href={GITHUB} target="_blank" rel="noreferrer" className="text-link mt-8 text-primary-600">Read the setup guide</a>
                </div>
            </section>

            <section className="on-dark bg-ink text-white">
                <div className="page-frame grid gap-x-[7%] gap-y-6 border-b border-white/40 py-14 lg:grid-cols-[5fr_7fr] lg:py-24">
                    <h2 className="section-title">How can it be free?</h2>
                    <div className="max-w-[34em] space-y-5 text-lg lg:text-xl">
                        <p>There are no ads, no paid plans and no sale of data. You can check in the source code what is stored and why.</p>
                        <p>If opn.onl is useful to you, give it a star on GitHub, send a fix, or sponsor the work.</p>
                        <p className="flex flex-wrap gap-x-7">
                            <a href={GITHUB} target="_blank" rel="noreferrer" className="text-link text-sand">See the source code</a>
                            <Link to="/faq" className="text-link text-sand">More questions and answers</Link>
                        </p>
                    </div>
                </div>
            </section>
        </>
    );
}
