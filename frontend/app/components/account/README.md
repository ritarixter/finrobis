# Personal account layout

All personal-account routes live under `/account` and reuse the persistent
`AccountLayout`. A route page supplies only its page-level configuration and
content through `AccountPage`.

```tsx
import { AccountPage } from "~/components/account";
import { ActionButton } from "~/components/ui";

export default function ExamplePage() {
  return (
    <AccountPage
      title="Example"
      showBack
      backTo="/account/wallets"
      actions={
        <>
          <ActionButton>First action</ActionButton>
          <ActionButton appearance="primary">Main action</ActionButton>
        </>
      }
    >
      <h1>Example</h1>
    </AccountPage>
  );
}
```

The action group accepts one to three UI Kit controls. `showBack` is optional;
use `backTo` for a stable route or `onBack` for custom navigation. There are no
fixed default actions: each page must pass its own controls through `actions`.

Do not mount `AccountLayout` in individual page files. It belongs to the parent
`account` route so its sidebar state and transition survive route changes.

## Content sections

`AccountSection` is the standard content card for account pages (Information,
Profile, Support): a bordered card with a header (`title`, optional
`description` and an `action` slot) and a padded body.

```tsx
<AccountSection
  title="Active sessions"
  description="Devices currently signed in"
  action={<ActionButton>Sign out others</ActionButton>}
  flush
>
  <ul>…</ul>
</AccountSection>
```

- `flush` removes body padding for edge-to-edge lists and tables.
- `bodyClassName` adds layout classes to the body.
- Other HTML attributes are passed to the `<section>`, which is labelled by its
  heading.

## Legal documents

`LegalDocumentPage` renders a legal document (heading, intro paragraphs and an
accordion of sections) inside `AccountPage`. Pass its texts from
`content_en.pages.accountTerms` / `accountPrivacy`; `defaultOpenIndex` opens a
section initially (`-1` keeps all closed). Routes: `/account/terms`,
`/account/privacy`, linked from the account footer.
