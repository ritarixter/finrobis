import { useState, type FormEvent } from "react";

import { AccountPage, AccountSection } from "~/components/account";
import {
  ActionButton,
  Badge,
  FieldGrid,
  Icon,
  InputField,
  Modal,
  SaveButton,
  SelectField,
  Switch,
} from "~/components/ui";
import { useLang } from "~/hooks/useLang";

import styles from "./AccountProfilePage.module.scss";

const PASSWORD_RULE = /^(?=.*\d)(?=.*[^A-Za-z0-9]).{12,}$/;

const emptyPasswordForm = { current: "", next: "", confirm: "" };

export function AccountProfilePage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.accountProfile;

  const [form, setForm] = useState({
    firstName: "Name",
    lastName: "LastName",
    email: "for@example.com",
    phone: "",
    language: "en",
    timezone: "Europe/Berlin",
  });
  const [saved, setSaved] = useState(false);
  const [twoFactor, setTwoFactor] = useState(true);
  const [withdrawalConfirmation, setWithdrawalConfirmation] = useState(true);
  const [notifications, setNotifications] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(copy.notifications.items.map((item) => [item.key, item.defaultEnabled]))
  );
  const [sessionIds, setSessionIds] = useState(() =>
    copy.sessions.items.map((session) => session.id)
  );
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [passwordForm, setPasswordForm] = useState(emptyPasswordForm);
  const [passwordTouched, setPasswordTouched] = useState(false);
  const [passwordChanged, setPasswordChanged] = useState(false);

  const fullName = `${form.firstName} ${form.lastName}`.trim();
  const initials = `${form.firstName.charAt(0)}${form.lastName.charAt(0)}`.toUpperCase();
  const sessions = copy.sessions.items.filter((session) => sessionIds.includes(session.id));
  const otherSessions = sessions.filter((session) => !session.current);

  const updateField = (field: keyof typeof form) => (value: string) => {
    setSaved(false);
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaved(true);
  };

  const passwordTooShort = passwordForm.next.length > 0 && !PASSWORD_RULE.test(passwordForm.next);
  const passwordMismatch =
    passwordForm.confirm.length > 0 && passwordForm.confirm !== passwordForm.next;
  const passwordValid =
    passwordForm.current.length > 0 &&
    PASSWORD_RULE.test(passwordForm.next) &&
    passwordForm.confirm === passwordForm.next;

  const closePasswordModal = () => {
    setPasswordOpen(false);
    setPasswordForm(emptyPasswordForm);
    setPasswordTouched(false);
  };

  const submitPassword = () => {
    setPasswordTouched(true);
    if (!passwordValid) return;
    setPasswordChanged(true);
    closePasswordModal();
  };

  const summaryItems = [
    { label: copy.summary.accountId, value: "FB-000000" },
    { label: copy.summary.company, value: copy.summary.companyValue },
    { label: copy.summary.memberSince, value: copy.summary.memberSinceValue },
    { label: copy.summary.lastLogin, value: copy.summary.lastLoginValue },
  ];

  return (
    <AccountPage
      title={copy.title}
      showBack
      backTo={buildHref("/account/wallets")}
      accountName={fullName || undefined}
    >
      <div className={styles.page}>
        <section className={styles.summary} aria-label={copy.title}>
          <div className={styles.identity}>
            <span className={styles.avatar} aria-hidden="true">
              {initials || "?"}
            </span>
            <div className={styles.identityCopy}>
              <h1>{fullName}</h1>
              <p>{form.email}</p>
              <div className={styles.identityBadges}>
                <Badge tone="verified">
                  <Icon name="shield-check" size={12} />
                  {copy.summary.verified}
                </Badge>
                <Badge tone="neutral">{copy.summary.role}</Badge>
              </div>
            </div>
          </div>
          <dl className={styles.summaryMeta}>
            {summaryItems.map((item) => (
              <div key={item.label}>
                <dt>{item.label}</dt>
                <dd>{item.value}</dd>
              </div>
            ))}
          </dl>
        </section>

        <div className={styles.columns}>
          <AccountSection title={copy.personal.title} description={copy.personal.description}>
            <form className={styles.personalForm} onSubmit={handleSubmit}>
              <FieldGrid columns={2} className={styles.fields}>
                <InputField
                  id="profile-first-name"
                  label={copy.personal.firstName}
                  required
                  sizeVariant="large"
                  autoComplete="given-name"
                  value={form.firstName}
                  onChange={(event) => updateField("firstName")(event.target.value)}
                />
                <InputField
                  id="profile-last-name"
                  label={copy.personal.lastName}
                  required
                  sizeVariant="large"
                  autoComplete="family-name"
                  value={form.lastName}
                  onChange={(event) => updateField("lastName")(event.target.value)}
                />
                <InputField
                  id="profile-email"
                  label={copy.personal.email}
                  required
                  type="email"
                  sizeVariant="large"
                  autoComplete="email"
                  helperText={copy.personal.emailHint}
                  value={form.email}
                  onChange={(event) => updateField("email")(event.target.value)}
                />
                <InputField
                  id="profile-phone"
                  label={copy.personal.phone}
                  type="tel"
                  sizeVariant="large"
                  autoComplete="tel"
                  placeholder={copy.personal.phonePlaceholder}
                  value={form.phone}
                  onChange={(event) => updateField("phone")(event.target.value)}
                />
                <SelectField
                  id="profile-language"
                  label={copy.personal.language}
                  sizeVariant="large"
                  options={copy.personal.languages}
                  value={form.language}
                  onChange={(event) => updateField("language")(event.target.value)}
                />
                <SelectField
                  id="profile-timezone"
                  label={copy.personal.timezone}
                  sizeVariant="large"
                  options={copy.personal.timezones}
                  value={form.timezone}
                  onChange={(event) => updateField("timezone")(event.target.value)}
                />
              </FieldGrid>
              <div className={styles.formFooter}>
                <span className={styles.savedNote} role="status">
                  {saved ? (
                    <>
                      <Icon name="check" size={14} />
                      {copy.personal.saved}
                    </>
                  ) : null}
                </span>
                <SaveButton type="submit">{copy.personal.save}</SaveButton>
              </div>
            </form>
          </AccountSection>

          <div className={styles.sideColumn}>
            <AccountSection
              title={copy.security.title}
              description={copy.security.description}
              flush
            >
              <ul className={styles.settingList}>
                <li className={styles.settingRow}>
                  <span className={styles.settingIcon} aria-hidden="true">
                    <Icon name="lock" size={16} />
                  </span>
                  <div className={styles.settingCopy}>
                    <strong>{copy.security.password}</strong>
                    <span role="status">
                      {passwordChanged ? copy.passwordModal.success : copy.security.passwordHint}
                    </span>
                  </div>
                  <ActionButton size="sm" onClick={() => setPasswordOpen(true)}>
                    {copy.security.changePassword}
                  </ActionButton>
                </li>
                <li className={styles.settingRow}>
                  <span className={styles.settingIcon} aria-hidden="true">
                    <Icon name="shield-check" size={16} />
                  </span>
                  <div className={styles.settingCopy}>
                    <strong id="profile-2fa-label">{copy.security.twoFactor}</strong>
                    <span>{copy.security.twoFactorHint}</span>
                  </div>
                  <Switch
                    label={twoFactor ? copy.security.enabled : copy.security.disabled}
                    labelPosition="start"
                    aria-labelledby="profile-2fa-label"
                    checked={twoFactor}
                    onChange={(event) => setTwoFactor(event.target.checked)}
                    className={styles.switch}
                  />
                </li>
                <li className={styles.settingRow}>
                  <span className={styles.settingIcon} aria-hidden="true">
                    <Icon name="mail" size={16} />
                  </span>
                  <div className={styles.settingCopy}>
                    <strong id="profile-withdrawal-label">
                      {copy.security.withdrawalConfirmation}
                    </strong>
                    <span>{copy.security.withdrawalConfirmationHint}</span>
                  </div>
                  <Switch
                    label={withdrawalConfirmation ? copy.security.enabled : copy.security.disabled}
                    labelPosition="start"
                    aria-labelledby="profile-withdrawal-label"
                    checked={withdrawalConfirmation}
                    onChange={(event) => setWithdrawalConfirmation(event.target.checked)}
                    className={styles.switch}
                  />
                </li>
              </ul>
            </AccountSection>

            <AccountSection
              title={copy.notifications.title}
              description={copy.notifications.description}
            >
              <ul className={styles.notificationList}>
                {copy.notifications.items.map((item) => (
                  <li key={item.key}>
                    <Switch
                      label={item.label}
                      labelPosition="start"
                      checked={notifications[item.key] ?? false}
                      onChange={(event) =>
                        setNotifications((current) => ({
                          ...current,
                          [item.key]: event.target.checked,
                        }))
                      }
                      className={styles.notificationSwitch}
                    />
                  </li>
                ))}
              </ul>
            </AccountSection>
          </div>
        </div>

        <AccountSection
          title={copy.sessions.title}
          description={copy.sessions.description}
          flush
          action={
            otherSessions.length > 0 ? (
              <ActionButton
                size="sm"
                icon="logout"
                onClick={() =>
                  setSessionIds(sessions.filter((session) => session.current).map((s) => s.id))
                }
              >
                {copy.sessions.signOutAll}
              </ActionButton>
            ) : null
          }
        >
          <ul className={styles.sessionList}>
            {sessions.map((session) => (
              <li key={session.id} className={styles.sessionRow}>
                <span className={styles.settingIcon} aria-hidden="true">
                  <Icon name="monitor" size={16} />
                </span>
                <div className={styles.settingCopy}>
                  <strong>{session.device}</strong>
                  <span>
                    {session.location} · {session.lastActive}
                  </span>
                </div>
                {session.current ? (
                  <Badge tone="available" dot>
                    {copy.sessions.current}
                  </Badge>
                ) : (
                  <ActionButton
                    size="sm"
                    aria-label={`${copy.sessions.signOut}: ${session.device}`}
                    onClick={() =>
                      setSessionIds((current) => current.filter((id) => id !== session.id))
                    }
                  >
                    {copy.sessions.signOut}
                  </ActionButton>
                )}
              </li>
            ))}
          </ul>
          {otherSessions.length === 0 ? (
            <p className={styles.emptySessions}>{copy.sessions.empty}</p>
          ) : null}
        </AccountSection>
      </div>

      <Modal
        open={passwordOpen}
        title={copy.passwordModal.title}
        titleIcon="lock"
        onClose={closePasswordModal}
        closeText={copy.passwordModal.cancel}
        closeLabel={copy.passwordModal.close}
        action={submitPassword}
        actionText={copy.passwordModal.submit}
        maxWidth={520}
      >
        <form
          className={styles.passwordForm}
          onSubmit={(event) => {
            event.preventDefault();
            submitPassword();
          }}
        >
          <InputField
            id="profile-password-current"
            label={copy.passwordModal.current}
            type="password"
            required
            sizeVariant="large"
            autoComplete="current-password"
            value={passwordForm.current}
            onChange={(event) =>
              setPasswordForm((current) => ({ ...current, current: event.target.value }))
            }
          />
          <InputField
            id="profile-password-new"
            label={copy.passwordModal.next}
            type="password"
            required
            sizeVariant="large"
            autoComplete="new-password"
            helperText={copy.passwordModal.nextHint}
            error={
              passwordTooShort || (passwordTouched && !PASSWORD_RULE.test(passwordForm.next))
                ? copy.passwordModal.tooShort
                : undefined
            }
            value={passwordForm.next}
            onChange={(event) =>
              setPasswordForm((current) => ({ ...current, next: event.target.value }))
            }
          />
          <InputField
            id="profile-password-confirm"
            label={copy.passwordModal.confirm}
            type="password"
            required
            sizeVariant="large"
            autoComplete="new-password"
            error={passwordMismatch ? copy.passwordModal.mismatch : undefined}
            value={passwordForm.confirm}
            onChange={(event) =>
              setPasswordForm((current) => ({ ...current, confirm: event.target.value }))
            }
          />
          <button type="submit" hidden />
        </form>
      </Modal>
    </AccountPage>
  );
}
