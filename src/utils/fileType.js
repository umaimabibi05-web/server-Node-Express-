// Never trust the browser's "Content-Type": anyone can rename virus.exe to cnic.pdf.
// We look at the first bytes of the file (its "magic number") to find the real type.
const SIGNATURES = [
  { mime: 'application/pdf', ext: '.pdf', bytes: [0x25, 0x50, 0x44, 0x46] }, // %PDF
  { mime: 'image/jpeg', ext: '.jpg', bytes: [0xff, 0xd8, 0xff] },
  { mime: 'image/png', ext: '.png', bytes: [0x89, 0x50, 0x4e, 0x47] },
];

function detectFileType(buffer) {
  for (const sig of SIGNATURES) {
    if (sig.bytes.every((b, i) => buffer[i] === b)) return { mime: sig.mime, ext: sig.ext };
  }
  return null;
}

module.exports = { detectFileType };
