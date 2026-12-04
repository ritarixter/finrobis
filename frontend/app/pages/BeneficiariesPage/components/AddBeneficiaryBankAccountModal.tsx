import { useState, type ChangeEvent } from "react";
import type { ContentType } from "~/constants/content_en";
import { FieldGrid, InputField, Modal, SelectField, TextareaField } from "~/components/ui";
import bankIcon from "~/assets/images/icons/banks.svg";
import styles from "./AddBeneficiaryBankAccountModal.module.scss";

type Copy = ContentType["pages"]["beneficiaries"]["addBankAccount"];

export type NewBankAccount = {
  nickname: string;
  beneficiaryName: string;
  beneficiaryAddress: string;
  beneficiaryCountry: string;
  bankName: string;
  swift: string;
  bankAddress: string;
  bankCountry: string;
  currency: string;
  iban: string;
  additionalInfo: string;
};

const emptyAccount: NewBankAccount = {
  nickname: "",
  beneficiaryName: "",
  beneficiaryAddress: "",
  beneficiaryCountry: "",
  bankName: "",
  swift: "",
  bankAddress: "",
  bankCountry: "",
  currency: "EUR",
  iban: "",
  additionalInfo: "",
};

export function AddBeneficiaryBankAccountModal({
  open,
  copy,
  onClose,
  onSave,
  initialValue,
  title,
}: {
  open: boolean;
  copy: Copy;
  onClose: () => void;
  onSave: (account: NewBankAccount) => void;
  initialValue?: NewBankAccount;
  title?: string;
}) {
  const [account, setAccount] = useState<NewBankAccount>(initialValue ?? emptyAccount);
  const update =
    (key: keyof NewBankAccount) =>
    (event: ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
      setAccount((current) => ({ ...current, [key]: event.target.value }));
    };

  const countryOptions = [
    { value: "DE", label: copy.countries.germany },
    { value: "AT", label: copy.countries.austria },
    { value: "CH", label: copy.countries.switzerland },
    { value: "GB", label: copy.countries.unitedKingdom },
    { value: "US", label: copy.countries.unitedStates },
    { value: "OTHER", label: copy.countries.other },
  ];
  const currencyOptions = [
    { value: "EUR", label: copy.currencies.eur },
    { value: "USD", label: copy.currencies.usd },
    { value: "GBP", label: copy.currencies.gbp },
    { value: "CHF", label: copy.currencies.chf },
  ];

  function save() {
    const form = document.getElementById(
      "add-beneficiary-bank-account-form"
    ) as HTMLFormElement | null;
    if (!form?.reportValidity()) return;
    onSave(account);
    setAccount(emptyAccount);
  }

  return (
    <Modal
      open={open}
      title={title ?? copy.title}
      titleIcon={<img src={bankIcon} alt="" />}
      onClose={onClose}
      closeText={copy.close}
      closeLabel={copy.close}
      action={save}
      actionText={copy.save}
      maxWidth={760}
      className={styles.modal}
    >
      <form
        id="add-beneficiary-bank-account-form"
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <p className={styles.hint}>{copy.hint}</p>
        <FieldGrid columns={2} className={styles.fields}>
          <InputField
            label={copy.nickname}
            placeholder={copy.placeholder}
            required
            value={account.nickname}
            onChange={update("nickname")}
          />
          <InputField
            label={copy.beneficiaryName}
            placeholder={copy.placeholder}
            required
            value={account.beneficiaryName}
            onChange={update("beneficiaryName")}
          />
          <InputField
            fieldClassName={styles.fullWidth}
            label={copy.beneficiaryAddress}
            placeholder={copy.placeholder}
            required
            value={account.beneficiaryAddress}
            onChange={update("beneficiaryAddress")}
          />
          <SelectField
            fieldClassName={styles.fullWidth}
            label={copy.beneficiaryCountry}
            required
            value={account.beneficiaryCountry}
            onChange={update("beneficiaryCountry")}
            options={countryOptions}
            placeholder={copy.selectCountry}
          />
          <InputField
            label={copy.bankName}
            placeholder={copy.placeholder}
            required
            value={account.bankName}
            onChange={update("bankName")}
          />
          <InputField
            label={copy.swift}
            placeholder={copy.placeholder}
            required
            value={account.swift}
            onChange={update("swift")}
          />
          <InputField
            fieldClassName={styles.fullWidth}
            label={copy.bankAddress}
            placeholder={copy.placeholder}
            required
            value={account.bankAddress}
            onChange={update("bankAddress")}
          />
          <SelectField
            label={copy.bankCountry}
            required
            value={account.bankCountry}
            onChange={update("bankCountry")}
            options={countryOptions}
            placeholder={copy.selectCountry}
          />
          <SelectField
            label={copy.currency}
            required
            value={account.currency}
            onChange={update("currency")}
            options={currencyOptions}
          />
          <InputField
            fieldClassName={styles.fullWidth}
            label={copy.iban}
            placeholder={copy.placeholder}
            required
            value={account.iban}
            onChange={update("iban")}
          />
          <TextareaField
            fieldClassName={styles.fullWidth}
            label={copy.additionalInfo}
            value={account.additionalInfo}
            onChange={update("additionalInfo")}
            rows={3}
          />
        </FieldGrid>
      </form>
    </Modal>
  );
}
