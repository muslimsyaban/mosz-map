// A small .xlsx writer for what SheetJS leaves out: cell styles, Excel tables and line charts. Uses the global JSZip, so it runs in the browser and in Node.
//   sheet: { name, widths: { B: 13 }, heights: { 16: 32 }, rows: [[cell, ...]], merges: ['B2:K2'], tables: [{ name, ref, columns: [name | { name, calc }] }], charts, freeze: 'A17', breaks: [33] }   breaks: rows after which a new page starts on paper
//   cell:  null | text | number | { v, f: formula without =, s: { fmt, bold, size, color, fill, border, line, h, wrap } }
//   chart: { from: [column, row], to: [column, row], title, y, y2, few: only the last number is written, series: [{ sheet, name: 'H16', cats: 'B17:B40', vals: 'H17:H40', label, x: [serial], v: [number], color, second, marks, labels }] }
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', NS = 'http://schemas.openxmlformats.org/', REL = `${NS}officeDocument/2006/relationships`, MAIN = `${NS}spreadsheetml/2006/main`;
const DRAW = `xmlns:a="${NS}drawingml/2006/main" xmlns:r="${REL}"`, list = (tag, items) => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
export const colName = (i) => (i < 26 ? '' : colName(Math.floor(i / 26) - 1)) + String.fromCharCode(65 + (i % 26));
const colIndex = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const quoted = (name) => `'${name.replace(/'/g, "''")}'`, fixed = (ref) => ref.replace(/([A-Z]+)(\d+)/g, '$$$1$$$2');

// every different look becomes one entry of styles.xml
function styler() {
  const fonts = [], fills = ['<fill><patternFill patternType="none"/></fill>', '<fill><patternFill patternType="gray125"/></fill>'], borders = [], fmts = [], xfs = [], known = { General: 0, 0: 1, '0.00': 2 };
  const id = (arr, x) => { const i = arr.indexOf(x); return i >= 0 ? i : arr.push(x) - 1; };
  const side = (s, k, color = '000000') => (k ? `<${s} style="${k}"><color rgb="FF${color}"/></${s}>` : `<${s}/>`);
  const of = (s = {}) => {
    const font = id(fonts, `<font>${s.bold ? '<b/>' : ''}<sz val="${s.size || 11}"/>${s.color ? `<color rgb="FF${s.color}"/>` : ''}<name val="Calibri"/><family val="2"/></font>`);
    const fill = s.fill ? id(fills, `<fill><patternFill patternType="solid"><fgColor rgb="FF${s.fill}"/><bgColor indexed="64"/></patternFill></fill>`) : 0;
    const b = typeof s.border === 'string' ? { left: s.border, right: s.border, top: s.border, bottom: s.border } : s.border || {}, border = id(borders, `<border>${['left', 'right', 'top', 'bottom'].map((k) => side(k, b[k], s.line)).join('')}<diagonal/></border>`);
    const fmt = s.fmt == null ? 0 : known[s.fmt] ?? 164 + id(fmts, s.fmt), align = s.h || s.wrap ? `<alignment${s.h ? ` horizontal="${s.h}"` : ''} vertical="center"${s.wrap ? ' wrapText="1"' : ''}/>` : '';
    return id(xfs, `<xf numFmtId="${fmt}" fontId="${font}" fillId="${fill}" borderId="${border}" xfId="0"${fmt ? ' applyNumberFormat="1"' : ''}${font ? ' applyFont="1"' : ''}${fill ? ' applyFill="1"' : ''}${border ? ' applyBorder="1"' : ''}${align ? ' applyAlignment="1"' : ''}${align ? `>${align}</xf>` : '/>'}`);
  };
  of();
  return { of, xml: () => `${XML}<styleSheet xmlns="${MAIN}">${fmts.length ? list('numFmts', fmts.map((f, i) => `<numFmt numFmtId="${164 + i}" formatCode="${esc(f)}"/>`)) : ''}${list('fonts', fonts)}${list('fills', fills)}${list('borders', borders)}<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${list('cellXfs', xfs)}<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/><tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/></styleSheet>` };
}

const text = (size, bold, color = '595959') => `<a:defRPr sz="${size}" b="${bold ? 1 : 0}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:defRPr>`;
const title = (t, size, turn = '') => `<c:title><c:tx><c:rich><a:bodyPr${turn}/><a:p><a:pPr>${text(size, true)}</a:pPr><a:r><a:rPr lang="id-ID" sz="${size}" b="1"><a:solidFill><a:srgbClr val="595959"/></a:solidFill></a:rPr><a:t>${esc(t)}</a:t></a:r></a:p></c:rich></c:tx><c:overlay val="0"/></c:title>`;
const ink = (color, w) => `<a:ln w="${w}"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:round/></a:ln>`, tx = (size, turn = '') => `<c:txPr><a:bodyPr${turn}/><a:p><a:pPr>${text(size)}</a:pPr><a:endParaRPr lang="id-ID"/></a:p></c:txPr>`;
function chartXml(c) {
  const cache = (vals, fmt) => `<c:numCache><c:formatCode>${esc(fmt)}</c:formatCode><c:ptCount val="${vals.length}"/>${vals.map((v, i) => (v == null ? '' : `<c:pt idx="${i}"><c:v>${v}</c:v></c:pt>`)).join('')}</c:numCache>`, DAYS = 'd/mmm/yy';
  const shows = '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>', look = (pos) => `<c:numFmt formatCode="0.00" sourceLinked="0"/><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${tx(700)}<c:dLblPos val="${pos}"/>`;
  const ser = (s, i) => { const at = `${quoted(s.sheet)}!`, last = s.v.reduce((k, v, j) => (v == null ? k : j), 0), pos = s.labels;
    return `<c:ser><c:idx val="${i}"/><c:order val="${i}"/><c:tx><c:strRef><c:f>${esc(at + fixed(s.name))}</c:f><c:strCache><c:ptCount val="1"/><c:pt idx="0"><c:v>${esc(s.label)}</c:v></c:pt></c:strCache></c:strRef></c:tx><c:spPr>${ink(s.color, 22225)}</c:spPr><c:marker><c:symbol val="${s.marks ? 'circle' : 'none'}"/>${s.marks ? `<c:size val="5"/><c:spPr><a:solidFill><a:srgbClr val="${s.color}"/></a:solidFill>${ink(s.color, 9525)}</c:spPr>` : ''}</c:marker>
    ${pos ? `<c:dLbls>${c.few || s.v.length > 40 ? `<c:dLbl><c:idx val="${last}"/>${look(pos)}${shows}</c:dLbl><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr>${shows.replace('showVal val="1"', 'showVal val="0"')}` : look(pos) + shows}</c:dLbls>` : ''}<c:cat><c:numRef><c:f>${esc(at + fixed(s.cats))}</c:f>${cache(s.x, DAYS)}</c:numRef></c:cat><c:val><c:numRef><c:f>${esc(at + fixed(s.vals))}</c:f>${cache(s.v, '0.00')}</c:numRef></c:val><c:smooth val="0"/></c:ser>`; };
  const lines = (on, a, b) => { const l = c.series.map((s, i) => (Boolean(s.second) === on ? ser(s, i) : '')).join(''); return l ? `<c:lineChart><c:grouping val="standard"/><c:varyColors val="0"/>${l}<c:marker val="1"/><c:axId val="${a}"/><c:axId val="${b}"/></c:lineChart>` : ''; };
  const dates = (a, b, gone) => `<c:dateAx><c:axId val="${a}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="${gone ? 1 : 0}"/><c:axPos val="b"/><c:numFmt formatCode="${DAYS}" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="low"/><c:spPr>${ink('BFBFBF', 9525)}</c:spPr>${tx(800, ' rot="-2700000"')}<c:crossAx val="${b}"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblOffset val="100"/><c:baseTimeUnit val="days"/></c:dateAx>`;
  const values = (a, b, name, right) => `<c:valAx><c:axId val="${a}"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="0"/><c:axPos val="${right ? 'r' : 'l'}"/>${right ? '' : `<c:majorGridlines><c:spPr>${ink('D9D9D9', 9525)}</c:spPr></c:majorGridlines>`}${title(name, 900, ' rot="-5400000" vert="horz"')}<c:numFmt formatCode="0.00" sourceLinked="0"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln><a:noFill/></a:ln></c:spPr>${tx(800)}<c:crossAx val="${b}"/><c:crosses val="${right ? 'max' : 'autoZero'}"/><c:crossBetween val="between"/></c:valAx>`;
  const two = c.series.some((s) => s.second);
  return `${XML}<c:chartSpace xmlns:c="${NS}drawingml/2006/chart" ${DRAW}><c:roundedCorners val="0"/><c:chart>${title(c.title, 1200)}<c:autoTitleDeleted val="0"/><c:plotArea><c:layout/>${lines(false, 11, 12)}${lines(true, 21, 22)}${dates(11, 12)}${values(12, 11, c.y)}${two ? values(22, 21, c.y2, true) + dates(21, 22, true) : ''}</c:plotArea><c:legend><c:legendPos val="b"/><c:overlay val="0"/>${tx(900)}</c:legend><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:solidFill><a:srgbClr val="FFFFFF"/></a:solidFill>${ink('BFBFBF', 9525)}</c:spPr></c:chartSpace>`;
}
const frame = (c, i) => { const at = (tag, [col, row]) => `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
  return `<xdr:twoCellAnchor>${at('from', c.from)}${at('to', c.to)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${i + 2}" name="Grafik ${i + 1}" descr="${esc(c.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${NS}drawingml/2006/chart"><c:chart xmlns:c="${NS}drawingml/2006/chart" r:id="rId${i + 1}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`; };

// table styles and charts take their colours from the theme: the Office one, which the owner's workbooks have too
const THEME = (() => {
  const clr = [['dk1', '000000'], ['lt1', 'FFFFFF'], ['dk2', '44546A'], ['lt2', 'E7E6E6'], ['accent1', '4472C4'], ['accent2', 'ED7D31'], ['accent3', 'A5A5A5'], ['accent4', 'FFC000'], ['accent5', '5B9BD5'], ['accent6', '70AD47'], ['hlink', '0563C1'], ['folHlink', '954F72']].map(([k, v]) => `<a:${k}><a:srgbClr val="${v}"/></a:${k}>`).join('');
  const face = (f) => `<a:latin typeface="${f}"/><a:ea typeface=""/><a:cs typeface=""/>`, ph = '<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>', x3 = (s) => s.repeat(3);
  return `${XML}<a:theme xmlns:a="${NS}drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${clr}</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${face('Calibri Light')}</a:majorFont><a:minorFont>${face('Calibri')}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${x3(ph)}</a:fillStyleLst><a:lnStyleLst>${x3(`<a:ln w="9525">${ph}</a:ln>`)}</a:lnStyleLst><a:effectStyleLst>${x3('<a:effectStyle><a:effectLst/></a:effectStyle>')}</a:effectStyleLst><a:bgFillStyleLst>${x3(ph)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;
})();

export async function writeXlsx(sheets) {
  const zip = new globalThis.JSZip(), st = styler(), strings = new Map(), types = [], say = (part, type) => types.push(`<Override PartName="/${part}" ContentType="application/vnd.openxmlformats-officedocument.${type}+xml"/>`);
  const rels = (l) => `${XML}<Relationships xmlns="${NS}package/2006/relationships">${l.map(([type, to], i) => `<Relationship Id="rId${i + 1}" Type="${REL}/${type}" Target="${to}"/>`).join('')}</Relationships>`, str = (s) => { if (!strings.has(s)) strings.set(s, strings.size); return strings.get(s); };
  let tables = 0, charts = 0, drawings = 0;
  sheets.forEach((sh, k) => {
    const row = (cells, r) => {
      const out = (cells || []).map((c, i) => {
        if (c == null) return ''; const { v, f, s } = typeof c === 'object' ? c : { v: c }, at = ` r="${colName(i)}${r + 1}"${s ? ` s="${st.of(s)}"` : ''}`, fx = f ? `<f>${esc(f)}</f>` : '';
        return v == null || v === '' ? (s || f ? `<c${at}${fx ? `>${fx}</c>` : '/>'}` : '') : typeof v === 'number' ? `<c${at}>${fx}<v>${v}</v></c>` : f ? `<c${at} t="str">${fx}<v>${esc(v)}</v></c>` : `<c${at} t="s"><v>${str(String(v))}</v></c>`;
      }).join(''), h = sh.heights?.[r + 1];
      return out || h ? `<row r="${r + 1}"${h ? ` ht="${h}" customHeight="1"` : ''}>${out}</row>` : '';
    };
    const own = [], [, fc, fr] = sh.freeze?.match(/^([A-Z]+)(\d+)$/) || [], cols = Object.entries(sh.widths || {}).map(([c, w]) => [colIndex(c) + 1, w]).sort((a, b) => a[0] - b[0]);
    if (sh.charts?.length) {
      const d = ++drawings, own2 = []; own.push(['drawing', `../drawings/drawing${d}.xml`]); say(`xl/drawings/drawing${d}.xml`, 'drawing');
      zip.file(`xl/drawings/drawing${d}.xml`, `${XML}<xdr:wsDr xmlns:xdr="${NS}drawingml/2006/spreadsheetDrawing" ${DRAW}>${sh.charts.map(frame).join('')}</xdr:wsDr>`);
      for (const c of sh.charts) { const n = ++charts; own2.push(['chart', `../charts/chart${n}.xml`]); say(`xl/charts/chart${n}.xml`, 'drawingml.chart'); zip.file(`xl/charts/chart${n}.xml`, chartXml(c)); }
      zip.file(`xl/drawings/_rels/drawing${d}.xml.rels`, rels(own2));
    }
    const parts = (sh.tables || []).map((t) => {
      const n = ++tables; own.push(['table', `../tables/table${n}.xml`]); say(`xl/tables/table${n}.xml`, 'spreadsheetml.table');
      zip.file(`xl/tables/table${n}.xml`, `${XML}<table xmlns="${MAIN}" id="${n}" name="${esc(t.name)}" displayName="${esc(t.name)}" ref="${t.ref}" totalsRowShown="0"><autoFilter ref="${t.ref}"/>${list('tableColumns', t.columns.map((c, i) => `<tableColumn id="${i + 1}" name="${esc(c.name || c)}"${c.calc ? `><calculatedColumnFormula>${esc(c.calc)}</calculatedColumnFormula></tableColumn>` : '/>'}`))}<tableStyleInfo name="${t.style || 'TableStyleMedium2'}" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`);
      return `<tablePart r:id="rId${own.length}"/>`;
    });
    say(`xl/worksheets/sheet${k + 1}.xml`, 'spreadsheetml.worksheet'); if (own.length) zip.file(`xl/worksheets/_rels/sheet${k + 1}.xml.rels`, rels(own));
    zip.file(`xl/worksheets/sheet${k + 1}.xml`, `${XML}<worksheet xmlns="${MAIN}" xmlns:r="${REL}">${sh.breaks ? '' : '<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>'}<sheetViews><sheetView showGridLines="0"${k ? '' : ' tabSelected="1"'} workbookViewId="0">${fr ? `<pane${colIndex(fc) ? ` xSplit="${colIndex(fc)}"` : ''} ySplit="${fr - 1}" topLeftCell="${sh.freeze}" activePane="${colIndex(fc) ? 'bottomRight' : 'bottomLeft'}" state="frozen"/>` : ''}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols.length ? `<cols>${cols.map(([c, w]) => `<col min="${c}" max="${c}" width="${w}" customWidth="1"/>`).join('')}</cols>` : ''}<sheetData>${sh.rows.map(row).join('')}</sheetData>${sh.merges?.length ? list('mergeCells', sh.merges.map((m) => `<mergeCell ref="${m}"/>`)) : ''}<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/><pageSetup paperSize="9"${sh.breaks ? ' scale="92"' : ''} orientation="landscape" fitToHeight="0"/>${sh.breaks?.length ? `<rowBreaks count="${sh.breaks.length}" manualBreakCount="${sh.breaks.length}">${sh.breaks.map((r) => `<brk id="${r}" max="16383" man="1"/>`).join('')}</rowBreaks>` : ''}${sh.charts?.length ? '<drawing r:id="rId1"/>' : ''}${parts.length ? list('tableParts', parts) : ''}</worksheet>`);
  });
  say('xl/workbook.xml', 'spreadsheetml.sheet.main'); say('xl/styles.xml', 'spreadsheetml.styles'); say('xl/theme/theme1.xml', 'theme'); say('xl/sharedStrings.xml', 'spreadsheetml.sharedStrings');
  zip.file('xl/workbook.xml', `${XML}<workbook xmlns="${MAIN}" xmlns:r="${REL}"><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets>${sheets.map((s, i) => `<sheet name="${esc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  zip.file('xl/_rels/workbook.xml.rels', rels([...sheets.map((_, i) => ['worksheet', `worksheets/sheet${i + 1}.xml`]), ['styles', 'styles.xml'], ['theme', 'theme/theme1.xml'], ['sharedStrings', 'sharedStrings.xml']]));
  zip.file('xl/styles.xml', st.xml()); zip.file('xl/theme/theme1.xml', THEME); zip.file('xl/sharedStrings.xml', `${XML}<sst xmlns="${MAIN}">${[...strings.keys()].map((s) => `<si><t${s.trim() === s ? '' : ' xml:space="preserve"'}>${esc(s)}</t></si>`).join('')}</sst>`);
  zip.file('_rels/.rels', rels([['officeDocument', 'xl/workbook.xml']])); zip.file('[Content_Types].xml', `${XML}<Types xmlns="${NS}package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${types.join('')}</Types>`);
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}
