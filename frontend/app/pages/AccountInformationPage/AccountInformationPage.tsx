import { useId, useState } from "react";
import { useNavigate } from "react-router";

import { AccountPage, AccountSection } from "~/components/account";
import { ActionButton, Badge, Icon, LinkButton, type IconName } from "~/components/ui";
import { useLang } from "~/hooks/useLang";

import styles from "./AccountInformationPage.module.scss";

const statusIcons: Record<string, IconName> = {
  trading: "trades",
  fiat: "payments",
  crypto: "wallet",
  api: "settings",
};

export function AccountInformationPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.accountInformation;
  const navigate = useNavigate();

  const [openFaq, setOpenFaq] = useState<ReadonlySet<number>>(() => new Set([0]));

  const goTo = (path: string) => void navigate(buildHref(path));
  const toggleFaq = (index: number) =>
    setOpenFaq((current) => {
      const next = new Set(current);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });

  return (
    <AccountPage title={copy.title} showBack backTo={buildHref("/account/wallets")}>
      <div className={styles.page}>
        <AccountSection
          title={copy.status.title}
          description={copy.status.description}
          action={<span className={styles.updated}>{copy.status.updated}</span>}
        >
          <ul className={styles.statusGrid}>
            {copy.status.items.map((item) => {
              const operational = item.state === "operational";
              return (
                <li key={item.key} className={styles.statusTile}>
                  <span className={styles.statusIcon} aria-hidden="true">
                    <Icon name={statusIcons[item.key] ?? "info"} size={18} />
                  </span>
                  <div className={styles.statusCopy}>
                    <div className={styles.statusHeading}>
                      <h3>{item.name}</h3>
                      <Badge tone={operational ? "completed" : "pending"} dot>
                        {operational ? copy.status.states.operational : copy.status.states.delayed}
                      </Badge>
                    </div>
                    <p>{item.description}</p>
                  </div>
                </li>
              );
            })}
          </ul>
        </AccountSection>

        <div className={styles.twoColumns}>
          <AccountSection
            title={copy.processing.title}
            description={copy.processing.description}
            flush
          >
            <table className={styles.processingTable}>
              <thead>
                <tr>
                  <th scope="col">{copy.processing.columns.method}</th>
                  <th scope="col">{copy.processing.columns.processing}</th>
                  <th scope="col">{copy.processing.columns.cutOff}</th>
                </tr>
              </thead>
              <tbody>
                {copy.processing.rows.map((row) => (
                  <tr key={row.method}>
                    <th scope="row">{row.method}</th>
                    <td>
                      <span className={styles.cellLabel}>{copy.processing.columns.processing}</span>
                      <span>{row.processing}</span>
                    </td>
                    <td>
                      <span className={styles.cellLabel}>{copy.processing.columns.cutOff}</span>
                      <span className={styles.cutOff}>{row.cutOff}</span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AccountSection>

          <AccountSection
            title={copy.limits.title}
            description={copy.limits.description}
            bodyClassName={styles.limitsBody}
          >
            <ul className={styles.limitList}>
              {copy.limits.items.map((limit) => (
                <li key={limit.key} className={styles.limit}>
                  <div className={styles.limitHeading}>
                    <span>{limit.label}</span>
                    <strong>{limit.percent}%</strong>
                  </div>
                  <div
                    className={styles.progress}
                    role="progressbar"
                    aria-label={limit.label}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={limit.percent}
                  >
                    <span style={{ width: `${limit.percent}%` }} />
                  </div>
                  <p className={styles.limitValue}>
                    {copy.limits.usedTemplate
                      .replace("{used}", limit.used)
                      .replace("{limit}", limit.limit)}
                  </p>
                </li>
              ))}
            </ul>
            <div className={styles.limitsFooter}>
              <p>{copy.limits.hint}</p>
              <ActionButton icon="support" size="sm" onClick={() => goTo("/account/support")}>
                {copy.limits.contactSupport}
              </ActionButton>
            </div>
          </AccountSection>
        </div>

        <div className={styles.twoColumnsEven}>
          <AccountSection title={copy.notices.title} description={copy.notices.description} flush>
            <ul className={styles.noticeList}>
              {copy.notices.items.map((notice) => (
                <li key={notice.title} className={styles.notice}>
                  <div className={styles.noticeMeta}>
                    <Badge tone="neutral">{notice.tag}</Badge>
                    <time>{notice.date}</time>
                  </div>
                  <h3>{notice.title}</h3>
                  <p>{notice.text}</p>
                </li>
              ))}
            </ul>
          </AccountSection>

          <AccountSection
            title={copy.documents.title}
            description={copy.documents.description}
            flush
          >
            <ul className={styles.documentList}>
              {copy.documents.items.map((document) => (
                <li key={document.key} className={styles.document}>
                  <span className={styles.documentIcon} aria-hidden="true">
                    <Icon name="document" size={18} />
                  </span>
                  <div className={styles.documentCopy}>
                    <h3>{document.title}</h3>
                    <p>{document.description}</p>
                  </div>
                  <LinkButton
                    href={buildHref(document.to)}
                    className={styles.documentLink}
                    aria-label={`${copy.documents.open}: ${document.title}`}
                    onClick={(event) => {
                      event.preventDefault();
                      goTo(document.to);
                    }}
                  >
                    {copy.documents.open}
                  </LinkButton>
                </li>
              ))}
            </ul>
          </AccountSection>
        </div>

        <AccountSection title={copy.faq.title} flush>
          <div className={styles.faqList}>
            {copy.faq.items.map((item, index) => (
              <FaqItem
                key={item.question}
                question={item.question}
                answer={item.answer}
                open={openFaq.has(index)}
                onToggle={() => toggleFaq(index)}
              />
            ))}
          </div>
        </AccountSection>
      </div>
    </AccountPage>
  );
}

interface FaqItemProps {
  question: string;
  answer: string;
  open: boolean;
  onToggle: () => void;
}

function FaqItem({ question, answer, open, onToggle }: FaqItemProps) {
  const triggerId = useId();
  const panelId = useId();

  return (
    <div className={`${styles.faqItem} ${open ? styles.faqItemOpen : ""}`}>
      <h3 className={styles.faqHeading}>
        <button
          type="button"
          id={triggerId}
          className={styles.faqTrigger}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span>{question}</span>
          <Icon name="chevron-down" size={16} className={styles.faqChevron} />
        </button>
      </h3>
      <div
        id={panelId}
        role="region"
        aria-labelledby={triggerId}
        aria-hidden={!open}
        className={`${styles.faqPanel} ${open ? styles.faqPanelOpen : ""}`}
      >
        <div className={styles.faqPanelInner}>
          <p>{answer}</p>
        </div>
      </div>
    </div>
  );
}
