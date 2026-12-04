import { useState, type FormEvent } from "react";
import { AccountPage } from "~/components/account";
import { Badge, FieldGrid, InputField, SaveButton } from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import styles from "./AccountSettingsPage.module.scss";

const currencies = [
  { code: "ETH", key: "eth" },
  { code: "USDT", key: "usdt" },
  { code: "BCH", key: "bch" },
  { code: "BTC", key: "btc" },
  { code: "LTC", key: "ltc" },
] as const;

export function AccountSettingsPage() {
  const { content, buildHref } = useLang();
  const copy = content.pages.accountSettings;
  const feeColumns = [
    { key: "feePercent", label: copy.feeColumns.feePercent },
    { key: "feeFixed", label: copy.feeColumns.feeFixed },
    { key: "creditFeePercent", label: copy.feeColumns.creditFeePercent },
    { key: "creditFeeFixed", label: copy.feeColumns.creditFeeFixed },
    { key: "debitFeePercent", label: copy.feeColumns.debitFeePercent },
    { key: "debitFeeFixed", label: copy.feeColumns.debitFeeFixed },
  ] as const;
  const [form, setForm] = useState({
    firstName: "Name",
    lastName: "LastName",
    email: "for@example.com",
    phoneNumber: "",
    address: "",
    position: "",
    companyName: "",
    companyRegistrationNumber: "",
  });

  const updateField = (field: keyof typeof form) => (value: string) => {
    setForm((current) => ({ ...current, [field]: value }));
  };

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
  };

  return (
    <AccountPage title={copy.title} showBack backTo={buildHref("/account")}>
      <div className={styles.settingsSections}>
        <section className={styles.profileCard} aria-label={copy.profile}>
          <form onSubmit={handleSubmit}>
            <FieldGrid columns={2} className={styles.profileFields}>
              <InputField
                id="account-settings-first-name"
                label={copy.firstName}
                required
                sizeVariant="large"
                value={form.firstName}
                onChange={(event) => updateField("firstName")(event.target.value)}
              />
              <InputField
                id="account-settings-last-name"
                label={copy.lastName}
                required
                sizeVariant="large"
                value={form.lastName}
                onChange={(event) => updateField("lastName")(event.target.value)}
              />
              <InputField
                id="account-settings-email"
                label={copy.email}
                required
                sizeVariant="large"
                type="email"
                value={form.email}
                onChange={(event) => updateField("email")(event.target.value)}
              />
              <InputField
                id="account-settings-phone"
                label={copy.phoneNumber}
                sizeVariant="large"
                type="tel"
                autoComplete="tel"
                value={form.phoneNumber}
                onChange={(event) => updateField("phoneNumber")(event.target.value)}
              />
              <InputField
                id="account-settings-address"
                label={copy.address}
                sizeVariant="large"
                value={form.address}
                onChange={(event) => updateField("address")(event.target.value)}
                fieldClassName={styles.addressField}
              />
              <InputField
                id="account-settings-position"
                label={copy.position}
                sizeVariant="large"
                value={form.position}
                onChange={(event) => updateField("position")(event.target.value)}
              />
              <InputField
                id="account-settings-company-name"
                label={copy.companyName}
                sizeVariant="large"
                placeholder={copy.companyNamePlaceholder}
                value={form.companyName}
                onChange={(event) => updateField("companyName")(event.target.value)}
              />
              <InputField
                id="account-settings-registration-number"
                label={copy.companyRegistrationNumber}
                required
                sizeVariant="large"
                value={form.companyRegistrationNumber}
                onChange={(event) => updateField("companyRegistrationNumber")(event.target.value)}
              />
            </FieldGrid>
            <div className={styles.formFooter}>
              <div className={styles.verificationField}>
                <span>{copy.verification}</span>
                <Badge tone="verified">{copy.verified}</Badge>
              </div>
              <SaveButton type="submit">{copy.save}</SaveButton>
            </div>
          </form>
        </section>

        <section className={styles.feesCard} aria-labelledby="account-settings-fees">
          <h1 id="account-settings-fees" className={styles.cardTitle}>
            {copy.fees}
          </h1>
          <h2 className={styles.feeGroupTitle}>{copy.trading}</h2>
          <div className={styles.tableScroller}>
            <table className={styles.feeTable}>
              <thead>
                <tr>
                  <th scope="col">{copy.feeColumns.currency}</th>
                  <th scope="col">{copy.feeColumns.feePercent}</th>
                  <th scope="col">{copy.feeColumns.feeFixed}</th>
                  <th scope="col">{copy.feeColumns.creditFeePercent}</th>
                  <th scope="col">{copy.feeColumns.creditFeeFixed}</th>
                  <th scope="col">{copy.feeColumns.debitFeePercent}</th>
                  <th scope="col">{copy.feeColumns.debitFeeFixed}</th>
                </tr>
              </thead>
              <tbody>
                {currencies.map(({ code, key }) => (
                  <tr key={code}>
                    <th scope="row">
                      <span className={styles.currencyCode}>{code}</span>
                      <span className={styles.currencyName}>{copy.currencies[key]}</span>
                    </th>
                    {feeColumns.map(({ key, label }) => (
                      <td key={key}>
                        <span className={styles.mobileFeeLabel}>{label}</span>
                        <span>—</span>
                      </td>
                    ))}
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
