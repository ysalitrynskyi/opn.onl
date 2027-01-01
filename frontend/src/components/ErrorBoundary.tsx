import { Component, type ErrorInfo, type ReactNode } from 'react';
import logger from '../utils/logger';

interface Props {
  children: ReactNode;
  fallback?: ReactNode;
  /** When this changes (the address, say), what failed before is tried again. */
  resetKey?: string;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
    errorInfo: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error, errorInfo: null };
  }

  public componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    logger.error('Error caught by boundary:', error, errorInfo);
    this.setState({ errorInfo });
  }

  public componentDidUpdate(prevProps: Props, prevState: State) {
    // Not when this very update failed: that error belongs to the new key.
    if (prevState.hasError && this.state.hasError && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ hasError: false, error: null, errorInfo: null });
    }
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null, errorInfo: null });
    window.location.reload();
  };

  private handleGoHome = () => {
    window.location.href = '/';
  };

  public render() {
    if (this.state.hasError) {
      if (this.props.fallback) {
        return this.props.fallback;
      }

      return (
        <main className="page-frame py-12 lg:py-24">
          {/* React hoists these into <head>; the failed page's own tags are gone. */}
          <title>Something went wrong - opn.onl</title>
          <meta name="robots" content="noindex, nofollow" />
          <h1 className="section-title">Something went wrong</h1>
          <p className="mt-4 max-w-[34em] text-lg lg:text-xl">
            This page stopped working. Try again, or go to the homepage.
          </p>
          <button type="button" onClick={this.handleReset} className="button-main mt-8" aria-label="Try again by refreshing the page">
            Try again
          </button>
          <p className="mt-3">
            <button type="button" onClick={this.handleGoHome} className="text-link text-primary-600">
              Go back to homepage
            </button>
          </p>

          {import.meta.env.DEV && this.state.error && (
            <details className="mt-8 border-t border-line2 pt-4">
              <summary className="min-h-11 cursor-pointer font-semibold">Error details (development only)</summary>
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap text-sm text-danger">
                {this.state.error.toString()}
                {this.state.errorInfo?.componentStack}
              </pre>
            </details>
          )}
        </main>
      );
    }

    return this.props.children;
  }
}

export default ErrorBoundary;

