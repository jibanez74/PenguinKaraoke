import { applyUpdate, usePwa } from "../pwa";
import { Button } from "./Button";
import styles from "./UpdateBanner.module.css";

export function UpdateBanner() {
  const { update } = usePwa();
  if (!update) return null;
  return (
    <aside className={styles.banner} aria-labelledby="update-text">
      <p id="update-text">A new version is ready.</p>
      <Button variant="primary" icon="restart" onClick={applyUpdate}>
        Update now
      </Button>
    </aside>
  );
}
