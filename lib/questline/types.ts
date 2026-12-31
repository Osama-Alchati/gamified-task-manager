import type { QuestData } from './engine';

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  image?: string | null;
  mode: 'oauth' | 'hmac' | 'demo' | 'guest';
}

export interface AuthSessionInfo {
  authenticated: boolean;
  mode: 'oauth' | 'hmac' | 'demo' | 'guest';
  user: SessionUser | null;
  providers: {
    github: boolean;
    google: boolean;
  };
  authConfigured: boolean;
}

export type ActivityActionType =
  | 'TASK_COMPLETED'
  | 'TASK_UNCHECKED'
  | 'TASK_CREATED'
  | 'TASK_UPDATED'
  | 'TASK_DELETED'
  | 'LEVEL_CLEARED'
  | 'LEVEL_UNLOCKED'
  | 'LEVEL_CREATED'
  | 'LEVEL_UPDATED'
  | 'LEVEL_DELETED'
  | 'DEPENDENCY_UPDATED'
  | 'WORLD_CREATED'
  | 'WORLD_UPDATED'
  | 'WORLD_DELETED'
  | 'PREFERENCES_UPDATED'
  | 'WORKSPACE_RESET';

export interface ActivityEntry {
  id: string;
  actionType: ActivityActionType;
  entityId: string | null;
  message: string;
  xpDelta: number;
  createdAt: string;
}

export interface QuestStatePayload extends QuestData {
  activity: ActivityEntry[];
  user?: SessionUser;
  storage?: 'memory' | 'prisma';
}

export type TemplateId = 'blank' | 'fullstack' | 'learning' | 'fitness';

export interface QuestlineAppProps {
  fontClass?: string;
  initialWorldId?: string;
}
