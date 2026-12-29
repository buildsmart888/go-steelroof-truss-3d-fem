import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';

const PANEL_GAP = 4;
const VIEWPORT_MARGIN = 8;

const MenuCloseContext = createContext<() => void>(() => {});

interface MenuProps {
  id?: string;
  label: React.ReactNode;
  title?: string;
  ariaLabel?: string;
  triggerClassName?: string;
  active?: boolean;
  align?: 'left' | 'right';
  hideCaret?: boolean;
  children: React.ReactNode;
}

export const Menu: React.FC<MenuProps> = ({
  id,
  label,
  title,
  ariaLabel,
  triggerClassName = 'btn btn-sm',
  active = false,
  align = 'left',
  hideCaret = false,
  children,
}) => {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number; maxHeight: number } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const panelId = useId();

  const close = useCallback(() => {
    setOpen(false);
    setPos(null);
  }, []);

  const place = useCallback(() => {
    const trigger = triggerRef.current;
    const panel = panelRef.current;
    if (!trigger || !panel) return;
    const r = trigger.getBoundingClientRect();
    const w = panel.offsetWidth;
    const h = panel.scrollHeight + 2;
    const below = window.innerHeight - r.bottom - PANEL_GAP - VIEWPORT_MARGIN;
    const above = r.top - PANEL_GAP - VIEWPORT_MARGIN;
    const openUp = h > below && above > below;
    const maxHeight = Math.max(180, openUp ? above : below);
    const wantedLeft = align === 'right' ? r.right - w : r.left;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(wantedLeft, window.innerWidth - w - VIEWPORT_MARGIN)
    );
    const top = openUp ? r.top - PANEL_GAP - Math.min(h, maxHeight) : r.bottom + PANEL_GAP;
    setPos({ left, top, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        close();
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open, close]);

  return (
    <>
      <button
        ref={triggerRef}
        id={id}
        type="button"
        className={`${triggerClassName} menu-trigger ${active ? 'active' : ''} ${open ? 'open' : ''}`}
        title={title}
        aria-label={ariaLabel}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {label}
        {!hideCaret && <ChevronDown size={12} aria-hidden />}
      </button>
      {open &&
        createPortal(
          <div
            ref={panelRef}
            id={panelId}
            className="menu-panel"
            role="menu"
            style={{
              left: pos?.left ?? 0,
              top: pos?.top ?? 0,
              maxHeight: pos?.maxHeight,
              visibility: pos ? 'visible' : 'hidden',
            }}
          >
            <MenuCloseContext.Provider value={close}>{children}</MenuCloseContext.Provider>
          </div>,
          document.body
        )}
    </>
  );
};

export const MenuItem: React.FC<{
  id?: string;
  icon?: React.ReactNode;
  hint?: React.ReactNode;
  tag?: string;
  disabled?: boolean;
  kind?: 'radio' | 'check';
  checked?: boolean;
  keepOpen?: boolean;
  onSelect: () => void;
  children: React.ReactNode;
}> = ({
  id,
  icon,
  hint,
  tag,
  disabled,
  kind,
  checked = false,
  keepOpen = kind === 'check',
  onSelect,
  children,
}) => {
  const close = useContext(MenuCloseContext);
  return (
    <button
      id={id}
      type="button"
      className={`menu-item ${checked ? 'checked' : ''}`}
      role={kind === 'radio' ? 'menuitemradio' : kind === 'check' ? 'menuitemcheckbox' : 'menuitem'}
      aria-checked={kind ? checked : undefined}
      disabled={disabled}
      onClick={() => {
        if (!keepOpen) close();
        onSelect();
      }}
    >
      <span className="menu-item-icon" aria-hidden>
        {kind ? checked && <Check size={13} strokeWidth={2.6} /> : icon}
      </span>
      <span className="menu-item-label">{children}</span>
      {hint && <span className="menu-item-hint">{hint}</span>}
      {tag && <span className="menu-item-tag">{tag}</span>}
    </button>
  );
};

export const MenuSection: React.FC<{ title?: React.ReactNode; children: React.ReactNode }> = ({
  title,
  children,
}) => (
  <div className="menu-section" role="group">
    {title && <div className="menu-section-title">{title}</div>}
    {children}
  </div>
);
