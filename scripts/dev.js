const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const nodemonBin = path.join(
  root,
  'node_modules',
  '.bin',
  process.platform === 'win32' ? 'nodemon.cmd' : 'nodemon'
);

const env = {
  ...process.env,
  LIVE_RELOAD: '1',
};

const child = spawn(nodemonBin, ['--watch', 'server.js', 'server.js'], {
  cwd: root,
  env,
  stdio: 'inherit',
  shell: process.platform === 'win32',
});

child.on('exit', (code) => {
  process.exit(code ?? 0);
});
