import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import { Icon3D, IconBoq, IconParams, IconPlan, IconReport } from './icons';

export type ActiveTab = 'sketch' | '3d' | '2d' | 'report' | 'sheets' | 'boq';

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
    { id: '3d', label: '3D FEM', icon: <Icon3D size={24} /> },
    { id: '2d', label: tr('ผัง 2D', '2D Plan', 'ຜັງ 2D'), icon: <IconPlan size={24} /> },
    { id: 'report', label: tr('คำนวณ A4', 'Report', 'ລາຍງານ'), icon: <IconReport size={24} /> },
    { id: 'boq', label: 'BOQ/DXF', icon: <IconBoq size={24} /> },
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
        <IconParams size={24} />
        <span>{tr('ตั้งค่า', 'Params', 'ຕັ້ງຄ່າ')}</span>
      </button>
    </nav>
  );
};
