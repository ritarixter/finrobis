import { useState, type ReactNode } from "react";
import { useNavigate } from "react-router";
import type { ContentType } from "~/constants/content_en";
import { AccountPage } from "~/components/account";
import { ActionButton, Badge, IconButton } from "~/components/ui";
import euroIcon from "~/assets/images/icons/euro.svg";
import tetherIcon from "~/assets/images/trades/tether.svg";
import bitcoinIcon from "~/assets/images/trades/bitcoin.svg";
import ethereumIcon from "~/assets/images/trades/ethereum.svg";
import bitcoinCashIcon from "~/assets/images/trades/bitcoin-cash.svg";
import { useLang } from "~/hooks/useLang";
import styles from "./BeneficiariesPage.module.scss";
import { BeneficiaryAddressVerificationModal } from "./components/BeneficiaryAddressVerificationModal";
import { BeneficiaryEmailConfirmationModal } from "./components/BeneficiaryEmailConfirmationModal";
import { BeneficiaryWalletSavedModal } from "./components/BeneficiaryWalletSavedModal";
import {
  AddBeneficiaryBankAccountModal,
  type NewBankAccount,
} from "./components/AddBeneficiaryBankAccountModal";
import {
  AddBeneficiaryWalletAddressModal,
  type NewWalletAddress,
} from "./components/AddBeneficiaryWalletAddressModal";

export function BeneficiariesPage() {
  const { content, buildHref, lang } = useLang();
  const copy = content.pages.beneficiaries;
  const navigate = useNavigate();
  const [isAddAccountOpen, setIsAddAccountOpen] = useState(false);
  const [addedBankAccounts, setAddedBankAccounts] = useState<NewBankAccount[]>([]);
  const [isAddWalletOpen, setIsAddWalletOpen] = useState(false);
  const [isWalletVerificationOpen, setIsWalletVerificationOpen] = useState(false);
  const [isWalletEmailConfirmationOpen, setIsWalletEmailConfirmationOpen] = useState(false);
  const [isWalletSavedOpen, setIsWalletSavedOpen] = useState(false);
  const [addedWalletAddresses, setAddedWalletAddresses] = useState<NewWalletAddress[]>([]);
  const [coolingOffWalletIndexes, setCoolingOffWalletIndexes] = useState<Set<number>>(
    () => new Set()
  );
  const [pendingWalletIndex, setPendingWalletIndex] = useState<number | null>(null);
  const [coolingOffEndsAt, setCoolingOffEndsAt] = useState<Date | null>(null);
  const [deletedRecordIds, setDeletedRecordIds] = useState<Set<string>>(() => new Set());
  const [editedBankAccounts, setEditedBankAccounts] = useState<Record<string, NewBankAccount>>({});
  const [editedWalletAddresses, setEditedWalletAddresses] = useState<
    Record<string, NewWalletAddress>
  >({});
  const [editingRecord, setEditingRecord] = useState<{
    id: string;
    kind: BeneficiaryKind;
    bankDetails?: NewBankAccount;
    walletDetails?: NewWalletAddress;
  } | null>(null);
  const addedRecords: BeneficiaryRecord[] = addedBankAccounts.map((account, index) => {
    const id = `added-bank-${index}`;
    const details = editedBankAccounts[id] ?? account;
    return {
      id,
      title: details.nickname,
      status: copy.status.underReview,
      tone: "pending",
      note: copy.availableAfterVerification,
      kind: "bank",
      bankDetails: details,
    };
  });
  const walletModalCopy = copy.addWalletAddressModal;
  const pendingWallet =
    pendingWalletIndex === null ? undefined : addedWalletAddresses[pendingWalletIndex];
  const addedWalletRecords: BeneficiaryRecord[] = addedWalletAddresses.map((savedWallet, index) => {
    const id = `added-wallet-${index}`;
    const wallet = editedWalletAddresses[id] ?? savedWallet;
    const currencyKey = wallet.currency.toLowerCase() as keyof typeof walletModalCopy.currencies;
    const isCoolingOff = coolingOffWalletIndexes.has(index);
    return {
      id,
      title: wallet.nickname,
      status: isCoolingOff ? copy.status.coolingOff : copy.status.emailConfirmationPending,
      tone: "pending",
      note: isCoolingOff
        ? copy.unavailableAfterConfirmations
        : copy.unavailableUntilEmailConfirmation,
      kind: "wallet",
      walletDetails: {
        currency: wallet.currency,
        currencyLabel: walletModalCopy.currencies[currencyKey].replace(`${wallet.currency} - `, ""),
        network: getWalletNetworkLabel(wallet.network, walletModalCopy.networks),
        address: wallet.address,
        icon: getWalletIcon(wallet.currency),
      },
    };
  });
  const bankRecords: BeneficiaryRecord[] = [
    {
      id: "seed-own-eur-account",
      title: copy.ownEurAccount,
      status: copy.status.available,
      tone: "available" as const,
      note: null,
      kind: "bank" as const,
      bankDetails: seedBankAccount(copy, copy.ownEurAccount),
    },
    {
      id: "seed-new-eur-account",
      title: copy.newEurAccount,
      status: copy.status.underReview,
      tone: "pending" as const,
      note: copy.availableAfterVerification,
      kind: "bank" as const,
      bankDetails: seedBankAccount(copy, copy.newEurAccount),
    },
    ...addedRecords,
  ]
    .map((record) => ({
      ...record,
      ...(editedBankAccounts[record.id]
        ? {
            title: editedBankAccounts[record.id].nickname,
            bankDetails: editedBankAccounts[record.id],
          }
        : {}),
    }))
    .filter((record) => !deletedRecordIds.has(record.id));
  const walletRecords: BeneficiaryRecord[] = [
    {
      id: "seed-usdt-wallet",
      title: copy.usdtWallet,
      status: copy.status.available,
      tone: "available" as const,
      note: null,
      kind: "wallet" as const,
      walletDetails: {
        ...seedWalletAddress(copy, copy.usdtWallet),
        currencyLabel: walletModalCopy.currencies.usdt.replace("USDT - ", ""),
        network: walletModalCopy.networks.ethereumErc20,
        icon: tetherIcon,
      },
    },
    {
      id: "seed-new-usdt-wallet",
      title: copy.newUsdtWallet,
      status: copy.status.coolingOff,
      tone: "pending" as const,
      note: copy.unavailableAfterConfirmations,
      kind: "wallet" as const,
      walletDetails: {
        ...seedWalletAddress(copy, copy.newUsdtWallet),
        currencyLabel: walletModalCopy.currencies.usdt.replace("USDT - ", ""),
        network: walletModalCopy.networks.ethereumErc20,
        icon: tetherIcon,
      },
    },
    ...addedWalletRecords,
  ]
    .map((record) => ({
      ...record,
      ...(editedWalletAddresses[record.id]
        ? {
            title: editedWalletAddresses[record.id].nickname,
            walletDetails: {
              ...record.walletDetails!,
              ...editedWalletAddresses[record.id],
              currencyLabel: walletModalCopy.currencies[
                editedWalletAddresses[
                  record.id
                ].currency.toLowerCase() as keyof typeof walletModalCopy.currencies
              ].replace(`${editedWalletAddresses[record.id].currency} - `, ""),
              network: getWalletNetworkLabel(
                editedWalletAddresses[record.id].network,
                walletModalCopy.networks
              ),
              icon: getWalletIcon(editedWalletAddresses[record.id].currency),
            },
          }
        : {}),
    }))
    .filter((record) => !deletedRecordIds.has(record.id));
  const removeRecord = (record: BeneficiaryRecord) => {
    setDeletedRecordIds((current) => new Set(current).add(record.id));
  };

  const actions = (
    <>
      <ActionButton
        appearance="outline"
        icon="trade-exchange"
        iconSize={18}
        onClick={() => void navigate(buildHref("/account/trades"))}
      >
        {content.pages.trades.actions.trade}
      </ActionButton>
      <ActionButton
        appearance="outline"
        icon="download"
        onClick={() => void navigate(buildHref("/account/payments/deposit"))}
      >
        {content.pages.trades.actions.deposit}
      </ActionButton>
      <ActionButton
        appearance="outline"
        icon="upload"
        iconSize={18}
        onClick={() => void navigate(buildHref("/account/payments/withdrawal"))}
      >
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
          records={bankRecords}
          createdBy={copy.createdBy}
          copy={copy}
          icon={euroIcon}
          onAdd={() => {
            setEditingRecord(null);
            setIsAddAccountOpen(true);
          }}
          onEdit={(record) => {
            setEditingRecord({ id: record.id, kind: "bank", bankDetails: record.bankDetails });
            setIsAddAccountOpen(true);
          }}
          onDelete={removeRecord}
        />

        <BeneficiarySection
          title={copy.walletAddresses}
          addLabel={copy.addWalletAddress}
          records={walletRecords}
          createdBy={copy.createdBy}
          copy={copy}
          icon={tetherIcon}
          onAdd={() => {
            setEditingRecord(null);
            setIsAddWalletOpen(true);
          }}
          onEdit={(record) => {
            const details = record.walletDetails;
            const addedWalletIndex = record.id.startsWith("added-wallet-")
              ? Number(record.id.replace("added-wallet-", ""))
              : -1;
            const savedWallet =
              addedWalletIndex >= 0
                ? (editedWalletAddresses[record.id] ?? addedWalletAddresses[addedWalletIndex])
                : undefined;
            setEditingRecord({
              id: record.id,
              kind: "wallet",
              walletDetails:
                savedWallet ??
                (details
                  ? {
                      nickname: record.title,
                      currency: details.currency as NewWalletAddress["currency"],
                      network: getWalletNetworkValue(
                        details.currency as NewWalletAddress["currency"],
                        details.network,
                        walletModalCopy.networks
                      ),
                      address: details.address,
                    }
                  : undefined),
            });
            setIsAddWalletOpen(true);
          }}
          onDelete={removeRecord}
        />
      </div>
      {isAddAccountOpen ? (
        <AddBeneficiaryBankAccountModal
          key={editingRecord?.kind === "bank" ? editingRecord.id : "new-bank-account"}
          open={isAddAccountOpen}
          copy={copy.addBankAccount}
          onClose={() => {
            setEditingRecord(null);
            setIsAddAccountOpen(false);
          }}
          initialValue={editingRecord?.kind === "bank" ? editingRecord.bankDetails : undefined}
          onSave={(account) => {
            if (editingRecord?.kind === "bank")
              setEditedBankAccounts((current) => ({ ...current, [editingRecord.id]: account }));
            else setAddedBankAccounts((current) => [...current, account]);
            setEditingRecord(null);
            setIsAddAccountOpen(false);
          }}
          title={editingRecord?.kind === "bank" ? copy.addBankAccount.editTitle : undefined}
        />
      ) : null}
      {isAddWalletOpen ? (
        <AddBeneficiaryWalletAddressModal
          key={editingRecord?.kind === "wallet" ? editingRecord.id : "new-wallet-address"}
          open={isAddWalletOpen}
          copy={walletModalCopy}
          onClose={() => {
            setEditingRecord(null);
            setIsAddWalletOpen(false);
          }}
          initialValue={editingRecord?.kind === "wallet" ? editingRecord.walletDetails : undefined}
          onSave={(wallet) => {
            if (editingRecord?.kind === "wallet")
              setEditedWalletAddresses((current) => ({ ...current, [editingRecord.id]: wallet }));
            else {
              setPendingWalletIndex(addedWalletAddresses.length);
              setAddedWalletAddresses((current) => [...current, wallet]);
              setIsWalletVerificationOpen(true);
            }
            setEditingRecord(null);
            setIsAddWalletOpen(false);
          }}
          title={editingRecord?.kind === "wallet" ? walletModalCopy.editTitle : undefined}
        />
      ) : null}
      <BeneficiaryAddressVerificationModal
        open={isWalletVerificationOpen}
        labels={walletModalCopy.verification}
        onClose={() => setIsWalletVerificationOpen(false)}
        onSubmit={() => {
          setIsWalletVerificationOpen(false);
          setIsWalletEmailConfirmationOpen(true);
        }}
      />
      <BeneficiaryEmailConfirmationModal
        open={isWalletEmailConfirmationOpen}
        labels={walletModalCopy.emailConfirmation}
        onClose={() => setIsWalletEmailConfirmationOpen(false)}
        onDone={() => {
          setIsWalletEmailConfirmationOpen(false);
          if (pendingWalletIndex !== null) {
            setCoolingOffWalletIndexes((current) => new Set(current).add(pendingWalletIndex));
          }
          setCoolingOffEndsAt(new Date(Date.now() + 24 * 60 * 60 * 1000));
          setIsWalletSavedOpen(true);
        }}
      />
      <BeneficiaryWalletSavedModal
        open={isWalletSavedOpen}
        labels={walletModalCopy.walletAddressSaved}
        network={
          pendingWallet
            ? getWalletNetworkLabel(pendingWallet.network, walletModalCopy.networks)
            : "—"
        }
        walletAddress={pendingWallet?.address ?? "—"}
        coolingOffEnds={coolingOffEndsAt}
        locale={lang === "de" ? "de-DE" : "en-US"}
        onClose={() => setIsWalletSavedOpen(false)}
      />
    </AccountPage>
  );
}

function seedBankAccount(copy: BeneficiaryCopy, nickname: string): NewBankAccount {
  return {
    nickname,
    beneficiaryName: copy.values.accountHolder,
    beneficiaryAddress: "",
    beneficiaryCountry: "DE",
    bankName: copy.values.bankName,
    swift: "",
    bankAddress: "",
    bankCountry: "DE",
    currency: "EUR",
    iban: copy.values.maskedIban,
    additionalInfo: "",
  };
}

function seedWalletAddress(copy: BeneficiaryCopy, nickname: string): NewWalletAddress {
  return {
    nickname,
    currency: "USDT",
    network: "ETHEREUM_ERC20",
    address: copy.values.maskedAddress,
  };
}

function getWalletNetworkValue(
  currency: NewWalletAddress["currency"],
  networkLabel: string,
  labels: ContentType["pages"]["beneficiaries"]["addWalletAddressModal"]["networks"]
): string {
  const key = Object.entries(labels).find(([, label]) => label === networkLabel)?.[0];
  const networkByKey: Record<string, string> = {
    ethereumErc20: "ETHEREUM_ERC20",
    tronTrc20: "TRON_TRC20",
    bitcoin: "BITCOIN",
    ethereum: "ETHEREUM",
    bitcoinCash: "BITCOIN_CASH",
    litecoin: "LITECOIN",
  };
  const value = key ? networkByKey[key] : undefined;
  return value ?? (currency === "USDT" ? "ETHEREUM_ERC20" : currency);
}

function getWalletIcon(currency: NewWalletAddress["currency"]): string | null {
  switch (currency) {
    case "USDT":
      return tetherIcon;
    case "BTC":
      return bitcoinIcon;
    case "ETH":
      return ethereumIcon;
    case "BCH":
      return bitcoinCashIcon;
    case "LTC":
      return null;
  }
}

function getWalletNetworkLabel(
  network: NewWalletAddress["network"],
  labels: ContentType["pages"]["beneficiaries"]["addWalletAddressModal"]["networks"]
): string {
  const labelKeyByNetwork: Record<string, keyof typeof labels> = {
    ETHEREUM_ERC20: "ethereumErc20",
    TRON_TRC20: "tronTrc20",
    BITCOIN: "bitcoin",
    ETHEREUM: "ethereum",
    BITCOIN_CASH: "bitcoinCash",
    LITECOIN: "litecoin",
  };
  return labels[labelKeyByNetwork[network]];
}

type BeneficiaryCopy = ContentType["pages"]["beneficiaries"];
type BeneficiaryKind = "bank" | "wallet";
type BeneficiaryRecord = {
  id: string;
  title: string;
  status: string;
  tone: "available" | "pending";
  note: string | null;
  kind: BeneficiaryKind;
  bankDetails?: NewBankAccount;
  walletDetails?: {
    currency: string;
    currencyLabel: string;
    network: string;
    address: string;
    icon: string | null;
  };
};

function BeneficiarySection({
  title,
  addLabel,
  records,
  createdBy,
  copy,
  icon,
  onAdd,
  onEdit,
  onDelete,
}: {
  title: string;
  addLabel: string;
  records: BeneficiaryRecord[];
  createdBy: string;
  copy: BeneficiaryCopy;
  icon: string;
  onAdd?: () => void;
  onEdit: (record: BeneficiaryRecord) => void;
  onDelete: (record: BeneficiaryRecord) => void;
}) {
  return (
    <section className={styles.section} aria-label={title}>
      <div className={styles.sectionHeader}>
        <h1>{title}</h1>
        <ActionButton appearance="primary" icon="plus" iconSize={16} onClick={onAdd}>
          {addLabel}
        </ActionButton>
      </div>
      <div className={styles.recordList}>
        {records.map((record) => (
          <BeneficiaryCard
            key={record.id}
            record={record}
            createdBy={createdBy}
            copy={copy}
            icon={icon}
            onEdit={() => onEdit(record)}
            onDelete={() => onDelete(record)}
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
  onEdit,
  onDelete,
}: {
  record: BeneficiaryRecord;
  createdBy: string;
  copy: BeneficiaryCopy;
  icon: string;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const isBank = record.kind === "bank";
  const walletCurrencyIcon = record.walletDetails ? record.walletDetails.icon : icon;
  return (
    <article className={styles.recordCard}>
      <header className={styles.recordHeader}>
        <div className={styles.recordTitleGroup}>
          <h2>{record.title}</h2>
          <p>{createdBy}</p>
        </div>
        <div className={styles.recordTools}>
          <Badge tone={record.tone} className={styles.statusBadge}>
            {record.status}
          </Badge>
          <IconButton
            icon="edit"
            size="sm"
            iconSize={16}
            shape="rounded"
            label={`${copy.edit}: ${record.title}`}
            onClick={onEdit}
          />
          <IconButton
            icon="trash"
            size="sm"
            iconSize={16}
            shape="rounded"
            tone="danger"
            label={`${copy.delete}: ${record.title}`}
            onClick={onDelete}
          />
        </div>
      </header>
      <dl className={`${styles.details} ${isBank ? styles.bankDetails : styles.walletDetails}`}>
        {isBank ? (
          <>
            <Detail label={copy.fields.currency}>
              <span className={styles.currencyValue}>
                <img className={styles.currencyIcon} src={icon} alt="" />
                <span>
                  <strong>{record.bankDetails?.currency ?? "EUR"}</strong>
                  <small>
                    {record.bankDetails
                      ? record.bankDetails.currency === "EUR"
                        ? copy.values.euro
                        : record.bankDetails.currency
                      : copy.values.euro}
                  </small>
                </span>
              </span>
            </Detail>
            <Detail label={copy.fields.beneficiaryName}>
              {record.bankDetails?.beneficiaryName ?? copy.values.accountHolder}
            </Detail>
            <Detail label={copy.fields.beneficiaryBank}>
              {record.bankDetails?.bankName ?? copy.values.bankName}
            </Detail>
            <Detail label={copy.fields.ibanAccountNumber}>
              {record.bankDetails?.iban ?? copy.values.maskedIban}
            </Detail>
          </>
        ) : (
          <>
            <Detail label={copy.fields.cryptocurrency}>
              <span className={styles.cryptoValue}>
                {walletCurrencyIcon ? (
                  <span className={styles.cryptoIcon}>
                    <img src={walletCurrencyIcon} alt="" />
                  </span>
                ) : null}
                <span>
                  <strong>{record.walletDetails?.currency ?? "USDT"}</strong>
                  <small>{record.walletDetails?.currencyLabel ?? copy.values.tether}</small>
                </span>
              </span>
            </Detail>
            <Detail label={copy.fields.network} centered>
              {record.walletDetails?.network ?? copy.values.ethereum}
            </Detail>
            <Detail label={copy.fields.walletAddress} alignRight>
              {record.walletDetails?.address ?? copy.values.maskedAddress}
            </Detail>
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
    <div
      className={`${styles.detail} ${centered ? styles.centered : ""} ${alignRight ? styles.alignRight : ""}`}
    >
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}
