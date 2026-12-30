// Packs the library exactly as `npm publish` would, installs the tarball into
// an empty project, and checks that it works there: ESM import, CommonJS
// require, TypeScript types, and the command-line binary.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const run = (command, args, cwd) =>
  execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    // npm and npx are .cmd shims on Windows and need a shell to run.
    shell: process.platform === 'win32' && command.endsWith('.cmd'),
  });

const work = mkdtempSync(join(tmpdir(), 'openjobs-pack-'));
try {
  run(npm, ['pack', '--pack-destination', work], root);
  const tarball = readdirSync(work).find((name) => name.endsWith('.tgz'));
  if (!tarball) throw new Error('npm pack produced no tarball');

  const project = join(work, 'consumer');
  mkdirSync(project);
  writeFileSync(
    join(project, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  run(npm, ['install', '--no-audit', '--no-fund', join(work, tarball), 'typescript@5'], project);

  const payload = JSON.stringify([
    {
      title: 'Marketing Intern',
      company: 'Acme',
      location: 'Austin, TX',
      url: 'https://acme.test/jobs/1',
      salary: '$20 - $24/hr',
    },
  ]);

  writeFileSync(
    join(project, 'esm.mjs'),
    `import { processBatch, VERSION } from 'internowl-openjobs';
const { listings } = processBatch({ payload: ${payload} });
if (listings.length !== 1 || !listings[0].isInternship || listings[0].salary.period !== 'hour') process.exit(1);
console.log('esm ok', VERSION);`,
  );
  writeFileSync(
    join(project, 'cjs.cjs'),
    `const { processBatch, VERSION } = require('internowl-openjobs');
const { listings } = processBatch({ payload: ${payload} });
if (listings.length !== 1 || listings[0].locations[0].regionCode !== 'TX') process.exit(1);
console.log('cjs ok', VERSION);`,
  );
  writeFileSync(
    join(project, 'types.ts'),
    `import { processBatch, parseSalary, type JobListing, type Salary, type BatchResult } from 'internowl-openjobs';
const result: BatchResult = processBatch({ payload: [] });
const first: JobListing | undefined = result.listings[0];
const salary: Salary | null = parseSalary('$50k');
export const title: string | undefined = first?.title;
export const min: number | null | undefined = salary?.min;`,
  );
  writeFileSync(
    join(project, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: {
        strict: true,
        noEmit: true,
        module: 'NodeNext',
        moduleResolution: 'NodeNext',
        target: 'ES2022',
        // No DOM library and no @types/node: the declarations must stand alone.
        lib: ['ES2022'],
        types: [],
        skipLibCheck: false,
      },
      files: ['types.ts'],
    }),
  );
  writeFileSync(join(project, 'jobs.json'), payload);

  const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
  process.stdout.write(run('node', ['esm.mjs'], project));
  process.stdout.write(run('node', ['cjs.cjs'], project));
  run(npx, ['tsc', '-p', 'tsconfig.json'], project);
  console.log('types ok');

  const version = run(npx, ['--no-install', 'openjobs', '--version'], project).trim();
  const csv = run(
    npx,
    [
      '--no-install',
      'openjobs',
      'process',
      'jobs.json',
      '--format',
      'csv',
      '--columns',
      'title,city,salary_min',
    ],
    project,
  );
  if (!csv.includes('Marketing Intern,Austin,20')) throw new Error(`unexpected CLI output: ${csv}`);
  console.log('cli ok', version);
} finally {
  rmSync(work, { recursive: true, force: true });
}
