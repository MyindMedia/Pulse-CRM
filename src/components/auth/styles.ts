import styles from "./auth.module.css";

/**
 * Maps the approved preview class names onto the scoped CSS module, dropping
 * falsy names. Keeps the ported markup readable: cx("rail-tab", isActive && "on").
 */
export function cx(...names: Array<string | false | null | undefined>): string {
  return names
    .filter((n): n is string => Boolean(n))
    .map((name) => styles[name])
    .filter(Boolean)
    .join(" ");
}