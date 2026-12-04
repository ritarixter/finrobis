import { Modal } from "~/components/ui";
import styles from "./WithdrawalReviewModal.module.scss";

export interface WithdrawalReviewRow {
  label: string;
  value: string;
}

export interface WithdrawalReviewModalLabels {
  title: string;
  back: string;
  confirm: string;
  close: string;
}

interface WithdrawalReviewModalProps {
  open: boolean;
  rows: WithdrawalReviewRow[];
  labels: WithdrawalReviewModalLabels;
  onClose: () => void;
  onConfirm: () => void;
}

export function WithdrawalReviewModal({
  open,
  rows,
  labels,
  onClose,
  onConfirm,
}: WithdrawalReviewModalProps) {
  return (
    <Modal
      open={open}
      title={labels.title}
      onClose={onClose}
      closeLabel={labels.close}
      closeText={labels.back}
      action={onConfirm}
      actionText={labels.confirm}
      maxWidth={510}
      className={styles.reviewModal}
    >
      <dl className={styles.reviewRows}>
        {rows.map((row) => (
          <div className={styles.reviewRow} key={row.label}>
            <dt>{row.label}</dt>
            <dd>{row.value}</dd>
          </div>
        ))}
      </dl>
    </Modal>
  );
}
