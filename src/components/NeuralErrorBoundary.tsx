import { Component, type ErrorInfo, type ReactNode } from "react";
import { t, type LangCode } from "../lib/i18n";
import { href } from "../lib/router";

interface Props {
  lang: LangCode;
  children: ReactNode;
}

interface State {
  hasError: boolean;
}

export class NeuralErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false };

  static getDerivedStateFromError(): State {
    return { hasError: true };
  }

  componentDidCatch(err: Error, info: ErrorInfo) {
    console.error("NeuralMapView render error:", err, info);
  }

  render() {
    if (this.state.hasError) {
      const { lang } = this.props;
      return (
        <section className="panel neural-view" role="alert">
          <h1 className="lesson-title">{t(lang, "neuralMapErrorTitle")}</h1>
          <p className="muted">{t(lang, "neuralMapErrorBody")}</p>
          <div className="tonight-deck__actions">
            <a className="btn-gold" href={href.home} onClick={() => this.setState({ hasError: false })}>
              {t(lang, "navHome")}
            </a>
            <button
              type="button"
              className="btn-outline-gold"
              onClick={() => this.setState({ hasError: false })}
            >
              {t(lang, "retry")}
            </button>
          </div>
        </section>
      );
    }
    return this.props.children;
  }
}
