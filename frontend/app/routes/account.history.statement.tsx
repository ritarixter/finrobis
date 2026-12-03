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

import styles from "./StatementPage.module.scss";

const statement = content_en.pages.statement;
type StatementRow = (typeof statement.rows)[number];
type StatementColumnKey = (typeof statement.tableColumns)[number]["key"];
type SortKey = "timestamp" | "accountId";
type DateMode = "period" | "month";
type StatementFilters = {
  dateMode: DateMode;
  month: string;
  fromDate: string;
  toDate: string;
  txId: string;
  currency: string;
  type: string;
};
type FilterValueKey = Exclude<keyof StatementFilters, "dateMode">;

const statusTones: Record<string, BadgeTone> = {
  Completed: "completed",
  Reversed: "reversed",
};

function createEmptyFilters(): StatementFilters {
  return {
    dateMode: "period",
    month: "",
    fromDate: "",
    toDate: "",
    txId: "",
    currency: "",
    type: "",
  };
}

function getSortValue(row: StatementRow, key: SortKey) {
  return key === "accountId" ? row.accountId : `${row.dateIso} ${row.time}`;
}

function getCellValue(row: StatementRow, key: StatementColumnKey): string {
  switch (key) {
    case "timestamp":
      return `${row.date} ${row.time} UTC`;
    case "accountId":
      return row.accountId;
    case "type":
      return row.type;
    case "currency":
      return `${row.currency.code} ${row.currency.name}`;
    case "debit":
      return `${row.debit.amount}${row.debit.unit ? ` ${row.debit.unit}` : ""}`;
    case "credit":
      return `${row.credit.amount}${row.credit.unit ? ` ${row.credit.unit}` : ""}`;
    case "fee":
      return `${row.fee.amount}${row.fee.unit ? ` ${row.fee.unit}` : ""}`;
    case "creditFee":
      return `${row.creditFee.amount}${row.creditFee.unit ? ` ${row.creditFee.unit}` : ""}`;
    case "debitFee":
      return `${row.debitFee.amount}${row.debitFee.unit ? ` ${row.debitFee.unit}` : ""}`;
    case "net":
      return `${row.net.amount}${row.net.unit ? ` ${row.net.unit}` : ""}`;
    case "balance":
      return `${row.balance.amount}${row.balance.unit ? ` ${row.balance.unit}` : ""}`;
    case "destination":
      return row.destination;
    case "reference":
      return row.reference;
    case "txId":
      return row.txId;
    case "status":
      return row.status;
  }
}

export default function StatementPage() {
  const navigate = useNavigate();
  const [draftFilters, setDraftFilters] = useState(createEmptyFilters);
  const [appliedFilters, setAppliedFilters] = useState(createEmptyFilters);
  const [sortKey, setSortKey] = useState<SortKey>("timestamp");
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");
  const [recordsPerPage, setRecordsPerPage] = useState("20");
  const [currentPage, setCurrentPage] = useState(1);
  const [showMoreFilters, setShowMoreFilters] = useState(true);
  const [copyFeedback, setCopyFeedback] = useState<{ message: string; error: boolean } | null>(
    null
  );
  const dateTabsId = "statement-date-tabs";
  const pageSizeId = "statement-page-size";
  const additionalFiltersId = "statement-additional-filters";

  const filteredRows = useMemo(
    () =>
      statement.rows.filter((row) => {
        const matchesDate =
          appliedFilters.dateMode === "month"
            ? !appliedFilters.month || row.dateIso.startsWith(appliedFilters.month)
            : (!appliedFilters.fromDate || row.dateIso >= appliedFilters.fromDate) &&
              (!appliedFilters.toDate || row.dateIso <= appliedFilters.toDate);

        return (
          matchesDate &&
          row.txId.toLowerCase().includes(appliedFilters.txId.trim().toLowerCase()) &&
          (!appliedFilters.currency || row.currency.code === appliedFilters.currency) &&
          (!appliedFilters.type || row.type === appliedFilters.type)
        );
      }),
    [appliedFilters]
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

  const changeSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    } else {
      setSortKey(key);
      setSortDirection("asc");
    }
    setCurrentPage(1);
  };

  const copyReference = async (reference: string) => {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(reference);
      setCopyFeedback({ message: statement.referenceCopied, error: false });
    } catch {
      setCopyFeedback({ message: statement.referenceCopyError, error: true });
    }
  };

  return (
    <AccountPage
      title={statement.title}
      showBack
      backLabel={statement.backButton}
      backTo="/account/history"
      actions={
        <>
          <ActionButton icon="trades" onClick={() => void navigate("/account/trades")}>
            {statement.actions.trade}
          </ActionButton>
          <ActionButton icon="download" onClick={() => void navigate("/account/payments/deposit")}>
            {statement.actions.deposit}
          </ActionButton>
          <ActionButton icon="upload" onClick={() => void navigate("/account/payments/withdrawal")}>
            {statement.actions.withdraw}
          </ActionButton>
        </>
      }
    >
      <section className={styles.statementCard} aria-label={statement.title}>
        <form
          className={`${styles.filterForm} ${showMoreFilters ? styles.withAdditionalFilters : ""}`}
          aria-label={statement.title}
          onSubmit={(event) => {
            event.preventDefault();
            applyFilters();
          }}
        >
          <InputField
            label={statement.filters.txId}
            placeholder={statement.filters.searchTxId}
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
              ariaLabel={statement.filters.dateModesLabel}
              items={[
                { value: "period", label: statement.filters.timePeriod },
                { value: "month", label: statement.filters.month },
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
                  aria-label={statement.filters.fromDate}
                  value={draftFilters.fromDate}
                  onChange={(event) => updateDraftFilter("fromDate", event.currentTarget.value)}
                  fieldClassName={`${styles.filterField} ${styles.dateInputField}`}
                />
                <span className={styles.dateSeparator} aria-hidden="true">
                  –
                </span>
                <DateField
                  aria-label={statement.filters.toDate}
                  value={draftFilters.toDate}
                  onChange={(event) => updateDraftFilter("toDate", event.currentTarget.value)}
                  fieldClassName={`${styles.filterField} ${styles.dateInputField}`}
                />
              </div>
            ) : (
              <InputField
                type="month"
                aria-label={statement.filters.monthLabel}
                value={draftFilters.month}
                onChange={(event) => updateDraftFilter("month", event.currentTarget.value)}
                fieldClassName={`${styles.filterField} ${styles.monthInputField}`}
              />
            )}
          </div>
          <IconButton
            className={styles.moreFiltersButton}
            icon={showMoreFilters ? "chevron-up" : "chevron-down"}
            label={
              showMoreFilters
                ? statement.filters.hideAdditionalFilters
                : statement.filters.showAdditionalFilters
            }
            size="md"
            iconSize={14}
            active={showMoreFilters}
            aria-expanded={showMoreFilters}
            aria-controls={additionalFiltersId}
            onClick={() => setShowMoreFilters((current) => !current)}
          />
          <div className={styles.filterActions}>
            <Button appearance="secondary" size="xs" onClick={resetFilters}>
              {statement.filters.reset}
            </Button>
            <Button appearance="primary" size="xs" type="submit">
              {statement.filters.apply}
            </Button>
          </div>
          {showMoreFilters ? (
            <div id={additionalFiltersId} className={styles.additionalFilters}>
              <SelectField
                label={statement.filters.currency}
                options={statement.currencyOptions}
                value={draftFilters.currency}
                onChange={(event) => updateDraftFilter("currency", event.currentTarget.value)}
                fieldClassName={styles.filterField}
              />
              <SelectField
                label={statement.filters.type}
                options={statement.typeOptions}
                value={draftFilters.type}
                onChange={(event) => updateDraftFilter("type", event.currentTarget.value)}
                fieldClassName={styles.filterField}
              />
            </div>
          ) : null}
        </form>

        {copyFeedback ? (
          <p
            className={styles.copyFeedback}
            role={copyFeedback.error ? "alert" : "status"}
            data-error={copyFeedback.error}
          >
            {copyFeedback.message}
          </p>
        ) : null}

        <div className={styles.tableScroller}>
          <table className={styles.table}>
            <thead>
              <tr>
                {statement.tableColumns.map((column) => {
                  if (column.key !== "timestamp" && column.key !== "accountId") {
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
                  {statement.tableColumns.map((column) => {
                    if (column.key === "timestamp") {
                      return (
                        <td key={column.key}>
                          <span>{row.date}</span>
                          <small>{row.time} UTC</small>
                        </td>
                      );
                    }
                    if (column.key === "currency") {
                      return (
                        <td key={column.key}>
                          <span>{row.currency.code}</span>
                          <small>{row.currency.name}</small>
                        </td>
                      );
                    }
                    if (column.key === "reference") {
                      return (
                        <td key={column.key}>
                          <div className={styles.referenceCell}>
                            <span>{row.reference}</span>
                            <IconButton
                              icon="copy"
                              label={`${statement.referenceCopyLabel}: ${row.reference}`}
                              size="sm"
                              onClick={() => void copyReference(row.reference)}
                            />
                          </div>
                        </td>
                      );
                    }
                    if (column.key === "status") {
                      return (
                        <td key={column.key}>
                          <Badge
                            tone={statusTones[row.status] ?? "neutral"}
                            className={styles.transactionStatus}
                          >
                            {row.status}
                          </Badge>
                        </td>
                      );
                    }
                    return (
                      <td
                        key={column.key}
                        className={
                          column.key === "debit" ||
                          column.key === "credit" ||
                          column.key === "fee" ||
                          column.key === "creditFee" ||
                          column.key === "debitFee" ||
                          column.key === "net" ||
                          column.key === "balance"
                            ? styles.numericCell
                            : column.key === "destination"
                              ? styles.truncatedCell
                              : ""
                        }
                        title={column.key === "destination" ? row.destination : undefined}
                      >
                        {getCellValue(row, column.key)}
                      </td>
                    );
                  })}
                </tr>
              ))}
              {paginatedRows.length === 0 ? (
                <tr>
                  <td className={styles.emptyState} colSpan={statement.tableColumns.length}>
                    {statement.emptyState}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <footer className={styles.tableFooter}>
          <span className={styles.resultCount}>
            {statement.resultCount.replace("{count}", String(filteredRows.length))}
          </span>
          <div className={styles.pageSize}>
            <label htmlFor={pageSizeId}>{statement.recordsPerPage}</label>
            <SelectField
              id={pageSizeId}
              aria-label={statement.recordsPerPage}
              options={statement.recordsPerPageOptions}
              value={recordsPerPage}
              onChange={(event) => {
                setRecordsPerPage(event.currentTarget.value);
                setCurrentPage(1);
              }}
              fieldClassName={styles.pageSizeSelect}
            />
          </div>
          <nav className={styles.pagination} aria-label={statement.title}>
            <Button
              appearance="secondary"
              size="xs"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((page) => Math.max(1, page - 1))}
            >
              {statement.previousPage}
            </Button>
            <span>
              {statement.pageCount
                .replace("{current}", String(currentPage))
                .replace("{total}", String(totalPages))}
            </span>
            <Button
              appearance="secondary"
              size="xs"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((page) => Math.min(totalPages, page + 1))}
            >
              {statement.nextPage}
            </Button>
          </nav>
        </footer>
      </section>

      <section className={styles.accountStatementCard} aria-labelledby="account-statement-title">
        <h2 id="account-statement-title">{statement.accountStatement.title}</h2>
        <form
          className={styles.accountStatementForm}
          onSubmit={(event) => {
            event.preventDefault();
            window.print();
          }}
        >
          <DateField
            label={statement.accountStatement.fromDate}
            fieldClassName={styles.statementDateField}
          />
          <DateField
            label={statement.accountStatement.toDate}
            fieldClassName={styles.statementDateField}
          />
          <Button
            appearance="primary"
            size="xs"
            className={styles.downloadButton}
            leadingIcon={<Icon name="download" size={14} />}
            type="submit"
          >
            {statement.accountStatement.downloadPdf}
          </Button>
        </form>
      </section>
    </AccountPage>
  );
}
