import { useEffect, useState } from "react";
import { Button, CodeInput, Icon, Modal } from "~/components/ui";
import styles from "./WithdrawalCodeVerificationModal.module.scss";

export interface WithdrawalCodeVerificationLabels {
  title: string;
  description: string;
  timeLeft: string;
  codeInput: string;
  resend: string;
  submit: string;
  close: string;
}

interface WithdrawalCodeVerificationModalProps {
  open: boolean;
  labels: WithdrawalCodeVerificationLabels;
  onClose: () => void;
}

export function WithdrawalCodeVerificationModal({
  open,
  labels,
  onClose,
}: WithdrawalCodeVerificationModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(30);

  useEffect(() => {
    if (!open) return;

    const intervalId = window.setInterval(() => {
      setSecondsLeft((seconds) => Math.max(seconds - 1, 0));
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [open]);

  const handleClose = () => {
    setSecondsLeft(30);
    onClose();
  };

  const formattedTime = `00:${String(secondsLeft).padStart(2, "0")}`;

  return (
    <Modal
      open={open}
      title={labels.title}
      titleIcon={<Icon name="shield-check" size={20} />}
      onClose={handleClose}
      closeLabel={labels.close}
      maxWidth={510}
      className={styles.verificationModal}
      footerClassName={styles.footer}
      footer={
        <>
          <Button
            appearance="secondary"
            size="md"
            className={styles.resendButton}
            onClick={() => undefined}
          >
            {labels.resend}
          </Button>
          <Button
            appearance="primary"
            size="md"
            className={styles.submitButton}
            onClick={() => undefined}
          >
            {labels.submit}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <p className={styles.description}>{labels.description}</p>
        <CodeInput length={6} ariaLabel={labels.codeInput} className={styles.codeInput} />
        <p className={styles.timer} aria-live="off">
          <span>{labels.timeLeft}</span>
          <strong>{formattedTime}</strong>
        </p>
      </div>
    </Modal>
  );
}
