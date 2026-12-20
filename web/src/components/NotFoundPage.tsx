import { SITE_TITLE } from "../site";
import styles from "./ErrorPage.module.css";
import { ErrorState } from "./ErrorState";
import { SiteHeader } from "./SiteHeader";

/** Any address the game doesn't have. The server answers these with a 404 too. */
export function NotFoundPage() {
  return (
    <>
      <title>{`Page not found · ${SITE_TITLE}`}</title>
      <meta name="robots" content="noindex" />
      <SiteHeader />
      <main className={styles.main}>
        <ErrorState
          word="Lost"
          title="We couldn't find that page"
          code={404}
          actions={[
            { label: "Go to the rooms", icon: "players", to: "/" },
            { label: "Play on one device", icon: "cards", to: "/local" },
          ]}
        >
          <p>The address may be mistyped, or the link is old.</p>
        </ErrorState>
      </main>
    </>
  );
}
