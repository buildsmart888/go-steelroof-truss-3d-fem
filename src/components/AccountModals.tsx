import React, { useEffect, useId, useState } from 'react';
import { useI18n } from '../i18n/I18nContext';
import {
  changePassword, completePasswordReset, isSupabaseConfigured, loginMember, loginWithGoogle, memberHasPassword, registerMember, requestPasswordReset, type SuiteMemberUser,
} from '../services/authService';
import { newPasswordProblem, passwordRules } from '../services/passwordPolicy';
import { IconCheck, IconClose, IconGoogle, IconLock, IconMail, IconUser } from './icons';

function PasswordInput({ label, value, onChange, fresh }: { label: string; value: string; onChange: (v: string) => void; fresh?: boolean }) {
  const { tr } = useI18n();
  const id = useId();
  const [shown, setShown] = useState(false);
  return (
    <div>
      <label htmlFor={id}>{label}</label>
      <div className="password-field">
        <input id={id} type={shown ? 'text' : 'password'} required autoComplete={fresh ? 'new-password' : 'current-password'} value={value} onChange={(e) => onChange(e.target.value)} />
        <button type="button" className="btn btn-sm" aria-pressed={shown} onClick={() => setShown((v) => !v)}>{shown ? tr('ซ่อน', 'Hide', 'ເຊື່ອງ') : tr('แสดง', 'Show', 'ສະແດງ')}</button>
      </div>
    </div>
  );
}

function PasswordRules({ password, confirm }: { password: string; confirm?: string }) {
  const { tr } = useI18n();
  const rules = [
    ...passwordRules(password),
    ...(confirm === undefined ? [] : [{ id: 'match', label: tr('ทั้งสองช่องตรงกัน', 'Both entries match', 'ທັງສອງຊ່ອງກົງກັນ'), ok: password !== '' && password === confirm }]),
  ];
  return (
    <ul className="password-rules">
      {rules.map((r) => <li key={r.id} className={r.ok ? 'ok' : ''}>{r.ok ? <IconCheck /> : <span className="dot" />} {r.label}</li>)}
    </ul>
  );
}

/** Frame shared by the account dialogs */
function AccountDialog({ icon, title, onClose, onSubmit, children, footer }: { icon: React.ReactNode; title: string; onClose: () => void; onSubmit: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  const { tr } = useI18n();
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal-card" role="dialog" aria-modal="true" aria-label={title} style={{ width: 'min(430px, 95vw)' }} onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>{icon}<strong>{title}</strong></div>
          <button type="button" className="btn btn-sm btn-icon" onClick={onClose} aria-label={tr('ปิด', 'Close', 'ປິດ')}><IconClose /></button>
        </div>
        <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>{children}</div>
        <div className="modal-footer">{footer}</div>
      </form>
    </div>
  );
}
const Message = ({ err, ok }: { err: string | null; ok: string | null }) => (
  <>
    {err && <div className="warn-box" role="alert" style={{ margin: 0 }}>{err}</div>}
    {ok && <div className="ok-box" role="status">{ok}</div>}
  </>
);

type AuthMode = 'login' | 'register' | 'forgot';

export const AuthModal: React.FC<{ open: boolean; problem?: string | null; onClose: () => void; onAuthenticated: (user: SuiteMemberUser) => void }> = ({ open, problem, onClose, onAuthenticated }) => {
  const { tr } = useI18n();
  const [mode, setMode] = useState<AuthMode>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [licenseNo, setLicenseNo] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (problem) setErr(problem);
  }, [problem]);
  if (!open) return null;

  const go = (m: AuthMode) => {
    setMode(m);
    setErr(null);
    setOk(null);
  };
  const run = async (job: () => Promise<void>) => {
    setErr(null);
    setOk(null);
    setBusy(true);
    try {
      await job();
    } catch {
      setErr(tr('เชื่อมต่อไม่ได้ กรุณาลองใหม่', 'No connection. Please try again.', 'ເຊື່ອມຕໍ່ບໍ່ໄດ້ ກະລຸນາລອງໃໝ່'));
    } finally {
      setBusy(false);
    }
  };
  const submit = () =>
    run(async () => {
      if (mode === 'forgot') {
        const res = await requestPasswordReset(email);
        if (res.error) setErr(res.error);
        else setOk(tr(`ถ้า ${email.trim()} มีบัญชีอยู่ จะได้รับลิงก์ตั้งรหัสผ่านใหม่ทางอีเมล`, `If ${email.trim()} has an account, a link to set a new password is on its way.`, `ຖ້າ ${email.trim()} ມີບັນຊີຢູ່ ຈະໄດ້ຮັບລິ້ງຕັ້ງລະຫັດຜ່ານໃໝ່ທາງອີເມວ`));
        return;
      }
      const res: { user?: SuiteMemberUser; error?: string; notice?: string } = mode === 'login' ? await loginMember(email, password) : await registerMember({ email, password, fullName, licenseNo });
      if (res.error) setErr(res.error);
      else if (res.user) {
        onAuthenticated(res.user);
        setPassword('');
        onClose();
      } else if (res.notice) {
        go('login');
        setOk(res.notice);
      }
    });
  const google = () =>
    run(async () => {
      const res = await loginWithGoogle();
      if (res.error) setErr(res.error);
    });

  const title = { login: tr('เข้าสู่ระบบ BuildSmart Suite', 'Sign in to BuildSmart Suite', 'ເຂົ້າສູ່ລະບົບ BuildSmart Suite'), register: tr('สมัครสมาชิก (Open Beta ฟรี)', 'Register (Free Open Beta)', 'ສະໝັກສະມາຊິກ (Open Beta ຟຣີ)'), forgot: tr('ลืมรหัสผ่าน', 'Forgot password', 'ລືມລະຫັດຜ່ານ') }[mode];
  const action = { login: tr('เข้าสู่ระบบ', 'Sign in', 'ເຂົ້າສູ່ລະບົບ'), register: tr('สมัครสมาชิก', 'Register', 'ສະໝັກສະມາຊິກ'), forgot: tr('ส่งลิงก์ทางอีเมล', 'Email me a link', 'ສົ່ງລິ້ງທາງອີເມວ') }[mode];
  return (
    <AccountDialog
      icon={mode === 'forgot' ? <IconMail /> : <IconUser />} title={title} onClose={onClose} onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={() => go(mode === 'login' ? 'register' : 'login')}>
            {mode === 'login' ? tr('ยังไม่มีบัญชี? สมัครใหม่', 'Register new account', 'ຍັງບໍ່ມີບັນຊີ? ສະໝັກໃໝ່') : tr('กลับไปเข้าสู่ระบบ', 'Back to sign in', 'ກັບໄປເຂົ້າສູ່ລະບົບ')}
          </button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy}>{busy ? '…' : action}</button>
        </>
      }
    >
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
        {mode === 'forgot'
          ? tr('กรอกอีเมลที่ใช้สมัคร ระบบจะส่งลิงก์สำหรับตั้งรหัสผ่านใหม่ให้', 'Enter the email of your account and we will send a link to set a new password.', 'ປ້ອນອີເມວທີ່ໃຊ້ສະໝັກ ລະບົບຈະສົ່ງລິ້ງສຳລັບຕັ້ງລະຫັດຜ່ານໃໝ່ໃຫ້')
          : isSupabaseConfigured
            ? tr('ใช้บัญชีเดียวกับ RC-FloorFEM', 'Uses the same account as RC-FloorFEM.', 'ໃຊ້ບັນຊີດຽວກັບ RC-FloorFEM')
            : tr('โหมดทดลอง: บัญชีและโครงการเก็บไว้ในเบราว์เซอร์เครื่องนี้เท่านั้น', 'Trial mode: the account and projects stay in this browser only.', 'ໂໝດທົດລອງ: ບັນຊີ ແລະ ໂຄງການເກັບໄວ້ໃນບຣາວເຊີເຄື່ອງນີ້ເທົ່ານັ້ນ')}
      </div>
      <Message err={err} ok={ok} />
      {isSupabaseConfigured && mode !== 'forgot' && (
        <>
          <button type="button" className="btn google-btn" disabled={busy} onClick={google}><IconGoogle /> {tr('เข้าสู่ระบบด้วย Google', 'Continue with Google', 'ເຂົ້າສູ່ລະບົບດ້ວຍ Google')}</button>
          <div className="or-line"><span>{tr('หรือใช้อีเมล', 'or use email', 'ຫຼື ໃຊ້ອີເມວ')}</span></div>
        </>
      )}
      <div>
        <label htmlFor="auth-email">{tr('อีเมล', 'Email', 'ອີເມວ')}</label>
        <input id="auth-email" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="engineer@example.com" />
      </div>
      {mode !== 'forgot' && <PasswordInput label={tr('รหัสผ่าน', 'Password', 'ລະຫັດຜ່ານ')} value={password} onChange={setPassword} fresh={mode === 'register'} />}
      {mode === 'login' && isSupabaseConfigured && (
        <button type="button" className="link-btn" style={{ alignSelf: 'flex-start' }} onClick={() => go('forgot')}>{tr('ลืมรหัสผ่าน?', 'Forgot password?', 'ລືມລະຫັດຜ່ານ?')}</button>
      )}
      {mode === 'register' && (
        <>
          <PasswordRules password={password} />
          <div>
            <label htmlFor="auth-name">{tr('ชื่อ-นามสกุล (แสดงในรายงาน A4)', 'Full Name (shown in A4 report)', 'ຊື່-ນາມສະກຸນ (ສະແດງໃນລາຍງານ A4)')}</label>
            <input id="auth-name" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} />
          </div>
          <div>
            <label htmlFor="auth-licence">{tr('เลขที่ใบอนุญาต กว. (ภย./สย.)', 'License No.', 'ເລກທີໃບອະນຸຍາດວິສະວະກອນ')}</label>
            <input id="auth-licence" value={licenseNo} onChange={(e) => setLicenseNo(e.target.value)} placeholder="ภย.12345" />
          </div>
        </>
      )}
    </AccountDialog>
  );
};

/** Changes the password of a member, or sets the one asked for through the emailed link (`reset`) */
export const PasswordModal: React.FC<{ user: SuiteMemberUser | null; mode: 'change' | 'reset' | null; onClose: () => void; onDone: (text: string) => void }> = ({ user, mode, onClose, onDone }) => {
  const { tr } = useI18n();
  const [had, setHad] = useState(true);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setErr(null);
    if (mode !== 'change' || !user) return;
    let live = true;
    void memberHasPassword(user).catch(() => true).then((v) => live && setHad(v));
    return () => {
      live = false;
    };
  }, [mode, user]);
  if (!mode || !user) return null;
  const first = mode === 'change' && !had;
  const title = first ? tr('ตั้งรหัสผ่าน', 'Set a password', 'ຕັ້ງລະຫັດຜ່ານ') : mode === 'reset' ? tr('ตั้งรหัสผ่านใหม่', 'Set a new password', 'ຕັ້ງລະຫັດຜ່ານໃໝ່') : tr('เปลี่ยนรหัสผ่าน', 'Change password', 'ປ່ຽນລະຫັດຜ່ານ');
  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const res = mode === 'reset' ? await completePasswordReset(next) : await changePassword(user, had ? current : '', next);
      if (res.error) return setErr(res.error);
      onDone(tr('บันทึกรหัสผ่านใหม่แล้ว', 'New password saved', 'ບັນທຶກລະຫັດຜ່ານໃໝ່ແລ້ວ'));
      onClose();
    } catch {
      setErr(tr('เชื่อมต่อไม่ได้ กรุณาลองใหม่', 'No connection. Please try again.', 'ເຊື່ອມຕໍ່ບໍ່ໄດ້ ກະລຸນາລອງໃໝ່'));
    } finally {
      setBusy(false);
    }
  };
  return (
    <AccountDialog
      icon={<IconLock />} title={title} onClose={onClose} onSubmit={submit}
      footer={
        <>
          <button type="button" className="btn btn-sm" onClick={onClose}>{mode === 'reset' ? tr('ไว้ภายหลัง', 'Later', 'ໄວ້ພາຍຫຼັງ') : tr('ยกเลิก', 'Cancel', 'ຍົກເລີກ')}</button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || newPasswordProblem(next, { confirm }) !== null}>{busy ? '…' : tr('บันทึกรหัสผ่าน', 'Save password', 'ບັນທຶກລະຫັດຜ່ານ')}</button>
        </>
      }
    >
      <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
        {user.email}
        {first && <> · {tr('บัญชีนี้เข้าด้วย Google อยู่ ตั้งรหัสผ่านเพิ่มเพื่อเข้าด้วยอีเมลได้อีกทาง', 'You sign in with Google. A password adds a second way in.', 'ບັນຊີນີ້ເຂົ້າດ້ວຍ Google ຢູ່ ຕັ້ງລະຫັດຜ່ານເພີ່ມເພື່ອເຂົ້າດ້ວຍອີເມວໄດ້ອີກທາງ')}</>}
        {user.mode === 'supabase' && <><br />{tr('รหัสผ่านนี้ใช้กับ RC-FloorFEM ด้วย และอุปกรณ์อื่นที่เข้าค้างไว้จะถูกออกจากระบบ', 'RC-FloorFEM uses this password too, and other devices will be signed out.', 'ລະຫັດຜ່ານນີ້ໃຊ້ກັບ RC-FloorFEM ນຳ ແລະ ອຸປະກອນອື່ນທີ່ເຂົ້າຄ້າງໄວ້ຈະຖືກອອກຈາກລະບົບ')}</>}
      </div>
      <Message err={err} ok={null} />
      {/* Lets a password manager put the new password with the right account */}
      <input type="email" autoComplete="username" value={user.email} readOnly hidden />
      {mode === 'change' && had && <PasswordInput label={tr('รหัสผ่านปัจจุบัน', 'Current password', 'ລະຫັດຜ່ານປັດຈຸບັນ')} value={current} onChange={setCurrent} />}
      <PasswordInput label={tr('รหัสผ่านใหม่', 'New password', 'ລະຫັດຜ່ານໃໝ່')} value={next} onChange={setNext} fresh />
      <PasswordInput label={tr('รหัสผ่านใหม่อีกครั้ง', 'New password again', 'ລະຫັດຜ່ານໃໝ່ອີກຄັ້ງ')} value={confirm} onChange={setConfirm} fresh />
      <PasswordRules password={next} confirm={confirm} />
    </AccountDialog>
  );
};
