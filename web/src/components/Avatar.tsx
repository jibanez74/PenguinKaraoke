import styles from "./Avatar.module.css";

interface Props {
  name: string;
  picture?: string;
  size?: "s" | "m";
}

/** Profile picture from Tailscale, or initials. Decorative: the name is always shown beside it. */
export function Avatar({ name, picture, size = "m" }: Props) {
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w.charAt(0).toUpperCase())
    .join("");
  return picture ? (
    <img className={`${styles.avatar} ${styles[size]}`} src={picture} alt="" referrerPolicy="no-referrer" />
  ) : (
    <span className={`${styles.avatar} ${styles[size]} ${styles.initials}`} aria-hidden="true">
      {initials || "?"}
    </span>
  );
}
