type Precision = 'exact' | 'year' | 'month' | 'circa' | 'undated'
function note(body: string, event: string | null, precision: Precision = 'exact', written = event) {
  return { body, event, precision, written }
}

const records = {
  kilnEarly: note(
    'The kiln cooled overnight. Cooling 🧱 took until dawn.',
    '2013-01-01',
    'circa',
    '2025-03-08',
  ),
  kilnLate: note('الفرن الجديد خلص تبريد قبل الغدا في نفس اليوم.', '2021-10-01', 'month'),
  kilnAlso: note('Cooling the new kiln took only the morning.', '2021-10-01', 'month'),
  ferryEarly: note(
    'المعدية كانت بتعدي الصبح بس. مفيش رحلات بالليل.',
    '2012-01-01',
    'year',
    '2024-06-07',
  ),
  ferryLate: note('The ferry added a night crossing after the repairs.', '2020-03-01', 'exact'),
  roofEarly: note('Roof trials began with shade cloth on the north side.', '2015-04-01', 'month'),
  roofMiddle: note('على السطح شالوا قماش الضل وزرعوا عنب مكانه.', '2018-05-17'),
  roofLate: note('The roof lost its vines. Shade cloth went back up.', '2022-01-01', 'year'),
  liftYes: note('The lift log says the motor ran during the inspection.', '2019-02-05'),
  liftNo: note('الفني بيقول إن الموتور ما اشتغلش وقت فحص الأسانسير.', '2019-02-05'),
  millYes: note('الطاحونة اشتغلت بالمية حسب كلام الدليل.', '2016-01-01', 'circa'),
  millNo: note('The mill ran on wind alone, according to the water board.', '2016-01-01', 'circa'),
  bellYes: note('The bell was silent all week, says the caretaker.', '2020-07-23'),
  bellNo: note('البواب التاني سمع الجرس يوم التلات من نفس الأسبوع.', '2020-07-21'),
  seedOne: note('Seed packets went into tins to stop mice.', '2017-06-13'),
  seedTwo: note('حطوا البذور في علب صفيح تاني عشان الفيران.', '2023-01-01', 'year'),
  clothOne: note('قماش الشراع المقطوع اتعمل منه شنط للسوق.', null, 'undated', '2014-10-12'),
  clothTwo: note('Torn sail cloth became bags for the school.', '2021-10-03'),
  ink: note('The ink workshop saved walnut shells for dye.', '2018-06-08'),
  rug: note('صبغة السجاد البني معمولة من قشر الجوز.', null, 'undated'),
  pump: note('The pump drew power from the canal wheel.', '2016-09-09'),
  loom: note('الساقية اللي على الترعة كانت بتشغّل النول كمان.', '2016-09-09'),
  fare: note('The ferry ticket price was left blank.', null, 'undated'),
  booth: note('شباك تذاكر المعدية مقفول. سعر التذكرة مش مكتوب.', null, 'undated'),
  clay: note('Clay samples await inspection. The kiln receipt is in the office.', '2019-05-11'),
  slip: note('صورة الإيصال جنب الطين بس الجزء اللي تحت مقصوص.', null, 'undated'),
}

type Key = keyof typeof records
type Prompt = [question: string, subject: string, detail: string, proposal: string]
export type Case = {
  en: Prompt
  ar: Prompt
  sides: Key[][]
  counter?: Key
  ordered?: boolean
  nearby?: Key[]
}

export const cases: Case[] = [
  {
    en: [
      'How did kiln cooling change?',
      'kiln',
      'cooling',
      'Cooling went from overnight to part of a day.',
    ],
    ar: ['تبريد الفرن اتغير إزاي؟', 'الفرن', 'تبريد', 'بقى يبرد في كام ساعة بدل ليلة.'],
    sides: [['kilnEarly'], ['kilnLate', 'kilnAlso']],
    ordered: true,
  },
  {
    en: [
      'What changed about the ferry at night?',
      'ferry',
      'night',
      'The service expanded beyond mornings.',
    ],
    ar: ['إيه اللي اتغير في رحلات المعدية بالليل؟', 'المعدية', 'بالليل', 'الرحلات مبقتش الصبح بس.'],
    sides: [['ferryEarly'], ['ferryLate']],
    ordered: true,
  },
  {
    en: [
      'How did shade on the roof change along the way?',
      'roof',
      'shade',
      'The fabric gave way to plants and then returned.',
    ],
    ar: [
      'إيه اللي اتغير في ضل السطح مرحلة بمرحلة؟',
      'السطح',
      'ضل',
      'الزرع حل محل القماش وبعدين رجعوا للقماش.',
    ],
    sides: [['roofEarly'], ['roofMiddle'], ['roofLate']],
    ordered: true,
  },
  {
    en: [
      'Do the accounts agree about the lift motor during inspection?',
      'lift',
      'motor',
      'The log and the technician disagree.',
    ],
    ar: [
      'الكلام عن موتور الأسانسير وقت الفحص متفق ولا مختلف؟',
      'الأسانسير',
      'موتور',
      'السجل وكلام الفني عكس بعض.',
    ],
    sides: [['liftYes'], ['liftNo']],
    counter: 'liftNo',
  },
  {
    en: [
      'Was water the only explanation for what powered the mill?',
      'mill',
      'water',
      'There are competing accounts involving water and wind.',
    ],
    ar: [
      'هو المية التفسير الوحيد لتشغيل الطاحونة؟',
      'الطاحونة',
      'المية',
      'فيه رواية عن الهوا بتخالف حكاية المية.',
    ],
    sides: [['millYes'], ['millNo']],
    counter: 'millNo',
  },
  {
    en: [
      'Was the bell really silent all week?',
      'bell',
      'silent',
      'The second report casts doubt on a full week of silence.',
    ],
    ar: [
      'هو الجرس فعلا كان ساكت طول الأسبوع؟',
      'الجرس',
      'الأسبوع',
      'فيه حد بيقول إنه سمعه وسط الأسبوع.',
    ],
    sides: [['bellYes'], ['bellNo']],
    counter: 'bellNo',
  },
  {
    en: [
      'What kept happening with seed storage and mice?',
      'seed',
      'mice',
      'Metal containers were used repeatedly against rodents.',
    ],
    ar: [
      'إيه اللي اتكرر في تخزين البذور بسبب الفيران؟',
      'البذور',
      'الفيران',
      'استخدموا علب معدن أكتر من مرة للحماية.',
    ],
    sides: [['seedOne'], ['seedTwo']],
  },
  {
    en: [
      'What use for torn sail cloth came up more than once?',
      'sail',
      'cloth',
      'Old material was repeatedly reused for carrying things.',
    ],
    ar: [
      'كانوا بيستفيدوا من قماش الشراع المقطوع إزاي في أكتر من مناسبة؟',
      'الشراع',
      'قماش',
      'كرروا فكرة تحويله لشنط.',
    ],
    sides: [['clothOne'], ['clothTwo']],
  },
  {
    en: [
      'What connects the ink workshop and the rug dye?',
      'ink',
      'rug',
      'Both relied on the same nut shells.',
    ],
    ar: [
      'إيه اللي بيربط ورشة الحبر بصبغة السجاد؟',
      'الحبر',
      'السجاد',
      'الاتنين استخدموا نفس نوع القشر.',
    ],
    sides: [['ink'], ['rug']],
  },
  {
    en: ['What powered both the pump and the loom?', 'pump', 'loom', 'They shared a water wheel.'],
    ar: [
      'إيه اللي كان بيشغّل الطلمبة والنول مع بعض؟',
      'الطلمبة',
      'النول',
      'الاتنين اشتغلوا بنفس الساقية.',
    ],
    sides: [['pump'], ['loom']],
  },
  {
    en: ['Was the ferry ticket price doubled?', 'ferry', 'ticket', 'The fare doubled.'],
    ar: ['سعر تذكرة المعدية اتضاعف؟', 'المعدية', 'تذكرة', 'دفعوا ضعف السعر.'],
    sides: [],
    nearby: ['fare', 'booth'],
  },
  {
    en: [
      'Did the clay supplier sign the kiln receipt?',
      'kiln',
      'receipt',
      'The supplier signed it.',
    ],
    ar: ['مورد الطين هو اللي وقّع على إيصال الفرن؟', 'الفرن', 'إيصال', 'المورد هو اللي مضى.'],
    sides: [],
    nearby: ['clay', 'slip'],
  },
]

const subjects = [
  'kiln',
  'ferry',
  'roof',
  'lift',
  'mill',
  'bell',
  'seed',
  'sail',
  'ink',
  'pump',
  'loom',
  'rug',
]
const arabic = [
  'الفرن',
  'المعدية',
  'السطح',
  'الأسانسير',
  'الطاحونة',
  'الجرس',
  'البذور',
  'الشراع',
  'الحبر',
  'الطلمبة',
  'النول',
  'السجاد',
]
const places = ['yard', 'gallery', 'warehouse', 'attic', 'kiosk', 'garden', 'station', 'pier']
const shelves = ['المكتب', 'المخزن', 'المعرض', 'المحطة', 'المحل', 'الكشك', 'الورشة']

export function corpus(size: number) {
  const notes = Object.values(records)
  let seed = 71
  function pick(limit: number) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return Math.floor((seed / 2 ** 32) * limit)
  }
  while (notes.length < size) {
    const topic = pick(5) ? pick(subjects.length) : 1
    const other = pick(subjects.length)
    const body = pick(2)
      ? `A ${subjects[topic]} sketch in the ${places[pick(places.length)]}, next to a ${subjects[other]} poster.`
      : `صورة ${arabic[topic]} في ${shelves[pick(shelves.length)]} جنب رسمة ${arabic[other]}.`
    const date = new Date(Date.UTC(2012 + pick(13), pick(12), 1 + pick(28)))
      .toISOString()
      .slice(0, 10)
    notes.push(note(body, date))
  }
  for (let i = notes.length - 1; i > 0; i--) {
    const j = pick(i + 1)
    const saved = notes[i]!
    notes[i] = notes[j]!
    notes[j] = saved
  }
  return { notes, id: (key: Key) => notes.indexOf(records[key]) + 1 }
}
