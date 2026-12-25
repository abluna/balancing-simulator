// The script that decides whether the Claude review lets a pull request through.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('../.github/review-gate.sh', import.meta.url));

// Runs the gate on a review and a log (text, or a value to write as JSON).
function gate({ review = '', log }) {
  const dir = mkdtempSync(join(tmpdir(), 'review-gate-'));
  try {
    const LOG = join(dir, 'log.json');
    const REPORT = join(dir, 'review.md');
    if (log !== undefined) writeFileSync(LOG, typeof log === 'string' ? log : JSON.stringify(log));
    const env = { ...process.env, REVIEW: review && JSON.stringify(review), LOG, REPORT };
    const { status, stdout } = spawnSync('bash', [script], { env, encoding: 'utf8' });
    return { status, stdout, report: readFileSync(REPORT, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true });
  }
}

const failed = (result) => [{ type: 'assistant', text: 'private' }, { type: 'result', is_error: true, ...result }];

test('only a clear pass lets a pull request through', () => {
  const pass = gate({ review: { verdict: 'pass', summary: 'fine' } });
  assert.equal(pass.status, 0);
  assert.match(pass.report, /pass\n\nfine/);
  const fail = gate({ review: { verdict: 'fail', summary: 'a bug' } });
  assert.equal(fail.status, 1);
  assert.match(fail.report, /fail\n\na bug/);
  assert.equal(gate({ review: { summary: 'no verdict' } }).status, 1);
});

test('a missing, empty, broken or successful log fails and shows nothing from it', () => {
  const success = [{ type: 'result', subtype: 'success', is_error: false, result: 'private' }];
  for (const log of [undefined, '', '{ private', success]) {
    const { status, stdout, report } = gate({ log });
    assert.equal(status, 1);
    assert.match(report, /no result\. See the job log\./);
    assert.doesNotMatch(stdout, /private|Claude error/);
  }
});

test('the error goes to the job log and only its kind to the pull request', () => {
  const cases = [
    [{ subtype: 'success', result: 'API Error: 401 token for org-123 is invalid' }, /401.*org-123/, /could not sign in/],
    [{ subtype: 'success', result: 'Usage limit reached for org-123' }, /Usage limit/, /usage limit/],
    [{ subtype: 'error_max_turns' }, /error_max_turns/, /ran out of turns/],
    [{ subtype: 'error_during_execution', errors: ['org-123 broke', 'twice'] }, /org-123 broke; twice/, /stopped with an error/],
  ];
  for (const [result, logged, posted] of cases) {
    const { status, stdout, report } = gate({ log: failed(result) });
    assert.equal(status, 1);
    assert.match(stdout, logged);
    assert.match(report, posted);
    assert.doesNotMatch(report, /org-123/);
    assert.doesNotMatch(stdout, /private/);
  }
});
