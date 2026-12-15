#!/usr/bin/env node

'use strict';

/**
 * review-md-check.js — On-demand deterministic validator for root and subdirectory REVIEW.md files.
 *
 * Exit codes:
 *   0 — ok, absent (without --require), or warn (without --strict)
 *   1 — validation failure (or absent with --require, or warn with --strict)
 *   2 — invalid CLI usage
 */

const path = require('path');
const { lintReviewMdProject } = require('./lib/review-md-lint');

function parseArgs(argv) {
  const options = {
    projectRoot: process.cwd(),
    file: 'REVIEW.md',
    scanSubdirs: true,
    requireFile: false,
    strict: false,
    json: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--project-root' || arg === '--file') {
      const value = argv[++index];
      if (!value) throw new Error(`${arg} requires a value`);
      if (arg === '--project-root') options.projectRoot = value;
      else options.file = value;
    } else if (arg === '--no-subdirs') {
      options.scanSubdirs = false;
    } else if (arg === '--require') {
      options.requireFile = true;
    } else if (arg === '--strict') {
      options.strict = true;
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--help' || arg === '-h') {
      options.help = true;
    } else {
      throw new Error(`unknown argument: ${arg}`);
    }
  }
  return options;
}

function helpText() {
  return [
    'Usage: node scripts/review-md-check.js [options]',
    '',
    '  --project-root <path>  Repository root to inspect (default: cwd)',
    '  --file <rel-path>      Root REVIEW.md relative path (default: REVIEW.md)',
    '  --no-subdirs           Skip scanning subdirectory REVIEW.md files',
    '  --require              Fail with exit code 1 if REVIEW.md is absent',
    '  --strict               Fail with exit code 1 when warnings are present',
    '  --json                 Emit machine-readable JSON report',
    '  -h, --help             Show this help message',
  ].join('\n');
}

function formatTextReport(result) {
  const lines = [];
  if (result.status === 'absent') {
    lines.push(`[OK] no ${result.file} found (status=absent)`);
    return lines.join('\n');
  }
  const tag = result.status === 'fail' ? 'FAIL' : result.status === 'warn' ? 'WARN' : 'OK';
  lines.push(
    `[${tag}] ${result.file}: bytes=${result.totalBytes} includes=${result.includeCount} links=${result.linkCount} subdirs=${result.subdirs.length} errors=${result.errors.length} warnings=${result.warnings.length}`
  );
  for (const err of result.errors) {
    const loc = err.line ? `${err.path}:${err.line}` : err.path;
    lines.push(`  [error] ${err.code} (${loc}): ${err.message}`);
  }
  for (const warn of result.warnings) {
    const loc = warn.line ? `${warn.path}:${warn.line}` : warn.path;
    lines.push(`  [warn]  ${warn.code} (${loc}): ${warn.message}`);
  }
  return lines.join('\n');
}

function main(argv = process.argv.slice(2)) {
  let options;
  try {
    options = parseArgs(argv);
  } catch (error) {
    console.error(`[USAGE] ${error.message}`);
    console.error(helpText());
    return 2;
  }

  if (options.help) {
    console.log(helpText());
    return 0;
  }

  let result;
  try {
    result = lintReviewMdProject({
      projectRoot: path.resolve(options.projectRoot),
      file: options.file,
      scanSubdirs: options.scanSubdirs,
    });
  } catch (error) {
    result = {
      status: 'fail',
      file: options.file,
      totalBytes: 0,
      subdirBytes: 0,
      includeCount: 0,
      linkCount: 0,
      includes: [],
      subdirs: [],
      errors: [
        {
          code: 'REVIEW_MD_ROOT_UNAVAILABLE',
          path: options.projectRoot,
          message: `cannot inspect project root "${options.projectRoot}": ${error.message}`,
        },
      ],
      warnings: [],
    };
  }

  const failed = result.status === 'fail'
    || (options.requireFile && result.status === 'absent')
    || (options.strict && result.status === 'warn');

  if (options.json) {
    console.log(JSON.stringify({ ...result, failed }));
  } else {
    console.log(formatTextReport(result));
    if (options.requireFile && result.status === 'absent') {
      console.error(`[FAIL] ${result.file} is required (--require)`);
    }
  }

  return failed ? 1 : 0;
}

if (require.main === module) {
  process.exit(main());
}

module.exports = {
  parseArgs,
  helpText,
  formatTextReport,
  main,
};
