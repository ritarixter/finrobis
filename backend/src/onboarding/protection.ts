import type { Binding } from '../key-management/envelope.js';

export interface DraftMeta {
  id: string;
  clientId: string;
  membershipId: string;
  section: string;
  revision: number;
  savedBy: string;
}

export const draftBinding = (meta: DraftMeta): Binding => purpose =>
  Buffer.from(JSON.stringify(['finrobis.onboarding.v1',purpose,meta.id,meta.clientId,
    meta.membershipId,meta.section,meta.revision,meta.savedBy]));
