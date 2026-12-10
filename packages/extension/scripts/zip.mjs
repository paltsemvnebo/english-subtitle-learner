import fs from 'fs';
import path from 'path';
import { zip } from 'zip-a-folder';

const pkgDir = path.resolve(import.meta.dirname, '..');
const distDir = path.join(pkgDir, 'dist');
const outZip = path.join(pkgDir, 'english-subtitle-learner-v1.0.0.zip');

if (!fs.existsSync(distDir)) {
  console.error('dist/ does not exist. Run build first.');
  process.exit(1);
}

if (fs.existsSync(outZip)) {
  fs.unlinkSync(outZip);
}

await zip(distDir, outZip);
console.log('Created Chrome Web Store archive:', outZip);
