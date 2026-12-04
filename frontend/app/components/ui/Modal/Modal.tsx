import {
  type CSSProperties,
  type ReactElement,
  type ReactNode,
  useEffect,
  useId,
  useRef,
} from "react";
import { createPortal } from "react-dom";
import { Button } from "../Button/Button";
import { IconButton } from "../Controls/Controls";
import { Icon, type IconName } from "../Icon/Icon";
import styles from "./Modal.module.scss";

const NOT_SKIPPED = ':not([tabindex="-1"])';
const FOCUSABLE_ELEMENTS = [
  `a[href]${NOT_SKIPPED}`,
  `button:not([disabled])${NOT_SKIPPED}`,
  `input:not([disabled])${NOT_SKIPPED}`,
  `select:not([disabled])${NOT_SKIPPED}`,
  `textarea:not([disabled])${NOT_SKIPPED}`,
  `[tabindex]${NOT_SKIPPED}`,
].join(",");

type ModalStyle = CSSProperties & {
  "--ui-modal-max-width": string;
};

export interface ModalProps {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  titleIcon?: IconName | ReactElement;
  /**
   * Custom footer content. `undefined` renders the default Close/action
   * buttons, `null` hides the footer, anything else is placed inside the
   * shared footer container.
   */
  footer?: ReactNode;
  /** Extra class for the footer container (layout of a custom footer). */
  footerClassName?: string;
  action?: () => void;
  actionText?: ReactNode;
  actionDisabled?: boolean;
  actionLoading?: boolean;
  closeText?: ReactNode;
  closeLabel?: string;
  closeOnOverlayClick?: boolean;
  closeOnEscape?: boolean;
  maxWidth?: number | string;
  className?: string;
}

export function Modal({
  open,
  title,
  children,
  onClose,
  titleIcon,
  footer,
  footerClassName = "",
  action,
  actionText,
  actionDisabled = false,
  actionLoading = false,
  closeText = "Close",
  closeLabel = "Close modal",
  closeOnOverlayClick = true,
  closeOnEscape = true,
  maxWidth = 720,
  className = "",
}: ModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  // Keep the latest handlers in refs so that an inline `onClose` (a new
  // function on every parent render) does not re-run the focus effect and
  // steal focus from the field the user is typing in.
  const onCloseRef = useRef(onClose);
  const closeOnEscapeRef = useRef(closeOnEscape);

  useEffect(() => {
    onCloseRef.current = onClose;
    closeOnEscapeRef.current = closeOnEscape;
  });

  useEffect(() => {
    if (!open) return;

    const dialog = dialogRef.current;
    const previouslyFocusedElement = document.activeElement as HTMLElement | null;
    const previousBodyOverflow = document.body.style.overflow;
    const focusFrame = window.requestAnimationFrame(() => {
      const firstFocusableElement = dialog?.querySelector<HTMLElement>(FOCUSABLE_ELEMENTS);
      (firstFocusableElement ?? dialog)?.focus();
    });

    document.body.style.overflow = "hidden";

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && closeOnEscapeRef.current) {
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab" || !dialog) return;

      const focusableElements = Array.from(
        dialog.querySelectorAll<HTMLElement>(FOCUSABLE_ELEMENTS)
      ).filter((element) => element.getClientRects().length > 0);

      if (focusableElements.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];

      if (event.shiftKey && document.activeElement === firstElement) {
        event.preventDefault();
        lastElement.focus();
      } else if (!event.shiftKey && document.activeElement === lastElement) {
        event.preventDefault();
        firstElement.focus();
      }
    }

    document.addEventListener("keydown", handleKeyDown);

    return () => {
      window.cancelAnimationFrame(focusFrame);
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousBodyOverflow;

      if (previouslyFocusedElement?.isConnected) {
        previouslyFocusedElement.focus();
      }
    };
  }, [open]);

  if (!open || typeof document === "undefined") return null;

  const modalStyle: ModalStyle = {
    "--ui-modal-max-width": typeof maxWidth === "number" ? `${maxWidth}px` : maxWidth,
  };

  return createPortal(
    <div
      className={styles.overlay}
      onMouseDown={(event) => {
        if (closeOnOverlayClick && event.target === event.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className={`${styles.modal} ${className}`}
        style={modalStyle}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <header className={styles.header}>
          <div className={styles.headingGroup}>
            {titleIcon ? (
              <span className={styles.titleIcon} aria-hidden="true">
                {typeof titleIcon === "string" ? <Icon name={titleIcon} size={18} /> : titleIcon}
              </span>
            ) : null}
            <h2 id={titleId} className={styles.title}>
              {title}
            </h2>
          </div>
          <IconButton
            className={styles.closeButton}
            icon="close"
            label={closeLabel}
            size="lg"
            iconSize={16}
            onClick={onClose}
          />
        </header>

        <div className={styles.content}>{children}</div>

        {footer === undefined ? (
          <footer className={`${styles.footer} ${footerClassName}`}>
            <Button appearance="secondary" size="md" onClick={onClose}>
              {closeText}
            </Button>
            {action && actionText ? (
              <Button
                appearance="primary"
                size="md"
                disabled={actionDisabled}
                loading={actionLoading}
                onClick={action}
              >
                {actionText}
              </Button>
            ) : null}
          </footer>
        ) : footer === null ? null : (
          <footer className={`${styles.footer} ${footerClassName}`}>{footer}</footer>
        )}
      </div>
    </div>,
    document.body
  );
}
