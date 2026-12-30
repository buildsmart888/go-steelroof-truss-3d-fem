import { useRef, type ReactNode } from 'react';
import { useI18n } from '../i18n/I18nContext';
import { IconSidebarHide, IconSidebarShow, IconSwap } from './icons';

interface SidePanelProps {
  title: string;
  icon: ReactNode;
  side: 'left' | 'right';
  open: boolean;
  width: number;
  onToggle: () => void;
  onSwap: () => void;
  /** New width while the inner edge is dragged or moved with the arrow keys */
  onWidth: (w: number) => void;
  children: ReactNode;
}

/** A panel beside the drawing: folds to a strip, changes width by its inner edge, and swaps sides with the other one */
export default function SidePanel({ title, icon, side, open, width, onToggle, onSwap, onWidth, children }: SidePanelProps) {
  const { tr } = useI18n();
  const drag = useRef<{ x: number; width: number } | null>(null);
  const flip = side === 'right' ? { transform: 'scaleX(-1)' } : undefined;
  if (!open) {
    return (
      <aside className={`card side-rail side-${side} no-print`}>
        <button type="button" className="side-rail-btn" onClick={onToggle} title={tr(`เปิดแถบ ${title}`, `Open ${title}`, `ເປີດແຖບ ${title}`)} aria-expanded={false}>
          <IconSidebarShow style={flip} />
          {icon}
          <span>{title}</span>
        </button>
      </aside>
    );
  }
  const grow = side === 'left' ? 1 : -1;
  return (
    <aside className={`card side-panel side-${side} no-print`}>
      <div className="side-head">
        <strong>{icon} {title}</strong>
        <button type="button" className="btn btn-sm btn-icon" onClick={onSwap} title={tr('สลับแถบซ้ายกับขวา', 'Swap the left and right panels', 'ສະຫຼັບແຖບຊ້າຍກັບຂວາ')} aria-label={tr('สลับแถบซ้ายกับขวา', 'Swap the left and right panels', 'ສະຫຼັບແຖບຊ້າຍກັບຂວາ')}><IconSwap /></button>
        <button type="button" className="btn btn-sm btn-icon" onClick={onToggle} aria-expanded title={tr('ยุบแถบนี้', 'Fold this panel', 'ພັບແຖບນີ້')} aria-label={tr('ยุบแถบนี้', 'Fold this panel', 'ພັບແຖບນີ້')}><IconSidebarHide style={flip} /></button>
      </div>
      <div className="side-body card-scroll">{children}</div>
      <div
        className="side-grip"
        role="separator"
        tabIndex={0}
        aria-orientation="vertical"
        aria-valuenow={width}
        aria-label={tr('ลากเพื่อย่อหรือขยายแถบ', 'Drag to resize the panel', 'ລາກເພື່ອຍໍ່ ຫຼື ຂະຫຍາຍແຖບ')}
        title={tr('ลากเพื่อย่อหรือขยายแถบ', 'Drag to resize the panel', 'ລາກເພື່ອຍໍ່ ຫຼື ຂະຫຍາຍແຖບ')}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, width };
        }}
        onPointerMove={(e) => drag.current && onWidth(drag.current.width + grow * (e.clientX - drag.current.x))}
        onPointerUp={() => (drag.current = null)}
        onPointerCancel={() => (drag.current = null)}
        onKeyDown={(e) => {
          const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
          if (d) onWidth(width + 16 * d * grow);
        }}
      />
    </aside>
  );
}
