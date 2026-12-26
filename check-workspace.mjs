// Verify an independent checkout, without writing to the learner's own workspace.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname, join, resolve} from 'node:path';

const state = '.tw-plus/workspace.json';
const git = (...args) => execFileSync('git', args, {encoding: 'utf8'}).trim();
assert.equal(git('ls-files', '--', state), '');
assert.equal(git('check-ignore', '--', state), state);
const root = mkdtempSync(join(tmpdir(), 'workspace-test-'));
try {
  for (const file of git('ls-files', '-z').split('\0').filter(Boolean)) {
    mkdirSync(dirname(join(root, file)), {recursive: true});
    copyFileSync(file, join(root, file));
  }
  symlinkSync(resolve('node_modules'), join(root, 'node_modules'), 'junction');
  const local = (...args) => git('-C', root, ...args);
  local('init', '-q');
  writeFileSync(join(root, '.git/info/exclude'), '/node_modules\n', {flag: 'a'});
  local('add', '--', ...git('ls-files', '-z').split('\0').filter(Boolean));
  local('-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgsign=false', 'commit', '-qm', 'Practice baseline');
  const build = () => {
    execFileSync(process.execPath, ['check.mjs'], {cwd: root, stdio: 'inherit'});
    return readFileSync(join(root, 'dist/lesson.sb3'));
  };
  const clean = build();
  const personal = JSON.stringify({version: 1, savedAt: 123, slices: {drawer: {open: true}}});
  mkdirSync(join(root, '.tw-plus'), {recursive: true});
  writeFileSync(join(root, state), personal);
  assert.deepEqual(build(), clean);
  assert.equal(readFileSync(join(root, state), 'utf8'), personal);
  assert.equal(local('status', '--porcelain'), '');
  const asset = local('ls-files', 'assets').split('\n')[0];
  for (const file of ['project.source.json', asset]) writeFileSync(join(root, file), '\n', {flag: 'a'});
  assert.deepEqual(local('diff', '--name-only').split('\n'), [asset, 'project.source.json']);
  console.log('PASS local settings stay private, project and media edits remain visible');
} finally {
  rmSync(root, {recursive: true, force: true});
}
