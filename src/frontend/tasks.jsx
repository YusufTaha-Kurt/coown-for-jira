import React, { useEffect, useState } from 'react';
import {
  Box, Button, Checkbox, DynamicTable, EmptyState, Icon, Inline, Link, Lozenge, SectionMessage, Select, Spinner, Stack, Text, Tooltip, xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const CATEGORY_APPEARANCE = { new: 'default', indeterminate: 'inprogress', done: 'success' };

const BULK_LIMIT = 50;
const TARGET_OPTIONS = [
  { label: 'In progress', value: 'progress' },
  { label: 'Done', value: 'done' },
];

const HEAD_CELLS = [
    { key: 'key', content: 'Work item' },
    { key: 'summary', content: 'Summary' },
    { key: 'status', content: 'Status' },
    { key: 'subtasks', content: 'Sub-tasks done' },
    { key: 'note', content: 'Mini note' },
];

function resultLine(r) {
  if (r.outcome === 'changed') return `${r.key} → ${r.status} ✓`;
  if (r.outcome === 'unchanged') return `${r.key} already ${r.status}`;
  return `${r.key} ✗ ${r.reason}`;
}

function MiniNote({ note }) {
  if (!note) {
    return (
      <Text size="small" color="color.text.subtlest">
        No mini note
      </Text>
    );
  }
  return (
    <Tooltip content={note}>
      <Icon glyph="question-circle" label={`Mini note: ${note}`} />
    </Tooltip>
  );
}

export function Tasks() {
  const [tasks, setTasks] = useState(null);
  const [nextPageToken, setNextPageToken] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState([]);
  const [target, setTarget] = useState(null);
  const [results, setResults] = useState(null);

  const load = async (token) => {
    setBusy(true);
    setError(null);
    const res = await invoke('getTasks', token ? { nextPageToken: token } : {});
    if (res?.ok) {
      setTasks((old) => (token ? [...(old || []), ...res.data.tasks] : res.data.tasks));
      setNextPageToken(res.data.nextPageToken);
    } else {
      setError(res?.message || 'Could not load the work items.');
    }
    setBusy(false);
  };
  useEffect(() => {
    load();
  }, []);

  if (!tasks && !error) return <Spinner label="Loading work items" />;

  const keys = (tasks || []).map((t) => t.key);
  const isSelected = (key) => selected.includes(key);
  const toggle = (key) => setSelected((old) => (old.includes(key) ? old.filter((k) => k !== key) : [...old, key]));
  const allSelected = keys.length > 0 && keys.every(isSelected);
  const toggleAll = () => setSelected(allSelected ? [] : keys.slice(0, BULK_LIMIT));
  const startSelecting = () => {
    setTarget(null);
    setSelecting(true);
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected([]);
    setTarget(null);
  };
  const apply = async () => {
    if (!target) return;
    setBusy(true);
    setError(null);
    setResults(null);
    const res = await invoke('bulkStatus', { keys: selected, target: target.value });
    setBusy(false);
    if (!res?.ok) {
      setError(res?.message || 'Could not change the statuses.');
      return;
    }
    setResults(res.data.results);
    stopSelecting();
    await load();
  };

  const head = {
    cells: selecting
      ? [{ key: 'select', content: <Checkbox label="Select all" isChecked={allSelected} isDisabled={busy} onChange={toggleAll} /> }, ...HEAD_CELLS]
      : HEAD_CELLS,
  };
  const rows = (tasks || []).map((t) => ({
    key: t.key,
    cells: [
      ...(selecting
        ? [{ key: 'select', content: <Checkbox label={`Select ${t.key}`} isChecked={isSelected(t.key)} isDisabled={busy} onChange={() => toggle(t.key)} /> }]
        : []),
      { key: 'key', content: <Link href={`/browse/${t.key}`}>{t.key}</Link> },
      { key: 'summary', content: t.summary },
      { key: 'status', content: <Lozenge appearance={CATEGORY_APPEARANCE[t.statusCategory] || 'default'}>{t.status}</Lozenge> },
      { key: 'subtasks', content: t.subtasks.total ? `${t.subtasks.done}/${t.subtasks.total}` : '-' },
      { key: 'note', content: <MiniNote note={t.miniNote} /> },
    ],
  }));

  return (
    <Stack space="space.200">
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {results && (
        <SectionMessage
          appearance={results.every((r) => r.outcome !== 'failed' && r.outcome !== 'skipped') ? 'success' : 'warning'}
          title="Status change"
        >
          <Stack space="space.050">
            {results.map((r) => (
              <Text key={r.key}>{resultLine(r)}</Text>
            ))}
          </Stack>
        </SectionMessage>
      )}
      {tasks && tasks.length > 0 && !selecting && (
        <Inline>
          <Button isDisabled={busy} onClick={startSelecting}>
            Select
          </Button>
        </Inline>
      )}
      {selecting && (
        <Inline space="space.100" alignBlock="center">
          <Text>{selected.length} selected</Text>
          <Box xcss={xcss({ width: '160px' })}>
            <Select
              inputId="bulk-target"
              placeholder="Choose status"
              options={TARGET_OPTIONS}
              value={target}
              onChange={(o) => setTarget(o || null)}
              isDisabled={busy}
            />
          </Box>
          <Button appearance="primary" isDisabled={busy || !target || !selected.length || selected.length > BULK_LIMIT} onClick={apply}>
            {target ? `Apply: ${target.label}` : 'Apply'}
          </Button>
          <Button appearance="subtle" isDisabled={busy} onClick={stopSelecting}>
            Cancel
          </Button>
          {selected.length > BULK_LIMIT && <Text size="small">At most {BULK_LIMIT} at a time.</Text>}
          {busy && <Spinner size="small" label="Changing statuses" />}
        </Inline>
      )}
      {tasks && tasks.length === 0 && <EmptyState header="No work items yet" description="Work items you can view in this project appear here." />}
      {rows.length > 0 && <DynamicTable caption="Work items" head={head} rows={rows} />}
      {nextPageToken && (
        <Box xcss={xcss({ paddingBlock: 'space.100' })}>
          <Button isDisabled={busy} onClick={() => load(nextPageToken)}>
            Load more
          </Button>
        </Box>
      )}
    </Stack>
  );
}
