import { useEffect, useState } from "react";
import { Button, CodeInput, Icon, Modal } from "~/components/ui";
import styles from "./BeneficiaryAddressVerificationModal.module.scss";

export interface BeneficiaryAddressVerificationLabels {
  title: string;
  description: string;
  timeLeft: string;
  codeInput: string;
  resend: string;
  submit: string;
  close: string;
}

type BeneficiaryAddressVerificationModalProps = {
  open: boolean;
  labels: BeneficiaryAddressVerificationLabels;
  onClose: () => void;
  onSubmit: () => void;
};

export function BeneficiaryAddressVerificationModal({
  open,
  labels,
  onClose,
  onSubmit,
}: BeneficiaryAddressVerificationModalProps) {
  const [secondsLeft, setSecondsLeft] = useState(30);
  const [code, setCode] = useState("");

  useEffect(() => {
    if (!open) return;

    const intervalId = window.setInterval(() => {
      setSecondsLeft((seconds) => Math.max(seconds - 1, 0));
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [open]);

  const handleClose = () => {
    setSecondsLeft(30);
    setCode("");
    onClose();
  };

  const handleSubmit = () => {
    if (code.length !== 6) return;
    setCode("");
    setSecondsLeft(30);
    onSubmit();
  };

  return (
    <Modal
      open={open}
      title={labels.title}
      titleIcon={<Icon name="shield-check" size={18} />}
      onClose={handleClose}
      closeLabel={labels.close}
      maxWidth={720}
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
            disabled={code.length !== 6}
            onClick={handleSubmit}
          >
            {labels.submit}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <div className={styles.codePanel}>
          <p className={styles.description}>{labels.description}</p>
          <CodeInput
            length={6}
            value={code}
            onChange={setCode}
            ariaLabel={labels.codeInput}
            className={styles.codeInput}
          />
          <p className={styles.timer}>
            <span>{labels.timeLeft}</span>
            <strong>00:{String(secondsLeft).padStart(2, "0")}</strong>
          </p>
        </div>
      </div>
    </Modal>
  );
}
