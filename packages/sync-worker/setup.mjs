import { execSync, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const workerDir = import.meta.dirname;
const rootDir = path.resolve(workerDir, '../..');
const wranglerBin = path.join(workerDir, 'node_modules/.bin/wrangler');

function run(cmd, allowFail = false) {
  try {
    return execSync(cmd, { cwd: workerDir, encoding: 'utf8', stdio: ['inherit', 'pipe', 'pipe'] });
  } catch (err) {
    if (allowFail) return (err.stdout || '') + '\n' + (err.stderr || '');
    throw err;
  }
}

console.log('1/4 Проверка авторизации Cloudflare...');
const whoami = run(`"${wranglerBin}" whoami`, true);
if (!whoami.includes('@') && !whoami.toLowerCase().includes('account')) {
  console.log('Откроется браузер — нажми Allow для входа в Cloudflare...');
  spawnSync(wranglerBin, ['login'], { cwd: workerDir, stdio: 'inherit' });
}

console.log('2/4 Создание / поиск базы D1 (esl-sync-db)...');
let dbOut = run(`"${wranglerBin}" d1 create esl-sync-db`, true);
let match = dbOut.match(/database_id\s*=\s*"([a-f0-9-]+)"/i);

if (!match) {
  const listOut = run(`"${wranglerBin}" d1 list --json`, true);
  try {
    const list = JSON.parse(listOut);
    const found = Array.isArray(list) ? list.find((d) => d.name === 'esl-sync-db') : null;
    if (found?.uuid) match = [found.uuid, found.uuid];
  } catch {}
}

if (!match?.[1]) {
  console.error('Не удалось получить database_id. Вывод:\n', dbOut);
  process.exit(1);
}

const dbId = match[1];
console.log('Найден database_id:', dbId);

const wranglerTomlPath = path.join(workerDir, 'wrangler.toml');
let toml = fs.readFileSync(wranglerTomlPath, 'utf8');
toml = toml.replace(/database_id\s*=\s*"[^"]*"/, `database_id = "${dbId}"`);
fs.writeFileSync(wranglerTomlPath, toml, 'utf8');

console.log('3/4 Создание таблицы в базе D1...');
spawnSync(wranglerBin, ['d1', 'execute', 'esl-sync-db', '--remote', '--file=schema.sql', '-y'], {
  cwd: workerDir,
  stdio: 'inherit',
});

console.log('4/4 Деплой воркера в Cloudflare...');
const deployOut = run(`"${wranglerBin}" deploy`, true);
console.log(deployOut);

const urlMatch = deployOut.match(/https:\/\/[a-z0-9.-]+\.workers\.dev/i);
if (urlMatch?.[0]) {
  const workerUrl = urlMatch[0];
  console.log('\n✅ ВОРКЕР ЗАДЕПЛОЕН:', workerUrl);

  for (const rel of [
    'packages/extension/src/shared/sync/cloudflare.ts',
    'packages/miniapp/src/sync/cloudflare.ts',
  ]) {
    const full = path.join(rootDir, rel);
    let src = fs.readFileSync(full, 'utf8');
    src = src.replace(/DEFAULT_SYNC_WORKER_URL\s*=\s*'[^']*'/, `DEFAULT_SYNC_WORKER_URL = '${workerUrl}'`);
    fs.writeFileSync(full, src, 'utf8');
  }
  console.log('URL автоматически прописан в extension и miniapp!');
}
