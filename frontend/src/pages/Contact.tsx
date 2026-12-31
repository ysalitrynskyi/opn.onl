import { useState } from 'react';
import { AlertCircle } from 'lucide-react';
import PageHead from '../components/PageHead';
import { API_ENDPOINTS } from '../config/api';
import SEO from '../components/SEO';

const label = 'mb-1.5 block text-lg font-semibold';
const field = 'block min-h-[3.25rem] w-full rounded-lg border border-faint px-4 text-lg';

/** The form is gone once this heading appears, so focus moves to it. */
const focusOnShow = (heading: HTMLHeadingElement | null) => heading?.focus();

export default function Contact() {
    const [formData, setFormData] = useState({
        name: '',
        email: '',
        subject: '',
        message: ''
    });
    const [status, setStatus] = useState<'idle' | 'sending' | 'success' | 'error'>('idle');
    const [errorMessage, setErrorMessage] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setStatus('sending');
        setErrorMessage('');

        try {
            const res = await fetch(API_ENDPOINTS.contact, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(formData),
            });

            const data = await res.json();

            if (!res.ok || !data.success) {
                throw new Error(data.message || 'Failed to send message');
            }

            setStatus('success');
            setFormData({ name: '', email: '', subject: '', message: '' });
        } catch (err: unknown) {
            setStatus('error');
            setErrorMessage(err instanceof Error ? err.message : 'Failed to send message');
        }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        setFormData(prev => ({
            ...prev,
            [e.target.name]: e.target.value
        }));
    };

    return (
        <>
            <SEO
                title="Contact Us"
                description="Get in touch with the opn.onl team. We're here to help with questions, feedback, or support."
                url="/contact"
            />
            <PageHead title="Contact us">Ask a question, report a fault or suggest a change.</PageHead>

            <div className="page-frame grid gap-x-[7%] gap-y-14 py-12 lg:grid-cols-[7fr_5fr] lg:py-24">
                {status === 'success' ? (
                    <section>
                        <h2 ref={focusOnShow} tabIndex={-1} className="section-title focus:outline-none focus-visible:shadow-none">Message sent!</h2>
                        <p className="mt-4 text-lg">Thank you for writing.</p>
                        <button type="button" onClick={() => setStatus('idle')} className="text-link mt-2 text-primary-600">
                            Send another message
                        </button>
                    </section>
                ) : (
                    <section>
                        <h2 className="section-title">Send us a message</h2>
                        <form method="post" onSubmit={handleSubmit} className="mt-6 space-y-6">
                            <div className="grid gap-6 sm:grid-cols-2">
                                <div>
                                    <label htmlFor="name" className={label}>Your name</label>
                                    <input type="text" id="name" name="name" autoComplete="name" required value={formData.name} onChange={handleChange} className={field} />
                                </div>
                                <div>
                                    <label htmlFor="email" className={label}>Email address</label>
                                    <input type="email" id="email" name="email" autoComplete="email" required value={formData.email} onChange={handleChange} className={field} />
                                </div>
                            </div>

                            <div>
                                <label htmlFor="subject" className={label}>Subject</label>
                                <select id="subject" name="subject" required value={formData.subject} onChange={handleChange} className={field}>
                                    <option value="">Select a topic...</option>
                                    <option value="general">General question</option>
                                    <option value="support">Technical support</option>
                                    <option value="feedback">Feedback and suggestions</option>
                                    <option value="bug">Bug report</option>
                                    <option value="business">Business or partnership</option>
                                    <option value="other">Other</option>
                                </select>
                            </div>

                            <div>
                                <label htmlFor="message" className={label}>Message</label>
                                <textarea
                                    id="message"
                                    name="message"
                                    required
                                    rows={6}
                                    minLength={10}
                                    maxLength={5000}
                                    value={formData.message}
                                    onChange={handleChange}
                                    className={`${field} py-3`}
                                />
                            </div>

                            {status === 'error' && (
                                <p role="alert" className="flex items-start gap-2 text-lg font-semibold text-danger">
                                    <AlertCircle className="mt-1 h-5 w-5 shrink-0" aria-hidden="true" />
                                    <span>{errorMessage || 'Something went wrong. Please try again or email us directly.'}</span>
                                </p>
                            )}

                            <button type="submit" disabled={status === 'sending'} className="button-main w-full disabled:opacity-70 sm:w-auto">
                                {status === 'sending' ? 'Sending…' : 'Send message'}
                            </button>
                        </form>
                    </section>
                )}

                <section>
                    <h2 className="section-title">Other ways</h2>
                    <ul className="mt-6 border-t-2 border-ink">
                        <li className="border-b border-line2 py-4">
                            <a href="mailto:support@opn.onl" className="text-link underline text-primary-600">Email support</a>
                            <p className="text-lg">support@opn.onl, for questions and help.</p>
                        </li>
                        <li className="border-b border-line2 py-4">
                            <a href="https://github.com/ysalitrynskyi/opn.onl/issues" target="_blank" rel="noreferrer" className="text-link underline text-primary-600">GitHub Issues</a>
                            <p className="text-lg">Report a fault or ask for a feature. Everyone can read what you write there.</p>
                        </li>
                    </ul>
                </section>
            </div>
        </>
    );
}
