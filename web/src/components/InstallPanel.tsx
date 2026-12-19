import { install, usePwa } from "../pwa";
import { Button } from "./Button";
import { Icon } from "./Icon";
import styles from "./InstallPanel.module.css";

/** How to put the game on the home screen: the browser's install dialog, or Safari's steps on iPhone and iPad. */
export function InstallPanel({ className, titleClassName }: { className?: string; titleClassName?: string }) {
  const { install: how } = usePwa();
  if (how === "none") return null;
  return (
    <section className={className} aria-labelledby="install-title">
      <h2 id="install-title" className={titleClassName}>
        <Icon name="install" size="s" /> Put it on your home screen
      </h2>
      {how === "prompt" ? (
        <>
          <p>It opens full screen like an app, and the one-phone game works even without a connection.</p>
          <Button
            variant="primary"
            icon="install"
            className={styles.button}
            onClick={() => {
              void install();
            }}
          >
            Install the app
          </Button>
        </>
      ) : (
        <p>
          It opens full screen like an app, and the one-phone game works even without a connection. In Safari, tap the Share button, then <strong>Add to Home Screen</strong>.
        </p>
      )}
    </section>
  );
}
