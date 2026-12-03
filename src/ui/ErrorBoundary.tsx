import { Component, type ErrorInfo, type ReactNode } from "react";
import { Link } from "react-router-dom";

type Props = { children: ReactNode; /** Clears a caught error when it changes (e.g. the URL). */ resetKey?: string };
type State = { error: Error | null };

/**
 * Catches a render error in one screen so the header and navigation stay usable.
 * Navigating elsewhere (a new resetKey) clears the error without remounting healthy screens.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidUpdate(prev: Props) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Screen crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <section role="alert" className="mx-auto max-w-md space-y-3 py-16 text-center">
        <p className="font-mincho text-2xl font-bold">墨がこぼれた</p>
        <p className="text-ink-muted">Something went wrong on this screen. Your progress is saved.</p>
        <p className="flex justify-center gap-4 text-sm">
          <button className="text-ai hover:underline" onClick={() => this.setState({ error: null })}>Try again</button>
          <Link to="/" className="text-ai hover:underline">Back to Today</Link>
        </p>
      </section>
    );
  }
}
