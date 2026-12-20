import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
  stack?: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'Unexpected rendering error',
      stack: error?.stack,
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[Grove Vision Studio] Uncaught UI runtime error:', {
      name: error.name,
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  private handleReload = () => {
    this.setState({ hasError: false, message: '', stack: undefined });
  };

  render(): React.ReactNode {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen flex items-center justify-center bg-[#FAF9F8] p-6">
          <div className="max-w-lg w-full bg-white border border-[#E1DFDD] rounded-lg shadow-sm p-6 space-y-4">
            <div className="flex items-start gap-3">
              <AlertTriangle className="w-6 h-6 text-[#A4262C] shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h1 className="text-[16px] font-semibold text-[#201F1E]">
                  Grove Vision Studio encountered a runtime error
                </h1>
                <p className="text-[13px] text-[#605E5C] mt-1 break-words">
                  {this.state.message}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleReload}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#0078D4] text-white text-[12px] font-medium hover:bg-[#005A9E]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Try Recovering</span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="px-3 py-1.5 rounded border border-[#D2D0CE] bg-white text-[#323130] text-[12px] font-medium hover:bg-[#F3F2F1]"
              >
                Reload App
              </button>
            </div>
            <p className="text-[11px] text-[#8A8886]">
              Detailed error trace has been printed to your browser console (F12 → Console).
            </p>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
