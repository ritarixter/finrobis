import { Button, type ButtonProps } from "../Button/Button";
import { Icon } from "../Icon/Icon";
import styles from "./TradeButton.module.scss";

export type TradeButtonVariant = "standard" | "compact";

export interface TradeButtonProps extends Omit<
  ButtonProps,
  "appearance" | "size" | "trailingIcon"
> {
  variant?: TradeButtonVariant;
}

export function TradeButton({ variant = "standard", className = "", ...props }: TradeButtonProps) {
  const variantClass = variant === "compact" ? styles.compact : "";

  return (
    <Button
      {...props}
      appearance="primary"
      size="md"
      trailingIcon={<Icon name="trade-arrow" size={14} style={{ height: 9 }} />}
      className={`${styles.tradeButton} ${variantClass} ${className}`}
    />
  );
}
