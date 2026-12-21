import React, { useEffect, useState } from 'react';
import ForgeReconciler, {
  BarChart,
  Box,
  Button,
  DynamicTable,
  EmptyState,
  Heading,
  Inline,
  Link,
  Lozenge,
  ProgressBar,
  SectionMessage,
  Spinner,
  Stack,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  Text,
  User,
  xcss,
} from '@forge/react';
import { invoke } from '@forge/bridge';
import { Tasks } from './tasks.jsx';
import { Settings } from './settings.jsx';
import { DoneLog } from './donelog.jsx';

const tabBody = xcss({ paddingTop: 'space.150', width: '100%' });

function Workload() {
  const [state, setState] = useState({ loading: true });

  const load = async () => {
    setState({ loading: true });
    const res = await invoke('getWorkload');
    setState(res?.ok ? { loading: false, data: res.data } : { loading: false, error: res?.message || 'Could not load workload.' });
  };
  useEffect(() => {
    load();
  }, []);

  if (state.loading) return <Spinner label="Loading workload" />;
  if (state.error) {
    return (
      <SectionMessage appearance="error">
        <Text>{state.error}</Text>
      </SectionMessage>
    );
  }
  const { people, issues, projectKey } = state.data;

  const peopleTable = {
    head: {
      cells: [
        { key: 'person', content: 'Person', isSortable: false },
        { key: 'items', content: 'Co-owned items', isSortable: true },
        { key: 'resp', content: 'Responsible for', isSortable: true },
        { key: 'rev', content: 'Reviews pending', isSortable: true },
        { key: 'load', content: 'Remaining load', isSortable: true },
        { key: 'avg', content: 'Avg. progress', isSortable: true },
      ],
    },
    rows: people.map((p) => ({
      key: p.accountId,
      cells: [
        { key: 'person', content: <User accountId={p.accountId} /> },
        { key: 'items', content: p.issues },
        { key: 'resp', content: p.responsibleFor },
        { key: 'rev', content: p.reviewing },
        { key: 'load', content: p.remainingLoad },
        { key: 'avg', content: p.avgProgress === null ? '-' : `${p.avgProgress}%` },
      ],
    })),
  };

  const issueTable = {
    head: {
      cells: [
        { key: 'key', content: 'Work item' },
        { key: 'summary', content: 'Summary' },
        { key: 'status', content: 'Status' },
        { key: 'people', content: 'People', isSortable: true },
        { key: 'progress', content: 'Progress', isSortable: true },
      ],
    },
    rows: issues.map((i) => ({
      key: i.key,
      cells: [
        { key: 'key', content: <Link href={`/browse/${i.key}`}>{i.key}</Link> },
        { key: 'summary', content: i.summary },
        { key: 'status', content: <Lozenge>{i.status}</Lozenge> },
        { key: 'people', content: i.members },
        {
          key: 'progress',
          content: (
            <Box xcss={xcss({ minWidth: '120px' })}>
              <ProgressBar value={i.progress / 100} appearance={i.progress >= 100 ? 'success' : 'default'} />
            </Box>
          ),
        },
      ],
    })),
  };

  return (
    <Stack space="space.300">
      <Inline spread="space-between" alignBlock="center">
        <Heading size="medium">{`Shared work in ${projectKey}`}</Heading>
        <Button onClick={load}>Refresh</Button>
      </Inline>
      <Text>
        Remaining load = each person's share of an open item × the part they have not finished yet, summed over items. You only see
        work items you are allowed to see.
      </Text>
      {people.length === 0 ? (
        <EmptyState header="No shared work yet" description="Open a work item and add co-owners in the CoOwn team panel." />
      ) : (
        <>
          <BarChart
            data={people.map((p) => ({ name: p.displayName, load: p.remainingLoad }))}
            xAccessor="name"
            yAccessor="load"
            title="Remaining co-owned load per person"
            height={260}
          />
          <DynamicTable caption="People" head={peopleTable.head} rows={peopleTable.rows} defaultSortKey="load" defaultSortOrder="DESC" />
          <DynamicTable caption="Open co-owned work items" head={issueTable.head} rows={issueTable.rows} rowsPerPage={10} />
        </>
      )}
    </Stack>
  );
}

function App() {
  return (
    <Tabs id="coown-project-tabs">
      <TabList>
        <Tab>Tasks</Tab>
        <Tab>Workload</Tab>
        <Tab>Settings</Tab>
        <Tab>Log</Tab>
      </TabList>
      <TabPanel>
        <Box xcss={tabBody}>
          <Tasks />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box xcss={tabBody}>
          <Workload />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box xcss={tabBody}>
          <Settings />
        </Box>
      </TabPanel>
      <TabPanel>
        <Box xcss={tabBody}>
          <DoneLog />
        </Box>
      </TabPanel>
    </Tabs>
  );
}

ForgeReconciler.render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
