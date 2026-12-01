import type { ButtonProps } from "../Button/Button";
import { Button } from "../Button/Button";

export type SaveButtonProps = Omit<ButtonProps, "appearance" | "size">;

export function SaveButton({ children, ...props }: SaveButtonProps) {
  return (
    <Button {...props} appearance="save" size="md">
      {children}
    </Button>
  );
}
