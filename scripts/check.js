const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');

function listJsFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.js'))
    .map((file) => path.join(dir, file));
}

const filesToCheck = [
  path.join(root, 'server.js'),
  ...listJsFiles(path.join(root, 'public')),
  ...listJsFiles(path.join(root, 'netlify', 'functions')),
  ...listJsFiles(path.join(root, 'netlify', 'lib')),
];

let failed = false;

for (const filePath of filesToCheck) {
  const rel = path.relative(root, filePath);
  const res = spawnSync(process.execPath, ['--check', filePath], {
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    console.error(`Syntax check failed: ${rel}`);
    failed = true;
  } else {
    console.log(`OK: ${rel}`);
  }
}

const manifestPath = path.join(root, 'public', 'manifest.webmanifest');
try {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (!manifest.name || !Array.isArray(manifest.icons) || manifest.icons.length === 0) {
    throw new Error('manifest is missing name/icons');
  }
  console.log('OK: public/manifest.webmanifest');
} catch (err) {
  console.error(`Invalid manifest: ${err.message}`);
  failed = true;
}

const indexHtml = path.join(root, 'public', 'index.html');
if (!fs.existsSync(indexHtml)) {
  console.error('Missing required file: public/index.html');
  failed = true;
} else {
  console.log('OK: public/index.html');
}

if (failed) {
  process.exit(1);
}

console.log('All syntax and file checks passed.');
