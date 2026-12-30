type Text3 = [th: string, en: string, lo: string];
export type ReleaseKind = 'new' | 'improved' | 'fixed';
export interface ReleaseNote {
  /** Newest entry's id is remembered per device; a new id opens the window once for returning users */
  id: string;
  version: string;
  date: string;
  changes: Array<{ kind: ReleaseKind; title: Text3; detail: Text3 }>;
}

export const RELEASE_KINDS: Record<ReleaseKind, Text3> = {
  new: ['ใหม่', 'New', 'ໃໝ່'],
  improved: ['ปรับปรุง', 'Improved', 'ປັບປຸງ'],
  fixed: ['แก้ไข', 'Fixed', 'ແກ້ໄຂ'],
};

/** Newest first. Add an entry when something changes that users can notice. */
export const RELEASE_NOTES: ReleaseNote[] = [
  {
    id: '2026-12-30b', version: 'v0.1.0', date: '2026-12-30',
    changes: [
      { kind: 'new', title: ['กดวิเคราะห์เมื่อพร้อม', 'Analyse when you are ready', 'ກົດວິເຄາະເມື່ອພ້ອມ'], detail: ['ผลผ่านหรือไม่ผ่านไม่กะพริบระหว่างแก้แบบ กดแล้วมีหน้าต่างบอกทีละขั้นจนออกแบบเสร็จ หรือเปิดวิเคราะห์อัตโนมัติก็ได้', 'Pass and fail no longer flicker while you edit. A window follows each stage of the run, or turn auto-analyse on', 'ຜົນຜ່ານ ຫຼື ບໍ່ຜ່ານບໍ່ກະພິບລະຫວ່າງແກ້ແບບ ກົດແລ້ວມີໜ້າຕ່າງບອກເທື່ອລະຂັ້ນ'] },
      { kind: 'new', title: ['ป้ายและแรงลงหัวเสาในหน้า 3D', 'Tags and column forces in 3D', 'ປ້າຍ ແລະ ແຮງລົງຫົວເສົາໃນ 3D'], detail: ['ป้ายบอกกลุ่มและหน้าตัด ลูกศรยาวตามค่าแรง และรายการคำนวณรายชิ้นแบบละเอียด', 'Tags for groups and sections, arrows as long as the force, and a full calculation of each member', 'ປ້າຍບອກກຸ່ມ ແລະ ໜ້າຕັດ ລູກສອນຍາວຕາມແຮງ ແລະ ລາຍການຄຳນວນລາຍຊິ້ນແບບລະອຽດ'] },
      { kind: 'new', title: ['โครงถักยื่น และแผ่นหัวเสาทั้งสองฝั่ง', 'Trusses past their supports, plates on both sides', 'ໂຄງຖັກຍື່ນ ແລະ ແຜ່ນຫົວເສົາທັງສອງຝັ່ງ'], detail: ['เลือกช่องลายซ้ายขวาจากจุดรองรับ และได้แผ่นเหล็ก โบลต์สมอ รอยเชื่อม ทั้งฝั่งยึดแน่นและฝั่งเลื่อนได้', 'Choose web panels outside each support, with plate, anchor rods and welds for the fixed and the sliding side', 'ເລືອກຊ່ອງລາຍຊ້າຍຂວາຈາກຈຸດຮອງຮັບ ແລະ ໄດ້ແຜ່ນເຫຼັກ ໂບລ໌ ຮອຍເຊື່ອມທັງສອງຝັ່ງ'] },
      { kind: 'improved', title: ['หน้าวาดผังและแถบข้าง', 'Drawing board and side panels', 'ໜ້າແຕ້ມຜັງ ແລະ ແຖບຂ້າງ'], detail: ['ซูม แพน กริดและระยะบนผัง และยุบ ย่อ สลับแถบซ้ายขวาได้', 'Zoom, pan, grid and dimensions on the plan. Fold, resize and swap the side panels', 'ຊູມ ແພນ ກຣິດ ແລະ ໄລຍະເທິງຜັງ ແລະ ພັບ ຍໍ່ ສະຫຼັບແຖບຊ້າຍຂວາໄດ້'] },
      { kind: 'new', title: ['รายการคำนวณเป็น Word', 'Calculation report in Word', 'ລາຍການຄຳນວນເປັນ Word'], detail: ['แท็บรายงาน มีปุ่มส่งออก Word สมการแก้ต่อใน Word ได้ และเลือกบทที่จะพิมพ์ได้ที่ปุ่มจัดเล่ม', 'The Report tab exports Word with equations you can edit, and "Arrange" picks the chapters to print', 'ແຖບລາຍງານ ມີປຸ່ມສົ່ງອອກ Word ສົມຜົນແກ້ຕໍ່ໃນ Word ໄດ້ ແລະ ເລືອກບົດທີ່ຈະພິມໄດ້'] },
      { kind: 'new', title: ['แบบก่อสร้าง A3 เป็น DXF', 'A3 drawings as DXF', 'ແບບກໍ່ສ້າງ A3 ເປັນ DXF'], detail: ['แท็บแบบก่อสร้าง ส่งออกทุกแผ่นลงไฟล์ DXF ไฟล์เดียว แยกเลเยอร์', 'The Drawings tab saves every sheet into one layered DXF file', 'ແຖບແບບກໍ່ສ້າງ ສົ່ງອອກທຸກແຜ່ນລົງໄຟລ໌ DXF ດຽວ ແຍກເລເຢີ'] },
      { kind: 'new', title: ['ลืมรหัสผ่านและเปลี่ยนรหัสผ่าน', 'Reset and change your password', 'ລືມ ແລະ ປ່ຽນລະຫັດຜ່ານ'], detail: ['ขอลิงก์ตั้งรหัสใหม่ทางอีเมล หรือเข้าสู่ระบบด้วย Google', 'Get a reset link by email, or sign in with Google', 'ຂໍລິ້ງຕັ້ງລະຫັດໃໝ່ທາງອີເມວ ຫຼື ເຂົ້າລະບົບດ້ວຍ Google'] },
      { kind: 'new', title: ['ติดตั้งเป็นแอปและใช้ตอนไม่มีเน็ต', 'Install as an app and work offline', 'ຕິດຕັ້ງເປັນແອັບ ແລະ ໃຊ້ຕອນບໍ່ມີເນັດ'], detail: ['วาด วิเคราะห์ ออกแบบ และส่งออกได้โดยไม่ต้องต่อเน็ต ยกเว้นงานบนคลาวด์', 'Draw, analyse, design and export without a connection. Cloud projects still need one', 'ແຕ້ມ ວິເຄາະ ອອກແບບ ແລະ ສົ່ງອອກໄດ້ໂດຍບໍ່ຕ້ອງຕໍ່ເນັດ ຍົກເວັ້ນງານເທິງຄລາວ'] },
      { kind: 'new', title: ['ตัวอย่างพร้อมเปิด', 'Ready-made samples', 'ຕົວຢ່າງພ້ອມເປີດ'], detail: ['หน้าเริ่มใช้งานเร็วมีบ้านและโครงถัก 6 แบบให้เปิดแล้วแก้ต่อ', 'Quick start has six houses and trusses to open and change', 'ໜ້າເລີ່ມໃຊ້ງານໄວ ມີເຮືອນ ແລະ ໂຄງຖັກ 6 ແບບໃຫ້ເປີດແລ້ວແກ້ຕໍ່'] },
      { kind: 'new', title: ['หลังคาผสม อเสตารางกริด และเสาดั้ง', 'Mixed roofs, beam grids and king posts', 'ຫຼັງຄາປະສົມ ອະເສຕາຕະລາງ ແລະ ເສົາດັ້ງ'], detail: ['วาดขอบหลังคาเองทีละมุม และเพิ่ม ลบ ย้ายอเสกับเสาดั้งบนผังได้', 'Draw the outline corner by corner, and add, delete or move beams and king posts on the plan', 'ແຕ້ມຂອບຫຼັງຄາເອງເທື່ອລະມຸມ ແລະ ເພີ່ມ ລຶບ ຍ້າຍອະເສກັບເສົາດັ້ງໃນຜັງໄດ້'] },
      { kind: 'new', title: ['โครงถักรอง แป sag rod และค้ำยัน X', 'Secondary trusses, purlins, sag rods and X-bracing', 'ໂຄງຖັກຮອງ ແປ sag rod ແລະ ຄ້ຳຍັນ X'], detail: ['วิเคราะห์และออกแบบให้ครบทั้งระบบ', 'The whole system is analysed and designed', 'ວິເຄາະ ແລະ ອອກແບບໃຫ້ຄົບທັງລະບົບ'] },
      { kind: 'improved', title: ['ภาษาลาวครบทุกหน้า', 'Lao on every page', 'ພາສາລາວຄົບທຸກໜ້າ'], detail: ['เล่มรายการคำนวณและแบบก่อสร้างยังเป็นไทยหรืออังกฤษ', 'The report and drawings are still in Thai or English', 'ເຫຼັ້ມລາຍການຄຳນວນ ແລະ ແບບກໍ່ສ້າງຍັງເປັນພາສາໄທ ຫຼື ອັງກິດ'] },
    ],
  },
];

export const SEEN_RELEASE_KEY = 'go_steelroof_seen_release';
export const SEEN_START_KEY = 'go_steelroof_seen_start';

/** What opens by itself: quick start for a new user, news once for a returning one, otherwise nothing */
export function firstWindow(o: { hasWork: boolean; seenStart: string | null; seenRelease: string | null }): 'start' | 'news' | null {
  if (!o.hasWork && !o.seenStart) return 'start';
  return o.seenRelease === RELEASE_NOTES[0].id ? null : 'news';
}
