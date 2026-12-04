import { useState } from "react";
import { useNavigate } from "react-router";
import { AccountPage } from "~/components/account";
import { ActionButton, Button, Tabs } from "~/components/ui";
import { FieldGrid, InputField, SelectField, TextareaField } from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import styles from "./PaymentsDepositPage.module.scss";

export function PaymentsDepositPage() {
  const { content } = useLang();
  const copy = content.pages.deposit;
  const navigate = useNavigate();
  const [currencyType, setCurrencyType] = useState<"fiat" | "crypto">("fiat");
  const [showCryptoDeposit, setShowCryptoDeposit] = useState(false);
  const [currency, setCurrency] = useState("EUR");
  const [amount, setAmount] = useState("");
  const [notes, setNotes] = useState("");

  const actions = (
    <>
      <ActionButton
        appearance="outline"
        icon="trade-exchange"
        iconSize={18}
        onClick={() => void navigate("/account/trades")}
      >
        {content.pages.trades.actions.trade}
      </ActionButton>
      <ActionButton appearance="primary" icon="download">
        {content.pages.trades.actions.deposit}
      </ActionButton>
      <ActionButton
        appearance="outline"
        icon="upload"
        onClick={() => void navigate("/account/payments/withdrawal")}
      >
        {content.pages.trades.actions.withdraw}
      </ActionButton>
    </>
  );

  const instructions = copy.instructions;
  const instructionRows = [
    { label: copy.currency, value: currency },
    { label: instructions.transferMethod, value: instructions.method },
    { label: instructions.beneficiary, value: instructions.beneficiaryValue },
    { label: instructions.provider, value: instructions.providerValue },
    { label: instructions.iban, value: instructions.ibanValue },
    { label: instructions.processingTime, value: instructions.processingTimeValue },
  ];
  const currencies =
    currencyType === "fiat"
      ? [
          { value: "EUR", label: copy.currencies.euro },
          { value: "USD", label: copy.currencies.usDollar },
        ]
      : [
          { value: "BTC", label: copy.cryptoCurrencies.bitcoin },
          { value: "ETH", label: copy.cryptoCurrencies.ethereum },
          { value: "USDT", label: copy.cryptoCurrencies.tether },
          { value: "BCH", label: copy.cryptoCurrencies.bitcoinCash },
          { value: "LTC", label: copy.cryptoCurrencies.litecoin },
        ];

  const handleCurrencyTypeChange = (nextType: string) => {
    if (nextType !== "fiat" && nextType !== "crypto") return;
    setCurrencyType(nextType);
    if (nextType === "fiat") {
      setCurrency("EUR");
      setShowCryptoDeposit(false);
    } else {
      setCurrency("ETH");
      setShowCryptoDeposit(true);
    }
  };

  const cryptoDeposit = copy.cryptoDeposit;
  const network =
    currency === "BTC"
      ? cryptoDeposit.bitcoinNetwork
      : currency === "BCH"
        ? cryptoDeposit.bitcoinCashNetwork
        : currency === "LTC"
          ? cryptoDeposit.litecoinNetwork
          : cryptoDeposit.ethereumMainnet;
  const sendOnly = cryptoDeposit.sendOnly
    .replace("{currency}", currency)
    .replace("{network}", network);

  return (
    <AccountPage title={copy.title} showBack backTo="/account/payments" actions={actions}>
      <section className={styles.depositCard} aria-labelledby="deposit-heading">
        <div className={styles.cardHeader}>
          <h1 id="deposit-heading" className={styles.cardTitle}>
            {copy.title}
          </h1>
          <Tabs
            items={[
              { value: "crypto", label: copy.currencyTypes.crypto },
              { value: "fiat", label: copy.currencyTypes.fiat },
            ]}
            value={currencyType}
            onChange={handleCurrencyTypeChange}
            variant="balance"
            ariaLabel={copy.currency}
          />
        </div>

        {showCryptoDeposit ? (
          <>
            <form className={styles.depositForm} onSubmit={(event) => event.preventDefault()}>
              <FieldGrid columns={2} className={styles.cryptoFields}>
                <SelectField
                  id="deposit-crypto-currency"
                  label={copy.currency}
                  required
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  options={currencies.filter(
                    (option) => option.value !== "EUR" && option.value !== "USD"
                  )}
                  fieldClassName={`${styles.field} ${styles.cryptoCurrencyField}`}
                />
                <SelectField
                  id="deposit-crypto-network"
                  label={cryptoDeposit.network}
                  required
                  value={network}
                  onChange={() => {}}
                  options={[{ value: network, label: network }]}
                  fieldClassName={`${styles.field} ${styles.cryptoNetworkField}`}
                />
              </FieldGrid>
            </form>

            <section className={styles.cryptoAddress} aria-labelledby="crypto-address-heading">
              <h2 id="crypto-address-heading">{cryptoDeposit.currentAddress}</h2>
              <InputField
                id="deposit-crypto-address"
                aria-label={cryptoDeposit.currentAddress}
                value={cryptoDeposit.addressPlaceholder}
                readOnly
                className={styles.cryptoAddressField}
                fieldClassName={styles.cryptoAddressInput}
              />
              <p>{sendOnly}</p>
              <p>{cryptoDeposit.pending}</p>
            </section>
          </>
        ) : (
          <>
            <form className={styles.depositForm} onSubmit={(event) => event.preventDefault()}>
              <FieldGrid columns={2} className={styles.fields}>
                <SelectField
                  id="deposit-currency"
                  label={copy.currency}
                  required
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value)}
                  options={currencies.filter(
                    (option) => option.value === "EUR" || option.value === "USD"
                  )}
                  fieldClassName={`${styles.field} ${styles.currencyField}`}
                />
                <InputField
                  id="deposit-amount"
                  label={copy.amount}
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  trailingContent={currency}
                  className={styles.control}
                  fieldClassName={`${styles.field} ${styles.amountField}`}
                />
                <InputField
                  id="deposit-summary"
                  label={copy.summary}
                  value={amount ? `${amount} ${currency}` : ""}
                  readOnly
                  className={styles.control}
                  fieldClassName={`${styles.field} ${styles.summaryField}`}
                />
                <SelectField
                  id="deposit-method"
                  label={instructions.transferMethod}
                  value="sepa-sct"
                  onChange={() => {}}
                  options={[{ value: "sepa-sct", label: instructions.method }]}
                  fieldClassName={`${styles.field} ${styles.methodField}`}
                />
                <div className={styles.feeDetails}>
                  <div className={styles.detailRow}>
                    <span>{copy.minimum}</span>
                    <strong>{copy.providedForRoute}</strong>
                  </div>
                  <div className={styles.detailRow}>
                    <span>{copy.fee}</span>
                    <strong>0,00 {currency}</strong>
                  </div>
                </div>
                <TextareaField
                  id="deposit-notes"
                  label={copy.notes}
                  maxLength={220}
                  value={notes}
                  onChange={(event) => setNotes(event.target.value)}
                  helperText={copy.notesHelper}
                  className={styles.notesControl}
                  fieldClassName={`${styles.field} ${styles.notesField}`}
                />
                <div className={styles.submitRow}>
                  <Button type="submit" appearance="primary" size="md">
                    {copy.submit}
                  </Button>
                </div>
              </FieldGrid>
            </form>

            <section className={styles.instructions} aria-labelledby="instructions-heading">
              <h2 id="instructions-heading">{instructions.title}</h2>
              <p className={styles.instructionsIntro}>{instructions.description}</p>
              <dl className={styles.instructionList}>
                {instructionRows.map((row) => (
                  <div className={styles.instructionRow} key={row.label}>
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                  </div>
                ))}
              </dl>
            </section>
          </>
        )}
      </section>
    </AccountPage>
  );
}
