import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {parse} from 'yaml';
import {unpackSb3, validateSourceFiles} from '@kubohiroya/sb3-toolchain/browser';
import {unzipSync} from 'fflate';

const json = file => JSON.parse(readFileSync(file));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const run = (path, ...args) => execFileSync(process.execPath, ['node_modules/@kubohiroya/' + path, ...args], {stdio: 'inherit'});
const toolchain = (...args) => run('sb3-toolchain/dist/bin.js', ...args);
const component = p => p.extensionStorage.kubohiroyakamishibai4.components.kubohiroyakamishibairuntime4;
const p = json('project.source.json');
const {source, artifact} = component(p);
assert(!readdirSync('.').some(f => /\.ya?ml$/i.test(f)), 'Two scripts: remove the external copy after reviewing both');
assert.equal(source.mode, 'embedded');
assert.equal(Buffer.byteLength(source.text), source.byteLength);
assert.equal(source.integrity, 'sha256-' + createHash('sha256').update(source.text).digest('base64'));
assert.equal(artifact.sourceIntegrity, source.integrity, 'Re-save the script in Plus Editor');
const [ext] = p.turboWarpPlus.extensions;
assert.equal(ext.sha256, 'c3297782d56ea32228bce7c0f549b931843bace9431e1f7b605e4ff481e924d5');
assert.equal(ext.source.url, 'https://cdn.jsdelivr.net/npm/@kubohiroya/turbowarp-kamishibai-app@4.0.124/dist/builder/generated/dsl4-narrative-authoring-runtime-extension.js');
assert.equal(p.turboWarpPlus.extensions.length, 1);
const credits = json('CREDITS.json');
assert(credits.script.includes('MPL-2.0') && credits.authors.trim());
const script = parse(source.text);
const files = new Set();
const used = new Set();
for (const target of p.targets) {
  for (const media of [...target.costumes, ...target.sounds]) {
    const file = media.md5ext;
    assert.match(file, /^[\da-f]{32}\.(png|jpg|svg|mp3|wav)$/i);
    const credit = credits.media.find(c => c.name === media.name);
    assert(credit?.license?.trim() && credit.source?.trim() && credit.changes?.trim(), 'Missing credit: ' + media.name);
    assert.equal(sha(readFileSync('assets/' + file)), credit.sha256, 'Update source and SHA-256: ' + media.name);
    files.add(file);
    used.add(media.name);
  }
}
assert.deepEqual(readdirSync('assets').sort(), [...files].sort(), 'Unused media on disk');
assert.deepEqual(credits.media.map(c => c.name).sort(), [...used].sort(), 'Review CREDITS.json');
assert.deepEqual(Object.keys(script.assets).sort(), [...used].sort(), 'Match script assets and project media');
for (const [name, kind] of Object.entries(script.assets)) {
  const target = kind.startsWith('costume:') ? p.targets.find(t => t.name === kind.slice(8)) : p.targets.find(t => t.isStage);
  assert(target?.[kind === 'sound' ? 'sounds' : 'costumes'].some(m => m.name === name), 'Missing ' + kind + ': ' + name);
}
if (used.has('Princess')) {
  assert(script.titleScreen.credits.some(c => c.author === 'Hiroya Kubo' && c.license === 'CC BY-SA 4.0' && c.source));
}
const tmp = mkdtempSync(join(tmpdir(), 'lesson-check-'));
try {
  const text = join(tmp, 'story.kamishibai.yaml');
  writeFileSync(text, source.text);
  run('turbowarp-kamishibai-app/bin/turbowarp-kamishibai.mjs', 'validate-dsl4', '--input', text);
  // Build from an isolated source so a learner's local view never enters the archive.
  const input = join(tmp, 'project');
  mkdirSync(join(input, 'assets'), {recursive: true});
  mkdirSync(join(input, '.tw-plus'));
  for (const file of ['project.source.json', 'sb3-source.json', 'embedded-extensions.json']) {
    copyFileSync(file, join(input, file));
  }
  for (const file of files) copyFileSync(join('assets', file), join(input, 'assets', file));
  const defaults = readFileSync('config/default-workspace.json');
  writeFileSync(join(input, '.tw-plus/workspace.json'), defaults);
  toolchain('check', input);
  const built = join(tmp, 'lesson.sb3');
  toolchain('build', input, '--output', built, '--yes');
  const bytes = readFileSync(built);
  const zip = unzipSync(bytes);
  assert.deepEqual(Object.keys(zip).sort(), ['project.json', 'tw-plus/workspace.json', ...files].sort());
  assert.deepEqual(JSON.parse(Buffer.from(zip['project.json'])), p);
  assert(defaults.equals(zip['tw-plus/workspace.json']));
  // Exercise the same browser-side validation as the Editor before distributing the SB3.
  const {files: folder} = await unpackSb3(bytes);
  await validateSourceFiles(folder);
  assert.deepEqual(JSON.parse(Buffer.from(folder.get('project.source.json'))), p);
  assert(defaults.equals(folder.get('.tw-plus/workspace.json')));
  mkdirSync('dist', {recursive: true});
  for (const file of ['CREDITS.json', 'LICENSE', 'index.html']) copyFileSync(file, 'dist/' + file);
  copyFileSync(built, 'dist/lesson.sb3');
  copyFileSync(text, 'dist/story.kamishibai.yaml');
  const commit = execFileSync('git', ['rev-parse', 'HEAD'], {encoding: 'utf8'}).trim();
  writeFileSync('dist/version.json', JSON.stringify({commit, sha256: sha(bytes), runtime: ext.source.url}, null, 2));
  console.log('Checked', commit, sha(bytes));
} finally {
  rmSync(tmp, {recursive: true, force: true});
}
