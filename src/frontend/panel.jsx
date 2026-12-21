import React, { useEffect, useState, useCallback } from 'react';
import ForgeReconciler, {
  Box,
  Button,
  ButtonGroup,
  EmptyState,
  Inline,
  Lozenge,
  ProgressBar,
  Range,
  SectionMessage,
  Select,
  Spinner,
  Stack,
  Strong,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  Textfield,
  User,
  UserPicker,
  useProductContext,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';

const ROLE_LABEL = { responsible: 'Responsible', contributor: 'Contributor', reviewer: 'Reviewer' };
const ROLE_APPEARANCE = { responsible: 'inprogress', contributor: 'default', reviewer: 'new' };
const ROLE_OPTIONS = [
  { label: 'Contributor', value: 'contributor' },
  { label: 'Reviewer', value: 'reviewer' },
];

const ACTION_LABEL = {
  add: 'added',
  add_blocked: 'was BLOCKED from adding (no access to this item):',
  remove: 'removed',
  setResponsible: 'made responsible:',
  responsible_blocked: 'was BLOCKED from making responsible (no access):',
  responsible_synced: 'synced responsible from Jira assignee:',
  responsible_reverted: 'responsible change reverted for',
  changeRole: 'changed role of',
  setShares: 'split the work',
  setProgress: 'reported progress',
  approve: 'approved',
  withdraw_approval: 'withdrew approval',
  cascade_complete: 'closed the parent, so CoOwn processed its open child items',
  admin_force_close: 'closed this item as a project admin before every co-owner finished',
  completed: 'completed',
  reopened: 'reopened',
  bulk_status: 'changed the status in bulk',
};

const METHOD_LABEL = {
  manual: 'manual',
  automation: 'app or automation',
  bulk: 'bulk',
  cascade: 'with its parent',
  admin_force: 'admin force close',
};

const statusMove = (d) => (d?.method ? ` (${d.from || '?'} → ${d.to || '?'}) · ${METHOD_LABEL[d.method] || d.method}` : '');

const rowStyle = xcss({
  padding: 'space.100',
  borderColor: 'color.border',
  borderWidth: 'border.width',
  borderStyle: 'solid',
  borderRadius: 'border.radius',
});
const tabBody = xcss({ paddingTop: 'space.150', width: '100%' });

async function call(name, payload) {
  const res = await invoke(name, payload);
  if (!res?.ok) throw new Error(res?.message || 'Something went wrong.');
  return res.data;
}

function Status({ view }) {
  const c = view.completion;
  let badge;
  if (!c.hasTeam) badge = <Lozenge>No team yet</Lozenge>;
  else if (c.complete) badge = <Lozenge appearance="success">Ready to close</Lozenge>;
  else if (c.pending.length) badge = <Lozenge appearance="inprogress">{`${c.pending.length} still working`}</Lozenge>;
  else badge = <Lozenge appearance="moved">Waiting for review</Lozenge>;
  return (
    <Stack space="space.075">
      <Inline spread="space-between" alignBlock="center">
        <Text>
          <Strong>{`${view.progress}% done`}</Strong>
        </Text>
        {badge}
      </Inline>
      <ProgressBar value={view.progress / 100} appearance={c.complete && c.hasTeam ? 'success' : 'default'} />
    </Stack>
  );
}

function MemberRow({ m, view, me, onChange, busy }) {
  const [progress, setProgress] = useState(m.progress);
  const [note, setNote] = useState(m.note || '');
  const isMe = me === m.accountId;
  const canEdit = view.perms.canEdit;
  const worker = m.role !== 'reviewer';

  return (
    <Box xcss={rowStyle}>
      <Stack space="space.100">
        <Inline spread="space-between" alignBlock="center">
          <Inline space="space.100" alignBlock="center">
            <User accountId={m.accountId} />
            <Lozenge appearance={ROLE_APPEARANCE[m.role]}>{ROLE_LABEL[m.role]}</Lozenge>
          </Inline>
          {worker ? (
            <Text>{`${m.share}% of the work · ${m.progress}% done`}</Text>
          ) : (
            <Lozenge appearance={m.approved ? 'success' : 'default'}>{m.approved ? 'Approved' : 'Not approved yet'}</Lozenge>
          )}
        </Inline>
        {worker && <ProgressBar value={m.progress / 100} appearance={m.progress >= 100 ? 'success' : 'default'} />}
        {m.note ? <Text size="small">{`“${m.note}”`}</Text> : null}

        {isMe && worker && (
          <Stack space="space.075">
            <Text size="small">{`My progress: ${progress}%`}</Text>
            <Range min={0} max={100} step={5} value={progress} onChange={(v) => setProgress(Number(v))} />
            <Textfield placeholder="Short note (optional), e.g. API done, UI next" value={note} onChange={(e) => setNote(e.target.value)} />
            <Inline space="space.100">
              <Button appearance="primary" isDisabled={busy} onClick={() => onChange({ type: 'setProgress', progress, note })}>
                Save my progress
              </Button>
              <Button isDisabled={busy} onClick={() => onChange({ type: 'setProgress', progress: 100, note })}>
                Mark my part done
              </Button>
            </Inline>
          </Stack>
        )}

        {isMe && !worker && (
          <Inline>
            <Button appearance={m.approved ? 'default' : 'primary'} isDisabled={busy} onClick={() => onChange({ type: 'setApproval', approved: !m.approved })}>
              {m.approved ? 'Withdraw approval' : 'Approve'}
            </Button>
          </Inline>
        )}

        {(canEdit || view.perms.canAssign || isMe) && m.role !== 'responsible' && (
          <ButtonGroup>
            {view.perms.canAssign && (
              <Button appearance="subtle" isDisabled={busy} onClick={() => onChange({ type: 'setResponsible', accountId: m.accountId })}>
                Make responsible
              </Button>
            )}
            {canEdit && (
              <Button
                appearance="subtle"
                isDisabled={busy}
                onClick={() => onChange({ type: 'changeRole', accountId: m.accountId, role: m.role === 'reviewer' ? 'contributor' : 'reviewer' })}
              >
                {m.role === 'reviewer' ? 'Make contributor' : 'Make reviewer'}
              </Button>
            )}
            {(canEdit || isMe) && (
              <Button appearance="subtle" isDisabled={busy} onClick={() => onChange({ type: 'remove', accountId: m.accountId })}>
                {isMe ? 'Leave team' : 'Remove'}
              </Button>
            )}
          </ButtonGroup>
        )}
      </Stack>
    </Box>
  );
}

function AddMember({ onChange, busy }) {
  const [user, setUser] = useState(null);
  const [role, setRole] = useState(ROLE_OPTIONS[0]);
  const [reset, setReset] = useState(undefined);
  return (
    <Stack space="space.100">
      <UserPicker
        label="Add a co-owner"
        name="coowner"
        placeholder="Search people"
        value={reset}
        onChange={(u) => {
          setUser(u && u.id ? u : null);
          setReset(undefined);
        }}
      />
      <Inline space="space.100" alignBlock="end">
        <Box xcss={xcss({ width: '180px' })}>
          <Select options={ROLE_OPTIONS} value={role} onChange={(o) => setRole(o)} />
        </Box>
        <Button
          appearance="primary"
          isDisabled={busy || !user}
          onClick={async () => {
            const ok = await onChange({ type: 'add', accountId: user.id, role: role.value });
            if (ok) {
              setUser(null);
              setReset(null);
            }
          }}
        >
          Add
        </Button>
      </Inline>
      <Text size="small">CoOwn only adds people who are allowed to view this work item.</Text>
    </Stack>
  );
}

function Suggestions({ onChange, busy }) {
  const [state, setState] = useState({ loading: false, data: null, error: null });
  const load = async () => {
    setState({ loading: true, data: null, error: null });
    try {
      setState({ loading: false, data: await call('suggest'), error: null });
    } catch (e) {
      setState({ loading: false, data: null, error: e.message });
    }
  };
  return (
    <Stack space="space.100">
      <Inline>
        <Button onClick={load} isDisabled={state.loading}>
          Suggest co-owners
        </Button>
      </Inline>
      {state.loading && <Spinner size="small" />}
      {state.error && (
        <SectionMessage appearance="warning">
          <Text>{state.error}</Text>
        </SectionMessage>
      )}
      {state.data && state.data.suggestions.length === 0 && <Text>No suggestions right now.</Text>}
      {state.data?.suggestions.map((s) => (
        <Inline key={s.accountId} spread="space-between" alignBlock="center">
          <Stack space="space.025">
            <User accountId={s.accountId} />
            <Text size="small">{s.reasons.join(' · ')}</Text>
          </Stack>
          <Button
            appearance="subtle"
            isDisabled={busy}
            onClick={async () => {
              if (await onChange({ type: 'add', accountId: s.accountId, role: 'contributor' })) load();
            }}
          >
            Add
          </Button>
        </Inline>
      ))}
    </Stack>
  );
}

function SplitWork({ view, onChange, busy }) {
  const workers = view.team.members.filter((m) => m.role !== 'reviewer');
  const initial = () => Object.fromEntries(workers.map((m) => [m.accountId, m.share]));
  const [shares, setShares] = useState(initial);
  useEffect(() => {
    setShares(initial());
  }, [view.team.version]);
  const total = Object.values(shares).reduce((s, v) => s + (Number(v) || 0), 0);
  const allowed = view.perms.canEdit || view.me?.role === 'responsible';
  if (workers.length === 0) return <Text>Add people first.</Text>;
  return (
    <Stack space="space.150">
      <Text>Decide how much of the work each person owns. Overall progress is weighted by these shares.</Text>
      {workers.map((m) => (
        <Stack key={m.accountId} space="space.050">
          <Inline spread="space-between" alignBlock="center">
            <User accountId={m.accountId} />
            <Text>
              <Strong>{`${shares[m.accountId] ?? 0}%`}</Strong>
            </Text>
          </Inline>
          <Range
            min={0}
            max={100}
            step={5}
            isDisabled={!allowed}
            value={Number(shares[m.accountId] ?? 0)}
            onChange={(v) => setShares({ ...shares, [m.accountId]: Number(v) })}
          />
        </Stack>
      ))}
      <Inline spread="space-between" alignBlock="center">
        <Lozenge appearance={total === 100 ? 'success' : 'removed'}>{`Total ${total}%`}</Lozenge>
        {allowed && (
          <Button appearance="primary" isDisabled={busy || total !== 100} onClick={() => onChange({ type: 'setShares', shares })}>
            Save split
          </Button>
        )}
      </Inline>
      {!allowed && <Text size="small">Only the responsible person or an editor can change the split.</Text>}
    </Stack>
  );
}

function Activity({ version }) {
  const [state, setState] = useState({ loading: true });
  useEffect(() => {
    let alive = true;
    setState({ loading: true });
    call('audit')
      .then((data) => alive && setState({ loading: false, data }))
      .catch((e) => alive && setState({ loading: false, error: e.message }));
    return () => {
      alive = false;
    };
  }, [version]);
  if (state.loading) return <Spinner size="small" />;
  if (state.error) {
    return (
      <SectionMessage appearance="error">
        <Text>{state.error}</Text>
      </SectionMessage>
    );
  }
  const { entries, verification, names } = state.data;
  const n = (id) => (id ? names[id] || (id === 'jira' ? 'Jira' : id) : 'nobody');
  return (
    <Stack space="space.100">
      {verification.ok ? (
        <SectionMessage appearance="success" title="Audit trail verified">
          <Text>{`All ${verification.checked} entries are intact. Each entry is chained to the previous one with SHA-256, so any edit or deletion would show up here.`}</Text>
        </SectionMessage>
      ) : (
        <SectionMessage appearance="error" title="Audit trail broken">
          <Text>{`The chain breaks at entry #${verification.brokenAt}. Stored history was changed outside CoOwn.`}</Text>
        </SectionMessage>
      )}
      {entries.length === 0 && <Text>No activity yet.</Text>}
      {entries.map((e) => (
        <Text key={e.seq} size="small">
          {`#${e.seq} · ${new Date(e.at).toLocaleString()} · ${n(e.actor)} ${ACTION_LABEL[e.action] || e.action}${e.target ? ` ${n(e.target)}` : ''}${
            e.details?.progress !== undefined ? ` (${e.details.progress}%)` : ''
          }${e.details?.role ? ` (${e.details.role})` : ''}${statusMove(e.details)}`}
        </Text>
      ))}
    </Stack>
  );
}

function App() {
  const context = useProductContext();
  const me = context?.accountId;
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await call('getView'));
    } catch (e) {
      setError(e.message);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const onChange = async (op) => {
    setBusy(true);
    setNotice(null);
    try {
      setView(await call('change', { ...op, version: view?.team?.version }));
      return true;
    } catch (e) {
      setNotice(e.message);
      if (/changed this team/.test(e.message)) load();
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (error) {
    return (
      <SectionMessage appearance="error">
        <Text>{error}</Text>
      </SectionMessage>
    );
  }
  if (!view) return <Spinner label="Loading CoOwn team" />;

  const members = view.team.members;
  return (
    <Stack space="space.200">
      <Status view={view} />
      {notice && (
        <SectionMessage appearance="warning">
          <Text>{notice}</Text>
        </SectionMessage>
      )}
      <Tabs id="coown-tabs">
        <TabList>
          <Tab>Team</Tab>
          <Tab>Split work</Tab>
          <Tab>Activity</Tab>
        </TabList>
        <TabPanel>
          <Box xcss={tabBody}>
            <Stack space="space.150">
              {members.length === 0 ? (
                <EmptyState
                  header="Share this work item"
                  description={
                    view.assignee
                      ? 'The current assignee becomes the responsible person. Add contributors and reviewers below.'
                      : 'Add contributors and reviewers. Making someone responsible also sets the Jira assignee.'
                  }
                />
              ) : (
                members.map((m) => (
                  <MemberRow key={`${m.accountId}-${view.team.version}`} m={m} view={view} me={me} onChange={onChange} busy={busy} />
                ))
              )}
              {view.perms.canEdit && <AddMember onChange={onChange} busy={busy} />}
              {view.perms.canEdit && <Suggestions onChange={onChange} busy={busy} />}
            </Stack>
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <SplitWork view={view} onChange={onChange} busy={busy} />
          </Box>
        </TabPanel>
        <TabPanel>
          <Box xcss={tabBody}>
            <Activity version={view.team.version} />
          </Box>
        </TabPanel>
      </Tabs>
    </Stack>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
