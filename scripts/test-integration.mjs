import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, realpath, rm } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import mongoose from 'mongoose';

const workspace = await realpath(process.cwd());
const dir = await mkdtemp(path.join(workspace, '.phase14-mongo-'));
const children = [];
const binary = process.env.PROCESS_HUB_TEST_MONGOD || 'mongod';
const env = { ...process.env, PROCESS_HUB_ALLOW_LOCAL_TEST: '1', LOG_LEVEL: 'silent' };
const tests = ['root','identity','workflow-api','admin-bank','bank-loan','vendor-filter','financial','materials','material-master','installation','subsidy','phase11','performance','lifecycle','import','profile','queries','role-parity','partners','bulk-users','quotation'];

async function checkFree(port) {
  await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(new Error(`Port ${port} is in use; refusing to run against an existing server`)));
    server.listen(port, '127.0.0.1', () => server.close(resolve));
  });
}
async function startMongo(port) {
  const db = path.join(dir, String(port)); await mkdir(db);
  const child = spawn(binary, ['--dbpath', db, '--port', String(port), '--bind_ip', '127.0.0.1', '--quiet'], { stdio: 'ignore' });
  children.push(child);
  let failure;
  child.once('error', error => { failure = error; });
  child.once('exit', code => { failure = new Error(`Disposable MongoDB exited (${code})`); });
  for (let i = 0; i < 150; i++) {
    if (failure) throw failure;
    const ready = await new Promise(resolve => { const socket = net.connect({ port, host: '127.0.0.1' }); socket.once('connect', () => { socket.destroy(); resolve(true); }); socket.once('error', () => resolve(false)); });
    if (ready) {
      const client = new mongoose.mongo.MongoClient(`mongodb://127.0.0.1:${port}`, { serverSelectionTimeoutMS: 1000 });
      try {
        await client.connect();
        const options = await client.db('admin').command({ getCmdLineOpts: 1 });
        const actual = path.resolve(options.parsed?.storage?.dbPath ?? '');
        const normalize = value => process.platform === 'win32' ? value.toLowerCase() : value;
        if (normalize(actual) !== normalize(path.resolve(db))) throw new Error(`Refusing unexpected MongoDB storage on port ${port}`);
        if (failure) throw failure;
        return;
      } finally { await client.close(); }
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Disposable MongoDB on ${port} did not start`);
}
async function run(file) {
  console.log(`Running ${file}`);
  const child = spawn(process.execPath, [path.join('tests', `${file}.local.mjs`)], { env, stdio: 'inherit' });
  await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', code => code === 0 ? resolve() : reject(new Error(`${file} failed (${code})`))); });
}
try {
  await checkFree(27091); await checkFree(27092);
  await startMongo(27091); await startMongo(27092);
  for (const file of tests) await run(file);
  console.log('All isolated MongoDB integration checks passed');
} finally {
  for (const child of children) if (child.exitCode === null && !child.killed) child.kill();
  await Promise.all(children.map(child => child.exitCode !== null || child.signalCode ? Promise.resolve() : new Promise(resolve => { child.once('exit', resolve); setTimeout(resolve, 5000).unref(); })));
  const resolved = await realpath(dir);
  if (path.dirname(resolved) !== workspace || !path.basename(resolved).startsWith('.phase14-mongo-')) throw new Error('Refusing to remove unexpected test directory');
  await rm(resolved, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}


