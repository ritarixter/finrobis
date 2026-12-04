import { useId, type HTMLAttributes, type ReactNode } from "react";

import styles from "./AccountSection.module.scss";

export interface AccountSectionProps extends Omit<HTMLAttributes<HTMLElement>, "title"> {
  /** Card heading. */
  title: ReactNode;
  /** Optional muted text under the heading. */
  description?: ReactNode;
  /** Optional control(s) aligned to the right of the heading. */
  action?: ReactNode;
  /** Remove body padding for edge-to-edge tables and lists. */
  flush?: boolean;
  bodyClassName?: string;
  children: ReactNode;
}

/** Bordered account card with a heading row, used by personal-account pages. */
export function AccountSection({
  title,
  description,
  action,
  flush = false,
  className = "",
  bodyClassName = "",
  children,
  ...props
}: AccountSectionProps) {
  const titleId = useId();

  return (
    <section {...props} className={`${styles.section} ${className}`} aria-labelledby={titleId}>
      <header className={styles.header}>
        <div className={styles.heading}>
          <h2 id={titleId} className={styles.title}>
            {title}
          </h2>
          {description ? <p className={styles.description}>{description}</p> : null}
        </div>
        {action ? <div className={styles.action}>{action}</div> : null}
      </header>
      <div className={`${styles.body} ${flush ? styles.flush : ""} ${bodyClassName}`}>
        {children}
      </div>
    </section>
  );
}
