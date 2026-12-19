import type { ButtonHTMLAttributes, Ref } from "react";
import styles from "./Button.module.css";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost";
  size?: "regular" | "big";
  ref?: Ref<HTMLButtonElement>;
}

/** The one button style used across the game. Defaults to type="button". */
export function Button({ variant = "secondary", size = "regular", className, type = "button", ref, ...rest }: Props) {
  const classes = [styles.button, styles[variant], size === "big" ? styles.big : "", className ?? ""].filter(Boolean).join(" ");
  return <button ref={ref} type={type} className={classes} {...rest} />;
}
