'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cx } from '@/lib/cx';
import { SPRING } from './motion';

function normalizeOption(option) {
  return typeof option === 'string' ? { value: option, label: option } : option;
}

/* ── Segmented control: pill filter with a sliding thumb ────── */
export function SegmentedControl({ options, value, onChange, size, ariaLabel, className }) {
  const groupId = useId();
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cx('cc-segmented', size === 'sm' && 'cc-segmented--sm', className)}>
      {options.map((raw) => {
        const option = normalizeOption(raw);
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={cx('cc-segmented__item', active && 'is-active')}
            onClick={() => onChange(option.value)}
          >
            {active && <motion.span layoutId={`segment-${groupId}`} className="cc-segmented__thumb" transition={SPRING} />}
            {option.icon}
            {option.label}
            {option.count !== undefined && <span className="cc-segmented__count">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}

/* ── Option cards: radio-style choice boxes ─────────────────── */
export function OptionGroup({ label, columns, className, children }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('cc-options', columns === 2 && 'cc-options--2', className)}>
      {children}
    </div>
  );
}

export function OptionCard({ selected, onSelect, icon, title, description, meta, compact = false, disabled = false }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={Boolean(selected)}
      disabled={disabled}
      className={cx('cc-option', selected && 'is-selected', compact && 'cc-option--compact')}
      onClick={onSelect}
    >
      {icon && <span className="cc-option__icon" aria-hidden="true">{icon}</span>}
      <span className="cc-option__body">
        <span className="cc-option__title">{title}</span>
        {description && <span className="cc-option__desc">{description}</span>}
        {meta && <span className="cc-option__meta">{meta}</span>}
      </span>
      <span className="cc-option__check" aria-hidden="true">
        <Check size={11} strokeWidth={3} />
      </span>
    </button>
  );
}

/* ── Choice chips: compact single-select pills ──────────────── */
export function ChoiceChips({ options, value, onChange, ariaLabel, className }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className={cx('cc-choice-row', className)}>
      {options.map((raw) => {
        const option = normalizeOption(raw);
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            className={cx('cc-choice', active && 'is-selected')}
            onClick={() => onChange(option.value)}
          >
            {option.icon}
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

/* ── Field wrapper ──────────────────────────────────────────── */
export function Field({ label, htmlFor, hint, error, required = false, aside, className, children }) {
  return (
    <div className={cx('cc-field', className)}>
      {(label || aside) && (
        <div className="cc-field__label">
          {label && (
            <label htmlFor={htmlFor} className="mb-0">
              {label}
              {required && <em> *</em>}
            </label>
          )}
          {aside}
        </div>
      )}
      {children}
      {error ? (
        <div className="cc-field__error" role="alert">{error}</div>
      ) : (
        hint && <div className="cc-field__hint">{hint}</div>
      )}
    </div>
  );
}

/* ── Switch ─────────────────────────────────────────────────── */
export function Switch({ checked, onChange, label, disabled = false, id }) {
  return (
    <label className="cc-switch">
      <input
        id={id}
        type="checkbox"
        role="switch"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      <span className="cc-switch__track" aria-hidden="true" />
      {label && <span>{label}</span>}
    </label>
  );
}

/* ── Listbox: an accessible, animated custom select ─────────── */
export function Listbox({
  value,
  onChange,
  options,
  placeholder = 'Select…',
  disabled = false,
  align = 'left',
  ariaLabel,
  renderValue,
  className,
  triggerClassName,
  minWidth,
  id,
}) {
  const autoId = useId();
  const baseId = id || `listbox-${autoId.replace(/:/g, '')}`;
  const [open, setOpen] = useState(false);
  const [focusIndex, setFocusIndex] = useState(-1);
  const rootRef = useRef(null);
  const items = options.map(normalizeOption);
  const selected = items.find((item) => item.value === value);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event) => {
      if (!rootRef.current?.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', onPointerDown);
    document.addEventListener('touchstart', onPointerDown, { passive: true });
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      document.removeEventListener('touchstart', onPointerDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open || focusIndex < 0) return;
    document.getElementById(`${baseId}-opt-${focusIndex}`)?.scrollIntoView({ block: 'nearest' });
  }, [open, focusIndex, baseId]);

  const openList = () => {
    if (disabled) return;
    setFocusIndex(Math.max(0, items.findIndex((item) => item.value === value)));
    setOpen(true);
  };

  const choose = (index) => {
    const item = items[index];
    if (!item || item.disabled) return;
    onChange(item.value);
    setOpen(false);
  };

  const onKeyDown = (event) => {
    if (disabled) return;
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        openList();
      }
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setFocusIndex((index) => Math.min(items.length - 1, index + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setFocusIndex((index) => Math.max(0, index - 1));
    } else if (event.key === 'Home') {
      event.preventDefault();
      setFocusIndex(0);
    } else if (event.key === 'End') {
      event.preventDefault();
      setFocusIndex(items.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      choose(focusIndex);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className={cx('cc-popover-anchor', className)} style={minWidth ? { minWidth } : undefined}>
      <button
        id={baseId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${baseId}-list`}
        aria-activedescendant={open && focusIndex >= 0 ? `${baseId}-opt-${focusIndex}` : undefined}
        aria-label={ariaLabel}
        disabled={disabled}
        className={cx('cc-listbox-trigger', triggerClassName)}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={onKeyDown}
      >
        <span style={{ minWidth: 0, flex: 1 }} className="cc-truncate">
          {selected ? (renderValue ? renderValue(selected) : selected.label) : <span className="cc-faint">{placeholder}</span>}
        </span>
        <ChevronsUpDown size={15} className="cc-faint flex-shrink-0" aria-hidden="true" />
      </button>

      <AnimatePresence>
        {open && (
          <motion.ul
            id={`${baseId}-list`}
            role="listbox"
            aria-labelledby={baseId}
            className={cx('cc-listbox list-unstyled mb-0', align === 'right' && 'cc-listbox--right')}
            initial={{ opacity: 0, y: -6, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1, transition: { duration: 0.18, ease: [0.22, 1, 0.36, 1] } }}
            exit={{ opacity: 0, y: -4, scale: 0.98, transition: { duration: 0.12 } }}
          >
            {items.map((item, index) => {
              const showGroup = Boolean(item.group) && (index === 0 || items[index - 1].group !== item.group);
              return (
                <li key={`${item.group || ''}-${item.value}`}>
                  {showGroup && <div className="cc-listbox__label" role="presentation">{item.group}</div>}
                  <div
                    id={`${baseId}-opt-${index}`}
                    role="option"
                    aria-selected={item.value === value}
                    aria-disabled={item.disabled || undefined}
                    className={cx('cc-listbox__option', index === focusIndex && 'is-focused')}
                    onMouseEnter={() => setFocusIndex(index)}
                    onMouseDown={(event) => event.preventDefault()}
                    onClick={() => choose(index)}
                  >
                    {item.icon && <span className="d-inline-flex flex-shrink-0" aria-hidden="true">{item.icon}</span>}
                    <span className="cc-listbox__option-main">
                      <span className="cc-listbox__option-title">{item.label}</span>
                      {item.description && <span className="cc-listbox__option-desc">{item.description}</span>}
                    </span>
                    {item.value === value && <Check size={15} className="flex-shrink-0" aria-hidden="true" />}
                  </div>
                </li>
              );
            })}
            {items.length === 0 && <li className="cc-listbox__option cc-faint">No options</li>}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
