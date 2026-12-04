import {
  forwardRef,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ChangeEvent,
  type InputHTMLAttributes,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../Icon/Icon";
import styles from "./Field.module.scss";

type FieldChromeProps = {
  id: string;
  labelId?: string;
  label?: ReactNode;
  required?: boolean;
  helperText?: ReactNode;
  error?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  controlSize?: FieldControlSize;
};

export type FieldControlSize = "md" | "lg";
export type FieldSizeVariant = "standard" | "large" | "compact";

function getSizeVariantClassName(sizeVariant: FieldSizeVariant, className = "") {
  const variantClassName =
    sizeVariant === "large"
      ? styles.largeField
      : sizeVariant === "compact"
        ? styles.compactField
        : "";
  return `${className} ${variantClassName}`.trim();
}

function FieldChrome({
  id,
  labelId,
  label,
  required,
  helperText,
  error,
  action,
  children,
  className = "",
  controlSize = "md",
}: FieldChromeProps) {
  return (
    <div
      className={`${styles.field} ${controlSize === "lg" ? styles.lg : ""} ${error ? styles.hasError : ""} ${className}`}
    >
      {label || action ? (
        <div className={styles.labelRow}>
          {label ? (
            <label id={labelId} className={styles.label} htmlFor={id}>
              {label}
              {required ? <span className={styles.required}>*</span> : null}
            </label>
          ) : (
            <span />
          )}
          {action ? <div className={styles.action}>{action}</div> : null}
        </div>
      ) : null}
      {children}
      {error ? (
        <div id={`${id}-error`} className={styles.error} role="alert">
          {error}
        </div>
      ) : helperText ? (
        <div id={`${id}-helper`} className={styles.helper}>
          {helperText}
        </div>
      ) : null}
    </div>
  );
}

export interface InputFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: ReactNode;
  helperText?: ReactNode;
  error?: ReactNode;
  action?: ReactNode;
  leadingIcon?: IconName;
  trailingContent?: ReactNode;
  fieldClassName?: string;
  /** `lg`: 46px control, 14px label/value (auth forms). Defaults to `md`. */
  controlSize?: FieldControlSize;
  /** Account form scale: `large` for settings/modals, `compact` for filters. */
  sizeVariant?: FieldSizeVariant;
}

export const InputField = forwardRef<HTMLInputElement, InputFieldProps>(function InputField(
  {
    id,
    label,
    helperText,
    error,
    action,
    leadingIcon,
    trailingContent,
    fieldClassName,
    controlSize,
    sizeVariant = "standard",
    className = "",
    required,
    disabled,
    type = "text",
    ...props
  },
  ref
) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const describedBy = error ? `${inputId}-error` : helperText ? `${inputId}-helper` : undefined;

  return (
    <FieldChrome
      id={inputId}
      label={label}
      required={required}
      helperText={helperText}
      error={error}
      action={action}
      className={getSizeVariantClassName(sizeVariant, fieldClassName)}
      controlSize={controlSize}
    >
      <div className={styles.control}>
        {leadingIcon ? <Icon name={leadingIcon} size={15} className={styles.leadingIcon} /> : null}
        <input
          {...props}
          ref={ref}
          id={inputId}
          type={type}
          required={required}
          disabled={disabled}
          className={`${styles.input} ${leadingIcon ? styles.withLeading : ""} ${trailingContent ? styles.withTrailing : ""} ${className}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
        {trailingContent ? <div className={styles.trailing}>{trailingContent}</div> : null}
      </div>
    </FieldChrome>
  );
});

export interface SelectOption {
  value: string;
  label: ReactNode;
  disabled?: boolean;
}

export interface SelectFieldProps extends SelectHTMLAttributes<HTMLSelectElement> {
  label?: ReactNode;
  helperText?: ReactNode;
  error?: ReactNode;
  action?: ReactNode;
  options: SelectOption[];
  placeholder?: string;
  fieldClassName?: string;
  sizeVariant?: FieldSizeVariant;
}

const MENU_GAP = 6;
const MENU_VIEWPORT_MARGIN = 8;
const MENU_MAX_HEIGHT = 280;
const TYPEAHEAD_RESET_MS = 600;

type MenuPosition = {
  left: number;
  minWidth: number;
  maxHeight: number;
  fontSize: string;
  top?: number;
  bottom?: number;
  placement: "bottom" | "top";
};

function getOptionText(option: SelectOption) {
  return typeof option.label === "string" || typeof option.label === "number"
    ? String(option.label)
    : option.value;
}

/**
 * Custom dropdown in the Finorbis UI style. A visually hidden native `<select>`
 * stays in the DOM so forms keep `name`, `required` validation, `ref` and the
 * familiar `onChange(event)` API (`event.target.value`).
 */
export const SelectField = forwardRef<HTMLSelectElement, SelectFieldProps>(function SelectField(
  {
    id,
    label,
    helperText,
    error,
    action,
    options,
    placeholder,
    fieldClassName,
    sizeVariant = "standard",
    className = "",
    required,
    disabled,
    value,
    defaultValue,
    onChange,
    "aria-label": ariaLabel,
    "aria-labelledby": ariaLabelledBy,
    ...props
  },
  ref
) {
  const generatedId = useId();
  const selectId = id ?? generatedId;
  const listId = `${selectId}-listbox`;
  const describedBy = error ? `${selectId}-error` : helperText ? `${selectId}-helper` : undefined;

  const nativeRef = useRef<HTMLSelectElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const typeaheadRef = useRef({ query: "", timeout: 0 });

  const isControlled = value !== undefined;
  const firstEnabledValue = options.find((option) => !option.disabled)?.value ?? "";
  const [internalValue, setInternalValue] = useState(() =>
    defaultValue !== undefined ? String(defaultValue) : placeholder ? "" : firstEnabledValue
  );
  const currentValue = isControlled ? String(value) : internalValue;
  const selectedIndex = options.findIndex((option) => option.value === currentValue);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const [openState, setOpen] = useState(false);
  // A disabled select never shows its menu.
  const open = openState && !disabled;
  const [activeIndex, setActiveIndex] = useState(-1);
  const [position, setPosition] = useState<MenuPosition | null>(null);

  const setNativeRef = useCallback(
    (node: HTMLSelectElement | null) => {
      nativeRef.current = node;
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref]
  );

  const findEnabled = useCallback(
    (start: number, step: 1 | -1) => {
      for (let index = start; index >= 0 && index < options.length; index += step) {
        if (!options[index].disabled) return index;
      }
      return -1;
    },
    [options]
  );

  const openMenu = useCallback(
    (preferredIndex?: number) => {
      if (disabled) return;
      const startIndex =
        preferredIndex ??
        (selectedIndex >= 0 && !options[selectedIndex]?.disabled
          ? selectedIndex
          : findEnabled(0, 1));
      setActiveIndex(startIndex);
      setOpen(true);
    },
    [disabled, findEnabled, options, selectedIndex]
  );

  const closeMenu = useCallback((restoreFocus = false) => {
    setOpen(false);
    setPosition(null);
    if (restoreFocus) triggerRef.current?.focus();
  }, []);

  const commit = useCallback(
    (index: number) => {
      const option = options[index];
      const select = nativeRef.current;
      if (!option || option.disabled || !select) return;

      if (option.value !== currentValue) {
        // Update the native select and let React dispatch the consumer's
        // onChange with a real change event.
        select.value = option.value;
        select.dispatchEvent(new Event("change", { bubbles: true }));
      }
      closeMenu(true);
    },
    [closeMenu, currentValue, options]
  );

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    if (!trigger) return;

    const rect = trigger.getBoundingClientRect();
    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = window.innerHeight;
    const spaceBelow = viewportHeight - rect.bottom - MENU_GAP - MENU_VIEWPORT_MARGIN;
    const spaceAbove = rect.top - MENU_GAP - MENU_VIEWPORT_MARGIN;
    const listHeight = listRef.current?.scrollHeight ?? MENU_MAX_HEIGHT;
    const desiredHeight = Math.min(listHeight, MENU_MAX_HEIGHT);
    const placement = spaceBelow < desiredHeight && spaceAbove > spaceBelow ? "top" : "bottom";
    const availableHeight = placement === "bottom" ? spaceBelow : spaceAbove;
    const listWidth = Math.max(listRef.current?.offsetWidth ?? rect.width, rect.width);
    const maxLeft = viewportWidth - MENU_VIEWPORT_MARGIN - listWidth;
    const fontSize = window.getComputedStyle(trigger).fontSize;

    setPosition({
      placement,
      left: Math.max(MENU_VIEWPORT_MARGIN, Math.min(rect.left, maxLeft)),
      minWidth: rect.width,
      maxHeight: Math.max(120, Math.min(MENU_MAX_HEIGHT, availableHeight)),
      fontSize,
      ...(placement === "bottom"
        ? { top: rect.bottom + MENU_GAP }
        : { bottom: viewportHeight - rect.top + MENU_GAP }),
    });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    updatePosition();
    // Measure again once the menu has rendered with its real size.
    const frame = window.requestAnimationFrame(updatePosition);
    return () => window.cancelAnimationFrame(frame);
  }, [open, options, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (triggerRef.current?.contains(target) || listRef.current?.contains(target)) return;
      closeMenu();
    };
    const handleViewportChange = (event: Event) => {
      if (event.target instanceof Node && listRef.current?.contains(event.target)) return;
      updatePosition();
    };

    document.addEventListener("pointerdown", handlePointerDown);
    window.addEventListener("resize", handleViewportChange);
    window.addEventListener("scroll", handleViewportChange, true);

    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      window.removeEventListener("resize", handleViewportChange);
      window.removeEventListener("scroll", handleViewportChange, true);
    };
  }, [closeMenu, open, updatePosition]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    document
      .getElementById(`${listId}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, listId, open]);

  useEffect(() => {
    const typeahead = typeaheadRef.current;
    return () => window.clearTimeout(typeahead.timeout);
  }, []);

  const handleTypeahead = (character: string) => {
    const typeahead = typeaheadRef.current;
    window.clearTimeout(typeahead.timeout);
    typeahead.query += character.toLowerCase();
    typeahead.timeout = window.setTimeout(() => {
      typeahead.query = "";
    }, TYPEAHEAD_RESET_MS);

    const from = open ? activeIndex : selectedIndex;
    const ordered = [...options.keys()]
      .slice(Math.max(from, 0))
      .concat([...options.keys()].slice(0, Math.max(from, 0)));
    const query = typeahead.query;
    const isRepeatedCharacter = query.split("").every((char) => char === query[0]);
    const candidates = isRepeatedCharacter ? ordered.slice(1).concat(ordered[0]) : ordered;
    const match = candidates.find(
      (index) =>
        !options[index].disabled &&
        getOptionText(options[index])
          .toLowerCase()
          .startsWith(isRepeatedCharacter ? query[0] : query)
    );

    if (match === undefined) return;
    if (open) setActiveIndex(match);
    else openMenu(match);
  };

  const handleKeyDown = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;

    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(event.key)) {
        event.preventDefault();
        if (event.key === "ArrowUp") openMenu(findEnabled(options.length - 1, -1));
        else openMenu();
        return;
      }
    } else {
      switch (event.key) {
        case "ArrowDown": {
          event.preventDefault();
          const next = findEnabled(activeIndex + 1, 1);
          if (next >= 0) setActiveIndex(next);
          return;
        }
        case "ArrowUp": {
          event.preventDefault();
          const previous = findEnabled(activeIndex - 1, -1);
          if (previous >= 0) setActiveIndex(previous);
          return;
        }
        case "Home":
          event.preventDefault();
          setActiveIndex(findEnabled(0, 1));
          return;
        case "End":
          event.preventDefault();
          setActiveIndex(findEnabled(options.length - 1, -1));
          return;
        case "Enter":
        case " ":
          event.preventDefault();
          if (event.key === " " && typeaheadRef.current.query) {
            handleTypeahead(" ");
            return;
          }
          commit(activeIndex);
          return;
        case "Escape":
          // Keep the surrounding Modal open: only the menu should close.
          event.preventDefault();
          event.stopPropagation();
          closeMenu(true);
          return;
        case "Tab":
          closeMenu();
          return;
      }
    }

    if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      handleTypeahead(event.key);
    }
  };

  const menu =
    open && typeof document !== "undefined"
      ? createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            aria-labelledby={
              ariaLabel ? undefined : (ariaLabelledBy ?? (label ? `${selectId}-label` : undefined))
            }
            aria-label={ariaLabel}
            className={`${styles.selectMenu} ${position?.placement === "top" ? styles.selectMenuTop : ""}`}
            style={{
              left: position?.left ?? -9999,
              top: position?.top,
              bottom: position?.bottom,
              minWidth: position?.minWidth,
              maxHeight: position?.maxHeight,
              fontSize: position?.fontSize,
              visibility: position ? undefined : "hidden",
            }}
            onMouseDown={(event) => event.preventDefault()}
          >
            {options.map((option, index) => {
              const isSelected = option.value === currentValue;
              return (
                <li
                  key={option.value}
                  id={`${listId}-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  className={`${styles.selectOption} ${index === activeIndex ? styles.selectOptionActive : ""} ${isSelected ? styles.selectOptionSelected : ""}`}
                  onMouseMove={() => {
                    if (!option.disabled && index !== activeIndex) setActiveIndex(index);
                  }}
                  onClick={() => commit(index)}
                >
                  <span className={styles.selectOptionLabel}>{option.label}</span>
                  {isSelected ? (
                    <Icon name="check" size={14} className={styles.selectOptionCheck} />
                  ) : null}
                </li>
              );
            })}
          </ul>,
          document.body
        )
      : null;

  return (
    <FieldChrome
      id={selectId}
      labelId={`${selectId}-label`}
      label={label}
      required={required}
      helperText={helperText}
      error={error}
      action={action}
      className={getSizeVariantClassName(sizeVariant, fieldClassName)}
    >
      <div className={styles.control}>
        <select
          {...props}
          ref={setNativeRef}
          id={`${selectId}-native`}
          required={required}
          disabled={disabled}
          value={isControlled ? value : undefined}
          defaultValue={isControlled ? undefined : defaultValue}
          onChange={(event) => {
            if (!isControlled) setInternalValue(event.target.value);
            onChange?.(event);
          }}
          className={styles.nativeSelect}
          tabIndex={-1}
          aria-hidden="true"
        >
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {getOptionText(option)}
            </option>
          ))}
        </select>
        <button
          ref={triggerRef}
          type="button"
          id={selectId}
          role="combobox"
          disabled={disabled}
          className={`${styles.input} ${styles.select} ${styles.selectTrigger} ${open ? styles.selectTriggerOpen : ""} ${className}`}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? listId : undefined}
          aria-activedescendant={
            open && activeIndex >= 0 ? `${listId}-option-${activeIndex}` : undefined
          }
          aria-label={ariaLabel}
          aria-labelledby={ariaLabelledBy}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          data-ui-select-trigger=""
          onClick={() => (open ? closeMenu() : openMenu())}
          onKeyDown={handleKeyDown}
        >
          <span
            className={`${styles.selectValue} ${selectedOption ? "" : styles.selectPlaceholder}`}
          >
            {selectedOption ? selectedOption.label : (placeholder ?? " ")}
          </span>
        </button>
        <Icon
          name="chevron-down"
          size={14}
          className={`${styles.selectIcon} ${open ? styles.selectIconOpen : ""}`}
        />
      </div>
      {menu}
    </FieldChrome>
  );
});

export interface TextareaFieldProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  label?: ReactNode;
  helperText?: ReactNode;
  error?: ReactNode;
  action?: ReactNode;
  showCount?: boolean;
  fieldClassName?: string;
}

export const TextareaField = forwardRef<HTMLTextAreaElement, TextareaFieldProps>(
  function TextareaField(
    {
      id,
      label,
      helperText,
      error,
      action,
      showCount = false,
      fieldClassName,
      className = "",
      required,
      value,
      defaultValue,
      onChange,
      maxLength,
      rows = 4,
      ...props
    },
    ref
  ) {
    const generatedId = useId();
    const textareaId = id ?? generatedId;
    const [uncontrolledValue, setUncontrolledValue] = useState(String(defaultValue ?? ""));
    const currentValue = value === undefined ? uncontrolledValue : String(value);
    const countText = showCount && maxLength ? `${currentValue.length}/${maxLength}` : undefined;
    const visibleHelper = countText
      ? helperText
        ? `${helperText} · ${countText}`
        : countText
      : helperText;
    const describedBy = error
      ? `${textareaId}-error`
      : visibleHelper
        ? `${textareaId}-helper`
        : undefined;
    const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
      if (value === undefined) setUncontrolledValue(event.target.value);
      onChange?.(event);
    };

    return (
      <FieldChrome
        id={textareaId}
        label={label}
        required={required}
        helperText={visibleHelper}
        error={error}
        action={action}
        className={fieldClassName}
      >
        <textarea
          {...props}
          ref={ref}
          id={textareaId}
          rows={rows}
          required={required}
          value={value}
          defaultValue={defaultValue}
          onChange={handleChange}
          maxLength={maxLength}
          className={`${styles.input} ${styles.textarea} ${className}`}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
        />
      </FieldChrome>
    );
  }
);

export type DateFieldProps = Omit<InputFieldProps, "type" | "leadingIcon">;

export const DateField = forwardRef<HTMLInputElement, DateFieldProps>(
  function DateField(props, ref) {
    return <InputField {...props} ref={ref} type="date" />;
  }
);

export interface FieldGridProps {
  children: ReactNode;
  columns?: 1 | 2 | 3;
  className?: string;
}

export function FieldGrid({ children, columns = 2, className = "" }: FieldGridProps) {
  return (
    <div
      className={`${styles.grid} ${className}`}
      style={{ "--ui-field-columns": columns } as CSSProperties}
    >
      {children}
    </div>
  );
}
