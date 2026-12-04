import { useRef, useState } from "react";
import { Modal, InputField, SelectField } from "~/components/ui";
import { useLang } from "~/hooks/useLang";
import styles from "./RequestNewMemberModal.module.scss";

interface RequestNewMemberModalProps {
  open: boolean;
  onClose: () => void;
}

export function RequestNewMemberModal({ open, onClose }: RequestNewMemberModalProps) {
  const { content } = useLang();
  const copy = content.pages.yourAccounts.requestModal;
  const formRef = useRef<HTMLFormElement>(null);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [companyName, setCompanyName] = useState("");
  const [role, setRole] = useState("");

  const canSend = Boolean(
    firstName.trim() &&
      lastName.trim() &&
      email.trim() &&
      companyName.trim() &&
      role
  );

  const handleClose = () => {
    setFirstName("");
    setLastName("");
    setEmail("");
    setCompanyName("");
    setRole("");
    onClose();
  };

  return (
    <Modal
      open={open}
      title={copy.title}
      onClose={handleClose}
      closeText={copy.close}
      closeLabel={copy.close}
      action={() => formRef.current?.requestSubmit()}
      actionText={copy.sendRequest}
      actionDisabled={!canSend}
      maxWidth={720}
      className={styles.modal}
    >
      <form
        ref={formRef}
        className={styles.fields}
        onSubmit={(event) => {
          event.preventDefault();
          handleClose();
        }}
      >
        <InputField
          id="request-member-first-name"
          label={copy.firstName}
          required
          sizeVariant="large"
          value={firstName}
          onChange={(event) => setFirstName(event.target.value)}
        />
        <InputField
          id="request-member-last-name"
          label={copy.lastName}
          required
          sizeVariant="large"
          value={lastName}
          onChange={(event) => setLastName(event.target.value)}
        />
        <InputField
          id="request-member-email"
          label={copy.emailAddress}
          type="email"
          required
          sizeVariant="large"
          value={email}
          onChange={(event) => setEmail(event.target.value)}
        />
        <InputField
          id="request-member-company"
          label={copy.companyName}
          required
          sizeVariant="large"
          value={companyName}
          onChange={(event) => setCompanyName(event.target.value)}
        />
        <SelectField
          id="request-member-role"
          label={copy.role}
          required
          sizeVariant="large"
          value={role}
          onChange={(event) => setRole(event.target.value)}
          placeholder={copy.selectRole}
          options={[{ value: "trader", label: content.pages.yourAccounts.trader }]}
        />
      </form>
    </Modal>
  );
}
