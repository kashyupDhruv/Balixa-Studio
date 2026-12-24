import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: React.ReactNode;
  fallbackTitle?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
  errorStack: string;
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: '',
      errorStack: '',
    };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'An unexpected rendering error occurred.',
      errorStack: error?.stack || '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[ErrorBoundary]', {
      title: this.props.fallbackTitle || 'Section',
      message: error.message,
      componentStack: info.componentStack,
    });
  }

  handleRetry = (): void => {
    this.setState({ hasError: false, errorMessage: '', errorStack: '' });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div
        role="alert"
        className="neu-card-static rounded-2xl p-6 sm:p-8 max-w-2xl mx-auto my-6 space-y-4 border border-red-200 bg-red-50/70"
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-100 text-red-700 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 space-y-1">
            <h2 className="font-display text-lg font-bold text-[#142B50]">
              {this.props.fallbackTitle || 'Unable to display this section'}
            </h2>
            <p className="text-xs text-[#252A32] leading-relaxed">
              A data or rendering issue prevented this view from loading. Your Firestore records are safe and unchanged.
            </p>
          </div>
        </div>

        {this.state.errorMessage && (
          <div className="rounded-xl border border-red-200 bg-white px-3.5 py-2.5 text-xs font-mono text-red-800 break-words">
            {this.state.errorMessage}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={this.handleRetry}
            className="neu-btn-primary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold"
          >
            <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
            Try Again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="neu-btn-secondary inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-medium"
          >
            Reload Page
          </button>
        </div>
      </div>
    );
  }
}
