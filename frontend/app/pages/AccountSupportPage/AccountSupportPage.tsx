import { useState, type FormEvent } from "react";
import { useNavigate } from "react-router";

import { AccountPage, AccountSection } from "~/components/account";
import {
  ActionButton,
  Badge,
  Button,
  FieldGrid,
  Icon,
  InputField,
  LinkButton,
  Modal,
  SelectField,
  TextareaField,
  type BadgeTone,
  type IconName,
} from "~/components/ui";
import { useLang } from "~/hooks/useLang";

import styles from "./AccountSupportPage.module.scss";

const FORM_ID = "support-request-form";
const MESSAGE_MAX_LENGTH = 1000;

const channelIcons: Record<string, IconName> = {
  email: "mail",
  phone: "phone",
  manager: "profile",
};

const statusTones: Record<string, BadgeTone> = {
  open: "processing",
  waiting: "pending",
  resolved: "completed",
};

type RequestStatus = "open" | "waiting" | "resolved";

type SupportRequest = {
  id: string;
  subject: string;
  topic: string;
  updated: string | null;
  status: RequestStatus;
};

const emptyForm = { topic: "", priority: "normal", subject: "", reference: "", message: "" };

export function AccountSupportPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.accountSupport;
  const navigate = useNavigate();

  const [form, setForm] = useState(emptyForm);
  const [createdRequests, setCreatedRequests] = useState<SupportRequest[]>([]);
  const [successId, setSuccessId] = useState<string | null>(null);

  const requests: SupportRequest[] = [
    ...createdRequests,
    ...copy.requests.rows.map((row) => ({ ...row, status: row.status as RequestStatus })),
  ];
  const topicLabel = (topic: string) =>
    copy.form.topics.find((option) => option.value === topic)?.label ?? topic;

  const updateField = (field: keyof typeof form) => (value: string) =>
    setForm((current) => ({ ...current, [field]: value }));

  const focusForm = () => {
    const formElement = document.getElementById(FORM_ID);
    formElement?.scrollIntoView({ behavior: "smooth", block: "start" });
    window.setTimeout(() => document.getElementById("support-topic")?.focus(), 350);
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const id = `SR-${1043 + createdRequests.length}`;
    setCreatedRequests((current) => [
      { id, subject: form.subject.trim(), topic: form.topic, updated: null, status: "open" },
      ...current,
    ]);
    setForm(emptyForm);
    setSuccessId(id);
  };

  const goTo = (path: string) => void navigate(buildHref(path));

  return (
    <AccountPage
      title={copy.title}
      showBack
      backTo={buildHref("/account/wallets")}
      actions={
        <ActionButton appearance="primary" icon="plus" onClick={focusForm}>
          {copy.newRequest}
        </ActionButton>
      }
    >
      <div className={styles.page}>
        <ul className={styles.channels} aria-label={copy.channels.title}>
          {copy.channels.items.map((channel) => (
            <li key={channel.key} className={styles.channel}>
              <span className={styles.channelIcon} aria-hidden="true">
                <Icon name={channelIcons[channel.key] ?? "support"} size={18} />
              </span>
              <div className={styles.channelCopy}>
                <span className={styles.channelTitle}>{channel.title}</span>
                <strong>{channel.value}</strong>
                <span className={styles.channelHint}>{channel.hint}</span>
              </div>
            </li>
          ))}
        </ul>

        <div className={styles.columns}>
          <AccountSection title={copy.form.title} description={copy.form.description}>
            <form id={FORM_ID} className={styles.form} onSubmit={handleSubmit}>
              <FieldGrid columns={2} className={styles.fields}>
                <SelectField
                  id="support-topic"
                  label={copy.form.topic}
                  required
                  sizeVariant="large"
                  placeholder={copy.form.topicPlaceholder}
                  options={copy.form.topics}
                  value={form.topic}
                  onChange={(event) => updateField("topic")(event.target.value)}
                />
                <SelectField
                  id="support-priority"
                  label={copy.form.priority}
                  sizeVariant="large"
                  options={copy.form.priorities}
                  value={form.priority}
                  onChange={(event) => updateField("priority")(event.target.value)}
                />
                <InputField
                  id="support-subject"
                  label={copy.form.subject}
                  required
                  sizeVariant="large"
                  maxLength={120}
                  placeholder={copy.form.subjectPlaceholder}
                  value={form.subject}
                  onChange={(event) => updateField("subject")(event.target.value)}
                />
                <InputField
                  id="support-reference"
                  label={copy.form.reference}
                  sizeVariant="large"
                  placeholder={copy.form.referencePlaceholder}
                  value={form.reference}
                  onChange={(event) => updateField("reference")(event.target.value)}
                />
              </FieldGrid>
              <TextareaField
                id="support-message"
                label={copy.form.message}
                required
                rows={6}
                showCount
                maxLength={MESSAGE_MAX_LENGTH}
                placeholder={copy.form.messagePlaceholder}
                value={form.message}
                onChange={(event) => updateField("message")(event.target.value)}
                fieldClassName={styles.message}
              />
              <div className={styles.formFooter}>
                <Button
                  type="submit"
                  appearance="primary"
                  size="md"
                  pill
                  trailingIcon={<Icon name="arrow-right" size={14} />}
                >
                  {copy.form.submit}
                </Button>
              </div>
            </form>
          </AccountSection>

          <AccountSection title={copy.help.title} description={copy.help.description}>
            <ul className={styles.helpLinks}>
              {copy.help.links.map((link) => (
                <li key={link.label}>
                  <LinkButton
                    href={buildHref(link.to)}
                    className={styles.helpLink}
                    onClick={(event) => {
                      event.preventDefault();
                      goTo(link.to);
                    }}
                  >
                    <Icon name="info" size={14} />
                    {link.label}
                  </LinkButton>
                </li>
              ))}
            </ul>
            <h3 className={styles.responseTitle}>{copy.help.responseTitle}</h3>
            <dl className={styles.responseList}>
              {copy.help.response.map((item) => (
                <div key={item.priority}>
                  <dt>{item.priority}</dt>
                  <dd>{item.time}</dd>
                </div>
              ))}
            </dl>
          </AccountSection>
        </div>

        <AccountSection title={copy.requests.title} description={copy.requests.description} flush>
          <table className={styles.requestsTable}>
            <thead>
              <tr>
                <th scope="col">{copy.requests.columns.id}</th>
                <th scope="col">{copy.requests.columns.subject}</th>
                <th scope="col">{copy.requests.columns.topic}</th>
                <th scope="col">{copy.requests.columns.updated}</th>
                <th scope="col">{copy.requests.columns.status}</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((request) => (
                <tr key={request.id}>
                  <th scope="row" className={styles.requestId}>
                    {request.id}
                  </th>
                  <td className={styles.requestSubject}>{request.subject}</td>
                  <td>
                    <span className={styles.cellLabel}>{copy.requests.columns.topic}</span>
                    <span>{topicLabel(request.topic)}</span>
                  </td>
                  <td>
                    <span className={styles.cellLabel}>{copy.requests.columns.updated}</span>
                    <span>{request.updated ?? copy.requests.justNow}</span>
                  </td>
                  <td className={styles.requestStatus}>
                    <Badge tone={statusTones[request.status] ?? "neutral"}>
                      {copy.requests.statuses[request.status]}
                    </Badge>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </AccountSection>
      </div>

      <Modal
        open={successId !== null}
        title={copy.success.title}
        titleIcon="check"
        onClose={() => setSuccessId(null)}
        closeLabel={copy.success.done}
        maxWidth={480}
        footer={
          <Button appearance="primary" size="md" onClick={() => setSuccessId(null)}>
            {copy.success.done}
          </Button>
        }
      >
        <p className={styles.successText}>{copy.success.text.replace("{id}", successId ?? "")}</p>
      </Modal>
    </AccountPage>
  );
}
