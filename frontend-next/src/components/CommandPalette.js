'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { CornerDownLeft, Search } from 'lucide-react';
import { cx } from '@/lib/cx';
import { Modal } from '@/components/ui';

/** ⌘K / Ctrl+K quick navigation across every page the role can see. */
export default function CommandPalette({ open, onClose, nav }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);

  const items = nav.flatMap((group) => group.items.map((item) => ({ ...item, group: group.group })));
  const needle = query.trim().toLowerCase();
  const results = needle
    ? items.filter((item) => `${item.label} ${item.description || ''} ${item.group}`.toLowerCase().includes(needle))
    : items;
  const activeIndex = Math.min(active, Math.max(0, results.length - 1));

  const close = () => {
    setQuery('');
    setActive(0);
    onClose();
  };

  const go = (item) => {
    if (!item) return;
    close();
    router.push(item.path);
  };

  const onKeyDown = (event) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive(Math.min(results.length - 1, activeIndex + 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive(Math.max(0, activeIndex - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      go(results[activeIndex]);
    }
  };

  return (
    <Modal open={open} onClose={close} size="md" panelClassName="cc-command" bodyClassName="p-0">
      <div className="position-relative">
        <Search size={18} className="cc-faint" style={{ position: 'absolute', left: 18, top: 20 }} aria-hidden="true" />
        <input
          className="cc-command__input"
          placeholder="Jump to a page…"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          aria-label="Search pages"
          aria-controls="cc-command-list"
          aria-activedescendant={results[activeIndex] ? `cc-command-${results[activeIndex].path}` : undefined}
          role="combobox"
          aria-expanded="true"
          autoComplete="off"
          data-autofocus
        />
      </div>
      <div id="cc-command-list" role="listbox" className="cc-command__list">
        {results.length === 0 && <div className="cc-muted p-3" style={{ fontSize: 13.5 }}>No pages match “{query}”.</div>}
        {results.map((item, index) => {
          const Icon = item.icon;
          return (
            <div
              key={item.path}
              id={`cc-command-${item.path}`}
              role="option"
              aria-selected={index === activeIndex}
              className={cx('cc-listbox__option', index === activeIndex && 'is-focused')}
              onMouseEnter={() => setActive(index)}
              onClick={() => go(item)}
            >
              <span className="cc-option__icon" style={{ width: 32, height: 32 }} aria-hidden="true"><Icon size={16} /></span>
              <span className="cc-listbox__option-main">
                <span className="cc-listbox__option-title">{item.label}</span>
                <span className="cc-listbox__option-desc">{item.description}</span>
              </span>
              <span className="cc-label d-none d-sm-inline">{item.group}</span>
              {index === activeIndex && <CornerDownLeft size={14} className="cc-faint" aria-hidden="true" />}
            </div>
          );
        })}
      </div>
      <div className="d-flex gap-3 px-3 py-2 cc-muted" style={{ borderTop: '1px solid var(--line)', fontSize: 11.5, background: 'var(--paper-50)' }}>
        <span><span className="cc-kbd">↑</span> <span className="cc-kbd">↓</span> navigate</span>
        <span><span className="cc-kbd">↵</span> open</span>
        <span><span className="cc-kbd">esc</span> close</span>
      </div>
    </Modal>
  );
}
