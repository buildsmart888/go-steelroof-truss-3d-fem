import React from 'react';
import type { ToastMessage } from '../types/steel';
import { IconFail, IconInfo, IconPass, IconWarning } from './icons';

const ToastIcon: React.FC<{ type: ToastMessage['type'] }> = ({ type }) =>
  type === 'success' ? <IconPass /> : type === 'warn' ? <IconWarning /> : type === 'error' ? <IconFail /> : <IconInfo />;

export const ToastStack: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}> = ({ toasts, onDismiss }) => {
  if (!toasts.length) return null;
  return (
    <div className="toast-container" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.type}`} onClick={() => onDismiss(t.id)}>
          <ToastIcon type={t.type} />
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
