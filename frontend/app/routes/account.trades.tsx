import { useMemo, useState } from "react";
import { useNavigate } from "react-router";

import { AccountPage } from "~/components/account";
import {
  ActionButton,
  Badge,
  Button,
  Icon,
  IconButton,
  InputField,
  LinkButton,
  SelectField,
  SortButton,
  Tabs,
  type BadgeTone,
} from "~/components/ui";
import { content_en } from "~/constants/content_en";

import styles from "./account.trades.module.scss";

const trades = content_en.pages.trades;
const walletTabId = "trade-wallet-balances-tabs";
const statusTones: Record<string, BadgeTone> = {
  Completed: "completed",
  Processing: "processing",
  Rejected: "rejected",
  Reversed: "reversed",
};

type TradeRow = (typeof trades.history.rows)[number];
type SortKey = "timestamp" | "accountId" | "amountSold" | "amountReceived" | "exchangeRate" | "fee";
type TradeWalletAsset = {
  code: string;
  name: string;
  balance: string;
  icon?: string;
  symbol?: string;
};

function getSortValue(row: TradeRow, key: SortKey) {
  switch (key) {
    case "timestamp":
      return `${row.date.split(".").reverse().join("-")} ${row.time}`;
    case "accountId":
      return row.accountId;
    case "amountSold":
      return `${row.sell.amount} ${row.sell.unit}`;
    case "amountReceived":
      return `${row.buy.amount} ${row.buy.unit}`;
    case "exchangeRate":
      return row.exchangeRate;
    case "fee":
      return `${row.fee} ${row.feeCurrency}`;
  }
}

function getWalletBalance(code: string) {
  return (
    trades.walletBalances.crypto.find((asset) => asset.code === code)?.balance ??
    trades.walletBalances.fiat.find((asset) => asset.code === code)?.balance
  );
}

export default function TradesPage() {
  const [activeWalletTab, setActiveWalletTab] = useState("crypto");
  const [sellCurrency, setSellCurrency] = useState("EUR");
  const [receiveCurrency, setReceiveCurrency] = useState("BTC");
  const [sellAmount, setSellAmount] = useState("");
  const [receiveAmount, setReceiveAmount] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("timestamp");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [recordsPerPage, setRecordsPerPage] = useState("20");
  const [currentPage, setCurrentPage] = useState(1);
  const navigate = useNavigate();

  const sortedRows = useMemo(
    () =>
      [...trades.history.rows].sort((first, second) => {
        const order = getSortValue(first, sortKey).localeCompare(
          getSortValue(second, sortKey),
          "en",
          {
            numeric: true,
          }
        );
        return sortDirection === "asc" ? order : -order;
      }),
    [sortDirection, sortKey]
  );
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / Number(recordsPerPage)));
  const paginatedRows = sortedRows.slice(
    (currentPage - 1) * Number(recordsPerPage),
    currentPage * Number(recordsPerPage)
  );
  const walletAssets: TradeWalletAsset[] =
    activeWalletTab === "crypto" ? trades.walletBalances.crypto : trades.walletBalances.fiat;
  const sellCurrencyLabel = trades.form.currencies.find(
    (currency) => currency.value === sellCurrency
  )?.label;
  const availableBalance = trades.form.availableBalanceTemplate
    .replace("{amount}", getWalletBalance(sellCurrency) ?? "—")
    .replace("{currency}", sellCurrencyLabel ?? "");

  const changeSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
    setCurrentPage(1);
  };

  const goToTradeForm = () => {
    document.getElementById("trade-form")?.scrollIntoView({ behavior: "smooth", block: "center" });
  };

  const swapCurrencies = () => {
    setSellCurrency(receiveCurrency);
    setReceiveCurrency(sellCurrency);
    setSellAmount(receiveAmount);
    setReceiveAmount(sellAmount);
  };

  const goTo = (path: string) => {
    void navigate(path);
  };

  return (
    <AccountPage
      title={trades.title}
      showBack
      backLabel={trades.backButton}
      actions={
        <>
          <ActionButton appearance="primary" trailingArrow onClick={goToTradeForm}>
            {trades.actions.trade}
          </ActionButton>
          <ActionButton icon="download" onClick={() => goTo("/account/payments/deposit")}>
            {trades.actions.deposit}
          </ActionButton>
          <ActionButton icon="upload" onClick={() => goTo("/account/payments/withdrawal")}>
            {trades.actions.withdraw}
          </ActionButton>
        </>
      }
    >
      <div className={styles.pageContent}>
        <div className={styles.primaryGrid}>
          <section className={`${styles.card} ${styles.tradeCard}`} id="trade-form">
            <h2 className={styles.sectionTitle}>{trades.form.title}</h2>
            <p className={styles.rate}>
              <span>{trades.form.indicativeRateLabel}</span>
              <strong>{trades.form.indicativeRate}</strong>
            </p>
            <p className={styles.availableBalance}>
              <span>{trades.form.availableBalanceLabel}</span>
              <strong>{availableBalance}</strong>
            </p>

            <div className={styles.exchangeForm}>
              <div className={styles.amountRow}>
                <InputField
                  id="sell-amount"
                  label={trades.form.sellAmountLabel}
                  action={
                    <Button
                      appearance="ghost"
                      size="xs"
                      className={styles.maxButton}
                      onClick={() => setSellAmount(getWalletBalance(sellCurrency) ?? "")}
                    >
                      {trades.form.maxButton}
                    </Button>
                  }
                  inputMode="decimal"
                  value={sellAmount}
                  placeholder={trades.form.sellInitialValue}
                  onChange={(event) => setSellAmount(event.currentTarget.value)}
                  fieldClassName={styles.amountInput}
                  className={styles.amountValue}
                />
                <SelectField
                  aria-label={trades.form.sellAmountLabel}
                  options={trades.form.currencies}
                  value={sellCurrency}
                  onChange={(event) => setSellCurrency(event.currentTarget.value)}
                  fieldClassName={styles.currencySelector}
                />
              </div>

              <div className={styles.swapButton}>
                <IconButton
                  icon="swap"
                  label={trades.form.swapLabel}
                  size="sm"
                  onClick={swapCurrencies}
                />
              </div>

              <div className={styles.amountRow}>
                <InputField
                  id="receive-amount"
                  label={trades.form.receiveAmountLabel}
                  action={
                    <Button
                      appearance="ghost"
                      size="xs"
                      className={styles.maxButton}
                      onClick={() => setReceiveAmount(getWalletBalance(receiveCurrency) ?? "")}
                    >
                      {trades.form.maxButton}
                    </Button>
                  }
                  inputMode="decimal"
                  value={receiveAmount}
                  placeholder={trades.form.receiveInitialValue}
                  onChange={(event) => setReceiveAmount(event.currentTarget.value)}
                  fieldClassName={styles.amountInput}
                  className={styles.amountValue}
                />
                <SelectField
                  aria-label={trades.form.receiveAmountLabel}
                  options={trades.form.currencies}
                  value={receiveCurrency}
                  onChange={(event) => setReceiveCurrency(event.currentTarget.value)}
                  fieldClassName={styles.currencySelector}
                />
              </div>

              <Button
                appearance="primary"
                className={styles.submitButton}
                trailingIcon={<Icon name="arrow-right" size={14} />}
              >
                {trades.form.tradeButton}
              </Button>
            </div>
          </section>

          <section className={`${styles.card} ${styles.walletCard}`}>
            <header className={styles.walletHeader}>
              <h2 className={styles.sectionTitle}>{trades.walletBalances.title}</h2>
              <Tabs
                id={walletTabId}
                ariaLabel={trades.walletBalances.tabsAriaLabel}
                items={[
                  { value: "crypto", label: trades.walletBalances.cryptoTab },
                  { value: "fiat", label: trades.walletBalances.fiatTab },
                ]}
                value={activeWalletTab}
                onChange={setActiveWalletTab}
              />
            </header>
            <div
              className={styles.walletTableScroller}
              id={`${walletTabId}-panel-${activeWalletTab}`}
              role="tabpanel"
              aria-labelledby={`${walletTabId}-tab-${activeWalletTab === "crypto" ? 0 : 1}`}
              tabIndex={0}
            >
              <table className={styles.walletTable}>
                <thead>
                  <tr>
                    <th scope="col">{trades.walletBalances.currencyHeader}</th>
                    <th scope="col">{trades.walletBalances.balanceHeader}</th>
                  </tr>
                </thead>
                <tbody>
                  {walletAssets.map((asset) => (
                    <tr key={asset.code}>
                      <th scope="row">
                        <span
                          className={`${styles.assetIcon} ${asset.icon ? "" : styles.fiatIcon}`}
                        >
                          {asset.icon ? (
                            <img src={asset.icon} alt="" />
                          ) : (
                            <span aria-hidden="true">{asset.symbol}</span>
                          )}
                        </span>
                        <span>{asset.name}</span>
                      </th>
                      <td>{asset.balance}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>

        <section
          className={`${styles.card} ${styles.historyCard}`}
          aria-labelledby="trade-history-title"
        >
          <header className={styles.historyHeader}>
            <h2 className={styles.sectionTitle} id="trade-history-title">
              {trades.history.title}
            </h2>
            <LinkButton href="/account/history/trades">{trades.history.viewHistory}</LinkButton>
          </header>
          <div className={styles.historyTableScroller}>
            <table className={styles.historyTable}>
              <thead>
                <tr>
                  {trades.history.columns.map((column) => {
                    if (!("sortable" in column) || !column.sortable) {
                      return (
                        <th key={column.key} scope="col">
                          {column.label}
                        </th>
                      );
                    }
                    return (
                      <th key={column.key} scope="col">
                        <SortButton
                          label={column.label}
                          direction={sortKey === column.key ? sortDirection : null}
                          onClick={() => changeSort(column.key)}
                        />
                      </th>
                    );
                  })}
                </tr>
              </thead>
              <tbody>
                {paginatedRows.map((row) => (
                  <tr key={row.tradeReference}>
                    <td>
                      <span>{row.date}</span>
                      <small>
                        {row.time} {trades.history.timezoneSuffix}
                      </small>
                    </td>
                    <td>{row.accountId}</td>
                    <td>
                      <span>{row.sell.code}</span>
                      <small>{row.sell.name}</small>
                    </td>
                    <td>
                      <span>{row.buy.code}</span>
                      <small>{row.buy.name}</small>
                    </td>
                    <td>
                      <span>{row.sell.amount}</span>
                      {row.sell.unit ? <small>{row.sell.unit}</small> : null}
                    </td>
                    <td>
                      <span>{row.buy.amount}</span>
                      {row.buy.unit ? <small>{row.buy.unit}</small> : null}
                    </td>
                    <td>
                      <span>{row.exchangeRate}</span>
                      <small>{row.exchangePair}</small>
                    </td>
                    <td>
                      <span>{row.fee}</span>
                      {row.feeCurrency ? <small>{row.feeCurrency}</small> : null}
                    </td>
                    <td>
                      <LinkButton href="/account/history/trades">{row.tradeReference}</LinkButton>
                    </td>
                    <td>
                      <Badge tone={statusTones[row.status] ?? "neutral"}>{row.status}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <footer className={styles.historyFooter}>
            <span className={styles.resultCount}>
              {trades.history.resultCount.replace("{count}", String(sortedRows.length))}
            </span>
            <div className={styles.pageSize}>
              <label htmlFor="records-per-page">{trades.history.recordsPerPage}</label>
              <SelectField
                id="records-per-page"
                aria-label={trades.history.recordsPerPage}
                options={trades.history.recordsPerPageOptions}
                value={recordsPerPage}
                onChange={(event) => {
                  setRecordsPerPage(event.currentTarget.value);
                  setCurrentPage(1);
                }}
                fieldClassName={styles.pageSizeSelect}
              />
            </div>
            <nav className={styles.pagination} aria-label={trades.history.title}>
              <Button
                appearance="secondary"
                size="xs"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              >
                {trades.history.previousPage}
              </Button>
              <span>
                {trades.history.pageCount
                  .replace("{current}", String(currentPage))
                  .replace("{total}", String(totalPages))}
              </span>
              <Button
                appearance="secondary"
                size="xs"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              >
                {trades.history.nextPage}
              </Button>
            </nav>
          </footer>
        </section>
      </div>
    </AccountPage>
  );
}
