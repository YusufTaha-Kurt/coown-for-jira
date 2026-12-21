import React, { useEffect, useState } from 'react';
import { Box, Button, DynamicTable, EmptyState, Icon, Link, Lozenge, SectionMessage, Spinner, Stack, Text, Tooltip, xcss } from '@forge/react';
import { invoke } from '@forge/bridge';

const CATEGORY_APPEARANCE = { new: 'default', indeterminate: 'inprogress', done: 'success' };

const HEAD = {
  cells: [
    { key: 'key', content: 'Work item' },
    { key: 'summary', content: 'Summary' },
    { key: 'status', content: 'Status' },
    { key: 'subtasks', content: 'Sub-tasks done' },
    { key: 'note', content: 'Mini note' },
  ],
};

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

  const rows = (tasks || []).map((t) => ({
    key: t.key,
    cells: [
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
      {tasks && tasks.length === 0 && <EmptyState header="No work items yet" description="Work items you can view in this project appear here." />}
      {rows.length > 0 && <DynamicTable caption="Work items" head={HEAD} rows={rows} />}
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
