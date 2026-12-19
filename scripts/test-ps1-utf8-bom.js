#!/usr/bin/env node

'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { inspectPs1Bom, formatPs1BomError } = require('./pre-commit-check');

const repoRoot = path.resolve(__dirname, '..');
const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);

// Unit tests for inspectPs1Bom
{
  const asciiOnly = Buffer.from('<#\nASCII PowerShell script\n#>\nWrite-Host "ok"\n', 'utf8');
  assert.deepStrictEqual(inspectPs1Bom(asciiOnly), {
    ok: true,
    hasUtf8Bom: false,
    firstLine: null,
    nonAsciiLineCount: 0,
    preview: '',
  });

  const empty = Buffer.alloc(0);
  assert.strictEqual(inspectPs1Bom(empty).ok, true);

  const nonAsciiWithBom = Buffer.concat([
    UTF8_BOM,
    Buffer.from('<#\n自进化工程系统安装脚本\n#>\nWrite-Host "完成"\n', 'utf8'),
  ]);
  assert.deepStrictEqual(inspectPs1Bom(nonAsciiWithBom), {
    ok: true,
    hasUtf8Bom: true,
    firstLine: null,
    nonAsciiLineCount: 0,
    preview: '',
  });

  // Historical regression shape from ed2c638 (install.ps1 line 3 Chinese without BOM)
  const nonAsciiNoBom = Buffer.from('<#\n.SYNOPSIS\n自进化工程系统\n#>\nWrite-Host "完成"\n', 'utf8');
  const failed = inspectPs1Bom(nonAsciiNoBom);
  assert.strictEqual(failed.ok, false);
  assert.strictEqual(failed.hasUtf8Bom, false);
  assert.strictEqual(failed.firstLine, 3);
  assert.strictEqual(failed.nonAsciiLineCount, 2);
  assert.strictEqual(failed.preview, '自进化工程系统');

  const formatted = formatPs1BomError([{ file: 'install.ps1', ...failed }]);
  assert.match(formatted, /PowerShell UTF-8 BOM 检查失败/);
  assert.match(formatted, /install\.ps1:3/);
  assert.match(formatted, /0xef,0xbb,0xbf/);
}

// Repo-wide invariant: every tracked *.ps1 file with non-ASCII bytes must have UTF-8 BOM
{
  const rawList = execFileSync('git', ['ls-files', '-z', '*.ps1'], {
    cwd: repoRoot,
    encoding: 'buffer',
  });
  const ps1Files = rawList
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .sort();

  assert.ok(ps1Files.length > 0, 'expected at least one tracked .ps1 file in repository');

  const violations = [];
  for (const rel of ps1Files) {
    const abs = path.join(repoRoot, rel);
    const bytes = fs.readFileSync(abs);
    const result = inspectPs1Bom(bytes);
    if (!result.ok) {
      violations.push({ file: rel, ...result });
    }
  }

  assert.strictEqual(
    violations.length,
    0,
    violations.length > 0 ? formatPs1BomError(violations) : ''
  );

  console.log(`[OK] verified ${ps1Files.length} tracked .ps1 file(s) for Windows PowerShell 5.1 UTF-8 BOM safety`);
}
