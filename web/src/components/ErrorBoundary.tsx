 
import { Component, type ReactNode } from "react";
import { SITE_TITLE } from "../site";
import styles from "./ErrorPage.module.css";
import { ErrorState } from "./ErrorState";
import { SiteHeader } from "./SiteHeader";

interface State {
  error: Error | null;
}

/**
 * Catches a page that crashes while rendering and shows the error page in its
 * place, so one broken screen doesn't leave a blank app. The error still
 * reaches the browser's error reporting (main.tsx, onCaughtError).
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: unknown): State {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override render() {
    return this.state.error ? <CrashPage error={this.state.error} /> : this.props.children;
  }
}

// A page's code that couldn't be downloaded: offline, or replaced by a new release.
const LOAD_FAILED = /dynamically imported module|importing a module script failed|error loading dynamically imported module|chunk/i;

function CrashPage({ error }: { error: Error }) {
  const load = LOAD_FAILED.test(error.message);
  const reload = () => {
    location.reload();
  };
  return (
    <>
      <title>{`${load ? "Page didn't load" : "Something went wrong"} · ${SITE_TITLE}`}</title>
      <meta name="robots" content="noindex" />
      <SiteHeader />
      <main className={styles.main}>
        <ErrorState
          focus
          word={load ? "Offline" : "Off-key"}
          title={load ? "This page didn't load" : "Something went wrong"}
          code={load ? undefined : 500}
          actions={[
            { label: "Reload", icon: "restart", to: reload },
            { label: "Go to the rooms", icon: "players", to: "/" },
          ]}
        >
          {load ? (
            <p>Part of the game couldn't be downloaded. Check your connection, then reload.</p>
          ) : (
            <>
              <p>The game hit an error and stopped this page. Reloading usually fixes it.</p>
              <p>Scores in the one-phone game are saved, so you won't lose your game.</p>
            </>
          )}
          <details className={styles.details}>
            <summary>Details for a bug report</summary>
            <code>{error.message || error.name}</code>
          </details>
        </ErrorState>
      </main>
    </>
  );
}
