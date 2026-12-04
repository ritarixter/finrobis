import { useMemo, useState } from "react";
import { useNavigate } from "react-router";
import { AccountPage } from "~/components/account";
import { ActionButton, Button, IconButton, InputField, SelectField, Tabs, TradeButton } from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import bitcoinCashIcon from "~/assets/images/trades/bitcoin-cash.svg";
import bitcoinIcon from "~/assets/images/trades/bitcoin.svg";
import ethereumIcon from "~/assets/images/trades/ethereum.svg";
import litecoinIcon from "~/assets/images/trades/litecoin.svg";
import tetherIcon from "~/assets/images/trades/tether.svg";
import styles from "./TradesPage.module.scss";

type Currency = {
  code: string;
  icon?: string;
  symbol?: string;
  balance: string;
};

const cryptoCurrencies: Currency[] = [
  { code: "BTC", icon: bitcoinIcon, balance: "4,09250000" },
  { code: "ETH", icon: ethereumIcon, balance: "43,50832000" },
  { code: "USDT", icon: tetherIcon, balance: "140 400,00" },
  { code: "BCH", icon: bitcoinCashIcon, balance: "0,00000000" },
  { code: "LTC", icon: litecoinIcon, balance: "120,45000000" },
];

const fiatCurrencies: Currency[] = [
  { code: "EUR", symbol: "€", balance: "196 750,00" },
  { code: "CHF", symbol: "Fr", balance: "46 820,40" },
  { code: "USD", symbol: "$", balance: "99 810,75" },
  { code: "GBP", symbol: "£", balance: "0,00" },
  { code: "CAD", symbol: "C$", balance: "0,00" },
  { code: "AUD", symbol: "A$", balance: "18 400,00" },
];

const formatEuro = (value: number) =>
  new Intl.NumberFormat("de-DE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value);

const formatBitcoin = (value: number) =>
  new Intl.NumberFormat("de-DE", { minimumFractionDigits: 8, maximumFractionDigits: 8 }).format(value);

export function TradesPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.trades;
  const navigate = useNavigate();
  const [balanceType, setBalanceType] = useState("crypto");
  const [sellCurrency, setSellCurrency] = useState("EUR");
  const [receiveCurrency, setReceiveCurrency] = useState("BTC");
  const [sellAmount, setSellAmount] = useState("");
  const [quoteVisible, setQuoteVisible] = useState(true);

  const balances = balanceType === "crypto" ? cryptoCurrencies : fiatCurrencies;
  const currencyOptions = [
    { value: "EUR", label: copy.currencies.euro },
    { value: "BTC", label: copy.currencies.bitcoin },
    { value: "ETH", label: copy.currencies.ethereum },
    { value: "USDT", label: copy.currencies.tether },
    { value: "BCH", label: copy.currencies.bitcoinCash },
    { value: "LTC", label: copy.currencies.litecoin },
  ];
  const currencyName = (code: string) => currencyOptions.find((currency) => currency.value === code)?.label ?? code;
  const balanceCurrencyName = (code: string) => {
    const names: Record<string, keyof typeof copy.currencies> = {
      EUR: "euro",
      CHF: "swissFranc",
      USD: "usDollar",
      GBP: "britishPoundSterling",
      CAD: "canadianDollar",
      AUD: "australianDollar",
    };
    const nameKey = names[code];
    return nameKey ? copy.currencies[nameKey] : currencyName(code);
  };
  const numericSellAmount = Number(sellAmount) || 0;
  const hasSellAmount = sellAmount.trim().length > 0 && numericSellAmount > 0;
  const receiveAmount = useMemo(
    () => formatBitcoin(Math.floor(numericSellAmount * 0.000012283077 * 1e8) / 1e8),
    [numericSellAmount]
  );

  const toggleCurrencies = () => {
    setSellCurrency(receiveCurrency);
    setReceiveCurrency(sellCurrency);
  };

  const actions = (
    <>
      <TradeButton variant="compact">
        {copy.actions.trade}
      </TradeButton>
      <ActionButton
        appearance="outline"
        icon="download"
        onClick={() => void navigate(buildHref("/account/payments/deposit"))}
      >
        {copy.actions.deposit}
      </ActionButton>
      <ActionButton appearance="outline" icon="upload">
        {copy.actions.withdraw}
      </ActionButton>
    </>
  );

  return (
    <AccountPage title={copy.title} showBack backTo="/account/wallets" actions={actions}>
      <div className={styles.tradesGrid}>
        <section className={styles.tradeCard} aria-labelledby="trade-heading">
          <div className={styles.cardHeader}>
            <h1 id="trade-heading">{copy.trade.title}</h1>
          </div>

          <div className={styles.exchangeForm}>
            <div className={styles.marketInfo}>
              <p>
                {copy.trade.indicativeRate} <strong>{copy.trade.indicativeRateValue}</strong>
              </p>
              <p>
                {copy.trade.availableBalance} <strong>{copy.trade.availableBalanceValue} {copy.currencies.euro}</strong>
              </p>
            </div>

            <div className={styles.amountField}>
              <div className={styles.amountFieldHeader}>
                <label htmlFor="trade-sell-amount">{copy.trade.sellAmount}</label>
                <Button
                  appearance="ghost"
                  size="xs"
                  className={styles.maxButton}
                  onClick={() => setSellAmount("184250")}
                >
                  {copy.trade.max}
                </Button>
              </div>
              <div className={styles.amountValueRow}>
                <InputField
                  id="trade-sell-amount"
                  type="number"
                  min="0"
                  step="any"
                  value={sellAmount}
                  onChange={(event) => setSellAmount(event.target.value)}
                  className={styles.amountInput}
                  fieldClassName={styles.amountInputField}
                />
                <SelectField
                  aria-label={copy.trade.sellCurrencyLabel}
                  value={sellCurrency}
                  onChange={(event) => setSellCurrency(event.target.value)}
                  options={currencyOptions}
                  fieldClassName={styles.currencyField}
                  className={styles.currencySelect}
                />
              </div>
            </div>

            <div className={styles.swapRow}>
              <IconButton
                icon="swap"
                label={copy.trade.swapCurrencies}
                size="sm"
                iconSize={18}
                className={styles.swapButton}
                onClick={toggleCurrencies}
              />
            </div>

            <div className={styles.amountField}>
              <div className={styles.amountFieldHeader}>
                <label htmlFor="trade-receive-amount">{copy.trade.receiveAmount}</label>
                <Button
                  appearance="ghost"
                  size="xs"
                  className={styles.maxButton}
                  onClick={() => setSellAmount("184250")}
                >
                  {copy.trade.max}
                </Button>
              </div>
              <div className={styles.amountValueRow}>
                <InputField
                  id="trade-receive-amount"
                  type="text"
                  value={receiveAmount}
                  readOnly
                  className={styles.amountInput}
                  fieldClassName={styles.amountInputField}
                />
                <SelectField
                  aria-label={copy.trade.receiveCurrencyLabel}
                  value={receiveCurrency}
                  onChange={(event) => setReceiveCurrency(event.target.value)}
                  options={currencyOptions.filter((option) => option.value !== sellCurrency)}
                  fieldClassName={styles.currencyField}
                  className={styles.currencySelect}
                />
              </div>
            </div>

            <div className={styles.tradeButtonRow}>
              <TradeButton
                disabled={!hasSellAmount}
                onClick={() => setQuoteVisible(true)}
              >
                {copy.actions.trade}
              </TradeButton>
            </div>
          </div>

          {quoteVisible ? (
            <section className={styles.quoteCard} aria-labelledby="quote-heading">
              <div className={styles.quoteHeader}>
                <h2 id="quote-heading">{copy.quote.title}</h2>
                <span>{copy.quote.expiresIn}</span>
              </div>
              <dl className={styles.quoteDetails}>
                <div>
                  <dt>{copy.quote.reference}</dt>
                  <dd>Q-0005</dd>
                </div>
                <div>
                  <dt>{copy.quote.sellAmount}</dt>
                  <dd>{formatEuro(numericSellAmount)} {currencyName(sellCurrency)}</dd>
                </div>
                <div>
                  <dt>{copy.quote.receiveAmount}</dt>
                  <dd>{receiveAmount} {currencyName(receiveCurrency)}</dd>
                </div>
                <div>
                  <dt>{copy.quote.rateIncludingSpread}</dt>
                  <dd>{copy.trade.indicativeRateValue}</dd>
                </div>
                <div>
                  <dt>{copy.quote.conversionFee}</dt>
                  <dd>0,10 {copy.currencies.euro}</dd>
                </div>
                <div>
                  <dt>{copy.quote.totalCost}</dt>
                  <dd>{formatEuro(numericSellAmount + 0.1)} {copy.currencies.euro}</dd>
                </div>
              </dl>
              <div className={styles.quoteActions}>
                <ActionButton
                  appearance="outline"
                  className={styles.quoteAction}
                  onClick={() => setQuoteVisible(false)}
                >
                  {copy.quote.cancel}
                </ActionButton>
                <ActionButton appearance="primary" className={styles.quoteAction}>
                  {copy.quote.confirm}
                </ActionButton>
              </div>
            </section>
          ) : null}
        </section>

        <section className={styles.balanceCard} aria-labelledby="balance-heading">
          <div className={styles.cardHeader}>
            <h2 id="balance-heading">{copy.walletBalances.title}</h2>
            <Tabs
              ariaLabel="Wallet balance type"
              value={balanceType}
              onChange={setBalanceType}
              items={[
                { value: "crypto", label: copy.walletBalances.crypto },
                { value: "fiat", label: copy.walletBalances.fiat },
              ]}
              className={styles.balanceTabs}
            />
          </div>

          <div className={styles.balanceTableScroller}>
            <table className={styles.balanceTable}>
              <thead>
                <tr>
                  <th scope="col">{copy.walletBalances.currency}</th>
                  <th scope="col">{copy.walletBalances.balance}</th>
                </tr>
              </thead>
              <tbody>
                {balances.map((currency) => (
                  <tr key={currency.code}>
                    <td>
                      <span className={styles.currencyName}>
                        {currency.icon ? (
                          <span className={styles.currencyIconShell}>
                            <img src={currency.icon} alt="" aria-hidden="true" />
                          </span>
                        ) : (
                          <span className={styles.fiatCurrencyIcon} aria-hidden="true">
                            {currency.symbol ?? "€"}
                          </span>
                        )}
                        {balanceCurrencyName(currency.code)}
                      </span>
                    </td>
                    <td>{currency.balance}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </AccountPage>
  );
}
