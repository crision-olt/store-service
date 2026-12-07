const { Readable } = require('node:stream');
const XlsxStreamWriter = require('xlsx-stream-writer');

async function createXlsxStream(rows) {
  const first = await rows.next();
  const hasHeader = !first.done && first.value.header;
  const workbook = new XlsxStreamWriter({
    inlineStrings: true,
    styles: [{ fill: 'FFE2E8F0' }, { fill: 'FFF8FAFC' }],
    styleIdFunc: (_value, _column, row) => {
      if (hasHeader && row === 0) return 1;
      return (row - Number(hasHeader)) % 2 === 1 ? 2 : 0;
    },
  });
  workbook.addRows(
    (async function* () {
      if (!first.done) yield first.value.cells;
      for await (const row of rows) yield row.cells;
    })(),
  );
  return Readable.fromWeb(workbook.getStream());
}

module.exports = { createXlsxStream };
