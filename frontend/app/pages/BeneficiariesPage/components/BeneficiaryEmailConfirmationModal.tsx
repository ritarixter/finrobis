import type { ContentType } from "~/constants/content_en";
import { Button, Icon, Modal } from "~/components/ui";
import styles from "./BeneficiaryEmailConfirmationModal.module.scss";

type Labels = ContentType["pages"]["beneficiaries"]["addWalletAddressModal"]["emailConfirmation"];

interface BeneficiaryEmailConfirmationModalProps {
  open: boolean;
  labels: Labels;
  onClose: () => void;
  onDone: () => void;
}

export function BeneficiaryEmailConfirmationModal({
  open,
  labels,
  onClose,
  onDone,
}: BeneficiaryEmailConfirmationModalProps) {
  return (
    <Modal
      open={open}
      title={labels.title}
      titleIcon={<Icon name="email-confirmation" size={18} />}
      onClose={onClose}
      closeLabel={labels.close}
      maxWidth={720}
      className={styles.emailConfirmationModal}
      footerClassName={styles.footer}
      footer={
        <>
          <Button appearance="primary" size="md" onClick={onDone}>
            {labels.done}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <p className={styles.description}>{labels.description}</p>
        <div className={styles.pendingPanel}>
          <Icon name="email-confirmation-small" size={16} />
          <div className={styles.pendingCopy}>
            <h3>{labels.pendingTitle}</h3>
            <p>{labels.pendingDescription}</p>
          </div>
        </div>
      </div>
    </Modal>
  );
}
