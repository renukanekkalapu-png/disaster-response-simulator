import { RotateCcw } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Button } from "./ui";

/** Keeps the sidebar and top bar usable when a page throws, instead of blanking the whole app. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Page crashed:", error, info.componentStack);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="mx-auto mt-16 max-w-lg rounded-xl border border-line bg-white p-8 text-center text-charcoal">
        <h1 className="text-2xl">This page stopped working</h1>
        <p className="mt-2 text-sm text-muted">
          The simulation in the C backend is not affected. Reload to continue, or open another page from the sidebar.
        </p>
        <p className="num mt-4 rounded-lg bg-paper px-3 py-2 text-xs text-muted">{this.state.error.message}</p>
        <Button variant="primary" className="mt-6" icon={<RotateCcw size={16} />} onClick={() => window.location.reload()}>Reload page</Button>
      </div>
    );
  }
}
