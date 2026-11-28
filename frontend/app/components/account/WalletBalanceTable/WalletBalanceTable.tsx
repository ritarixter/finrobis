import { useEffect, useId, useRef, useState } from "react";

import { Button, DropdownItem, DropdownMenu, Icon } from "~/components/ui";

import styles from "./WalletBalanceTable.module.scss";

export interface WalletBalanceAsset {
  code: string;
  name: string;
  symbol?: string;
  icon?: string;
  balance: string;
  available: string;
  reserved: string;
  pending: string;
  eurValue: string;
  isZero: boolean;
}

export type WalletAssetAction = "trade" | "deposit" | "withdraw";

export interface WalletBalanceTableProps {
  title: string;
  assets: WalletBalanceAsset[];
  copy: WalletBalanceTableCopy;
  onAction: (action: WalletAssetAction, asset: WalletBalanceAsset) => void;
}

type WalletBalanceColumnKey = "balance" | "available" | "reserved" | "pending" | "eurValue";

export interface WalletBalanceTableCopy {
  assetHeader: string;
  actionHeader: string;
  columns: ReadonlyArray<{
    key: WalletBalanceColumnKey;
    label: string;
    description?: string;
  }>;
  emptyState: string;
  actionButton: string;
  actionMenuLabel: string;
  tradeAssetLabel: string;
  depositAction: string;
  withdrawAction: string;
}

export function WalletBalanceTable({ title, assets, copy, onAction }: WalletBalanceTableProps) {
  return (
    <section className={styles.section} aria-label={title}>
      <h3 className={styles.title}>{title}</h3>
      <div className={styles.tableScroller}>
        <table className={styles.table}>
          <colgroup>
            <col className={styles.assetColumn} />
            {copy.columns.map((column) => (
              <col key={column.key} className={styles.valueColumn} />
            ))}
            <col className={styles.actionsColumn} />
          </colgroup>
          <thead>
            <tr>
              <th scope="col">{copy.assetHeader}</th>
              {copy.columns.map((column) => (
                <th scope="col" key={column.key}>
                  <span className={styles.columnHeading}>
                    {column.label}
                    {column.description ? (
                      <Icon
                        name="info"
                        size={12}
                        className={styles.infoIcon}
                        title={column.description}
                        aria-label={column.description}
                      />
                    ) : null}
                  </span>
                </th>
              ))}
              <th scope="col">
                <span className={styles.srOnly}>{copy.actionHeader}</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {assets.map((asset) => (
              <BalanceRow key={asset.code} asset={asset} copy={copy} onAction={onAction} />
            ))}
            {assets.length === 0 ? (
              <tr>
                <td className={styles.emptyState} colSpan={7}>
                  {copy.emptyState}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}

interface BalanceRowProps {
  asset: WalletBalanceAsset;
  copy: WalletBalanceTableCopy;
  onAction: WalletBalanceTableProps["onAction"];
}

function BalanceRow({ asset, copy, onAction }: BalanceRowProps) {
  const [open, setOpen] = useState(false);
  const menuId = useId();
  const actionRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;

    const closeOnOutsideClick = (event: PointerEvent) => {
      if (!actionRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpen(false);
        actionRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
      }
    };

    document.addEventListener("pointerdown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  const selectAction = (action: WalletAssetAction) => {
    setOpen(false);
    onAction(action, asset);
  };
  const assetLabel = (template: string) => template.replace("{asset}", asset.code);

  return (
    <tr>
      <th scope="row" className={styles.assetCell}>
        <span className={`${styles.assetIcon} ${asset.icon ? styles.cryptoAssetIcon : ""}`}>
          {asset.icon ? (
            <img src={asset.icon} alt="" />
          ) : (
            <span aria-hidden="true">{asset.symbol}</span>
          )}
        </span>
        <span className={styles.assetIdentity}>
          <span className={styles.assetCode}>{asset.code}</span>
          <span className={styles.assetName}>{asset.name}</span>
        </span>
      </th>
      {copy.columns.map((column) => {
        const value = asset[column.key];
        const zeroValue = /^0(?:[,.]0+)?$/.test(value);

        return (
          <td
            key={column.key}
            className={`${styles.valueCell} ${zeroValue && column.key !== "eurValue" ? styles.mutedValue : ""}`}
          >
            {column.key === "pending" && value.startsWith("+") ? (
              <span className={styles.pendingValue}>{value}</span>
            ) : (
              value
            )}
          </td>
        );
      })}
      <td className={styles.actionCell}>
        <div className={styles.actionControl} ref={actionRef}>
          <Button
            appearance="secondary"
            size="xs"
            className={styles.actionButton}
            trailingIcon={
              <Icon name="chevron-down" size={12} className={open ? styles.chevronOpen : ""} />
            }
            aria-haspopup="menu"
            aria-expanded={open}
            aria-controls={menuId}
            onClick={() => setOpen((currentValue) => !currentValue)}
          >
            {copy.actionButton}
          </Button>
          {open ? (
            <DropdownMenu
              width={164}
              className={styles.menu}
              label={assetLabel(copy.actionMenuLabel)}
            >
              <div id={menuId}>
                <DropdownItem icon="trades" onClick={() => selectAction("trade")}>
                  {assetLabel(copy.tradeAssetLabel)}
                </DropdownItem>
                <DropdownItem icon="download" onClick={() => selectAction("deposit")}>
                  {copy.depositAction}
                </DropdownItem>
                <DropdownItem icon="upload" onClick={() => selectAction("withdraw")}>
                  {copy.withdrawAction}
                </DropdownItem>
              </div>
            </DropdownMenu>
          ) : null}
        </div>
      </td>
    </tr>
  );
}
