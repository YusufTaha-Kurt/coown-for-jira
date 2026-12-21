import React from 'react';
import ForgeReconciler, { Text, useProductContext } from '@forge/react';
import { noteText } from '../core/mininote.js';

function MiniNoteView() {
  const context = useProductContext();
  if (!context) return null;
  const note = noteText(context.extension?.fieldValue);
  return note ? <Text>{note}</Text> : <Text color="color.text.subtlest">Add a mini note</Text>;
}

ForgeReconciler.render(
  <React.StrictMode>
    <MiniNoteView />
  </React.StrictMode>,
);
