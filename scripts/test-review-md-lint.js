#!/usr/bin/env node

'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const {
  MAX_TOTAL_BYTES,
  MAX_SKILL_BYTES,
  MAX_INTERNAL_LINKS,
  countInternalMarkdownLinks,
  classifyIncludeTarget,
  lintReviewMdProject,
} = require('./lib/review-md-lint');

const CLI_PATH = path.resolve(__dirname, 'review-md-check.js');

function makeTempRepo() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tp-review-md-lint-'));
}

function writeFile(root, rel, content) {
  const full = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

test('absent REVIEW.md returns status=absent and CLI exits 0 unless --require', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'absent');
  assert.equal(res.errors.length, 0);

  const okRun = spawnSync(process.execPath, [CLI_PATH, '--project-root', dir, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(okRun.status, 0, okRun.stderr);
  assert.equal(JSON.parse(okRun.stdout).status, 'absent');

  const reqRun = spawnSync(process.execPath, [CLI_PATH, '--project-root', dir, '--require'], {
    encoding: 'utf8',
  });
  assert.equal(reqRun.status, 1);
});

test('minimal compliant REVIEW.md with external links, CRLF, and valid includes passes', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  writeFile(dir, 'review-security.md', 'Check auth boundaries.\r\nSee [OWASP](https://owasp.org) and [section](#top).\r\n');
  writeFile(dir, '.claude/skills/api-review/SKILL.md', '---\nname: api-review\n---\nCheck tenant scoping.\n[local](doc.md)\n');
  writeFile(
    dir,
    'REVIEW.md',
    [
      '# Review instructions',
      '',
      'See [docs](https://code.claude.com/docs/en/code-review-customize) and [anchor](#rules).',
      '```markdown',
      '@.claude/rules/example-in-code-block.md',
      '[code-link](ignored.md)',
      '```',
      '',
      '@review-security.md',
      '@.claude/skills/api-review/SKILL.md',
      '',
    ].join('\r\n')
  );

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'ok', JSON.stringify(res));
  assert.equal(res.includeCount, 2);
  // External https://, #anchor, fenced code links, and links inside skill files do not count.
  assert.equal(res.linkCount, 0);
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
});

test('rejects @.claude/rules/* subdirectory include and spaced paths', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  writeFile(dir, '.claude/rules/architecture.md', '# Arch\n');
  writeFile(
    dir,
    'REVIEW.md',
    '@.claude/rules/architecture.md\n@.claude/skills/my skill/SKILL.md\n'
  );

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'fail');
  const codes = res.errors.map((e) => e.code);
  assert.ok(codes.includes('REVIEW_MD_INCLUDE_UNSUPPORTED_SUBDIR'));
  assert.ok(codes.includes('REVIEW_MD_INCLUDE_INVALID_SPACE'));
});

test('rejects >8 distinct includes, >30KB skill include, and >150KB total bytes', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const lines = [];
  for (let i = 1; i <= 9; i += 1) {
    writeFile(dir, `rule-${i}.md`, `Rule ${i}\n`);
    lines.push(`@rule-${i}.md`);
  }
  writeFile(dir, '.claude/skills/huge/SKILL.md', 'a'.repeat(MAX_SKILL_BYTES + 1));
  lines.push('@.claude/skills/huge/SKILL.md');
  lines.push('x'.repeat(MAX_TOTAL_BYTES));
  writeFile(dir, 'REVIEW.md', `${lines.join('\n')}\n`);

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'fail');
  const codes = new Set(res.errors.map((e) => e.code));
  assert.ok(codes.has('REVIEW_MD_TOO_MANY_INCLUDES'));
  assert.ok(codes.has('REVIEW_MD_SKILL_TOO_LARGE'));
  assert.ok(codes.has('REVIEW_MD_TOO_LARGE'));
});

test('enforces <=64 internal Markdown links while ignoring external/anchor/mailto/skill links', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const externalOnly = [
    ...Array.from({ length: 70 }, (_, i) => `[ext-${i}](https://example.com/${i})`),
    ...Array.from({ length: 10 }, (_, i) => `[anc-${i}](#h-${i})`),
    '[mail](mailto:sec@example.com)',
  ].join('\n');
  assert.equal(countInternalMarkdownLinks(externalOnly).length, 0);

  const internalLinks = Array.from(
    { length: MAX_INTERNAL_LINKS + 1 },
    (_, i) => `[doc-${i}](docs/p-${i}.md)`
  ).join('\n');
  writeFile(dir, 'REVIEW.md', `${internalLinks}\n`);

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'fail');
  assert.equal(res.linkCount, MAX_INTERNAL_LINKS + 1);
  assert.ok(res.errors.some((e) => e.code === 'REVIEW_MD_TOO_MANY_LINKS'));
});

test('warns on ignored subdirectory REVIEW.md, nested @include, and volatile file:line refs', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  writeFile(dir, 'review-extra.md', '@nested.md\nCheck scripts/foo.js:42\n');
  writeFile(dir, 'REVIEW.md', '@review-extra.md\n');
  writeFile(dir, 'services/Tests/REVIEW.md', 'Do not run here.\n');

  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'warn');
  const warnCodes = new Set(res.warnings.map((w) => w.code));
  assert.ok(warnCodes.has('REVIEW_MD_NESTED_INCLUDE'));
  assert.ok(warnCodes.has('REVIEW_MD_VOLATILE_LINE_REF'));
  assert.ok(warnCodes.has('REVIEW_MD_IGNORED_SUBDIR'));

  const strictRun = spawnSync(process.execPath, [CLI_PATH, '--project-root', dir, '--strict'], {
    encoding: 'utf8',
  });
  assert.equal(strictRun.status, 1);
});

test('fails closed on path escape and symlink target', (t) => {
  const dir = makeTempRepo();
  const outside = makeTempRepo();
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  });

  const escapeClass = classifyIncludeTarget('../secret.md');
  assert.equal(escapeClass.valid, false);
  assert.equal(escapeClass.code, 'REVIEW_MD_INCLUDE_PATH_ESCAPE');

  const outsideFile = writeFile(outside, 'leak.md', 'secret\n');
  const linkPath = path.join(dir, 'linked-rule.md');
  let symlinkCreated = false;
  try {
    fs.symlinkSync(outsideFile, linkPath);
    symlinkCreated = true;
  } catch (error) {
    // Windows without Developer Mode / elevated symlink privilege may throw EPERM.
    if (error && (error.code === 'EPERM' || error.code === 'EACCES')) {
      symlinkCreated = false;
    } else {
      throw error;
    }
  }

  writeFile(dir, 'REVIEW.md', symlinkCreated ? '@linked-rule.md\n' : '@../secret.md\n');
  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'fail');
  if (symlinkCreated) {
    assert.ok(res.errors.some((e) => e.code === 'REVIEW_MD_PATH_UNSAFE'));
  } else {
    assert.ok(res.errors.some((e) => e.code === 'REVIEW_MD_INCLUDE_PATH_ESCAPE'));
  }

  // Also test directory junction/symlink inside .claude/skills/<folder> (works unprivileged on Windows).
  const dir2 = makeTempRepo();
  t.after(() => fs.rmSync(dir2, { recursive: true, force: true }));
  writeFile(outside, 'SKILL.md', 'escaped skill\n');
  fs.mkdirSync(path.join(dir2, '.claude', 'skills'), { recursive: true });
  const linkType = process.platform === 'win32' ? 'junction' : 'dir';
  fs.symlinkSync(outside, path.join(dir2, '.claude', 'skills', 'escaped-skill'), linkType);
  writeFile(dir2, 'REVIEW.md', '@.claude/skills/escaped-skill/SKILL.md\n');
  const res2 = lintReviewMdProject({ projectRoot: dir2 });
  assert.equal(res2.status, 'fail');
  assert.ok(res2.errors.some((e) => e.code === 'REVIEW_MD_PATH_UNSAFE'));
});

test('rejects NUL bytes in REVIEW.md and verifies current tech-persistence repo is clean absent', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  fs.writeFileSync(path.join(dir, 'REVIEW.md'), Buffer.from('hello\u0000world', 'utf8'));
  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'fail');
  assert.ok(res.errors.some((e) => e.code === 'REVIEW_MD_INVALID_TEXT'));

  const repoRoot = path.resolve(__dirname, '..');
  const dogfood = lintReviewMdProject({ projectRoot: repoRoot });
  assert.equal(dogfood.status, 'absent');
});

test('project-level REVIEW.md.template itself validates cleanly when copied as REVIEW.md', (t) => {
  const dir = makeTempRepo();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const templatePath = path.resolve(__dirname, '..', 'project-level', 'REVIEW.md.template');
  fs.copyFileSync(templatePath, path.join(dir, 'REVIEW.md'));
  const res = lintReviewMdProject({ projectRoot: dir });
  assert.equal(res.status, 'ok', JSON.stringify(res));
  assert.equal(res.errors.length, 0);
  assert.equal(res.warnings.length, 0);
});

test('CLI handles nonexistent --project-root gracefully with exit 1 and structured JSON', (t) => {
  const missingDir = path.join(os.tmpdir(), `tp-review-md-missing-${Date.now()}-${process.pid}`);
  const run = spawnSync(process.execPath, [CLI_PATH, '--project-root', missingDir, '--json'], {
    encoding: 'utf8',
  });
  assert.equal(run.status, 1);
  const parsed = JSON.parse(run.stdout);
  assert.equal(parsed.status, 'fail');
  assert.equal(parsed.failed, true);
  assert.ok(parsed.errors.some((e) => e.code === 'REVIEW_MD_ROOT_UNAVAILABLE'));
});
