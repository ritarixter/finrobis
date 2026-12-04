# Finorbis UI Kit

The UI Kit implements the reusable application controls from Figma nodes
`115:4078`, `115:4431`, and `127:5794`. Import public APIs only from:

```tsx
import {
  Badge,
  Button,
  CodeInput,
  DateField,
  DropdownItem,
  DropdownMenu,
  FieldGrid,
  Icon,
  IconButton,
  InputField,
  Modal,
  NavigationButton,
  SaveButton,
  SelectField,
  Switch,
  Tabs,
  TextareaField,
  TradeButton,
} from "~/components/ui";
```

## Components

- `Button`: `appearance` = `primary | secondary | ghost | filled | danger | max | back`;
  `size` = `xs | sm | md | lg`; supports icons, full width, `pill`, active,
  loading, and disabled. The `max` appearance is the compact 39×26 lime text
  action used inside amount fields; `back` is the shared 94×40 account Back
  control. The legacy `ThemeButton` API remains supported.
- `TradeButton`: reusable primary Trade action with `standard` (144×40) and
  `compact` (100×40) variants; use `disabled` for the reduced-opacity state.
- `SaveButton`: reusable lime Save action with a pill shape; provide the
  localized label as children. It uses the shared Button interaction states
  and forwards standard button props.
- `IconButton`: icon action with configurable control and icon sizes and
  `circle | rounded` shape. `label` is required for accessibility.
- `NavigationButton`: full-width sidebar item with icon, active, expanded,
  and badge states.
- `ActionButton`: action/tab/pill variants from the application screens;
  optional `iconSize` controls the leading icon dimensions; `size="sm"` uses
  a 32px height for compact filters and pagination.
- `LinkButton` and `SortButton`: inline references and table sorting.
  `LinkButton active` renders the current-page state (accent + underline).
- `InputField`, `SelectField`, `TextareaField`, `DateField`: fluid-width
  labeled fields with helper, required, action, error, focus, hover, and
  disabled states. `InputField controlSize="lg"` gives the 46px auth-form
  variant (14px label and value). `InputField` and `SelectField` support
  `sizeVariant="large"` (account forms and modals) and `sizeVariant="compact"`
  (filters).
- `SelectField` renders a custom dropdown (combobox button + listbox in a
  portal, flips upward near the viewport edge, keyboard: arrows, Home/End,
  Enter/Space, Escape, type-ahead). A visually hidden native `<select>` keeps
  `name`, `required` validation, `ref` and `onChange(event)` working. Style the
  visible control from a page via `className` or
  `.yourField [data-ui-select-trigger]`, never via a `select` tag selector.
- `FieldGrid`: responsive 1–3 column field layout; collapses to one column.
- `Switch`: controlled or uncontrolled native checkbox with a visual switch.
- `DropdownMenu` and `DropdownItem`: account/action menus. Menu header/items
  accept external layout classes; item icon size is configurable.
- `Tabs`: `segmented | underline | group | filter | balance`; controlled or
  uncontrolled, keyboard accessible, optionally full width. `balance` is the
  compact Crypto/Fiat currency selector.
- `CodeInput`: configurable OTP length with paste, arrows, backspace,
  controlled/uncontrolled values, and completion callback.
- `Badge`: status tones matching pending, completed, failed, processing,
  reversed, rejected, verified, and available states.
- `Modal`: responsive dialog with a required title and close icon. Content is
  passed through `children`; the title icon, primary action, and custom footer
  are optional. Omit `footer` for the default Close/action buttons, pass `null`
  to hide it, or pass buttons to place them in the shared footer container
  (style its layout with `footerClassName`, never with a nested `<footer>`). It traps focus, closes on Escape or overlay click, and restores
  focus to the trigger.
- `Icon`: typed registry backed by individual SVG files in
  `app/assets/ui-icons/`.

## Field example

```tsx
<FieldGrid columns={2}>
  <SelectField
    label="Currency"
    required
    value={currency}
    onChange={(event) => setCurrency(event.target.value)}
    options={currencies}
  />
  <InputField
    label="Gross amount"
    required
    inputMode="decimal"
    helperText="Available balance 41.50832000 ETH"
    action={<button type="button">MAX</button>}
  />
</FieldGrid>

<TextareaField
  label="Notes / Instructions"
  maxLength={220}
  showCount
/>
```

## Modal example

```tsx
<Modal
  open={isOpen}
  title="Add Beneficiary Bank Account"
  titleIcon="payments"
  onClose={() => setIsOpen(false)}
  action={() => saveBeneficiary()}
  actionText="Save"
>
  <BeneficiaryForm />
</Modal>
```

## Rules

- Controls are fluid by default. Constrain them in their parent layout, never
  by changing an internal fixed width.
- Pass all content and behavior through props; no page-specific labels or data
  belong inside UI Kit components.
- Prefer semantic native controls. Keep focus-visible styling and accessible
  names intact.
- Inner scroll areas get the shared custom scrollbar from `styles/global.scss`.
  Do not set `scrollbar-width`/`scrollbar-color` in components (in Chromium
  they disable it); to change thickness set `--ui-scrollbar-size`.
- Add icons as standalone SVG assets and register them in `Icon/iconAssets`.
- Extend existing components instead of creating visually duplicated controls.
