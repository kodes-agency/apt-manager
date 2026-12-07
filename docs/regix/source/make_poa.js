// Power of attorney (пълномощно) from Ел енд Ди ООД to the development company (Фортунатус ЕООД), to file and run the
// RegiX access for ЕСТИ. Required by the Ministry of Tourism notice when an authorised person signs the application.
// Placeholders the owner must fill are yellow [brackets]. Company facts are from the Търговски регистър (via papagal.bg,
// 2026-11-24). Both of Ел енд Ди's managers are named and sign, which is valid whether they represent the company
// jointly or separately.
const fs = require('fs')
const { AlignmentType, Document, LevelFormat, Packer, Paragraph, TextRun } = require('docx')

const OUT = process.argv[2]
const FONT = 'Times New Roman'
const SIZE = 24 // 12 pt

// A paragraph's content: strings are plain text, [text] arrays are placeholders.
const runs = (parts) =>
  parts.map((part) =>
    Array.isArray(part)
      ? new TextRun({ text: part[0], highlight: 'yellow' })
      : typeof part === 'string'
        ? new TextRun({ text: part })
        : new TextRun(part),
  )
const para = (parts, options = {}) =>
  new Paragraph({ children: runs(parts), spacing: { after: 160, line: 300 }, alignment: AlignmentType.JUSTIFIED, ...options })
const item = (parts) => para(parts, { numbering: { reference: 'powers', level: 0 } })
const bullet = (parts) => para(parts, { numbering: { reference: 'places', level: 0 }, spacing: { after: 80, line: 300 } })

const doc = new Document({
  styles: { default: { document: { run: { font: FONT, size: SIZE } } } },
  numbering: {
    config: [
      { reference: 'powers', levels: [{ level: 0, format: LevelFormat.DECIMAL, text: '%1.', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 567, hanging: 360 } } } }] },
      { reference: 'places', levels: [{ level: 0, format: LevelFormat.BULLET, text: '–', alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 1134, hanging: 283 } } } }] },
    ],
  },
  sections: [{
    properties: { page: { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1418, right: 1134 } } },
    children: [
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { after: 360 }, children: [new TextRun({ text: 'ПЪЛНОМОЩНО', bold: true, size: 32 })] }),
      para([
        '„Ел енд Ди“ ООД, ЕИК 123034984, със седалище и адрес на управление гр. Стара Загора 6000, ',
        'ул. „Кирил и Методий“ № 49, ет. 1, ап. 1, представлявано от управителите Даниела Карлова Аврамова ',
        'и Лидия Карлова Маркова (упълномощител),',
      ]),
      new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 200 }, children: [new TextRun({ text: 'УПЪЛНОМОЩАВА', bold: true })] }),
      para([
        '„Фортунатус“ ЕООД, ЕИК 206094745, със седалище и адрес на управление гр. Стара Загора 6000, ',
        'ул. „Кирил и Методий“ № 60, ет. 6, ап. 20, представлявано от управителя Божидар Тодоров Денев (пълномощник),',
      ]),
      para(['със следните права, които да упражнява от името и за сметка на упълномощителя:']),
      item([
        'Да изготви, подпише с квалифициран електронен подпис и подаде до Министерството на иновациите и дигиталната ',
        'трансформация заявление по образец (Приложение № 4) за предоставяне на достъп до Системата за обмен на справочна ',
        'и удостоверителна информация (RegiX) с цел вписване на данни в Единната система за туристическа информация (ЕСТИ) ',
        'по чл. 116 от Закона за туризма за следните места за настаняване, стопанисвани от упълномощителя:',
      ]),
      // Names, addresses and УИН as in the ЕСТИ profile (2026-11-24); the УИН holds the DIGIT 3, not the letter З.
      bullet(['Апартаменти за гости „Елеганс Експо 10“, гр. София, ул. „Обиколна“, бл. 647, вх. А, ет. 3, ап. 10, УИН \u0421\u0424-3\u0420\u0424-1\u04269-\u04100;']),
      bullet(['Апартаменти за гости „Елеганс Експо 11“, гр. София, ул. „Обиколна“, бл. 647, вх. А, ет. 3, ап. 11, УИН \u0421\u0424-3\u0420\u0428-1\u04269-\u04100.']),
      item([
        'Да кореспондира с Министерството на иновациите и дигиталната трансформация, Министерството на туризма и ',
        'операторите на RegiX по повод заявлението, включително да получи обектния идентификатор (OID), да подава заявки ',
        'за издаване и подновяване на клиентски сертификати и да получава издадените сертификати.',
      ]),
      item([
        'Да уведомява за технически промени в информационната система и да подава заявления за изменение или ',
        'прекратяване на предоставения достъп.',
      ]),
      item(['Да подписва с квалифициран електронен подпис и подава всички документи, необходими за действията по т. 1–3.']),
      para(['Пълномощникът няма право да преупълномощава трети лица.'], { spacing: { before: 120, after: 160, line: 300 } }),
      para(['Пълномощното е безсрочно и е валидно до писменото му оттегляне от упълномощителя.']),
      // A КЕП signature carries its own trusted timestamp, so the document points to it instead of a hand-written date.
      para(['Дата: датата на полагане на квалифицирания електронен подпис'], { spacing: { before: 480, after: 160 } }),
      para(['Упълномощител: „Ел енд Ди“ ООД, чрез управителите:'], { alignment: AlignmentType.LEFT }),
      para(['Даниела Карлова Аврамова – подпис (квалифициран електронен подпис)'], { alignment: AlignmentType.LEFT }),
      para(['Лидия Карлова Маркова – подпис (квалифициран електронен подпис)'], { alignment: AlignmentType.LEFT }),
    ],
  }],
})

Packer.toBuffer(doc).then((buffer) => {
  fs.writeFileSync(OUT, buffer)
  console.log('written', OUT)
})
