import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FEEDBACK_ENDPOINT, FEEDBACK_APP, FEEDBACK_VERSION, mountFeedback } from '../src/feedbackconfig.js';
import { readFileSync } from 'node:fs';

test('feedback config: slug and version match the project', () => {
  assert.equal(FEEDBACK_APP, 'mapme');
  assert.equal(FEEDBACK_VERSION, JSON.parse(readFileSync('package.json', 'utf8')).version);
});

test('feedback tab stays hidden while the endpoint is empty', () => {
  let mounted = false;
  assert.equal(FEEDBACK_ENDPOINT === '' ? mountFeedback({ CortexFeedback: { mount: () => (mounted = true) } }) : false, false);
  assert.equal(mounted, false);
  assert.equal(mountFeedback({}), false);
});
