import React from 'react';
import { useI18n } from '../i18n/I18nContext';
import type { ToastMessage } from '../types/steel';
import { IconFail, IconInfo, IconPass, IconWarning } from './icons';

const ToastIcon: React.FC<{ type: ToastMessage['type'] }> = ({ type }) =>
  type === 'success' ? <IconPass /> : type === 'warn' ? <IconWarning /> : type === 'error' ? <IconFail /> : <IconInfo />;

export const ToastStack: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
  /** A new version is downloaded and waits for the user's word */
  update?: { apply: () => void; later: () => void };
}> = ({ toasts, onDismiss, update }) => {
  const { tr } = useI18n();
  if (!toasts.length && !update) return null;
  return (
    <div className="toast-container" role="status">
      {update && (
        <div className="toast-item toast-update">
          <IconInfo />
          <span>{tr('มีเวอร์ชันใหม่พร้อมใช้ งานที่ทำอยู่ถูกเก็บไว้ในเครื่องแล้ว', 'A new version is ready. Your work is kept on this device', 'ມີເວີຊັນໃໝ່ພ້ອມໃຊ້ ງານທີ່ເຮັດຢູ່ຖືກເກັບໄວ້ໃນເຄື່ອງແລ້ວ')}</span>
          <button type="button" className="btn btn-sm btn-primary" onClick={update.apply}>{tr('อัปเดต', 'Update', 'ອັບເດດ')}</button>
          <button type="button" className="btn btn-sm" onClick={update.later}>{tr('ไว้ก่อน', 'Later', 'ໄວ້ກ່ອນ')}</button>
        </div>
      )}
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.type}`} onClick={() => onDismiss(t.id)}>
          <ToastIcon type={t.type} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
