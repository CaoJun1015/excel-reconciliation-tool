const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const os = require('os');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'format-debug-'));
  const filePath = path.join(tempDir, 'test.xlsx');

  // Create file exactly as the test does
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  const columns = ['订单号', '金额', '日期'];
  ws.addRow(columns);
  ws.addRow(['ORD001', 100.00, '2024-01-01']);
  ws.addRow(['ORD002', 'abc', '2024-01-02']);
  ws.addRow(['ORD003', 300.00, '2024-01-03']);
  ws.addRow(['ORD004', 'xyz', '2024-01-04']);
  await wb.xlsx.writeFile(filePath);

  // Read back
  const buffer = fs.readFileSync(filePath);
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(buffer);
  const ws2 = wb2.worksheets[0];

  // Extract data exactly as parseXlsxData does
  const hdrCols = [];
  const headerRow = ws2.getRow(1);
  headerRow.eachCell({ includeEmpty: false }, (cell, colNumber) => {
    hdrCols[colNumber - 1] = String(cell.value ?? '').trim();
  });
  while (hdrCols.length > 0 && hdrCols[hdrCols.length - 1] === '') {
    hdrCols.pop();
  }
  console.log('Columns:', hdrCols);

  // cellToPlainValue
  function cellToPlainValue(cellValue) {
    if (cellValue === null || cellValue === undefined) return null;
    if (typeof cellValue === 'string' || typeof cellValue === 'number' || typeof cellValue === 'boolean') return cellValue;
    if (cellValue instanceof Date) return cellValue.toISOString().split('T')[0];
    if (typeof cellValue === 'object' && 'richText' in cellValue && Array.isArray(cellValue.richText)) {
      return cellValue.richText.map(r => r.text).join('');
    }
    return String(cellValue);
  }

  const data = [];
  for (let rowNum = 2; rowNum <= ws2.rowCount; rowNum++) {
    const row = ws2.getRow(rowNum);
    const rowData = {};
    for (let colIdx = 0; colIdx < hdrCols.length; colIdx++) {
      const cell = row.getCell(colIdx + 1);
      rowData[hdrCols[colIdx]] = cellToPlainValue(cell.value);
    }
    data.push(rowData);
  }

  console.log('\nParsed data:');
  for (const record of data) {
    const keyValue = record['订单号'];
    const amount = record['金额'];
    const isKeyEmpty = keyValue === null || keyValue === undefined || keyValue === '';
    const isAmountValid = amount !== undefined && amount !== null && amount !== '';
    const numAmount = isAmountValid ? Number(amount) : 'N/A';
    const isNan = isAmountValid ? isNaN(Number(amount)) : 'N/A';
    
    console.log({
      record,
      keyValue,
      keyType: typeof keyValue,
      isKeyEmpty,
      amount,
      amountType: typeof amount,
      isAmountValid,
      numAmount,
      isNan,
      wouldBeInvalid: isKeyEmpty,
      wouldBeFormatError: !isKeyEmpty && isAmountValid && isNaN(Number(amount)),
    });
  }

  // Cleanup
  fs.unlinkSync(filePath);
  fs.rmdirSync(tempDir);
}

main().catch(console.error);
