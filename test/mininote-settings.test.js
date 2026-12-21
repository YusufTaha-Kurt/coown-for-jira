import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as N from '../src/core/mininote.js';
import * as S from '../src/core/settings.js';

const ext = (env, key = 'coown-mini-note') => `ari:cloud:ecosystem::extension/app-1/${env}/static/${key}`;

test('cascadeDone is on unless it was turned off', () => {
  assert.deepEqual(S.withDefaults(undefined), { cascadeDone: true, adminForceClose: true });
  assert.deepEqual(S.withDefaults({}), { cascadeDone: true, adminForceClose: true });
  assert.deepEqual(S.withDefaults({ cascadeDone: false }), { cascadeDone: false, adminForceClose: true });
  assert.deepEqual(S.withDefaults({ cascadeDone: 'no', adminForceClose: false }), { cascadeDone: true, adminForceClose: false });
});

test('setting changes are validated and unknown keys dropped', () => {
  assert.deepEqual(S.applySettings(undefined, { cascadeDone: false, evil: 1 }), { cascadeDone: false, adminForceClose: true });
  for (const bad of [undefined, null, {}, { cascadeDone: 'false' }]) {
    assert.throws(() => S.applySettings({}, bad), { code: 'BAD_INPUT' });
  }
});

test('the mini note field is found by its extension key, never by name', () => {
  const fields = [
    { id: 'summary', name: 'Summary', schema: { type: 'string' } },
    { id: 'customfield_1', name: 'Mini note', schema: { custom: 'com.atlassian.jira.plugin:textfield' } },
    { id: 'customfield_2', name: 'Other', schema: { custom: ext('env-dev', 'not-coown-mini-note') } },
    { id: 'customfield_3', name: 'Mini note', schema: { custom: ext('env-prod') } },
    { id: 'customfield_4', name: 'Mini note (DEV)', schema: { custom: ext('env-dev') } },
  ];
  assert.equal(N.findMiniNoteFieldId(fields, 'env-dev'), 'customfield_4');
  assert.equal(N.findMiniNoteFieldId(fields, 'env-prod'), 'customfield_3');
  assert.equal(N.findMiniNoteFieldId(fields), 'customfield_3');
  assert.equal(N.findMiniNoteFieldId(fields.slice(0, 3)), null);
  assert.equal(N.findMiniNoteFieldId(undefined), null);
});

test('note text is trimmed, limited to 140 characters, and null when empty', () => {
  assert.equal(N.noteText('  for the audit  '), 'for the audit');
  assert.equal(N.noteText('x'.repeat(140)).length, 140);
  assert.equal(N.noteText('x'.repeat(141)).length, 140);
  for (const empty of [null, undefined, '', '   ', 5]) assert.equal(N.noteText(empty), null);
});

test('the manifest validation uses the same limit as the code', () => {
  const manifest = readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(N.MINI_NOTE_MAX, 140);
  assert.ok(manifest.includes(`expression: value == null || value.length <= ${N.MINI_NOTE_MAX}\n`));
});

test('task rows carry sub-task progress and the note', () => {
  const sub = (key) => ({ fields: { status: { statusCategory: { key } } } });
  const issue = {
    key: 'A-1',
    fields: {
      summary: 'S',
      status: { name: 'Doing', statusCategory: { key: 'indeterminate' } },
      subtasks: [sub('done'), sub('new')],
      customfield_4: 'why',
    },
  };
  assert.deepEqual(N.toTaskRow(issue, 'customfield_4'), {
    key: 'A-1', summary: 'S', status: 'Doing', statusCategory: 'indeterminate', subtasks: { done: 1, total: 2 }, miniNote: 'why',
  });
  assert.equal(N.toTaskRow(issue, null).miniNote, null);
  assert.deepEqual(N.subtaskProgress(undefined), { done: 0, total: 0 });
});

test('admin force close is on by default and validated like the other settings', () => {
  assert.deepEqual(S.applySettings({ cascadeDone: false }, { adminForceClose: false }), { cascadeDone: false, adminForceClose: false });
  assert.throws(() => S.applySettings({}, { cascadeDone: true, adminForceClose: 1 }), { code: 'BAD_INPUT' });
});
