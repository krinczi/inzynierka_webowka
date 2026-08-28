import { spawnSync } from 'node:child_process';
import process from 'node:process';

const compose = [
  'compose',
  '-p',
  'iot-manager-system-test',
  '-f',
  'tools/system-test/docker-compose.yml'
];
let exitCode = 1;
try {
  run('build');
  run('up', '-d', '--wait', 'api', 'worker');
  run('run', '--rm', '--no-deps', 'simulator');
  run('run', '--rm', '--no-deps', 'verify');
  exitCode = 0;
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
} finally {
  spawnSync('docker', [...compose, 'down', '--volumes', '--remove-orphans'], {
    stdio: 'inherit'
  });
}
process.exit(exitCode);

function run(...args) {
  const result = spawnSync('docker', [...compose, ...args], { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`docker compose ${args.join(' ')} failed with code ${result.status}.`);
  }
}
