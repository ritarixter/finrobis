import { useMemo, useState } from "react";
import { useNavigate } from "react-router";

import {
  AccountPage,
  WalletBalanceTable,
  type WalletAssetAction,
  type WalletBalanceAsset,
} from "~/components/account";
import { ActionButton, InputField, Switch } from "~/components/ui";
import { content_en } from "~/constants/content_en";

import styles from "./account.wallets.module.scss";

const wallets = content_en.pages.wallets;
const fiatAssets = wallets.balances.fiat.assets;
const cryptoAssets = wallets.balances.crypto.assets;

function filterAssets(
  assets: WalletBalanceAsset[],
  normalizedSearch: string,
  hideZeroBalances: boolean
) {
  return assets.filter((asset) => {
    const matchesSearch =
      !normalizedSearch ||
      asset.code.toLowerCase().includes(normalizedSearch) ||
      asset.name.toLowerCase().includes(normalizedSearch);

    return matchesSearch && (!hideZeroBalances || !asset.isZero);
  });
}

export default function WalletsPage() {
  const [search, setSearch] = useState("");
  const [hideZeroBalances, setHideZeroBalances] = useState(false);
  const navigate = useNavigate();
  const normalizedSearch = search.trim().toLowerCase();

  const visibleFiatAssets = useMemo(
    () => filterAssets(fiatAssets, normalizedSearch, hideZeroBalances),
    [hideZeroBalances, normalizedSearch]
  );
  const visibleCryptoAssets = useMemo(
    () => filterAssets(cryptoAssets, normalizedSearch, hideZeroBalances),
    [hideZeroBalances, normalizedSearch]
  );

  const goTo = (path: string) => {
    void navigate(path);
  };

  const handleAssetAction = (action: WalletAssetAction) => {
    const destinations: Record<WalletAssetAction, string> = {
      trade: "/account/trades",
      deposit: "/account/payments/deposit",
      withdraw: "/account/payments/withdrawal",
    };
    goTo(destinations[action]);
  };

  return (
    <AccountPage
      title={wallets.title}
      actions={
        <>
          <ActionButton appearance="primary" trailingArrow onClick={() => goTo("/account/trades")}>
            {wallets.actions.trade}
          </ActionButton>
          <ActionButton icon="download" onClick={() => goTo("/account/payments/deposit")}>
            {wallets.actions.deposit}
          </ActionButton>
          <ActionButton icon="upload" onClick={() => goTo("/account/payments/withdrawal")}>
            {wallets.actions.withdraw}
          </ActionButton>
        </>
      }
    >
      <section className={styles.summary} aria-label={wallets.summary.ariaLabel}>
        {wallets.summary.items.map((summary) => (
          <article className={styles.summaryCard} key={summary.label}>
            <h2>{summary.label}</h2>
            <p>
              <strong>{summary.value}</strong>
              <span>{summary.currency}</span>
            </p>
          </article>
        ))}
      </section>

      <section className={styles.balances} aria-labelledby="balances-heading">
        <div className={styles.balancesHeader}>
          <h2 id="balances-heading">{wallets.balances.heading}</h2>
          <div className={styles.balanceFilters}>
            <InputField
              type="search"
              leadingIcon="search"
              placeholder={wallets.balances.searchPlaceholder}
              aria-label={wallets.balances.searchAriaLabel}
              value={search}
              onChange={(event) => setSearch(event.currentTarget.value)}
              fieldClassName={styles.searchField}
              className={styles.searchInput}
            />
            <Switch
              label={wallets.balances.hideZeroBalances}
              checked={hideZeroBalances}
              onChange={(event) => setHideZeroBalances(event.currentTarget.checked)}
              className={styles.zeroBalanceSwitch}
            />
          </div>
        </div>
        <div className={styles.tables}>
          <WalletBalanceTable
            title={wallets.balances.fiat.title}
            assets={visibleFiatAssets}
            copy={wallets.balances.table}
            onAction={handleAssetAction}
          />
          <WalletBalanceTable
            title={wallets.balances.crypto.title}
            assets={visibleCryptoAssets}
            copy={wallets.balances.table}
            onAction={handleAssetAction}
          />
        </div>
        <p className={styles.filterStatus} aria-live="polite">
          {search || hideZeroBalances
            ? wallets.balances.resultCount.replace(
                "{count}",
                String(visibleFiatAssets.length + visibleCryptoAssets.length)
              )
            : null}
        </p>
      </section>
    </AccountPage>
  );
}
