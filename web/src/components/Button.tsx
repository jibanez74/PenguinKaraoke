import type { ButtonHTMLAttributes, Ref } from "react";
import styles from "./Button.module.css";
import { Icon, type IconName } from "./Icon";

interface Props extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "ghost";
  size?: "regular" | "big";
  ref?: Ref<HTMLButtonElement>;
  /** Decorative icon shown before the label. */
  icon?: IconName;
}

/** The one button style used across the game. Defaults to type="button". */
export function Button({ variant = "secondary", size = "regular", className, type = "button", ref, icon, children, ...rest }: Props) {
  const classes = [styles.button, styles[variant], size === "big" ? styles.big : "", className ?? ""].filter(Boolean).join(" ");
  return (
    <button ref={ref} type={type} className={classes} {...rest}>
      {icon && <Icon name={icon} />}
      {children}
    </button>
  );
}
