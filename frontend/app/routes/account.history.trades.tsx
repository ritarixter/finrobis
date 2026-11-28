import { useCallback, useMemo, useState } from "react";
import { useNavigate } from "react-router";

import { AccountPage } from "~/components/account";
import {
  ActionButton,
  Badge,
  Button,
  DateField,
  Icon,
  InputField,
  LinkButton,
  Modal,
  SelectField,
  SortButton,
  Tabs,
  type BadgeTone,
} from "~/components/ui";
import { content_en } from "~/constants/content_en";

import styles from "./account.history.trades.module.scss";

const tradesPage = content_en.pages.trades;
const history = tradesPage.history;
const pageCopy = history.filterToolbar;
const dateTabsId = "trade-history-date-tabs";
const statusTones: Record<string, BadgeTone> = {
  Completed: "completed",
  Processing: "processing",
  Rejected: "rejected",
  Reversed: "reversed",
};

type TradeHistoryRow = (typeof history.rows)[number];
type TradeDetailsLabelKey = keyof typeof history.detailLabels;
type TradeDetailsDisplayField = {
  key: TradeDetailsLabelKey;
  value: string;
};
type DateMode = "period" | "month";
type SortKey = "timestamp" | "accountId" | "amountSold" | "amountReceived" | "exchangeRate" | "fee";
type TradeHistoryFilters = {
  dateMode: DateMode;
  month: string;
  fromDate: string;
  toDate: string;
  tradeReference: string;
  sellCurrency: string;
  buyCurrency: string;
  status: string;
};
type FilterValueKey = Exclude<keyof TradeHistoryFilters, "dateMode">;

function createEmptyFilters(): TradeHistoryFilters {
  return {
    dateMode: "period",
    month: "",
    fromDate: "",
    toDate: "",
    tradeReference: "",
    sellCurrency: "",
    buyCurrency: "",
    status: "",
  };
}

function dateToIso(date: string) {
  const [day, month, year] = date.split(".");
  return `${year}-${month}-${day}`;
}

function getSortValue(row: TradeHistoryRow, key: SortKey) {
  switch (key) {
    case "timestamp":
      return `${dateToIso(row.date)} ${row.time}`;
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

function getCsvValue(row: TradeHistoryRow, key: (typeof history.tableColumns)[number]["key"]) {
  switch (key) {
    case "timestamp":
      return `${row.date} ${row.time} ${history.timezoneSuffix}`;
    case "accountId":
      return row.accountId;
    case "sell":
      return `${row.sell.code} ${row.sell.name}`;
    case "buy":
      return `${row.buy.code} ${row.buy.name}`;
    case "amountSold":
      return `${row.sell.amount}${row.sell.unit ? ` ${row.sell.unit}` : ""}`;
    case "amountReceived":
      return `${row.buy.amount}${row.buy.unit ? ` ${row.buy.unit}` : ""}`;
    case "exchangeRate":
      return `${row.exchangeRate} ${row.exchangePair}`;
    case "fee":
      return `${row.fee}${row.feeCurrency ? ` ${row.feeCurrency}` : ""}`;
    case "notes":
      return row.notes;
    case "tradeReference":
      return row.tradeReference;
    case "status":
      return row.status;
  }
}

function escapeCsv(value: string) {
  return `"${value.replace(/"/g, '""')}"`;
}

function getTradeDetailsFields(row: TradeHistoryRow): TradeDetailsDisplayField[] {
  if (!row.details) return [];

  return [
    { key: "tradeReference", value: row.tradeReference },
    { key: "type", value: row.details.type },
    { key: "status", value: row.status },
    { key: "accountId", value: row.accountId },
    ...row.details.fields,
  ];
}

export default function TradeHistoryPage() {
  const [draftFilters, setDraftFilters] = useState(createEmptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(createEmptyFilters);
  const [sortKey, setSortKey] = useState<SortKey>("timestamp");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [recordsPerPage, setRecordsPerPage] = useState("20");
  const [currentPage, setCurrentPage] = useState(1);
  const [selectedTrade, setSelectedTrade] = useState<TradeHistoryRow | null>(null);
  const navigate = useNavigate();

  const filteredRows = useMemo(() => {
    return history.rows.filter((row) => {
      const rowDate = dateToIso(row.date);
      const matchesDate =
        appliedFilters.dateMode === "month"
          ? !appliedFilters.month || rowDate.startsWith(appliedFilters.month)
          : (!appliedFilters.fromDate || rowDate >= appliedFilters.fromDate) &&
            (!appliedFilters.toDate || rowDate <= appliedFilters.toDate);

      return (
        matchesDate &&
        row.tradeReference
          .toLowerCase()
          .includes(appliedFilters.tradeReference.trim().toLowerCase()) &&
        (!appliedFilters.sellCurrency || row.sell.code === appliedFilters.sellCurrency) &&
        (!appliedFilters.buyCurrency || row.buy.code === appliedFilters.buyCurrency) &&
        (!appliedFilters.status || row.status === appliedFilters.status)
      );
    });
  }, [appliedFilters]);

  const sortedRows = useMemo(
    () =>
      [...filteredRows].sort((first, second) => {
        const order = getSortValue(first, sortKey).localeCompare(
          getSortValue(second, sortKey),
          "en",
          {
            numeric: true,
          }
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
  const selectedTradeDetails = selectedTrade?.details ?? null;
  const detailFields = selectedTrade ? getTradeDetailsFields(selectedTrade) : [];

  const updateDraftFilter = (key: FilterValueKey, value: string) => {
    setDraftFilters((current) => ({ ...current, [key]: value }));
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

  const closeTradeDetails = useCallback(() => setSelectedTrade(null), []);

  const exportCsv = () => {
    const header = history.tableColumns.map((column) => escapeCsv(column.label)).join(",");
    const lines = sortedRows.map((row) =>
      history.tableColumns.map((column) => escapeCsv(getCsvValue(row, column.key))).join(",")
    );
    const blob = new Blob(["\uFEFF", [header, ...lines].join("\r\n")], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = pageCopy.csvFilename;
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
      backLabel={tradesPage.backButton}
      backTo="/account/history"
      actions={
        <>
          <ActionButton icon="trades" onClick={() => goTo("/account/trades")}>
            {tradesPage.actions.trade}
          </ActionButton>
          <ActionButton icon="download" onClick={() => goTo("/account/payments/deposit")}>
            {tradesPage.actions.deposit}
          </ActionButton>
          <ActionButton icon="upload" onClick={() => goTo("/account/payments/withdrawal")}>
            {tradesPage.actions.withdraw}
          </ActionButton>
        </>
      }
    >
      <section className={styles.historyCard} aria-label={history.title}>
        <div className={styles.toolbar}>
          <Tabs
            id={dateTabsId}
            ariaLabel={pageCopy.dateModesLabel}
            items={[
              { value: "period", label: pageCopy.timePeriod },
              { value: "month", label: pageCopy.month },
            ]}
            value={draftFilters.dateMode}
            onChange={(value) => {
              if (value === "period" || value === "month") {
                setDraftFilters((current) => ({ ...current, dateMode: value }));
              }
            }}
            className={styles.dateModeTabs}
          />
          <Button
            appearance="secondary"
            size="xs"
            className={styles.exportButton}
            leadingIcon={<Icon name="download" size={14} />}
            disabled={sortedRows.length === 0}
            onClick={exportCsv}
          >
            {pageCopy.exportCsv}
          </Button>
        </div>

        <form
          className={styles.filterForm}
          aria-label={pageCopy.filterLabel}
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
          <InputField
            label={pageCopy.tradeReference}
            value={draftFilters.tradeReference}
            onChange={(event) => updateDraftFilter("tradeReference", event.currentTarget.value)}
            fieldClassName={`${styles.filterField} ${styles.referenceFilter}`}
          />
          <div
            className={styles.dateFilters}
            id={`${dateTabsId}-panel-${draftFilters.dateMode}`}
            role="tabpanel"
            aria-labelledby={`${dateTabsId}-tab-${draftFilters.dateMode === "period" ? 0 : 1}`}
            tabIndex={0}
          >
            {draftFilters.dateMode === "period" ? (
              <>
                <DateField
                  label={pageCopy.fromDate}
                  value={draftFilters.fromDate}
                  onChange={(event) => updateDraftFilter("fromDate", event.currentTarget.value)}
                  fieldClassName={styles.filterField}
                />
                <DateField
                  label={pageCopy.toDate}
                  value={draftFilters.toDate}
                  onChange={(event) => updateDraftFilter("toDate", event.currentTarget.value)}
                  fieldClassName={styles.filterField}
                />
              </>
            ) : (
              <InputField
                type="month"
                label={pageCopy.monthLabel}
                value={draftFilters.month}
                onChange={(event) => updateDraftFilter("month", event.currentTarget.value)}
                fieldClassName={styles.filterField}
              />
            )}
          </div>
          <SelectField
            label={pageCopy.sell}
            options={pageCopy.currencyOptions}
            value={draftFilters.sellCurrency}
            onChange={(event) => updateDraftFilter("sellCurrency", event.currentTarget.value)}
            fieldClassName={styles.filterField}
          />
          <SelectField
            label={pageCopy.buy}
            options={pageCopy.currencyOptions}
            value={draftFilters.buyCurrency}
            onChange={(event) => updateDraftFilter("buyCurrency", event.currentTarget.value)}
            fieldClassName={styles.filterField}
          />
          <SelectField
            label={pageCopy.status}
            options={pageCopy.statusOptions}
            value={draftFilters.status}
            onChange={(event) => updateDraftFilter("status", event.currentTarget.value)}
            fieldClassName={styles.filterField}
          />
          <div className={styles.filterActions}>
            <Button appearance="secondary" size="xs" onClick={resetFilters}>
              {pageCopy.reset}
            </Button>
            <Button appearance="primary" size="xs" type="submit">
              {pageCopy.apply}
            </Button>
          </div>
        </form>

        <div className={styles.tableScroller}>
          <table className={styles.table}>
            <colgroup>
              <col className={styles.timestampColumn} />
              <col className={styles.accountColumn} />
              <col className={styles.sellColumn} />
              <col className={styles.buyColumn} />
              <col className={styles.amountColumn} />
              <col className={styles.amountColumn} />
              <col className={styles.rateColumn} />
              <col className={styles.feeColumn} />
              <col className={styles.notesColumn} />
              <col className={styles.referenceColumn} />
              <col className={styles.statusColumn} />
            </colgroup>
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
                <tr key={row.tradeReference}>
                  <td>
                    <span>{row.date}</span>
                    <small>
                      {row.time} {history.timezoneSuffix}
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
                  <td className={styles.numericCell}>
                    <span>{row.sell.amount}</span>
                    {row.sell.unit ? <small>{row.sell.unit}</small> : null}
                  </td>
                  <td className={styles.numericCell}>
                    <span>{row.buy.amount}</span>
                    {row.buy.unit ? <small>{row.buy.unit}</small> : null}
                  </td>
                  <td className={styles.numericCell}>
                    <span>{row.exchangeRate}</span>
                    <small>{row.exchangePair}</small>
                  </td>
                  <td className={styles.numericCell}>
                    <span>{row.fee}</span>
                    {row.feeCurrency ? <small>{row.feeCurrency}</small> : null}
                  </td>
                  <td className={styles.notesCell}>{row.notes}</td>
                  <td>
                    {row.details ? (
                      <button
                        type="button"
                        className={styles.tradeReferenceButton}
                        onClick={() => setSelectedTrade(row)}
                      >
                        {row.tradeReference}
                      </button>
                    ) : (
                      <LinkButton href="/account/trades">{row.tradeReference}</LinkButton>
                    )}
                  </td>
                  <td>
                    <Badge tone={statusTones[row.status] ?? "neutral"}>{row.status}</Badge>
                  </td>
                </tr>
              ))}
              {paginatedRows.length === 0 ? (
                <tr>
                  <td className={styles.emptyState} colSpan={11}>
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
            <label htmlFor="trade-history-page-size">{history.recordsPerPage}</label>
            <SelectField
              id="trade-history-page-size"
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
      </section>
      <Modal
        open={selectedTrade !== null && selectedTradeDetails !== null}
        title={history.detailLabels.title}
        closeLabel={history.detailLabels.closeLabel}
        onClose={closeTradeDetails}
        maxWidth={510}
        className={styles.tradeDetailsModal}
        footer={
          selectedTrade?.status === "Completed" ? (
            <div className={styles.detailsFooter}>
              <Button
                appearance="primary"
                size="xs"
                leadingIcon={<Icon name="download" size={14} />}
                onClick={() => window.print()}
              >
                {history.detailLabels.downloadPdf}
              </Button>
            </div>
          ) : null
        }
      >
        {selectedTradeDetails ? (
          <dl className={styles.tradeDetailsList}>
            {detailFields.map((field) => (
              <div
                key={field.key}
                className={`${styles.tradeDetailsRow} ${field.key === "notes" ? styles.notesDetailRow : ""}`}
              >
                <dt className={styles.detailLabel}>{history.detailLabels[field.key]}</dt>
                <dd className={styles.detailValue}>
                  {field.key === "status" ? (
                    <Badge
                      tone={statusTones[field.value] ?? "neutral"}
                      className={styles.detailStatus}
                    >
                      {field.value}
                    </Badge>
                  ) : (
                    field.value
                  )}
                </dd>
              </div>
            ))}
          </dl>
        ) : null}
      </Modal>
    </AccountPage>
  );
}
