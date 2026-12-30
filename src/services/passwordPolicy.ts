import { say } from '../i18n/text';

/** Password rules and messages, the same as in RC-FloorFEM because both apps share one account */
export const PASSWORD_MIN = 8;
/** Supabase hashes with bcrypt, which takes at most 72 bytes */
const PASSWORD_MAX_BYTES = 72;

export function passwordRules(password: string): Array<{ id: 'length' | 'letter' | 'digit'; label: string; ok: boolean }> {
  return [
    { id: 'length', label: say(`อย่างน้อย ${PASSWORD_MIN} ตัวอักษร`, `At least ${PASSWORD_MIN} characters`, `ຢ່າງໜ້ອຍ ${PASSWORD_MIN} ຕົວອັກສອນ`), ok: password.length >= PASSWORD_MIN },
    { id: 'letter', label: say('มีตัวอักษร', 'Has a letter', 'ມີຕົວອັກສອນ'), ok: /\p{L}/u.test(password) },
    { id: 'digit', label: say('มีตัวเลข', 'Has a number', 'ມີຕົວເລກ'), ok: /\d/.test(password) },
  ];
}

/** First problem with a new password, or null when it can be used */
export function newPasswordProblem(next: string, o: { confirm?: string; current?: string } = {}): string | null {
  const failed = passwordRules(next).filter((r) => !r.ok);
  if (failed.length) return `${say('รหัสผ่านใหม่ยังไม่ครบเงื่อนไข', 'The new password still needs', 'ລະຫັດຜ່ານໃໝ່ຍັງບໍ່ຄົບເງື່ອນໄຂ')}: ${failed.map((r) => r.label).join(', ')}`;
  if (new TextEncoder().encode(next).length > PASSWORD_MAX_BYTES) return say('รหัสผ่านใหม่ยาวเกินไป', 'The new password is too long', 'ລະຫັດຜ່ານໃໝ່ຍາວເກີນໄປ');
  if (o.current && o.current === next) return say('รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน', 'The new password must differ from the current one', 'ລະຫັດຜ່ານໃໝ່ຕ້ອງບໍ່ຊ້ຳກັບລະຫັດຜ່ານປັດຈຸບັນ');
  if (o.confirm !== undefined && o.confirm !== next) return say('รหัสผ่านใหม่ทั้งสองช่องไม่ตรงกัน', 'The two new passwords do not match', 'ລະຫັດຜ່ານໃໝ່ທັງສອງຊ່ອງບໍ່ກົງກັນ');
  return null;
}

export interface AuthError {
  code?: string;
  message?: string;
  name?: string;
  status?: number;
}

export function authErrorText(e: AuthError): string {
  const known: Record<string, [string, string, string]> = {
    invalid_credentials: ['อีเมลหรือรหัสผ่านไม่ถูกต้อง', 'Wrong email or password', 'ອີເມວ ຫຼື ລະຫັດຜ່ານບໍ່ຖືກຕ້ອງ'],
    email_not_confirmed: ['กรุณายืนยันอีเมลจากลิงก์ที่ส่งให้ก่อนเข้าสู่ระบบ', 'Confirm your email with the link we sent before signing in', 'ກະລຸນາຢືນຢັນອີເມວຈາກລິ້ງທີ່ສົ່ງໃຫ້ກ່ອນເຂົ້າສູ່ລະບົບ'],
    user_already_exists: ['อีเมลนี้ลงทะเบียนไว้แล้ว กรุณาเข้าสู่ระบบ', 'This email already has an account. Please sign in.', 'ອີເມວນີ້ລົງທະບຽນໄວ້ແລ້ວ ກະລຸນາເຂົ້າສູ່ລະບົບ'],
    current_password_invalid: ['รหัสผ่านปัจจุบันไม่ถูกต้อง', 'The current password is wrong', 'ລະຫັດຜ່ານປັດຈຸບັນບໍ່ຖືກຕ້ອງ'],
    same_password: ['รหัสผ่านใหม่ต้องไม่ซ้ำกับรหัสผ่านปัจจุบัน', 'The new password must differ from the current one', 'ລະຫັດຜ່ານໃໝ່ຕ້ອງບໍ່ຊ້ຳກັບລະຫັດຜ່ານປັດຈຸບັນ'],
    weak_password: ['รหัสผ่านนี้เดาง่ายเกินไป กรุณาตั้งใหม่', 'This password is too easy to guess', 'ລະຫັດຜ່ານນີ້ເດົາງ່າຍເກີນໄປ ກະລຸນາຕັ້ງໃໝ່'],
    over_request_rate_limit: ['ลองหลายครั้งเกินไป กรุณารอสักครู่แล้วลองใหม่', 'Too many attempts. Wait a moment and try again.', 'ລອງຫຼາຍຄັ້ງເກີນໄປ ກະລຸນາລໍຖ້າແລ້ວລອງໃໝ່'],
    over_email_send_rate_limit: ['ระบบส่งอีเมลเต็มจำนวนแล้ว กรุณาลองใหม่ในอีก 1 ชั่วโมง', 'The email limit has been reached. Try again in an hour.', 'ລະບົບສົ່ງອີເມວເຕັມຈຳນວນແລ້ວ ກະລຸນາລອງໃໝ່ໃນອີກ 1 ຊົ່ວໂມງ'],
    otp_expired: ['ลิงก์หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอลิงก์ใหม่', 'The link has expired or was already used. Ask for a new one.', 'ລິ້ງໝົດອາຍຸ ຫຼື ຖືກໃຊ້ໄປແລ້ວ ກະລຸນາຂໍລິ້ງໃໝ່'],
    session_expired: ['หมดเวลาเข้าสู่ระบบ กรุณาเข้าสู่ระบบใหม่', 'Your session has ended. Please sign in again.', 'ໝົດເວລາເຂົ້າສູ່ລະບົບ ກະລຸນາເຂົ້າໃໝ່'],
    provider_disabled: ['ระบบยังไม่เปิดให้เข้าด้วย Google กรุณาใช้อีเมลและรหัสผ่าน', 'Google sign-in is not turned on yet. Use email and password.', 'ລະບົບຍັງບໍ່ເປີດໃຫ້ເຂົ້າດ້ວຍ Google ກະລຸນາໃຊ້ອີເມວ ແລະ ລະຫັດຜ່ານ'],
  };
  const text = known[e.code === 'session_not_found' || e.name === 'AuthSessionMissingError' ? 'session_expired' : /provider is not enabled/i.test(e.message ?? '') ? 'provider_disabled' : e.code ?? ''];
  if (text) return say(...text);
  if (e.name === 'AuthRetryableFetchError' || /fetch|network/i.test(e.message ?? '')) {
    return e.status
      ? say('เซิร์ฟเวอร์ขัดข้องชั่วคราว กรุณาลองใหม่', 'The server has a problem. Please try again.', 'ເຊີບເວີຂັດຂ້ອງຊົ່ວຄາວ ກະລຸນາລອງໃໝ່')
      : say('เชื่อมต่อไม่ได้ กรุณาตรวจอินเทอร์เน็ตแล้วลองใหม่', 'No connection. Check your internet and try again.', 'ເຊື່ອມຕໍ່ບໍ່ໄດ້ ກະລຸນາກວດອິນເຕີເນັດແລ້ວລອງໃໝ່');
  }
  return e.message || say('ดำเนินการไม่สำเร็จ กรุณาลองใหม่', 'That did not work. Please try again.', 'ດຳເນີນການບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່');
}

/** Message for an email link that no longer works, read from the address that opened the app */
export function authLinkProblem(hash: string): string | null {
  const q = new URLSearchParams(hash.replace(/^#/, ''));
  const code = q.get('error_code') ?? undefined;
  return code || q.has('error') ? authErrorText({ code, message: q.get('error_description') ?? undefined }) : null;
}
