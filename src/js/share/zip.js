/* A very small ZIP writer. Files are stored without compression, which every system can open. */

const CRC_TABLE = Array.from({ length: 256 }, (item, n) => {
  let value = n;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? (value >>> 1) ^ 0xEDB88320 : value >>> 1;
  return value >>> 0;
});

function crc32(bytes) {
  let crc = 0xFFFFFFFF;
  for (let i = 0; i < bytes.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ bytes[i]) & 255];
  return (crc ^ 0xFFFFFFFF) >>> 0;
}

/** Numbers as [size in bytes, value], written with the smallest byte first. */
function zipHeader(fields) {
  const bytes = [];
  fields.forEach(([size, value]) => { for (let i = 0; i < size; i++) bytes.push(Math.floor(value / Math.pow(256, i)) & 255); });
  return new Uint8Array(bytes);
}

/** `files` = [{ name, text }]. Returns the parts of the ZIP file, ready for a Blob. */
function makeZip(files) {
  const UTF8_NAMES = 0x0800;
  const DATE = 33;   // 1 January 1980, the earliest date a ZIP can hold: the real time is nobody's business
  const parts = [];
  const list = [];
  let offset = 0;
  files.forEach(file => {
    const name = new TextEncoder().encode(file.name);
    const data = new TextEncoder().encode(file.text);
    const common = [[2, 20], [2, UTF8_NAMES], [2, 0], [2, 0], [2, DATE], [4, crc32(data)], [4, data.length], [4, data.length], [2, name.length], [2, 0]];
    const head = zipHeader([[4, 0x04034B50]].concat(common));
    parts.push(head, name, data);
    list.push(zipHeader([[4, 0x02014B50], [2, 20]].concat(common, [[2, 0], [2, 0], [2, 0], [4, 0], [4, offset]])), name);
    offset += head.length + name.length + data.length;
  });
  const listSize = list.reduce((sum, part) => sum + part.length, 0);
  return parts.concat(list, [zipHeader([[4, 0x06054B50], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, listSize], [4, offset], [2, 0]])]);
}
