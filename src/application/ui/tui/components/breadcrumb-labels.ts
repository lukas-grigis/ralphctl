/** Display names for the breadcrumb: one per view, and the flow's own name for a run. */

import { flowIdToTitle } from '@src/application/ui/shared/flow-title.ts';
import type { ViewId } from '@src/application/ui/tui/views/view-registry.tsx';

/** Typed over every view id, so a new view does not compile until it has a label. */
export const ROUTE_LABELS: Readonly<Record<ViewId, string>> = {
  home: 'Home',
  flows: 'Flows',
  projects: 'Projects',
  'project-detail': 'Project',
  sprints: 'Sprints',
  'sprint-detail': 'Sprint',
  execute: 'Run',
  sessions: 'Sessions',
  settings: 'Settings',
  skills: 'Skills',
  doctor: 'Doctor',
  housekeeping: 'Housekeeping',
  'export-context': 'Export context',
  'export-requirements': 'Export requirements',
  'create-pr': 'Create PR',
  welcome: 'Welcome',
  'create-project': 'New project',
  'add-repository': 'Add repository',
  'add-ticket': 'Add ticket',
  'pick-project': 'Pick project',
  'pick-sprint': 'Pick sprint',
};

/** The flow's name in sentence case, like every other screen title; acronyms keep their capitals. */
export const runLabel = (flowId: string): string =>
  flowIdToTitle(flowId).replace(/ [A-Z](?=[a-z])/g, (m) => m.toLowerCase());
