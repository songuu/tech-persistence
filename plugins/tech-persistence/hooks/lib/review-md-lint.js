'use strict';

/**
 * review-md-lint.js — Deterministic validator for root and subdirectory REVIEW.md files.
 *
 * Checks Anthropic Code Review / `/eval-builder` hard constraints plus Tech Persistence
 * safety & anti-drift guards so REVIEW.md can be shared reliably across Claude Code,
 * Codex, and Gemini/Antigravity runtimes without silent skips.
 *
 * Pure analysis helpers are separated from filesystem traversal for easy unit testing.
 */

const fs = require('fs');
const path = require('path');

const MAX_TOTAL_BYTES = 150_000;
const MAX_SUBDIR_TOTAL_BYTES = 150_000;
const MAX_INCLUDES = 8;
const MAX_SKILL_BYTES = 30_000;
const MAX_INTERNAL_LINKS = 64;

const IGNORED_SUBDIR_SEGMENTS = Object.freeze(new Set([
  // Tests
  'test', 'tests', '__tests__', 'testdata', 'fixtures', '__fixtures__',
  'golden', 'corpus', 'snapshots', '__snapshots__',
  // Examples
  'example', 'examples', 'sample', 'samples', 'demo', 'demos',
  // Generated code
  'generated',
  // Third-party code
  'vendor', 'third_party', 'third-party', 'thirdparty', 'node_modules',
  'bower_components', 'external', 'extern', 'deps', 'godeps', 'pods',
  'carthage', 'site-packages', 'contrib',
]));

const TRAVERSAL_SKIP_DIRS = Object.freeze(new Set([
  '.git',
  '.worktrees',
  '.agent-runs',
  'node_modules',
]));

const SKILL_INCLUDE_RE = /^\.claude\/skills\/([^/\\\s]+)\/SKILL\.md$/;
const ROOT_SIBLING_RE = /^[^/\\\s]+$/;
const VOLATILE_LINE_REF_RE = /(?:^|[\s`(["'])([A-Za-z0-9_./-]+\.(?:jsonl|json|mjs|cjs|tsx|ts|jsx|js|py|go|rs|java|rb|sh|ps1|yml|yaml|toml|md)):(\d+)\b/g;

function normalizeLf(value) {
  return String(value).replace(/\r\n?/g, '\n');
}

function normalizeSlashes(value) {
  return String(value).replace(/\\/g, '/');
}

function samePath(left, right) {
  const resolvedLeft = path.resolve(left);
  const resolvedRight = path.resolve(right);
  return process.platform === 'win32'
    ? resolvedLeft.toLowerCase() === resolvedRight.toLowerCase()
    : resolvedLeft === resolvedRight;
}

function isInsideRoot(rootDir, targetPath) {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return rel === '' || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function utf8ByteLength(text) {
  return Buffer.byteLength(normalizeLf(text), 'utf8');
}

function stripFencedCodeBlocks(text) {
  const lines = normalizeLf(text).split('\n');
  const kept = [];
  let activeFence = null;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!activeFence) {
        activeFence = { char: marker[0], len: marker.length };
      } else if (marker[0] === activeFence.char && marker.length >= activeFence.len) {
        activeFence = null;
      }
      kept.push('');
      continue;
    }
    kept.push(activeFence ? '' : line);
  }
  return kept.join('\n');
}

function stripInlineCode(text) {
  return String(text).replace(/`+[^`\n]*`+/g, '');
}

function stripHtmlComments(text) {
  return String(text).replace(/<!--[\s\S]*?-->/g, (match) => match.replace(/[^\n]/g, ''));
}

function parseIncludeLines(text) {
  const cleaned = stripHtmlComments(stripFencedCodeBlocks(text));
  const lines = cleaned.split('\n');
  const results = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index].trimEnd();
    if (!line.startsWith('@') || line.length < 2) continue;
    const rawTarget = line.slice(1);
    // Ignore obvious prose mentions like "@ Alice" or pure "@ " bullets.
    if (/^\s/.test(rawTarget)) continue;
    results.push({
      line: index + 1,
      raw: line,
      target: rawTarget,
    });
  }
  return results;
}

function classifyIncludeTarget(rawTarget) {
  const target = String(rawTarget || '');
  if (!target) {
    return { valid: false, kind: 'invalid', code: 'REVIEW_MD_INCLUDE_EMPTY', reason: 'empty @include target' };
  }
  if (/\s/.test(target)) {
    return {
      valid: false,
      kind: 'invalid',
      code: 'REVIEW_MD_INCLUDE_INVALID_SPACE',
      reason: `include target contains whitespace ("@${target}"); spaces are not supported`,
    };
  }
  if (
    target.includes('\\')
    || target.startsWith('/')
    || /^[a-zA-Z]:/.test(target)
    || target.split('/').some((seg) => seg === '..' || seg === '.')
  ) {
    return {
      valid: false,
      kind: 'invalid',
      code: 'REVIEW_MD_INCLUDE_PATH_ESCAPE',
      reason: `include target uses unsafe or relative escape path ("@${target}")`,
    };
  }
  const skillMatch = SKILL_INCLUDE_RE.exec(target);
  if (skillMatch) {
    const folder = skillMatch[1];
    if (folder === '.' || folder === '..') {
      return {
        valid: false,
        kind: 'invalid',
        code: 'REVIEW_MD_INCLUDE_PATH_ESCAPE',
        reason: `skill include target escapes skills directory ("@${target}")`,
      };
    }
    return { valid: true, kind: 'skill', normalized: target };
  }
  if (ROOT_SIBLING_RE.test(target) && target !== '.' && target !== '..') {
    return { valid: true, kind: 'root-file', normalized: target };
  }
  const extraHint = target.startsWith('.claude/rules/')
    ? ' (Claude Code Review does not resolve @.claude/rules/*; place a root sibling file or .claude/skills/<folder>/SKILL.md instead)'
    : ' (only root-level sibling files or .claude/skills/<folder>/SKILL.md are supported)';
  return {
    valid: false,
    kind: 'invalid',
    code: 'REVIEW_MD_INCLUDE_UNSUPPORTED_SUBDIR',
    reason: `unsupported subdirectory @include "@${target}"${extraHint}`,
  };
}

function countInternalMarkdownLinks(text) {
  const cleaned = stripInlineCode(stripHtmlComments(stripFencedCodeBlocks(text)));
  // Match standard inline Markdown links [label](dest), skipping images ![alt](src).
  const linkRe = /(?<!!)\[[^\]\n]+\]\(([^)\n]+)\)/g;
  const links = [];
  let match;
  while ((match = linkRe.exec(cleaned)) !== null) {
    let dest = match[1].trim();
    if (!dest) continue;
    if (dest.startsWith('<')) {
      const closing = dest.indexOf('>');
      dest = closing > 0 ? dest.slice(1, closing).trim() : dest.slice(1).trim();
    } else {
      dest = dest.split(/\s+/)[0];
    }
    if (!dest) continue;
    const lower = dest.toLowerCase();
    if (
      lower.startsWith('http://')
      || lower.startsWith('https://')
      || lower.startsWith('mailto:')
      || dest.startsWith('#')
    ) {
      continue;
    }
    links.push(dest);
  }
  return links;
}

function findVolatileLineRefs(text) {
  const cleaned = stripHtmlComments(stripFencedCodeBlocks(text));
  const refs = [];
  VOLATILE_LINE_REF_RE.lastIndex = 0;
  let match;
  while ((match = VOLATILE_LINE_REF_RE.exec(cleaned)) !== null) {
    refs.push(`${match[1]}:${match[2]}`);
  }
  return refs;
}

function findIgnoredSubdirSegment(relPath) {
  const normalized = normalizeSlashes(relPath);
  const parts = normalized.split('/').filter(Boolean);
  // Exclude the final filename (`REVIEW.md`).
  const dirs = parts.slice(0, -1);
  for (const seg of dirs) {
    if (IGNORED_SUBDIR_SEGMENTS.has(seg.toLowerCase())) {
      return seg;
    }
  }
  return null;
}

function safeReadRepoFile(repoRoot, relPath) {
  const rootReal = fs.realpathSync.native(path.resolve(repoRoot));
  const normalizedRel = normalizeSlashes(relPath);
  const segments = normalizedRel.split('/').filter(Boolean);
  if (segments.length === 0 || segments.some((seg) => seg === '.' || seg === '..')) {
    return { ok: false, code: 'REVIEW_MD_PATH_UNSAFE', message: `invalid relative path: ${relPath}` };
  }

  let current = rootReal;
  for (let index = 0; index < segments.length; index += 1) {
    current = path.join(current, segments[index]);
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (error && error.code === 'ENOENT') {
        return { ok: false, code: 'ENOENT', message: `file not found: ${normalizedRel}` };
      }
      return { ok: false, code: 'REVIEW_MD_IO_ERROR', message: `cannot stat ${normalizedRel}: ${error.message}` };
    }
    if (stat.isSymbolicLink()) {
      return {
        ok: false,
        code: 'REVIEW_MD_PATH_UNSAFE',
        message: `symbolic link or junction forbidden in path: ${normalizedRel}`,
      };
    }
    const isLast = index === segments.length - 1;
    if (isLast && !stat.isFile()) {
      return {
        ok: false,
        code: 'REVIEW_MD_PATH_UNSAFE',
        message: `target is not a regular file: ${normalizedRel}`,
      };
    }
    if (!isLast && !stat.isDirectory()) {
      return {
        ok: false,
        code: 'REVIEW_MD_PATH_UNSAFE',
        message: `parent segment is not a directory: ${normalizedRel}`,
      };
    }
  }

  const targetReal = fs.realpathSync.native(current);
  if (!isInsideRoot(rootReal, targetReal)) {
    return {
      ok: false,
      code: 'REVIEW_MD_PATH_UNSAFE',
      message: `resolved path escapes repository root: ${normalizedRel}`,
    };
  }

  const buffer = fs.readFileSync(targetReal);
  if (buffer.includes(0)) {
    return {
      ok: false,
      code: 'REVIEW_MD_INVALID_TEXT',
      message: `file contains NUL byte(s): ${normalizedRel}`,
    };
  }
  const text = buffer.toString('utf8');
  if (!Buffer.from(text, 'utf8').equals(buffer)) {
    return {
      ok: false,
      code: 'REVIEW_MD_INVALID_TEXT',
      message: `file is not valid UTF-8 text: ${normalizedRel}`,
    };
  }
  return {
    ok: true,
    path: normalizedRel,
    text,
    bytes: utf8ByteLength(text),
  };
}

function discoverSubdirReviewFiles(repoRoot, rootFileRel = 'REVIEW.md') {
  const rootReal = fs.realpathSync.native(path.resolve(repoRoot));
  const normalizedRootRel = normalizeSlashes(rootFileRel);
  const found = [];

  function walk(dirAbs, relPrefix) {
    let entries;
    try {
      entries = fs.readdirSync(dirAbs, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue;
      const entryRel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
      const entryAbs = path.join(dirAbs, entry.name);
      if (entry.isDirectory()) {
        if (TRAVERSAL_SKIP_DIRS.has(entry.name)) continue;
        walk(entryAbs, entryRel);
      } else if (entry.isFile() && entry.name === 'REVIEW.md') {
        if (entryRel !== normalizedRootRel) {
          found.push(entryRel);
        }
      }
    }
  }

  walk(rootReal, '');
  return found;
}

function lintReviewMdProject(options = {}) {
  const projectRoot = path.resolve(options.projectRoot || process.cwd());
  const rootFileRel = normalizeSlashes(options.file || 'REVIEW.md');
  const scanSubdirs = options.scanSubdirs !== false;

  const errors = [];
  const warnings = [];
  const includes = [];
  const subdirs = [];

  const rootRead = safeReadRepoFile(projectRoot, rootFileRel);
  const discoveredSubdirs = scanSubdirs ? discoverSubdirReviewFiles(projectRoot, rootFileRel) : [];

  if (!rootRead.ok && rootRead.code === 'ENOENT' && discoveredSubdirs.length === 0) {
    return {
      status: 'absent',
      file: rootFileRel,
      totalBytes: 0,
      subdirBytes: 0,
      includeCount: 0,
      linkCount: 0,
      includes,
      subdirs,
      errors,
      warnings,
    };
  }

  let totalBytes = 0;
  let linkCount = 0;

  if (!rootRead.ok) {
    if (rootRead.code !== 'ENOENT') {
      errors.push({ code: rootRead.code, path: rootFileRel, message: rootRead.message });
    }
  } else {
    totalBytes += rootRead.bytes;
    const rootLinks = countInternalMarkdownLinks(rootRead.text);
    linkCount += rootLinks.length;

    const rootVolatileRefs = findVolatileLineRefs(rootRead.text);
    if (rootVolatileRefs.length > 0) {
      warnings.push({
        code: 'REVIEW_MD_VOLATILE_LINE_REF',
        path: rootFileRel,
        message: `contains volatile file:line reference(s) (${rootVolatileRefs.slice(0, 3).join(', ')}); prefer symbol or path-level rules`,
      });
    }

    const parsedIncludes = parseIncludeLines(rootRead.text);
    const seenTargets = new Set();

    for (const item of parsedIncludes) {
      const classified = classifyIncludeTarget(item.target);
      if (!classified.valid) {
        errors.push({
          code: classified.code,
          path: rootFileRel,
          line: item.line,
          message: classified.reason,
        });
        continue;
      }
      if (seenTargets.has(classified.normalized)) {
        warnings.push({
          code: 'REVIEW_MD_DUPLICATE_INCLUDE',
          path: rootFileRel,
          line: item.line,
          message: `duplicate @include "@${classified.normalized}"`,
        });
        continue;
      }
      seenTargets.add(classified.normalized);

      const includeRead = safeReadRepoFile(projectRoot, classified.normalized);
      if (!includeRead.ok) {
        const code = includeRead.code === 'ENOENT' ? 'REVIEW_MD_INCLUDE_MISSING' : includeRead.code;
        errors.push({
          code,
          path: classified.normalized,
          line: item.line,
          message: includeRead.message,
        });
        continue;
      }

      totalBytes += includeRead.bytes;
      const includeLinks = classified.kind === 'skill'
        ? []
        : countInternalMarkdownLinks(includeRead.text);
      linkCount += includeLinks.length;

      includes.push({
        target: classified.normalized,
        kind: classified.kind,
        bytes: includeRead.bytes,
        links: includeLinks.length,
      });

      if (classified.kind === 'skill' && includeRead.bytes > MAX_SKILL_BYTES) {
        errors.push({
          code: 'REVIEW_MD_SKILL_TOO_LARGE',
          path: classified.normalized,
          message: `included skill file is ${includeRead.bytes} bytes (limit: ${MAX_SKILL_BYTES})`,
        });
      }

      if (classified.kind !== 'skill') {
        const nested = parseIncludeLines(includeRead.text);
        if (nested.length > 0) {
          warnings.push({
            code: 'REVIEW_MD_NESTED_INCLUDE',
            path: classified.normalized,
            message: `nested @include line(s) found (${nested.map((entry) => entry.raw).slice(0, 3).join(', ')}); only 1-level includes from root REVIEW.md are resolved`,
          });
        }
      }

      const incVolatileRefs = findVolatileLineRefs(includeRead.text);
      if (incVolatileRefs.length > 0) {
        warnings.push({
          code: 'REVIEW_MD_VOLATILE_LINE_REF',
          path: classified.normalized,
          message: `contains volatile file:line reference(s) (${incVolatileRefs.slice(0, 3).join(', ')})`,
        });
      }
    }

    if (seenTargets.size > MAX_INCLUDES) {
      errors.push({
        code: 'REVIEW_MD_TOO_MANY_INCLUDES',
        path: rootFileRel,
        message: `root REVIEW.md includes ${seenTargets.size} distinct files (limit: ${MAX_INCLUDES})`,
      });
    }

    if (totalBytes > MAX_TOTAL_BYTES) {
      errors.push({
        code: 'REVIEW_MD_TOO_LARGE',
        path: rootFileRel,
        message: `root REVIEW.md plus included files total ${totalBytes} bytes (limit: ${MAX_TOTAL_BYTES})`,
      });
    }

    if (linkCount > MAX_INTERNAL_LINKS) {
      errors.push({
        code: 'REVIEW_MD_TOO_MANY_LINKS',
        path: rootFileRel,
        message: `found ${linkCount} non-external Markdown links across root REVIEW.md and non-skill includes (limit: ${MAX_INTERNAL_LINKS}; exceeding skips root REVIEW.md entirely)`,
      });
    }
  }

  let subdirBytes = 0;
  for (const subdirRel of discoveredSubdirs) {
    const ignoredSeg = findIgnoredSubdirSegment(subdirRel);
    const read = safeReadRepoFile(projectRoot, subdirRel);
    if (!read.ok) {
      errors.push({ code: read.code, path: subdirRel, message: read.message });
      continue;
    }

    const active = !ignoredSeg;
    if (active) subdirBytes += read.bytes;
    subdirs.push({
      path: subdirRel,
      bytes: read.bytes,
      ignoredBySegment: ignoredSeg,
    });

    if (ignoredSeg) {
      warnings.push({
        code: 'REVIEW_MD_IGNORED_SUBDIR',
        path: subdirRel,
        message: `subdirectory REVIEW.md sits under ignored directory "${ignoredSeg}" and will be skipped by Claude Code Review`,
      });
    }

    const nested = parseIncludeLines(read.text);
    if (nested.length > 0) {
      warnings.push({
        code: 'REVIEW_MD_NESTED_INCLUDE',
        path: subdirRel,
        message: `subdirectory REVIEW.md contains @include line(s) (${nested.map((entry) => entry.raw).slice(0, 3).join(', ')}); @include is only expanded in root REVIEW.md`,
      });
    }

    const subVolatile = findVolatileLineRefs(read.text);
    if (subVolatile.length > 0) {
      warnings.push({
        code: 'REVIEW_MD_VOLATILE_LINE_REF',
        path: subdirRel,
        message: `contains volatile file:line reference(s) (${subVolatile.slice(0, 3).join(', ')})`,
      });
    }
  }

  if (subdirBytes > MAX_SUBDIR_TOTAL_BYTES) {
    errors.push({
      code: 'REVIEW_MD_SUBDIR_BUDGET_EXCEEDED',
      path: rootFileRel,
      message: `active subdirectory REVIEW.md files total ${subdirBytes} bytes (limit: ${MAX_SUBDIR_TOTAL_BYTES})`,
    });
  }

  const status = errors.length > 0
    ? 'fail'
    : warnings.length > 0
      ? 'warn'
      : 'ok';

  return {
    status,
    file: rootFileRel,
    totalBytes,
    subdirBytes,
    includeCount: includes.length,
    linkCount,
    includes,
    subdirs,
    errors,
    warnings,
  };
}

module.exports = {
  MAX_TOTAL_BYTES,
  MAX_SUBDIR_TOTAL_BYTES,
  MAX_INCLUDES,
  MAX_SKILL_BYTES,
  MAX_INTERNAL_LINKS,
  IGNORED_SUBDIR_SEGMENTS,
  normalizeLf,
  utf8ByteLength,
  stripFencedCodeBlocks,
  parseIncludeLines,
  classifyIncludeTarget,
  countInternalMarkdownLinks,
  findVolatileLineRefs,
  findIgnoredSubdirSegment,
  safeReadRepoFile,
  discoverSubdirReviewFiles,
  lintReviewMdProject,
  samePath,
};
