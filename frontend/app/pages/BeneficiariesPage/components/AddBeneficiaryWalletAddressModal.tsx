import { useRef, useState, type ChangeEvent } from "react";
import type { ContentType } from "~/constants/content_en";
import { FieldGrid, InputField, Modal, SelectField } from "~/components/ui";
import tetherIcon from "~/assets/ui-icons/usdt-token.svg";
import styles from "./AddBeneficiaryWalletAddressModal.module.scss";

type Copy = ContentType["pages"]["beneficiaries"]["addWalletAddressModal"];

export type NewWalletAddress = {
  nickname: string;
  currency: "USDT" | "BTC" | "ETH" | "BCH" | "LTC";
  network: string;
  address: string;
  walletType?: "HOSTED_WALLET" | "SELF_HOSTED_WALLET";
  beneficiaryName?: string;
  walletProvider?: string;
};

const emptyWallet: NewWalletAddress = {
  nickname: "",
  currency: "USDT",
  network: "ETHEREUM_ERC20",
  address: "",
};

export function AddBeneficiaryWalletAddressModal({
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
  onSave: (wallet: NewWalletAddress) => void;
  initialValue?: NewWalletAddress;
  title?: string;
}) {
  const formRef = useRef<HTMLFormElement>(null);
  const [wallet, setWallet] = useState<NewWalletAddress>({
    ...emptyWallet,
    ...initialValue,
  });

  const currencyOptions = [
    { value: "USDT", label: copy.currencies.usdt },
    { value: "BTC", label: copy.currencies.btc },
    { value: "ETH", label: copy.currencies.eth },
    { value: "BCH", label: copy.currencies.bch },
    { value: "LTC", label: copy.currencies.ltc },
  ];
  const networkOptions = getNetworkOptions(wallet.currency, copy);

  function update(key: "nickname" | "address" | "beneficiaryName" | "walletProvider") {
    return (event: ChangeEvent<HTMLInputElement>) => {
      setWallet((current) => ({ ...current, [key]: event.target.value }));
    };
  }

  function updateCurrency(event: ChangeEvent<HTMLSelectElement>) {
    const currency = event.target.value as NewWalletAddress["currency"];
    const firstNetwork = getNetworkOptions(currency, copy)[0].value;
    setWallet((current) => ({ ...current, currency, network: firstNetwork }));
  }

  function save() {
    if (!formRef.current?.reportValidity()) return;
    onSave(wallet);
    setWallet(emptyWallet);
  }

  return (
    <Modal
      open={open}
      title={title ?? copy.title}
      titleIcon="beneficiary-wallet"
      onClose={onClose}
      closeText={copy.close}
      closeLabel={copy.close}
      action={save}
      actionText={copy.save}
      maxWidth={720}
      className={styles.modal}
    >
      <form
        ref={formRef}
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <FieldGrid columns={1} className={styles.fields}>
          <InputField
            sizeVariant="large"
            label={copy.walletNickname}
            required
            value={wallet.nickname}
            onChange={update("nickname")}
          />
          <div className={styles.currencyField}>
            {wallet.currency === "USDT" ? (
              <span className={styles.currencyIcon} aria-hidden="true">
                <img src={tetherIcon} alt="" />
              </span>
            ) : null}
            <SelectField
              sizeVariant="large"
              className={wallet.currency === "USDT" ? styles.withCurrencyIcon : ""}
              label={copy.currency}
              required
              value={wallet.currency}
              onChange={updateCurrency}
              options={currencyOptions}
            />
          </div>
          <SelectField
            sizeVariant="large"
            label={copy.network}
            required
            value={wallet.network}
            onChange={(event) =>
              setWallet((current) => ({ ...current, network: event.target.value }))
            }
            options={networkOptions}
          />
          <InputField
            sizeVariant="large"
            label={copy.walletAddress}
            required
            value={wallet.address}
            onChange={update("address")}
          />
        </FieldGrid>
        <div className={styles.travelRuleSection}>
          <FieldGrid columns={2} className={styles.travelRuleFields}>
            <SelectField
              sizeVariant="large"
              label={copy.travelRule.walletType}
              required
              value={wallet.walletType ?? ""}
              onChange={(event) => {
                const walletType = event.target.value as NewWalletAddress["walletType"];
                setWallet((current) => ({
                  ...current,
                  walletType,
                  ...(walletType !== "HOSTED_WALLET"
                    ? { beneficiaryName: "", walletProvider: "" }
                    : {}),
                }));
              }}
              options={[
                { value: "", label: copy.travelRule.selectWalletType },
                { value: "HOSTED_WALLET", label: copy.travelRule.walletTypes.hosted },
                { value: "SELF_HOSTED_WALLET", label: copy.travelRule.walletTypes.selfHosted },
              ]}
            />
            {wallet.walletType === "HOSTED_WALLET" ? (
              <>
                <InputField
                  sizeVariant="large"
                  label={copy.travelRule.beneficiaryName}
                  required
                  value={wallet.beneficiaryName ?? ""}
                  onChange={update("beneficiaryName")}
                />
                <InputField
                  sizeVariant="large"
                  label={copy.travelRule.walletProvider}
                  required
                  value={wallet.walletProvider ?? ""}
                  onChange={update("walletProvider")}
                  fieldClassName={styles.walletProviderField}
                />
              </>
            ) : null}
          </FieldGrid>
        </div>
      </form>
    </Modal>
  );
}

function getNetworkOptions(currency: NewWalletAddress["currency"], copy: Copy) {
  switch (currency) {
    case "USDT":
      return [
        { value: "ETHEREUM_ERC20", label: copy.networks.ethereumErc20 },
        { value: "TRON_TRC20", label: copy.networks.tronTrc20 },
      ];
    case "BTC":
      return [{ value: "BITCOIN", label: copy.networks.bitcoin }];
    case "ETH":
      return [{ value: "ETHEREUM", label: copy.networks.ethereum }];
    case "BCH":
      return [{ value: "BITCOIN_CASH", label: copy.networks.bitcoinCash }];
    case "LTC":
      return [{ value: "LITECOIN", label: copy.networks.litecoin }];
  }
}
