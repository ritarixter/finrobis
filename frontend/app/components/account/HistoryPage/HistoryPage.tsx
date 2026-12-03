import { useMemo, useState } from "react";
import { useNavigate } from "react-router";

import { AccountPage } from "~/components/account";
import {
  ActionButton,
  Badge,
  Button,
  DateField,
  Icon,
  IconButton,
  InputField,
  SelectField,
  SortButton,
  Tabs,
  type BadgeTone,
} from "~/components/ui";
import { content_en } from "~/constants/content_en";

import styles from "./HistoryPage.module.scss";

const statusTones: Record<string, BadgeTone> = {
  Pending: "pending",
  Completed: "completed",
  Failed: "failed",
};

export type AccountHistoryType = "deposit" | "withdrawal";

type HistoryConfig =
  | typeof content_en.pages.depositHistory
  | typeof content_en.pages.withdrawalHistory;
type PaymentType = "crypto" | "fiat";
type DateMode = "period" | "month";
type HistoryRow =
  | (typeof content_en.pages.depositHistory.cryptoRows)[number]
  | (typeof content_en.pages.depositHistory.fiatRows)[number]
  | (typeof content_en.pages.withdrawalHistory.cryptoRows)[number]
  | (typeof content_en.pages.withdrawalHistory.fiatRows)[number];
type SortKey = "timestamp" | "accountId" | "gross" | "fee" | "net" | "txId" | "status";
type HistoryFilters = {
  dateMode: DateMode;
  month: string;
  fromDate: string;
  toDate: string;
  txId: string;
  currency: string;
  status: string;
};
type FilterValueKey = Exclude<keyof HistoryFilters, "dateMode">;
type TableColumnKey = (typeof content_en.pages.depositHistory.tableColumns)[number]["key"];

function createEmptyFilters(): HistoryFilters {
  return {
    dateMode: "period",
    month: "",
    fromDate: "",
    toDate: "",
    txId: "",
    currency: "",
    status: "",
  };
}

function getSortValue(row: HistoryRow, key: SortKey) {
  switch (key) {
    case "timestamp":
      return `${row.dateIso} ${row.time}`;
    case "accountId":
      return row.accountId;
    case "gross":
      return row.gross.amount;
    case "fee":
      return row.fee.amount;
    case "net":
      return row.net.amount;
    case "txId":
      return row.txId;
    case "status":
      return row.status;
  }
}

function getCsvValue(row: HistoryRow, key: TableColumnKey, history: HistoryConfig) {
  switch (key) {
    case "timestamp":
      return `${row.date} ${row.time} ${history.timezoneSuffix}`;
    case "accountId":
      return row.accountId;
    case "currency":
      return `${row.currency.code} ${row.currency.name}`;
    case "gross":
      return `${row.gross.amount}${row.gross.unit ? ` ${row.gross.unit}` : ""}`;
    case "fee":
      return `${row.fee.amount}${row.fee.unit ? ` ${row.fee.unit}` : ""}`;
    case "net":
      return `${row.net.amount}${row.net.unit ? ` ${row.net.unit}` : ""}`;
    case "destination":
      return row.destination;
    case "txHash":
      return row.txHash;
    case "notes":
      return row.notes;
    case "txId":
      return row.txId;
    case "status":
      return row.status;
  }
}

function escapeCsv(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

export interface AccountHistoryPageProps {
  type: AccountHistoryType;
}

export function AccountHistoryPage({ type }: AccountHistoryPageProps) {
  const history =
    type === "deposit" ? content_en.pages.depositHistory : content_en.pages.withdrawalHistory;
  const filterCopy = history.filters;
  const paymentTabsId = `${type}-history-payment-tabs`;
  const dateTabsId = `${type}-history-date-tabs`;
  const pageSizeId = `${type}-history-page-size`;
  const additionalFiltersId = `${type}-history-additional-filters`;
  const [paymentType, setPaymentType] = useState<PaymentType>("crypto");
  const [draftFilters, setDraftFilters] = useState(createEmptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(createEmptyFilters);
  const [sortKey, setSortKey] = useState<SortKey>("timestamp");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [recordsPerPage, setRecordsPerPage] = useState("20");
  const [currentPage, setCurrentPage] = useState(1);
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const navigate = useNavigate();

  const sourceRows = paymentType === "crypto" ? history.cryptoRows : history.fiatRows;
  const filteredRows = useMemo(
    () =>
      sourceRows.filter((row) => {
        const matchesDate =
          appliedFilters.dateMode === "month"
            ? !appliedFilters.month || row.dateIso.startsWith(appliedFilters.month)
            : (!appliedFilters.fromDate || row.dateIso >= appliedFilters.fromDate) &&
              (!appliedFilters.toDate || row.dateIso <= appliedFilters.toDate);

        return (
          matchesDate &&
          row.txId.toLowerCase().includes(appliedFilters.txId.trim().toLowerCase()) &&
          (!appliedFilters.currency || row.currency.code === appliedFilters.currency) &&
          (!appliedFilters.status || row.status === appliedFilters.status)
        );
      }),
    [appliedFilters, sourceRows]
  );
  const sortedRows = useMemo(
    () =>
      [...filteredRows].sort((first, second) => {
        const order = getSortValue(first, sortKey).localeCompare(
          getSortValue(second, sortKey),
          "en",
          { numeric: true }
        );
        return sortDirection === "asc" ? order : -order;
      }),
    [filteredRows, sortDirection, sortKey]
  );
  const totalPages = Math.max(1, Math.ceil(sortedRows.length / Number(recordsPerPage)));
  const paginatedRows = sortedRows.slice(
    (currentPage - 1) * Number(recordsPerPage),
    currentPage * Number(recordsPerPage)
  );

  const updateDraftFilter = (key: FilterValueKey, value: string) => {
    setDraftFilters((current) => ({ ...current, [key]: value }));
  };

  const changePaymentType = (value: string) => {
    if (value !== "crypto" && value !== "fiat") return;
    const dateMode = type === "withdrawal" ? (value === "fiat" ? "month" : "period") : undefined;
    setPaymentType(value);
    setDraftFilters((current) => ({
      ...current,
      currency: "",
      ...(dateMode ? { dateMode } : {}),
    }));
    setAppliedFilters((current) => ({
      ...current,
      currency: "",
      ...(dateMode ? { dateMode } : {}),
    }));
    if (type === "withdrawal") setShowMoreFilters(value === "fiat");
    setCurrentPage(1);
  };

  const changeSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
    setCurrentPage(1);
  };

  const applyFilters = () => {
    setAppliedFilters({ ...draftFilters });
    setCurrentPage(1);
  };

  const resetFilters = () => {
    const emptyFilters = createEmptyFilters();
    setDraftFilters(emptyFilters);
    setAppliedFilters(emptyFilters);
    setCurrentPage(1);
  };

  const exportCsv = () => {
    const header = history.tableColumns.map((column) => escapeCsv(column.label)).join(",");
    const lines = sortedRows.map((row) =>
      history.tableColumns
        .map((column) => escapeCsv(getCsvValue(row, column.key, history)))
        .join(",")
    );
    const blob = new Blob(["\uFEFF", [header, ...lines].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = history.csvFilename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const goTo = (path: string) => {
    void navigate(path);
  };

  return (
    <AccountPage
      title={history.title}
      showBack
      backLabel={history.backButton}
      backTo="/account/history"
      actions={
        <>
          <ActionButton icon="trades" onClick={() => goTo("/account/trades")}>
            {history.actions.trade}
          </ActionButton>
          <ActionButton icon="download" onClick={() => goTo("/account/payments/deposit")}>
            {history.actions.deposit}
          </ActionButton>
          <ActionButton icon="upload" onClick={() => goTo("/account/payments/withdrawal")}>
            {history.actions.withdraw}
          </ActionButton>
        </>
      }
    >
      <section className={styles.historyCard} aria-label={history.title}>
        <div className={styles.paymentToolbar}>
          <Tabs
            id={paymentTabsId}
            variant="underline"
            fullWidth
            ariaLabel={history.tabs.ariaLabel}
            items={[
              { value: "crypto", label: history.tabs.crypto },
              { value: "fiat", label: history.tabs.fiat },
            ]}
            value={paymentType}
            onChange={changePaymentType}
            className={styles.paymentTypeTabs}
          />
          <Button
            appearance="secondary"
            size="xs"
            className={styles.exportButton}
            leadingIcon={<Icon name="download" size={14} />}
            disabled={sortedRows.length === 0}
            onClick={exportCsv}
          >
            {history.exportCsv}
          </Button>
        </div>

        <div
          id={`${paymentTabsId}-panel-${paymentType}`}
          role="tabpanel"
          aria-labelledby={`${paymentTabsId}-tab-${paymentType === "crypto" ? 0 : 1}`}
          tabIndex={0}
        >
          <form
            className={`${styles.filterForm} ${showMoreFilters ? styles.withAdditionalFilters : ""}`}
            aria-label={history.title}
            onSubmit={(event) => {
              event.preventDefault();
              applyFilters();
            }}
          >
            <InputField
              label={filterCopy.txId}
              placeholder={filterCopy.searchTxId}
              value={draftFilters.txId}
              onChange={(event) => updateDraftFilter("txId", event.currentTarget.value)}
              fieldClassName={`${styles.filterField} ${styles.txIdFilter}`}
            />
            <div
              className={styles.dateFilters}
              id={`${dateTabsId}-panel-${draftFilters.dateMode}`}
              role="tabpanel"
              aria-labelledby={`${dateTabsId}-tab-${draftFilters.dateMode === "period" ? 0 : 1}`}
              tabIndex={0}
            >
              <Tabs
                id={dateTabsId}
                variant="segmented"
                ariaLabel={filterCopy.dateModesLabel}
                items={[
                  { value: "period", label: filterCopy.timePeriod },
                  { value: "month", label: filterCopy.month },
                ]}
                value={draftFilters.dateMode}
                onChange={(value) => {
                  if (value === "period" || value === "month") {
                    setDraftFilters((current) => ({ ...current, dateMode: value }));
                  }
                }}
                className={styles.dateModeTabs}
              />
              {draftFilters.dateMode === "period" ? (
                <div className={styles.dateInputRow}>
                  <DateField
                    aria-label={filterCopy.fromDate}
                    value={draftFilters.fromDate}
                    onChange={(event) => updateDraftFilter("fromDate", event.currentTarget.value)}
                    fieldClassName={`${styles.filterField} ${styles.dateInputField}`}
                  />
                  <span className={styles.dateSeparator} aria-hidden="true">
                    –
                  </span>
                  <DateField
                    aria-label={filterCopy.toDate}
                    value={draftFilters.toDate}
                    onChange={(event) => updateDraftFilter("toDate", event.currentTarget.value)}
                    fieldClassName={`${styles.filterField} ${styles.dateInputField}`}
                  />
                </div>
              ) : (
                <InputField
                  type="month"
                  aria-label={filterCopy.monthLabel}
                  value={draftFilters.month}
                  onChange={(event) => updateDraftFilter("month", event.currentTarget.value)}
                  fieldClassName={`${styles.filterField} ${styles.monthInputField}`}
                />
              )}
            </div>
            <IconButton
              className={styles.moreFiltersButton}
              icon={showMoreFilters ? "chevron-up" : "chevron-down"}
              label={showMoreFilters ? filterCopy.hideMore : filterCopy.showMore}
              size="md"
              iconSize={14}
              active={showMoreFilters}
              aria-expanded={showMoreFilters}
              aria-controls={additionalFiltersId}
              onClick={() => setShowMoreFilters((current) => !current)}
            />
            <div className={styles.filterActions}>
              <Button appearance="secondary" size="xs" onClick={resetFilters}>
                {filterCopy.reset}
              </Button>
              <Button appearance="primary" size="xs" type="submit">
                {filterCopy.apply}
              </Button>
            </div>
            {showMoreFilters ? (
              <div id={additionalFiltersId} className={styles.additionalFilters}>
                <SelectField
                  label={filterCopy.currency}
                  options={
                    paymentType === "crypto" ? history.cryptoCurrencies : history.fiatCurrencies
                  }
                  value={draftFilters.currency}
                  onChange={(event) => updateDraftFilter("currency", event.currentTarget.value)}
                  fieldClassName={styles.filterField}
                />
                <SelectField
                  label={filterCopy.status}
                  options={history.statusOptions}
                  value={draftFilters.status}
                  onChange={(event) => updateDraftFilter("status", event.currentTarget.value)}
                  fieldClassName={styles.filterField}
                />
              </div>
            ) : null}
          </form>

          <div className={styles.tableScroller}>
            <table className={styles.table}>
              <thead>
                <tr>
                  {history.tableColumns.map((column) => {
                    if (!("sortable" in column) || !column.sortable) {
                      return (
                        <th key={column.key} scope="col">
                          {column.label}
                        </th>
                      );
                    }

                    return (
                      <th
                        key={column.key}
                        scope="col"
                        aria-sort={
                          sortKey === column.key
                            ? sortDirection === "asc"
                              ? "ascending"
                              : "descending"
                            : "none"
                        }
                      >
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
                  <tr key={row.txId}>
                    <td>
                      <span>{row.date}</span>
                      <small>
                        {row.time} {history.timezoneSuffix}
                      </small>
                    </td>
                    <td>{row.accountId}</td>
                    <td>
                      <span>{row.currency.code}</span>
                      <small>{row.currency.name}</small>
                    </td>
                    <td className={styles.numericCell}>
                      <span>{row.gross.amount}</span>
                      {row.gross.unit ? <small>{row.gross.unit}</small> : null}
                    </td>
                    <td className={styles.numericCell}>
                      <span>{row.fee.amount}</span>
                      {row.fee.unit ? <small>{row.fee.unit}</small> : null}
                    </td>
                    <td className={styles.numericCell}>
                      <span>{row.net.amount}</span>
                      {row.net.unit ? <small>{row.net.unit}</small> : null}
                    </td>
                    <td className={styles.truncatedCell} title={row.destination}>
                      {row.destination}
                    </td>
                    <td className={styles.truncatedCell} title={row.txHash}>
                      {row.txHash}
                    </td>
                    <td
                      className={styles.notesCell}
                      title={row.notes === "—" ? undefined : row.notes}
                    >
                      {row.notes}
                    </td>
                    <td className={styles.txIdCell}>{row.txId}</td>
                    <td>
                      <Badge
                        tone={statusTones[row.status] ?? "neutral"}
                        className={styles.transactionStatus}
                      >
                        {row.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
                {paginatedRows.length === 0 ? (
                  <tr>
                    <td className={styles.emptyState} colSpan={history.tableColumns.length}>
                      {history.emptyState}
                    </td>
                  </tr>
                ) : null}
              </tbody>
            </table>
          </div>

          <footer className={styles.tableFooter}>
            <span className={styles.resultCount}>
              {history.resultCount.replace("{count}", String(filteredRows.length))}
            </span>
            <div className={styles.pageSize}>
              <label htmlFor={pageSizeId}>{history.recordsPerPage}</label>
              <SelectField
                id={pageSizeId}
                aria-label={history.recordsPerPage}
                options={history.recordsPerPageOptions}
                value={recordsPerPage}
                onChange={(event) => {
                  setRecordsPerPage(event.currentTarget.value);
                  setCurrentPage(1);
                }}
                fieldClassName={styles.pageSizeSelect}
              />
            </div>
            <nav className={styles.pagination} aria-label={history.title}>
              <Button
                appearance="secondary"
                size="xs"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
              >
                {history.previousPage}
              </Button>
              <span>
                {history.pageCount
                  .replace("{current}", String(currentPage))
                  .replace("{total}", String(totalPages))}
              </span>
              <Button
                appearance="secondary"
                size="xs"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
              >
                {history.nextPage}
              </Button>
            </nav>
          </footer>
        </div>
      </section>
    </AccountPage>
  );
}
