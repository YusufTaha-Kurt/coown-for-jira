import React, { useEffect, useState } from 'react';
import { DynamicTable, EmptyState, Inline, Link, Lozenge, SectionMessage, Select, Spinner, Stack, Text } from '@forge/react';
import { invoke } from '@forge/bridge';

const FILTERS = [
  { label: 'All', value: 'all' },
  { label: 'Completed', value: 'completed' },
  { label: 'Reopened', value: 'reopened' },
];

const METHOD_LABEL = {
  manual: 'Manual',
  automation: 'App or automation',
  bulk: 'Bulk',
  cascade: 'With its parent',
  admin_force: 'Admin force close',
};

const HEAD = {
  cells: [
    { key: 'at', content: 'Time' },
    { key: 'key', content: 'Work item' },
    { key: 'kind', content: 'Action' },
    { key: 'by', content: 'By' },
    { key: 'move', content: 'From → to' },
    { key: 'how', content: 'How' },
  ],
};

export function DoneLog() {
  const [filter, setFilter] = useState(FILTERS[0]);
  const [entries, setEntries] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let live = true;
    setEntries(null);
    setError(null);
    invoke('getDoneLog', { kind: filter.value }).then((res) => {
      if (!live) return;
      if (res?.ok) setEntries(res.data.entries);
      else setError(res?.message || 'Could not load the log.');
    });
    return () => {
      live = false;
    };
  }, [filter.value]);

  const rows = (entries || []).map((e, i) => ({
    key: `${e.issueId}-${e.at}-${i}`,
    cells: [
      { key: 'at', content: new Date(e.at).toLocaleString() },
      { key: 'key', content: <Link href={`/browse/${e.key}`}>{`${e.key} ${e.summary}`}</Link> },
      { key: 'kind', content: <Lozenge appearance={e.kind === 'completed' ? 'success' : 'moved'}>{e.kind === 'completed' ? 'Completed' : 'Reopened'}</Lozenge> },
      { key: 'by', content: e.actorName },
      { key: 'move', content: `${e.from || '?'} → ${e.to || '?'}` },
      { key: 'how', content: METHOD_LABEL[e.method] || e.method },
    ],
  }));

  return (
    <Stack space="space.200">
      <Inline space="space.100" alignBlock="center">
        <Text>Show</Text>
        <Select inputId="done-log-filter" options={FILTERS} value={filter} onChange={(o) => o && setFilter(o)} />
      </Inline>
      <Text size="small" color="color.text.subtlest">
        Every move into or out of a done status, by anyone or anything. The log cannot be edited or deleted.
      </Text>
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {!entries && !error && <Spinner label="Loading the log" />}
      {entries && entries.length === 0 && <EmptyState header="Nothing logged yet" description="Completed and reopened work items appear here." />}
      {rows.length > 0 && <DynamicTable caption="Completion log (last 100)" head={HEAD} rows={rows} rowsPerPage={25} />}
    </Stack>
  );
}
