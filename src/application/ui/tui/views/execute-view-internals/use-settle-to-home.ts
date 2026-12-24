/**
 * A new sprint is only useful on Home, which announces it and offers its first step, so a
 * create-sprint run that completes while its screen is open skips the settled screen.
 */

import { useEffect, useMemo, useState } from 'react';
import type { RouterApi } from '@src/application/ui/tui/runtime/router.tsx';
import type { SessionDescriptor } from '@src/application/ui/tui/runtime/session-manager.ts';

/** Returns the descriptor to render: still `running` for the frame before Home takes over. */
export const useSettleToHome = (
  descriptor: SessionDescriptor | undefined,
  router: Pick<RouterApi, 'reset'>
): SessionDescriptor | undefined => {
  // The run seen live here; a completed run opened later (from Runs) keeps its settled screen.
  const [liveId, setLiveId] = useState<string | undefined>(undefined);
  if (descriptor?.status === 'running' && liveId !== descriptor.id) setLiveId(descriptor.id);

  const leaving =
    descriptor?.flowId === 'create-sprint' && descriptor.status === 'completed' && liveId === descriptor.id;
  const { reset } = router;
  useEffect(() => {
    if (leaving) reset({ id: 'home' });
  }, [leaving, reset]);

  return useMemo(
    () => (leaving && descriptor !== undefined ? { ...descriptor, status: 'running' as const } : descriptor),
    [leaving, descriptor]
  );
};
