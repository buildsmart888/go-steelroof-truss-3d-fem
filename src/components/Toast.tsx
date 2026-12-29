import React from 'react';
import type { ToastMessage } from '../types/steel';

export const ToastStack: React.FC<{
  toasts: ToastMessage[];
  onDismiss: (id: number) => void;
}> = ({ toasts, onDismiss }) => {
  if (!toasts.length) return null;
  return (
    <div className="toast-container" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast-item ${t.type}`} onClick={() => onDismiss(t.id)}>
          <span>{t.text}</span>
        </div>
      ))}
    </div>
  );
};
