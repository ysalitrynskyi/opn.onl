import type { ReactNode } from 'react';
import { AlertTriangle } from 'lucide-react';
import PageHead from '../components/PageHead';
import SEO from '../components/SEO';

const SECTIONS = [
    'Acceptance of Terms',
    'Description of Service',
    'Acceptable Use',
    'Account Responsibilities',
    'Intellectual Property',
    'Service Availability',
    'Termination',
    'Disclaimer of Warranties',
    'Limitation of Liability',
    'Third-Party Content Disclaimer',
    'Changes to Terms',
    'Contact',
];

const anchor = (title: string) => title.toLowerCase().replace(/[^a-z]+/g, '-');

export default function Terms() {
    return (
        <>
            <SEO
                title="Terms of Service"
                description="The terms governing use of opn.onl, the open-source, self-hostable URL shortener."
                url="/terms"
            />
            <PageHead title="Terms of Service">Last updated: October 16, 2026</PageHead>

            <div className="page-frame grid gap-x-[7%] gap-y-10 py-12 lg:grid-cols-[4fr_8fr] lg:py-24">
                <nav aria-label="Contents" className="self-start lg:sticky lg:top-28 low:static">
                    <h2 className="font-display text-2xl font-extrabold tracking-tight [font-stretch:88%]">Contents</h2>
                    <ul className="mt-2 grid grid-cols-2 gap-x-6 gap-y-1.5 leading-snug lg:block lg:leading-normal">
                        {SECTIONS.map((title, index) => (
                            <li key={title}>
                                <a href={`#${anchor(title)}`} className="inline-flex min-h-11 items-center text-lg text-primary-600 underline underline-offset-4">{index + 1}. {title}</a>
                            </li>
                        ))}
                    </ul>
                </nav>

                <div className="min-w-0 max-w-[44rem] space-y-12 text-lg leading-relaxed">
                    <p>
                        Welcome to opn.onl! By using our service, you agree to these Terms of Service.
                        Please read them carefully. If you don't agree with these terms, please don't use our service.
                    </p>

                    <TermsSection number="1" title="Acceptance of Terms">
                        <p>
                            By accessing or using opn.onl, you agree to be bound by these Terms of Service and all
                            applicable laws and regulations. If you are using the service on behalf of an organization,
                            you represent that you have the authority to bind that organization to these terms.
                        </p>
                        <p>
                            You must be at least 16 years old — or the minimum age required in your country to
                            consent to the processing of your personal data, if higher — to create an account.
                        </p>
                    </TermsSection>

                    <TermsSection number="2" title="Description of Service">
                        <p>
                            opn.onl provides URL shortening services that allow you to create shortened links,
                            track click analytics, and manage your links. The service includes:
                        </p>
                        <ul>
                            <li>Creating shortened URLs with optional custom aliases</li>
                            <li>Viewing click analytics and statistics</li>
                            <li>Password-protecting links</li>
                            <li>Setting link expiration dates</li>
                            <li>Generating QR codes</li>
                            <li>API access for programmatic link creation</li>
                        </ul>
                    </TermsSection>

                    <TermsSection number="3" title="Acceptable Use">
                        <p className="flex items-start gap-3 border-y border-line2 py-4">
                            <AlertTriangle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                            <span><strong>Important:</strong> Violation of these acceptable use policies may result in
                                    immediate termination of your account without warning.</span>
                        </p>
                        <p>You agree NOT to use opn.onl to:</p>
                        <ul>
                            <li><strong>Distribute malware:</strong> Links to viruses, trojans, or other malicious software</li>
                            <li><strong>Conduct phishing:</strong> Links designed to deceive users into providing sensitive information</li>
                            <li><strong>Share illegal content:</strong> Links to content that violates any applicable laws</li>
                            <li><strong>Spam:</strong> Mass distribution of unsolicited links</li>
                            <li><strong>Infringe copyrights:</strong> Links to pirated content or copyright-infringing material</li>
                            <li><strong>Harass or abuse:</strong> Links used to harass, threaten, or abuse others</li>
                            <li><strong>Circumvent restrictions:</strong> Using the service to bypass access controls on other platforms</li>
                        </ul>
                        <p>
                            Anyone may report a short link. The report stores the code, the URL it pointed to when
                            reported, the reason, an optional note of up to 2,000 characters, and an optional
                            email address. The reporter's IP address is not stored.
                        </p>
                    </TermsSection>

                    <TermsSection number="4" title="Account Responsibilities">
                        <ul>
                            <li>You are responsible for maintaining the security of your account credentials</li>
                            <li>You must provide accurate information when creating an account</li>
                            <li>You are responsible for all activity that occurs under your account</li>
                            <li>You must notify us immediately of any unauthorized use of your account</li>
                            <li>One person or entity may only maintain one free account</li>
                        </ul>
                    </TermsSection>

                    <TermsSection number="5" title="Intellectual Property">
                        <p>
                            The opn.onl service, including its design, code, and branding, is protected by copyright
                            and other intellectual property laws. opn.onl is open source software licensed
                            under the AGPL-3.0 License.
                        </p>
                        <p>
                            You retain all rights to the content you link to through our service. By using opn.onl,
                            you grant us a limited license to process and redirect your links as necessary to provide
                            the service.
                        </p>
                    </TermsSection>

                    <TermsSection number="6" title="Service Availability">
                        <p>
                            We strive to maintain high availability, but we do not guarantee uninterrupted access
                            to the service. We may temporarily suspend access for maintenance, updates, or in response
                            to security concerns. We are not liable for any damages resulting from service interruptions.
                        </p>
                    </TermsSection>

                    <TermsSection number="7" title="Termination">
                        <p>
                            We reserve the right to terminate or suspend your account at any time, with or without
                            notice, for conduct that we believe:
                        </p>
                        <ul>
                            <li>Violates these Terms of Service</li>
                            <li>Is harmful to other users or the service</li>
                            <li>Is illegal or promotes illegal activity</li>
                        </ul>
                        <p>
                            You may also terminate your account at any time by using the account deletion feature
                            in Settings where the instance offers it, or by contacting the operator.
                        </p>
                    </TermsSection>

                    <TermsSection number="8" title="Disclaimer of Warranties">
                        <p>
                                THE SERVICE IS PROVIDED "AS IS" AND "AS AVAILABLE" WITHOUT WARRANTIES OF ANY KIND,
                                EITHER EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO IMPLIED WARRANTIES OF
                                MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, AND NON-INFRINGEMENT. WE DO NOT
                                WARRANT THAT THE SERVICE WILL BE UNINTERRUPTED, SECURE, OR ERROR-FREE.
                            </p>
                    </TermsSection>

                    <TermsSection number="9" title="Limitation of Liability">
                        <p>
                            TO THE MAXIMUM EXTENT PERMITTED BY LAW, OPN.ONL AND ITS OPERATORS SHALL NOT BE LIABLE
                            FOR ANY INDIRECT, INCIDENTAL, SPECIAL, CONSEQUENTIAL, OR PUNITIVE DAMAGES, OR ANY LOSS
                            OF PROFITS OR REVENUES, WHETHER INCURRED DIRECTLY OR INDIRECTLY, OR ANY LOSS OF DATA,
                            USE, GOODWILL, OR OTHER INTANGIBLE LOSSES.
                        </p>
                    </TermsSection>

                    <TermsSection number="10" title="Third-Party Content Disclaimer">
                        <p className="flex items-start gap-3 border-y border-line2 py-4">
                            <AlertTriangle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                            <span><strong>Important Notice:</strong> opn.onl is not responsible for the content
                                    of links created by users.</span>
                        </p>
                        <ul>
                            <li>We do not control, endorse, or verify the content accessible through shortened links</li>
                            <li>Users are solely responsible for the content they link to</li>
                            <li>We actively work to remove malicious links when reported, but cannot guarantee detection of all harmful content</li>
                            <li>If you encounter a malicious link, please report it to <a href="mailto:abuse@opn.onl" className="text-primary-600 underline">abuse@opn.onl</a></li>
                            <li>We reserve the right to disable any link that violates our policies without notice</li>
                            <li>We maintain blocklists of known malicious URLs and domains to protect users</li>
                        </ul>
                    </TermsSection>

                    <TermsSection number="11" title="Changes to Terms">
                        <p>
                            We may modify these terms at any time. We will notify users of significant changes via
                            email or a prominent notice on the website. Continued use of the service after changes
                            constitutes acceptance of the new terms.
                        </p>
                    </TermsSection>

                    <TermsSection number="12" title="Contact">
                        <p>
                            If you have questions about these Terms of Service, please contact us at:
                        </p>
                        <p><a href="mailto:legal@opn.onl">legal@opn.onl</a></p>
                    </TermsSection>

                    <p className="border-t border-line2 pt-6 text-base text-muted">
                        These Terms of Service are effective as of December 7, 2025.
                    </p>
                </div>
            </div>
        </>
    );
}

function TermsSection({ number, title, children }: { number: string; title: string; children: ReactNode }) {
    return (
        <section id={anchor(title)} className="scroll-mt-28 space-y-4 [&_a]:underline [&_a]:underline-offset-4 [&_h4]:pt-2 [&_h4]:text-xl [&_ul]:list-disc [&_ul]:space-y-2 [&_ul]:pl-6">
            <h3 className="text-3xl leading-tight lg:text-4xl">{number}. {title}</h3>
            {children}
        </section>
    );
}
