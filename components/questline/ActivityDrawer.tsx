'use client';

import { useState } from 'react';
import { charLevel, threshold } from '@/lib/questline/engine';
import type { ActivityActionType, ActivityEntry } from '@/lib/questline/types';

interface ActivityDrawerProps {
  open: boolean;
  activity: ActivityEntry[];
  xp: number;
  streak: number;
  onClose: () => void;
}

type ActivityFilter = 'all' | 'progress' | 'edits';

const PROGRESS_ACTIONS = new Set<ActivityActionType>([
  'TASK_COMPLETED',
  'TASK_UNCHECKED',
  'LEVEL_CLEARED',
  'LEVEL_UNLOCKED',
]);

function actionIcon(actionType: ActivityActionType): string {
  switch (actionType) {
    case 'TASK_COMPLETED':
      return '✅';
    case 'TASK_UNCHECKED':
      return '↩️';
    case 'LEVEL_CLEARED':
      return '🏆';
    case 'LEVEL_UNLOCKED':
      return '🔓';
    case 'TASK_CREATED':
    case 'LEVEL_CREATED':
      return '➕';
    case 'TASK_DELETED':
    case 'LEVEL_DELETED':
    case 'WORLD_DELETED':
      return '🗑️';
    case 'WORLD_CREATED':
    case 'WORLD_UPDATED':
      return '🌍';
    case 'DEPENDENCY_UPDATED':
      return '🔗';
    case 'WORKSPACE_RESET':
      return '🔄';
    default:
      return '✏️';
  }
}

function formatActivityTime(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return '';
  return dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export default function ActivityDrawer({
  open,
  activity,
  xp,
  streak,
  onClose,
}: ActivityDrawerProps) {
  const [filter, setFilter] = useState<ActivityFilter>('all');

  const L = charLevel(xp);
  const lo = threshold(L);
  const hi = threshold(L + 1);
  const pct = hi > lo ? Math.min(100, Math.max(0, ((xp - lo) / (hi - lo)) * 100)) : 100;

  const filtered = activity.filter((entry) => {
    if (filter === 'progress') return PROGRESS_ACTIONS.has(entry.actionType);
    if (filter === 'edits') return !PROGRESS_ACTIONS.has(entry.actionType);
    return true;
  });

  return (
    <aside
      className={`drawer ql-act-drawer${open ? ' open' : ''}`}
      aria-label="Activity log"
      aria-hidden={!open}
      inert={!open}
    >
      <button type="button" className="cl" onClick={onClose}>
        Close
      </button>
      <h2>📜 Activity Log</h2>
      <div className="sub">
        Lv {L} &middot; {xp} XP &middot; 🔥 {streak} day streak
      </div>

      <div className="ql-act-summary">
        <div className="ql-act-sum-head">
          <span>Level {L} progress</span>
          <span>
            {xp - lo} / {Math.max(1, hi - lo)} XP to Lv {L + 1}
          </span>
        </div>
        <div className="pg">
          <i style={{ width: `${pct}%` }} />
        </div>
      </div>

      <div className="ql-act-tabs" role="tablist" aria-label="Filter activity">
        {(
          [
            ['all', 'All'],
            ['progress', 'Progress'],
            ['edits', 'Edits'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            className={`mini${filter === key ? ' on' : ''}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <p className="ql-act-empty">
          {filter === 'all'
            ? 'No activity yet. Complete a task on the map to earn XP!'
            : 'No entries match this filter yet.'}
        </p>
      ) : (
        <ul className="ql-act-list">
          {filtered.map((entry) => (
            <li key={entry.id} className="ql-act-row">
              <span className="ql-act-ico" aria-hidden="true">
                {actionIcon(entry.actionType)}
              </span>
              <div className="ql-act-body">
                <div className="ql-act-msg">{entry.message}</div>
                <div className="ql-act-time">{formatActivityTime(entry.createdAt)}</div>
              </div>
              {entry.xpDelta !== 0 && (
                <span className={`ql-act-xp${entry.xpDelta < 0 ? ' neg' : ''}`}>
                  {entry.xpDelta > 0 ? `+${entry.xpDelta}` : entry.xpDelta} XP
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
