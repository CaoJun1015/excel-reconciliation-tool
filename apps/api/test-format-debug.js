const ExcelJS = require('exceljs');
const fs = require('fs');
const path = require('path');
const os = require('os');

async function main() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'format-debug-'));
  const filePath = path.join(tempDir, 'test.xlsx');

  // Create file
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Sheet1');
  ws.addRow(['订单号', '金额', '日期']);
  ws.addRow(['ORD001', 100.00, '2024-01-01']);
  ws.addRow(['ORD002', 'abc', '2024-01-02']);
  ws.addRow(['ORD003', 300.00, '2024-01-03']);
  ws.addRow(['ORD004', 'xyz', '2024-01-04']);
  await wb.xlsx.writeFile(filePath);

  // Read file back
  const buffer = fs.readFileSync(filePath);
  const wb2 = new ExcelJS.Workbook();
  await wb2.xlsx.load(buffer);
  const ws2 = wb2.worksheets[0];

  console.log('rowCount:', ws2.rowCount);
  
  for (let r = 1; r <= ws2.rowCount; r++) {
    const row = ws2.getRow(r);
    for (let c = 1; c <= 3; c++) {
      const cell = row.getCell(c);
      const val = cell.value;
      console.log(`Row ${r}, Col ${c}: value=${JSON.stringify(val)}, type=${typeof val}, null=${val === null}, isNaN=${typeof val === 'number' ? isNaN(val) : 'N/A'}`);
      if (typeof val === 'number') {
        console.log(`  Number check: Number(val)=${Number(val)}, isNaN(Number(val))=${isNaN(Number(val))}`);
      }
      if (typeof val === 'string') {
        console.log(`  String check: Number(val)=${Number(val)}, isNaN(Number(val))=${isNaN(Number(val))}`);
      }
    }
  }

  // Cleanup
  fs.unlinkSync(filePath);
  fs.rmdirSync(tempDir);
}

main().catch(console.error);
