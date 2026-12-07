# Fills the official RegiX "Приложение № 4" (2024 template) for Ел енд Ди ООД, with the development company
# (Фортунатус ЕООД) as the authorised filer. Known facts are plain text; anything the owner must supply or confirm is a yellow [placeholder].
import copy
import re
import sys
from lxml import etree

SRC, OUT = sys.argv[1], sys.argv[2]
W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main'
W14 = 'http://schemas.microsoft.com/office/word/2010/wordml'
NS = {'w': W, 'w14': W14}
q = lambda tag: '{%s}%s' % (W, tag)

# From the ЕСТИ profile (Места за настаняване), read 2026-11-24. The УИН contains the DIGIT 3 (U+0033), not the
# Cyrillic letter З that Vrbo shows: written as \u escapes so a look-alike letter cannot slip in.
APARTMENTS = [
    {'name': 'Елеганс Експо 10', 'uin': '\u0421\u0424-3\u0420\u0424-1\u04269-\u04100', 'flat': '10'},
    {'name': 'Елеганс Експо 11', 'uin': '\u0421\u0424-3\u0420\u0428-1\u04269-\u04100', 'flat': '11'},
]
# Company facts from the Търговски регистър (via papagal.bg, read 2026-11-24).
COMPANY = '„Ел енд Ди“ ООД'
COMPANY_EIK = '123034984'
COMPANY_ADDRESS = 'гр. Стара Загора 6000, ул. „Кирил и Методий“ № 49, ет. 1, ап. 1'
DEVELOPER = '„Фортунатус“ ЕООД'
DEVELOPER_EIK = '206094745'
DEVELOPER_MANAGER = 'Божидар Тодоров Денев'
CONTACT_PHONE = '+359 897 37 7007'
CONTACT_EMAIL = 'denev@kodes.agency'
SYSTEM = 'apt-manager – система за онлайн регистрация на гости'
SYSTEM_DESC = ('Уеб система, в която гостите въвеждат данните си преди настаняване; домакинът ги проверява и '
               'системата ги подава в ЕСТИ по чл. 116 от Закона за туризма чрез RegiX '
               '(операция SendInfoForAccomodationRegister).')
TECH = ('Уеб приложение (TypeScript) в облачна инфраструктура (Cloudflare); SOAP 1.1 клиент към '
        'RegiXEntryPointV2 през HTTPS (TLS 1.2) с клиентски SSL сертификат; личните данни се съхраняват '
        'криптирано и се изтриват след изтичане на законовия срок.')

# A value is a list of (text, is_placeholder) pieces.
P = lambda text: [(text, True)]
T = lambda text: [(text, False)]

tree = etree.parse(SRC)
body = tree.getroot().find(q('body'))


def text_of(el):
    return ''.join(t.text or '' for t in el.iter(q('t')))


def make_run(text, placeholder, size=None, bold=False):
    r = etree.Element(q('r'))
    rpr = etree.SubElement(r, q('rPr'))
    etree.SubElement(rpr, q('rFonts')).set(q('eastAsia'), 'Calibri')
    if bold:
        etree.SubElement(rpr, q('b'))
    # Schema order inside rPr: ... sz, szCs, highlight ...
    if size:
        etree.SubElement(rpr, q('sz')).set(q('val'), str(size))
        etree.SubElement(rpr, q('szCs')).set(q('val'), str(size))
    if placeholder:
        etree.SubElement(rpr, q('highlight')).set(q('val'), 'yellow')
    t = etree.SubElement(r, q('t'))
    t.text = text
    t.set('{http://www.w3.org/XML/1998/namespace}space', 'preserve')
    return r


def fill_paragraph(p, pieces, size=None, bold=False):
    # A line may join several T()/P() values: flatten one level.
    flat = [piece for part in pieces for piece in (part if isinstance(part, list) else [part])]
    for text, placeholder in flat:
        p.append(make_run(text, placeholder, size, bold))


def replace_text(old, new):
    hits = 0
    for t in body.iter(q('t')):
        if t.text and old in t.text:
            t.text = t.text.replace(old, new)
            hits += 1
    assert hits, f'text not found: {old}'


def label_table_value(label, pieces):
    """Fill the value cell of a two-cell 'label | value' table."""
    for tbl in body.iter(q('tbl')):
        cells = tbl.findall(f'.//{q("tc")}')
        if len(cells) == 2 and text_of(cells[0]).strip().startswith(label):
            fill_paragraph(cells[1].find(q('p')), pieces, bold=True)
            return
    raise AssertionError(f'label table not found: {label}')


def check_legacy_box(paragraph_text):
    for p in body.iter(q('p')):
        if paragraph_text in text_of(p):
            box = p.find(f'.//{q("ffData")}/{q("checkBox")}')
            assert box is not None, f'no checkbox in: {paragraph_text}'
            for old in box.findall(q('checked')):
                box.remove(old)
            etree.SubElement(box, q('checked'))
            return
    raise AssertionError(f'checkbox paragraph not found: {paragraph_text}')


def check_sdt_box(paragraph_text):
    for p in body.iter(q('p')):
        if paragraph_text in text_of(p):
            checked = p.find('.//w14:checkbox/w14:checked', NS)
            checked.set('{%s}val' % W14, '1')
            for t in p.find(f'.//{q("sdtContent")}').iter(q('t')):
                t.text = '☒'
            return
    raise AssertionError(f'sdt checkbox not found: {paragraph_text}')


def add_paragraph_after(anchor_text, lines):
    """Insert paragraphs (each a list of pieces) after the paragraph containing anchor_text, in its style."""
    for p in body.iter(q('p')):
        if anchor_text in text_of(p):
            previous = p
            for pieces in lines:
                new_p = etree.Element(q('p'))
                ppr = p.find(q('pPr'))
                if ppr is not None:
                    own = copy.deepcopy(ppr)
                    # Same left edge as the anchor, but no first-line indent and no full justification.
                    ind = own.find(q('ind'))
                    if ind is not None and q('firstLine') in ind.attrib:
                        del ind.attrib[q('firstLine')]
                    jc = own.find(q('jc'))
                    if jc is not None:
                        jc.set(q('val'), 'left')
                    rpr = own.find(q('rPr'))
                    if rpr is not None:
                        own.remove(rpr)
                    new_p.append(own)
                fill_paragraph(new_p, pieces)
                previous.addnext(new_p)
                previous = new_p
            return
    raise AssertionError(f'anchor not found: {anchor_text}')


# ---- cover letter: the ministry is now МИДТ (МЕУ merged into it in 2026) ----
replace_text('Вх. № на МЕУ', 'Вх. № на МИДТ')
replace_text('ЕЛЕКТРОННОТО УПРАВЛЕНИЕ', 'ИНОВАЦИИТЕ И ДИГИТАЛНАТА ТРАНСФОРМАЦИЯ')
replace_text('предоставено от МЕУ', 'предоставено от МИДТ')
check_legacy_box('вписване на данни в регистри и бази данни')
check_sdt_box('Декларирам, че съм запознат с общите условия')
add_paragraph_after('С УВАЖЕНИЕ', [
    T(DEVELOPER_MANAGER + ', управител на ' + DEVELOPER + ','),
    T('пълномощник на „Ел енд Ди“ ООД (пълномощното е приложено)'),
])

# ---- application: consumer data ----
label_table_value('Наименование на потребителя', T(COMPANY))
label_table_value('Адрес', T(COMPANY_ADDRESS))
label_table_value('ЕИК', T(COMPANY_EIK))
label_table_value('Лице за контакт по чл. 10', [
    T(DEVELOPER_MANAGER + '; управител на ' + DEVELOPER + ' (разработчик); тел. ' + CONTACT_PHONE + '; ' + CONTACT_EMAIL),
])
check_legacy_box('чрез собствена информационна система')
label_table_value('Наименование информационна система', T(SYSTEM))
check_legacy_box('През интернет (HTTPS)')
label_table_value('Обектен идентификатор (OID)', T('няма'))

# ---- annex: one row per place ----
annex = [t for t in body.iter(q('tbl')) if text_of(t).find('Информационна система') >= 0][-1]
rows = annex.findall(q('tr'))
SMALL = 18  # 9 pt, like the template's table text


def cell_lines(apartment):
    return [
        [T('1.1. Апартаменти за гости „' + apartment['name'] + '“')],
        [T('1.2. ' + apartment['uin'])],
        [T('1.3. ' + COMPANY)],
        [T('1.4. ' + COMPANY_EIK)],
        [T('1.5. не е приложимо (юридическо лице)')],
    ], [
        [T('Хотелиерство: нощувки в място за настаняване клас „В“ – апартаменти за гости')],
    ], [
        [T('3.1. България')],
        [T('3.2. Столична')],
        [T('3.3. гр. София')],
        [T('3.4. 1582')],
        [T('3.6. ул. „Обиколна“')],
        [T('3.7. бл. 647, вх. А, ет. 3, ап. ' + apartment['flat'])],
    ], [
        [T(DEVELOPER_MANAGER)],
    ], [
        [T(CONTACT_EMAIL)],
        [T(CONTACT_PHONE)],
    ], [
        [T('4.1. ' + SYSTEM)],
        [T('4.2. ' + SYSTEM_DESC)],
        [T('4.3. ' + DEVELOPER + ', ЕИК ' + DEVELOPER_EIK)],
        [T('4.4. ' + TECH)],
    ], [
        [T('няма')],
    ]


for row, apartment in zip(rows[2:], APARTMENTS):
    for tc, lines in zip(row.findall(q('tc')), cell_lines(apartment)):
        template_p = tc.find(q('p'))
        ppr = template_p.find(q('pPr'))
        for index, pieces in enumerate(lines):
            p = template_p if index == 0 else etree.SubElement(tc, q('p'))
            if index > 0 and ppr is not None:
                p.append(copy.deepcopy(ppr))
            fill_paragraph(p, pieces, size=SMALL)

tree.write(OUT, xml_declaration=True, encoding='UTF-8', standalone=True)
print('filled', OUT)
