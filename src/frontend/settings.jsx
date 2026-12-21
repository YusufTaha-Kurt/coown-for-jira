import React, { useEffect, useState } from 'react';
import { Button, Heading, Inline, Label, SectionMessage, Spinner, Stack, Text, Toggle } from '@forge/react';
import { invoke } from '@forge/bridge';

export function Settings() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [placement, setPlacement] = useState(null);

  const run = async (name, payload) => {
    setBusy(true);
    setError(null);
    const res = await invoke(name, payload);
    if (res?.ok) setData(res.data);
    else setError(res?.message || 'Could not load the settings.');
    setBusy(false);
  };
  const placeMiniNote = async () => {
    setBusy(true);
    setPlacement(null);
    const res = await invoke('placeMiniNote');
    setPlacement(res?.ok ? { ok: res.data.status === 'done' && !res.data.errors.length, text: res.data.message } : { ok: false, text: res?.message || 'Could not change the screens.' });
    setBusy(false);
  };

  useEffect(() => {
    run('getSettings');
  }, []);

  if (!data && !error) return <Spinner label="Loading settings" />;

  return (
    <Stack space="space.200">
      {error && (
        <SectionMessage appearance="error">
          <Text>{error}</Text>
        </SectionMessage>
      )}
      {data && (
        <Stack space="space.100">
          <Inline space="space.100" alignBlock="center">
            <Toggle
              id="cascade-done"
              isChecked={data.settings.cascadeDone}
              isDisabled={busy || !data.canEdit}
              onChange={() => run('setSettings', { cascadeDone: !data.settings.cascadeDone })}
            />
            <Label labelFor="cascade-done">Close child items when their parent is done</Label>
          </Inline>
          <Text size="small">
            When a work item moves to a done status, CoOwn also closes its open sub-tasks and child items, then lists the result in a
            comment. Items whose co-owners have not finished stay open if the CoOwn workflow validator is on.
          </Text>
          <Inline space="space.100" alignBlock="center">
            <Toggle
              id="admin-force-close"
              isChecked={data.settings.adminForceClose}
              isDisabled={busy || !data.canEdit}
              onChange={() => run('setSettings', { adminForceClose: !data.settings.adminForceClose })}
            />
            <Label labelFor="admin-force-close">Project admins close everything</Label>
          </Inline>
          <Text size="small">
            When a project admin or Jira admin moves a parent to done, all child items close too, even if co-owners haven't finished.
            The admin can also close an item whose own co-owners haven't finished. Each forced close is recorded in that item's audit trail.
          </Text>
          {!data.canEdit && <Text size="small">Only project or Jira administrators can change this setting.</Text>}
        </Stack>
      )}
      {data && (
        <Stack space="space.100">
          <Heading size="small">Mini note</Heading>
          <Text size="small">
            Puts the Mini note field on this project's create, edit and view screens, right after Description. Running it again
            changes nothing. Jira requires the Administer Jira permission for this.
          </Text>
          <Inline>
            <Button isDisabled={busy || !data.canEdit} onClick={placeMiniNote}>
              Show Mini note on this project's screens
            </Button>
          </Inline>
          {placement && (
            <SectionMessage appearance={placement.ok ? 'success' : 'warning'}>
              <Text>{placement.text}</Text>
            </SectionMessage>
          )}
        </Stack>
      )}
    </Stack>
  );
}
