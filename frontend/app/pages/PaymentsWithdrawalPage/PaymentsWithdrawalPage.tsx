import { useCallback, useState } from "react";
import { useNavigate } from "react-router";
import { AccountPage } from "~/components/account";
import {
  ActionButton,
  Button,
  FieldGrid,
  InputField,
  SelectField,
  Tabs,
  TextareaField,
} from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import { WithdrawalCodeVerificationModal } from "./components/WithdrawalCodeVerificationModal";
import { WithdrawalReviewModal } from "./components/WithdrawalReviewModal";
import styles from "./PaymentsWithdrawalPage.module.scss";

const availableBalance = 184250;
const platformFee = 1;
const cryptoAvailableBalance = 41.50832;
const networkFee = 0.0024;

export function PaymentsWithdrawalPage() {
  const { content, lang, buildHref } = useLang();
  const copy = content.pages.withdrawal;
  const navigate = useNavigate();
  const [beneficiary, setBeneficiary] = useState("");
  const [withdrawalType, setWithdrawalType] = useState<"fiat" | "crypto">("fiat");
  const [cryptoCurrency, setCryptoCurrency] = useState("ETH");
  const [cryptoAddress, setCryptoAddress] = useState("");
  const [cryptoGrossAmount, setCryptoGrossAmount] = useState("");
  const [grossAmount, setGrossAmount] = useState("");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");
  const [reviewOpen, setReviewOpen] = useState(false);
  const [verificationOpen, setVerificationOpen] = useState(false);

  const numericGross = Number(grossAmount) || 0;
  const numericNet = Math.max(numericGross - platformFee, 0);
  const formatAmount = (amount: number) =>
    new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-GB", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  const amountValue = (amount: number) => (amount > 0 ? `${formatAmount(amount)} EUR` : "—");
  const formatCryptoAmount = (amount: number) =>
    new Intl.NumberFormat(lang === "de" ? "de-DE" : "en-GB", {
      minimumFractionDigits: 8,
      maximumFractionDigits: 8,
    }).format(amount);
  const cryptoSymbol = cryptoCurrency;
  const numericCryptoGross = Number(cryptoGrossAmount) || 0;
  const numericCryptoNet = Math.max(numericCryptoGross - networkFee, 0);
  const cryptoNetwork =
    cryptoCurrency === "BTC"
      ? copy.cryptoWithdrawal.bitcoinNetwork
      : cryptoCurrency === "BCH"
        ? copy.cryptoWithdrawal.bitcoinCashNetwork
        : cryptoCurrency === "LTC"
          ? copy.cryptoWithdrawal.litecoinNetwork
          : copy.cryptoWithdrawal.ethereumMainnet;
  const cryptoCurrencyNames: Record<string, string> = {
    ETH: copy.cryptoWithdrawal.currencies.ethereum.split(" - ").slice(1).join(" - "),
    BTC: copy.cryptoWithdrawal.currencies.bitcoin.split(" - ").slice(1).join(" - "),
    USDT: copy.cryptoWithdrawal.currencies.tether.split(" - ").slice(1).join(" - "),
    BCH: copy.cryptoWithdrawal.currencies.bitcoinCash.split(" - ").slice(1).join(" - "),
    LTC: copy.cryptoWithdrawal.currencies.litecoin.split(" - ").slice(1).join(" - "),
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
      <ActionButton appearance="primary" icon="upload" iconSize={18} active>
        {content.pages.trades.actions.withdraw}
      </ActionButton>
    </>
  );

  const detailRows = [
    { label: copy.expectedAmountSent, value: amountValue(numericNet) },
    { label: copy.externalBankCharges, value: copy.noExternalCharges },
    { label: copy.totalDeducted, value: amountValue(numericGross) },
    { label: copy.expectedProcessingTime, value: copy.processingTimeValue },
    { label: copy.cutOffTime, value: copy.cutOffTimeValue },
  ];
  const reviewRows = [
    { label: copy.currency, value: content.pages.trades.currencies.euro },
    { label: copy.transferMethod, value: copy.method },
    { label: copy.beneficiary, value: copy.beneficiaryOption },
    { label: copy.expectedAmountSent, value: amountValue(numericNet) },
    { label: copy.platformFee, value: `${formatAmount(platformFee)} EUR` },
    { label: copy.externalBankCharges, value: copy.noExternalCharges },
    { label: copy.expectedProcessingTime, value: copy.processingTimeValue },
    { label: copy.cutOffTime, value: copy.cutOffTimeValue },
    { label: copy.reference, value: reference.trim() || "—" },
    { label: copy.totalDeducted, value: amountValue(numericGross) },
  ];
  const cryptoReviewRows = [
    { label: copy.currency, value: cryptoCurrencyNames[cryptoCurrency] || cryptoCurrency },
    { label: copy.cryptoWithdrawal.network, value: cryptoNetwork },
    { label: copy.cryptoWithdrawal.destinationAddress, value: copy.cryptoWithdrawal.reviewAddress },
    {
      label: copy.cryptoWithdrawal.amountToArrive,
      value: `${formatCryptoAmount(numericCryptoNet)} ${cryptoSymbol}`,
    },
    {
      label: copy.cryptoWithdrawal.networkFee,
      value: `${formatCryptoAmount(networkFee)} ${cryptoSymbol}`,
    },
    {
      label: copy.totalDeducted,
      value: `${formatCryptoAmount(numericCryptoGross)} ${cryptoSymbol}`,
    },
  ];
  const closeReview = useCallback(() => setReviewOpen(false), []);
  const confirmWithdrawal = useCallback(() => {
    setReviewOpen(false);
    setVerificationOpen(true);
  }, []);

  return (
    <AccountPage
      title={copy.title}
      showBack
      backTo={buildHref("/account/payments")}
      actions={actions}
    >
      <section className={styles.withdrawalCard} aria-labelledby="withdrawal-heading">
        <div className={styles.cardHeader}>
          <h1 id="withdrawal-heading" className={styles.cardTitle}>
            {copy.title}
          </h1>
          <Tabs
            items={[
              { value: "crypto", label: copy.currencyTypes.crypto },
              { value: "fiat", label: copy.currencyTypes.fiat },
            ]}
            value={withdrawalType}
            onChange={(value) => {
              if (value === "fiat" || value === "crypto") setWithdrawalType(value);
            }}
            variant="balance"
            ariaLabel={copy.currency}
          />
        </div>

        {withdrawalType === "crypto" ? (
          <form
            className={styles.withdrawalForm}
            onSubmit={(event) => {
              event.preventDefault();
              if (!cryptoAddress || numericCryptoGross <= 0) return;
              setReviewOpen(true);
            }}
          >
            <FieldGrid columns={2} className={styles.cryptoFields}>
              <SelectField
                id="withdrawal-crypto-currency"
                label={copy.currency}
                required
                value={cryptoCurrency}
                onChange={(event) => setCryptoCurrency(event.target.value)}
                options={[
                  { value: "ETH", label: copy.cryptoWithdrawal.currencies.ethereum },
                  { value: "BTC", label: copy.cryptoWithdrawal.currencies.bitcoin },
                  { value: "USDT", label: copy.cryptoWithdrawal.currencies.tether },
                  { value: "BCH", label: copy.cryptoWithdrawal.currencies.bitcoinCash },
                  { value: "LTC", label: copy.cryptoWithdrawal.currencies.litecoin },
                ]}
                fieldClassName={`${styles.field} ${styles.cryptoCurrencyField}`}
              />
              <SelectField
                id="withdrawal-crypto-address"
                label={copy.cryptoWithdrawal.destinationAddress}
                required
                value={cryptoAddress}
                onChange={(event) => setCryptoAddress(event.target.value)}
                placeholder={copy.selectBeneficiary}
                options={[
                  {
                    value: "saved-wallet",
                    label: copy.cryptoWithdrawal.savedAddress.replace("{currency}", cryptoSymbol),
                  },
                ]}
                fieldClassName={`${styles.field} ${styles.cryptoAddressField}`}
              />
              <p className={styles.cryptoAddressHint}>{copy.cryptoWithdrawal.addressHint}</p>
              <InputField
                id="withdrawal-crypto-gross-amount"
                label={copy.grossAmount}
                required
                type="number"
                min="0"
                max={cryptoAvailableBalance}
                step="0.00000001"
                inputMode="decimal"
                placeholder="0,00"
                value={cryptoGrossAmount}
                onChange={(event) => setCryptoGrossAmount(event.target.value)}
                helperText={
                  <>
                    {copy.availableBalance}{" "}
                    <strong>
                      {formatCryptoAmount(cryptoAvailableBalance)} {cryptoSymbol}
                    </strong>
                  </>
                }
                action={
                  <Button
                    type="button"
                    appearance="max"
                    size="xs"
                    onClick={() => setCryptoGrossAmount(String(cryptoAvailableBalance))}
                  >
                    {copy.max}
                  </Button>
                }
                fieldClassName={`${styles.field} ${styles.cryptoGrossField}`}
                className={styles.control}
              />
              <InputField
                id="withdrawal-crypto-net-amount"
                label={copy.netAmount}
                value={
                  cryptoGrossAmount ? `${formatCryptoAmount(numericCryptoNet)} ${cryptoSymbol}` : ""
                }
                readOnly
                helperText={
                  <>
                    {copy.cryptoWithdrawal.networkFee}{" "}
                    <strong>
                      {formatCryptoAmount(networkFee)} {cryptoSymbol}
                    </strong>
                  </>
                }
                fieldClassName={`${styles.field} ${styles.cryptoNetField}`}
                className={styles.control}
              />
              <SelectField
                id="withdrawal-crypto-network"
                label={copy.cryptoWithdrawal.network}
                required
                value={cryptoNetwork}
                onChange={() => {}}
                options={[{ value: cryptoNetwork, label: cryptoNetwork }]}
                fieldClassName={`${styles.field} ${styles.cryptoNetworkField}`}
              />
              <dl className={styles.cryptoDetails}>
                <div className={styles.detailRow}>
                  <dt>{copy.cryptoWithdrawal.amountToArrive}</dt>
                  <dd>
                    {cryptoGrossAmount
                      ? `${formatCryptoAmount(numericCryptoNet)} ${cryptoSymbol}`
                      : "—"}
                  </dd>
                </div>
                <div className={styles.detailRow}>
                  <dt>{copy.totalDeducted}</dt>
                  <dd>
                    {cryptoGrossAmount
                      ? `${formatCryptoAmount(numericCryptoGross)} ${cryptoSymbol}`
                      : "—"}
                  </dd>
                </div>
              </dl>
              <TextareaField
                id="withdrawal-crypto-notes"
                label={copy.notes}
                maxLength={220}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                helperText={copy.notesHelper}
                fieldClassName={`${styles.field} ${styles.cryptoNotesField}`}
                className={styles.notesControl}
              />
              <div className={styles.submitRow}>
                <Button
                  type="submit"
                  appearance="primary"
                  size="md"
                  disabled={!cryptoAddress || numericCryptoGross <= 0}
                >
                  {copy.submit}
                </Button>
              </div>
            </FieldGrid>
          </form>
        ) : (
          <form
            className={styles.withdrawalForm}
            onSubmit={(event) => {
              event.preventDefault();
              if (!beneficiary || numericGross <= 0) return;
              setReviewOpen(true);
            }}
          >
            <FieldGrid columns={2} className={styles.fields}>
              <SelectField
                id="withdrawal-currency"
                label={copy.currency}
                required
                value="EUR"
                onChange={() => {}}
                options={[{ value: "EUR", label: copy.euro }]}
                fieldClassName={`${styles.field} ${styles.currencyField}`}
              />
              <SelectField
                id="withdrawal-beneficiary"
                label={copy.beneficiary}
                required
                value={beneficiary}
                onChange={(event) => setBeneficiary(event.target.value)}
                placeholder={copy.selectBeneficiary}
                options={[{ value: "mfs-ag", label: copy.beneficiaryOption }]}
                fieldClassName={`${styles.field} ${styles.beneficiaryField}`}
              />
              <p className={styles.disclaimer}>{copy.disclaimer}</p>
              <InputField
                id="withdrawal-gross-amount"
                label={copy.grossAmount}
                required
                type="number"
                min="0"
                max={availableBalance}
                step="0.01"
                inputMode="decimal"
                placeholder="0,00"
                value={grossAmount}
                onChange={(event) => setGrossAmount(event.target.value)}
                helperText={`${copy.availableBalance} ${formatAmount(availableBalance)} EUR`}
                action={
                  <Button
                    type="button"
                    appearance="max"
                    size="xs"
                    onClick={() => setGrossAmount(String(availableBalance))}
                  >
                    {copy.max}
                  </Button>
                }
                fieldClassName={`${styles.field} ${styles.grossField}`}
                className={styles.control}
              />
              <InputField
                id="withdrawal-net-amount"
                label={copy.netAmount}
                value={grossAmount ? formatAmount(numericNet) : ""}
                readOnly
                helperText={`${copy.platformFee} ${formatAmount(platformFee)} EUR`}
                fieldClassName={`${styles.field} ${styles.netField}`}
                className={styles.control}
              />
              <SelectField
                id="withdrawal-method"
                label={copy.transferMethod}
                required
                value="sepa-sct"
                onChange={() => {}}
                options={[{ value: "sepa-sct", label: copy.method }]}
                fieldClassName={`${styles.field} ${styles.methodField}`}
              />
              <InputField
                id="withdrawal-reference"
                label={copy.reference}
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                fieldClassName={`${styles.field} ${styles.referenceField}`}
                className={styles.control}
              />
              <dl className={styles.details}>
                {detailRows.map((row) => (
                  <div className={styles.detailRow} key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
              <TextareaField
                id="withdrawal-notes"
                label={copy.notes}
                maxLength={220}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                helperText={copy.notesHelper}
                fieldClassName={`${styles.field} ${styles.notesField}`}
                className={styles.notesControl}
              />
              <div className={styles.submitRow}>
                <Button
                  type="submit"
                  appearance="primary"
                  size="md"
                  disabled={!beneficiary || numericGross <= 0}
                >
                  {copy.submit}
                </Button>
              </div>
            </FieldGrid>
          </form>
        )}
      </section>
      <WithdrawalReviewModal
        open={reviewOpen}
        rows={withdrawalType === "crypto" ? cryptoReviewRows : reviewRows}
        labels={copy.review}
        onClose={closeReview}
        onConfirm={confirmWithdrawal}
      />
      <WithdrawalCodeVerificationModal
        open={verificationOpen}
        labels={copy.verification}
        onClose={() => setVerificationOpen(false)}
      />
    </AccountPage>
  );
}
