import type { ContentType } from "~/constants/content_en";
import { Button, Icon, Modal } from "~/components/ui";
import styles from "./BeneficiaryWalletSavedModal.module.scss";

type Labels = ContentType["pages"]["beneficiaries"]["addWalletAddressModal"]["walletAddressSaved"];

interface BeneficiaryWalletSavedModalProps {
  open: boolean;
  labels: Labels;
  network: string;
  walletAddress: string;
  coolingOffEnds: Date | null;
  locale: string;
  onClose: () => void;
}

export function BeneficiaryWalletSavedModal({
  open,
  labels,
  network,
  walletAddress,
  coolingOffEnds,
  locale,
  onClose,
}: BeneficiaryWalletSavedModalProps) {
  const endDate = coolingOffEnds
    ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
        coolingOffEnds
      )
    : "—";

  return (
    <Modal
      open={open}
      title={labels.title}
      titleIcon={<Icon name="cooling-off" size={18} />}
      onClose={onClose}
      closeLabel={labels.close}
      maxWidth={720}
      className={styles.walletSavedModal}
      footerClassName={styles.footer}
      footer={
        <>
          <Button appearance="primary" size="md" onClick={onClose}>
            {labels.done}
          </Button>
        </>
      }
    >
      <div className={styles.content}>
        <div className={styles.coolingOffPanel}>
          <Icon name="cooling-off-small" size={16} />
          <div className={styles.coolingOffCopy}>
            <h3>{labels.coolingOffTitle}</h3>
            <p>{labels.coolingOffDescription}</p>
          </div>
        </div>
        <dl className={styles.details}>
          <Detail label={labels.network} value={network} />
          <Detail label={labels.walletAddress} value={maskWalletAddress(walletAddress)} />
          <Detail label={labels.coolingOffEnds} value={endDate} />
        </dl>
      </div>
    </Modal>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div className={styles.detail}>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </div>
  );
}

function maskWalletAddress(address: string): string {
  if (!address || address.startsWith("[")) return address || "—";
  if (address.length <= 12) return `${address.slice(0, 4)}…${address.slice(-4)}`;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}
