import React from 'react';
import { Box, FileText, LayoutGrid, SlidersHorizontal, Table2 } from 'lucide-react';
import { useI18n } from '../i18n/I18nContext';

export type ActiveTab = '3d' | '2d' | 'report' | 'boq';

interface BottomNavProps {
  activeTab: ActiveTab;
  onChangeTab: (tab: ActiveTab) => void;
  drawerOpen: boolean;
  onToggleDrawer: () => void;
}

/** Phone navigation matching RC-FloorFEM v0.9.8: four views + parameter drawer button */
export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChangeTab,
  drawerOpen,
  onToggleDrawer,
}) => {
  const { tr } = useI18n();
  const items: Array<{ id: ActiveTab; label: string; icon: React.ReactNode }> = [
    { id: '3d', label: '3D FEM', icon: <Box size={18} /> },
    { id: '2d', label: tr('ผัง 2D', '2D Plan', 'ຜັງ 2D'), icon: <LayoutGrid size={18} /> },
    { id: 'report', label: tr('คำนวณ A4', 'Report', 'ລາຍງານ'), icon: <FileText size={18} /> },
    { id: 'boq', label: 'BOQ/DXF', icon: <Table2 size={18} /> },
  ];

  return (
    <nav className="bottom-nav no-print" aria-label={tr('มุมมอง', 'Views', 'ມຸມມອງ')}>
      {items.map((item) => (
        <button
          key={item.id}
          type="button"
          className={activeTab === item.id && !drawerOpen ? 'active' : ''}
          onClick={() => {
            onChangeTab(item.id);
            if (drawerOpen) onToggleDrawer();
          }}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
      <button
        type="button"
        className={`nav-tools ${drawerOpen ? 'active' : ''}`}
        aria-expanded={drawerOpen}
        onClick={onToggleDrawer}
      >
        <SlidersHorizontal size={18} />
        <span>{tr('ตั้งค่า', 'Params', 'ຕັ້ງຄ່າ')}</span>
      </button>
    </nav>
  );
};
