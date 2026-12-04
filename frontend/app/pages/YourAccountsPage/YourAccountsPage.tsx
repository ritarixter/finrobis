import { useMemo, useState } from "react";
import { AccountPage } from "~/components/account";
import { ActionButton, DateField, InputField, SelectField, Tabs } from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import { RequestNewMemberModal } from "./components/RequestNewMemberModal";
import styles from "./YourAccountsPage.module.scss";

const members = [
  {
    date: "2025-10-05",
    time: "15:33:12 UTC",
    fullName: "Full Name",
    email: "for@example.com",
  },
];

export function YourAccountsPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.yourAccounts;
  const [email, setEmail] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [period, setPeriod] = useState("period");
  const [appliedFilters, setAppliedFilters] = useState({ email: "", from: "", to: "" });
  const [recordsPerPage, setRecordsPerPage] = useState("20");
  const [requestNewMemberOpen, setRequestNewMemberOpen] = useState(false);

  const visibleMembers = useMemo(
    () =>
      members.filter((member) => {
        const matchesEmail = member.email
          .toLocaleLowerCase()
          .includes(appliedFilters.email.trim().toLocaleLowerCase());
        const matchesFrom = !appliedFilters.from || member.date >= appliedFilters.from;
        const matchesTo = !appliedFilters.to || member.date <= appliedFilters.to;
        return matchesEmail && matchesFrom && matchesTo;
      }),
    [appliedFilters]
  );

  const resetFilters = () => {
    setEmail("");
    setFrom("");
    setTo("");
    setPeriod("period");
    setAppliedFilters({ email: "", from: "", to: "" });
  };

  const applyFilters = () => setAppliedFilters({ email, from, to });

  return (
    <AccountPage
      title={copy.headerTitle}
      titleAddon={copy.headerBadge}
      showBack
      backTo={buildHref("/account/settings")}
    >
      <section className={styles.membersCard} aria-labelledby="your-accounts-members-title">
        <header className={styles.cardHeader}>
          <h1 id="your-accounts-members-title">{copy.members}</h1>
        </header>

        <div className={styles.filters}>
          <div className={styles.emailFilter}>
            <InputField
              id="members-email-filter"
              label={copy.email}
              type="search"
              sizeVariant="compact"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className={styles.periodFilter}>
            <Tabs
              ariaLabel={copy.timePeriod}
              variant="filter"
              className={styles.periodTabs}
              value={period}
              onChange={setPeriod}
              items={[
                { value: "period", label: copy.timePeriod },
                { value: "month", label: copy.month },
              ]}
            />
            <div className={styles.dateFilters}>
              <DateField
                id="members-from-date"
                aria-label={copy.fromUtc}
                sizeVariant="compact"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
              <span className={styles.dateSeparator} aria-hidden="true">
                –
              </span>
              <DateField
                id="members-to-date"
                aria-label={copy.toUtc}
                sizeVariant="compact"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
            </div>
          </div>

          <div className={styles.filterActions}>
            <ActionButton appearance="outline" size="sm" onClick={resetFilters}>
              {copy.reset}
            </ActionButton>
            <ActionButton appearance="primary" size="sm" onClick={applyFilters}>
              {copy.apply}
            </ActionButton>
            <ActionButton
              appearance="outline"
              size="sm"
              onClick={() => setRequestNewMemberOpen(true)}
            >
              {copy.requestNewMember}
            </ActionButton>
          </div>
        </div>

        <div className={styles.tableScroller}>
          <table className={styles.membersTable}>
            <thead>
              <tr>
                <th scope="col">{copy.timestamp}</th>
                <th scope="col">{copy.fullName}</th>
                <th scope="col">{copy.email}</th>
                <th scope="col">{copy.companyName}</th>
                <th scope="col">{copy.roles}</th>
              </tr>
            </thead>
            <tbody>
              {visibleMembers.map((member) => (
                <tr key={member.email}>
                  <td>
                    <span className={styles.mobileCellLabel}>{copy.timestamp}</span>
                    <span className={styles.timestampDate}>
                      {member.date.split("-").reverse().join(".")}
                    </span>
                    <span className={styles.timestampTime}>{member.time}</span>
                  </td>
                  <td>
                    <span className={styles.mobileCellLabel}>{copy.fullName}</span>
                    <span>{member.fullName}</span>
                  </td>
                  <td>
                    <span className={styles.mobileCellLabel}>{copy.email}</span>
                    <a className={styles.emailLink} href={`mailto:${member.email}`}>
                      {copy.exampleEmail}
                    </a>
                  </td>
                  <td>
                    <span className={styles.mobileCellLabel}>{copy.companyName}</span>
                    <span>{copy.exampleCompany}</span>
                  </td>
                  <td>
                    <span className={styles.mobileCellLabel}>{copy.roles}</span>
                    <span>{copy.trader}</span>
                  </td>
                </tr>
              ))}
              {visibleMembers.length === 0 ? (
                <tr>
                  <td className={styles.emptyState} colSpan={5}>
                    {copy.noResults}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>

        <footer className={styles.tableFooter}>
          <span className={styles.resultCount}>
            {visibleMembers.length === 1
              ? copy.resultCount
              : `${visibleMembers.length} ${copy.resultCountMany}`}
          </span>
          <div className={styles.pageSizeGroup}>
            <label htmlFor="members-records-per-page">{copy.recordsPerPage}</label>
            <SelectField
              id="members-records-per-page"
              aria-label={copy.recordsPerPage}
              sizeVariant="compact"
              fieldClassName={styles.pageSizeSelect}
              value={recordsPerPage}
              onChange={(event) => setRecordsPerPage(event.target.value)}
              options={[
                { value: "10", label: "10" },
                { value: "20", label: "20" },
                { value: "50", label: "50" },
              ]}
            />
          </div>
          <div className={styles.pageControls}>
            <ActionButton appearance="outline" size="sm" className={styles.previousButton} disabled>
              {copy.previous}
            </ActionButton>
            <span className={styles.pageIndicator}>1 / 1</span>
            <ActionButton appearance="outline" size="sm" className={styles.nextButton} disabled>
              {copy.next}
            </ActionButton>
          </div>
        </footer>
      </section>
      <RequestNewMemberModal
        open={requestNewMemberOpen}
        onClose={() => setRequestNewMemberOpen(false)}
      />
    </AccountPage>
  );
}
