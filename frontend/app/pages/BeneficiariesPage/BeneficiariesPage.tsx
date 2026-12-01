import type { ReactNode } from "react";
import { useNavigate } from "react-router";
import type { ContentType } from "~/constants/content_en";
import { AccountPage } from "~/components/account";
import { ActionButton, Badge, IconButton } from "~/components/ui";
import euroIcon from "~/assets/images/icons/euro.svg";
import tetherIcon from "~/assets/images/trades/tether.svg";
import { useLang } from "~/hooks/useLang";
import styles from "./BeneficiariesPage.module.scss";

export function BeneficiariesPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.beneficiaries;
  const navigate = useNavigate();

  const actions = (
    <>
      <ActionButton appearance="outline" icon="trade-exchange" iconSize={18} onClick={() => void navigate(buildHref("/account/trades"))}>
        {content.pages.trades.actions.trade}
      </ActionButton>
      <ActionButton appearance="outline" icon="download" onClick={() => void navigate(buildHref("/account/payments/deposit"))}>
        {content.pages.trades.actions.deposit}
      </ActionButton>
      <ActionButton appearance="outline" icon="upload" iconSize={18} onClick={() => void navigate(buildHref("/account/payments/withdrawal"))}>
        {content.pages.trades.actions.withdraw}
      </ActionButton>
    </>
  );

  return (
    <AccountPage title={copy.title} showBack actions={actions}>
      <div className={styles.sections}>
        <BeneficiarySection
          title={copy.bankAccounts}
          addLabel={copy.addAccount}
          records={[
            {
              title: copy.ownEurAccount,
              status: copy.status.available,
              tone: "available" as const,
              note: null,
              kind: "bank" as const,
            },
            {
              title: copy.newEurAccount,
              status: copy.status.underReview,
              tone: "pending" as const,
              note: copy.availableAfterVerification,
              kind: "bank" as const,
            },
          ]}
          createdBy={copy.createdBy}
          copy={copy}
          icon={euroIcon}
        />

        <BeneficiarySection
          title={copy.walletAddresses}
          addLabel={copy.addWalletAddress}
          records={[
            {
              title: copy.usdtWallet,
              status: copy.status.available,
              tone: "available" as const,
              note: null,
              kind: "wallet" as const,
            },
            {
              title: copy.newUsdtWallet,
              status: copy.status.coolingOff,
              tone: "pending" as const,
              note: copy.unavailableAfterConfirmations,
              kind: "wallet" as const,
            },
          ]}
          createdBy={copy.createdBy}
          copy={copy}
          icon={tetherIcon}
        />
      </div>
    </AccountPage>
  );
}

type BeneficiaryCopy = ContentType["pages"]["beneficiaries"];
type BeneficiaryKind = "bank" | "wallet";
type BeneficiaryRecord = {
  title: string;
  status: string;
  tone: "available" | "pending";
  note: string | null;
  kind: BeneficiaryKind;
};

function BeneficiarySection({
  title,
  addLabel,
  records,
  createdBy,
  copy,
  icon,
}: {
  title: string;
  addLabel: string;
  records: BeneficiaryRecord[];
  createdBy: string;
  copy: BeneficiaryCopy;
  icon: string;
}) {
  return (
    <section className={styles.section} aria-label={title}>
      <div className={styles.sectionHeader}>
        <h1>{title}</h1>
        <ActionButton appearance="primary" icon="plus" iconSize={16}>
          {addLabel}
        </ActionButton>
      </div>
      <div className={styles.recordList}>
        {records.map((record) => (
          <BeneficiaryCard
            key={record.title}
            record={record}
            createdBy={createdBy}
            copy={copy}
            icon={icon}
          />
        ))}
      </div>
    </section>
  );
}

function BeneficiaryCard({
  record,
  createdBy,
  copy,
  icon,
}: {
  record: BeneficiaryRecord;
  createdBy: string;
  copy: BeneficiaryCopy;
  icon: string;
}) {
  const isBank = record.kind === "bank";
  return (
    <article className={styles.recordCard}>
      <header className={styles.recordHeader}>
        <div className={styles.recordTitleGroup}>
          <h2>{record.title}</h2>
          <p>{createdBy}</p>
        </div>
        <div className={styles.recordTools}>
          <Badge tone={record.tone} className={styles.statusBadge}>{record.status}</Badge>
          <IconButton icon="edit" size="sm" iconSize={16} shape="rounded" label={`${copy.edit}: ${record.title}`} />
          <IconButton icon="trash" size="sm" iconSize={16} shape="rounded" tone="danger" label={`${copy.delete}: ${record.title}`} />
        </div>
      </header>
      <dl className={`${styles.details} ${isBank ? styles.bankDetails : styles.walletDetails}`}>
        {isBank ? (
          <>
            <Detail label={copy.fields.currency}>
              <span className={styles.currencyValue}>
                <img className={styles.currencyIcon} src={icon} alt="" />
                <span><strong>EUR</strong><small>{copy.values.euro}</small></span>
              </span>
            </Detail>
            <Detail label={copy.fields.beneficiaryName}>{copy.values.accountHolder}</Detail>
            <Detail label={copy.fields.beneficiaryBank}>{copy.values.bankName}</Detail>
            <Detail label={copy.fields.ibanAccountNumber}>{copy.values.maskedIban}</Detail>
          </>
        ) : (
          <>
            <Detail label={copy.fields.cryptocurrency}>
              <span className={styles.cryptoValue}>
                <span className={styles.cryptoIcon}><img src={icon} alt="" /></span>
                <span><strong>USDT</strong><small>{copy.values.tether}</small></span>
              </span>
            </Detail>
            <Detail label={copy.fields.network} centered>{copy.values.ethereum}</Detail>
            <Detail label={copy.fields.walletAddress} alignRight>{copy.values.maskedAddress}</Detail>
          </>
        )}
      </dl>
      {record.note ? <p className={styles.recordNote}>{record.note}</p> : null}
    </article>
  );
}

function Detail({
  label,
  children,
  centered = false,
  alignRight = false,
}: {
  label: string;
  children: ReactNode;
  centered?: boolean;
  alignRight?: boolean;
}) {
  return (
    <div className={`${styles.detail} ${centered ? styles.centered : ""} ${alignRight ? styles.alignRight : ""}`}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
