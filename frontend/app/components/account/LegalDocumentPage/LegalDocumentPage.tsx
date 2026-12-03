import { useId, useState } from "react";

import { Icon } from "~/components/ui";

import { AccountPage } from "../AccountLayout";
import styles from "./LegalDocumentPage.module.scss";

export interface LegalDocumentSection {
  title: string;
  text: string;
}

export interface LegalDocumentContent {
  title: string;
  backButton: string;
  heading: string;
  intro: readonly string[];
  sections: readonly LegalDocumentSection[];
  defaultOpenIndex?: number;
}

export interface LegalDocumentPageProps {
  content: LegalDocumentContent;
  backTo?: string;
}

export function LegalDocumentPage({ content, backTo }: LegalDocumentPageProps) {
  const [openSections, setOpenSections] = useState<ReadonlySet<number>>(
    () =>
      new Set(
        content.defaultOpenIndex !== undefined && content.defaultOpenIndex >= 0
          ? [content.defaultOpenIndex]
          : []
      )
  );

  const toggleSection = (index: number) => {
    setOpenSections((current) => {
      const next = new Set(current);
      if (next.has(index)) {
        next.delete(index);
      } else {
        next.add(index);
      }
      return next;
    });
  };

  return (
    <AccountPage title={content.title} showBack backLabel={content.backButton} backTo={backTo}>
      <article className={styles.article}>
        <h1 className={styles.heading}>{content.heading}</h1>

        <div className={styles.intro}>
          {content.intro.map((paragraph) => (
            <p key={paragraph}>{paragraph}</p>
          ))}
        </div>

        <div className={styles.sections}>
          {content.sections.map((section, index) => (
            <LegalDocumentAccordionItem
              key={`${section.title}-${index}`}
              section={section}
              open={openSections.has(index)}
              onToggle={() => toggleSection(index)}
            />
          ))}
        </div>
      </article>
    </AccountPage>
  );
}

interface LegalDocumentAccordionItemProps {
  section: LegalDocumentSection;
  open: boolean;
  onToggle: () => void;
}

function LegalDocumentAccordionItem({ section, open, onToggle }: LegalDocumentAccordionItemProps) {
  const triggerId = useId();
  const panelId = useId();

  return (
    <section className={`${styles.item} ${open ? styles.itemOpen : ""}`}>
      <h2 className={styles.itemHeading}>
        <button
          type="button"
          id={triggerId}
          className={styles.trigger}
          aria-expanded={open}
          aria-controls={panelId}
          onClick={onToggle}
        >
          <span>{section.title}</span>
          <Icon name="chevron-down" size={16} className={styles.chevron} />
        </button>
      </h2>
      <div
        id={panelId}
        role="region"
        aria-labelledby={triggerId}
        className={`${styles.panel} ${open ? styles.panelOpen : ""}`}
        aria-hidden={!open}
      >
        <div className={styles.panelInner}>
          <p className={styles.panelText}>{section.text}</p>
        </div>
      </div>
    </section>
  );
}
