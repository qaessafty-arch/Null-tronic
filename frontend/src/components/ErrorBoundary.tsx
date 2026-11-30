import { Component, type ErrorInfo, type ReactNode } from 'react';
import { log } from '../state/store';

interface Props {
  /** What failed, for the message: "3D view", "Properties panel", … */
  area: string;
  children: ReactNode;
  /** Full-screen fallback for the outermost boundary. */
  root?: boolean;
  /** One-line fallback for thin bars (menu, toolbar, status bar). */
  compact?: boolean;
}
interface State {
  error: Error | null;
}

/**
 * Contains a rendering failure to one area of the app instead of blanking everything. The project
 * itself lives in the store and is autosaved, so the other panels keep working and nothing is lost.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    try {
      log('error', `${this.props.area} failed: ${error.message}`, true);
    } catch {
      /* logging must never throw from here */
    }
    console.error(`[${this.props.area}]`, error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    if (this.props.compact)
      return (
        <div className="error-boundary compact" role="alert">
          <span>{this.props.area} stopped working: {error.message}</span>
          <button className="btn btn-sm" onClick={() => this.setState({ error: null })}>Try again</button>
        </div>
      );
    return (
      <div className={`error-boundary${this.props.root ? ' root' : ''}`} role="alert">
        <h3>{this.props.area} stopped working</h3>
        <p className="muted">Your project is kept and autosaved. {this.props.root ? 'Reload to continue; Help ▸ Recovery restores the autosave if needed.' : 'The rest of the app still works.'}</p>
        <pre className="mono">{error.message}</pre>
        <div className="btn-row">
          <button className="btn btn-primary btn-sm" onClick={() => this.setState({ error: null })}>Try again</button>
          <button className="btn btn-sm" onClick={() => location.reload()}>Reload app</button>
        </div>
      </div>
    );
  }
}
