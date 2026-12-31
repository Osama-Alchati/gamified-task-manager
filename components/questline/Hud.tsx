'use client';

import { charLevel, shiftDays, threshold, toDateKey } from '@/lib/questline/engine';
import type { AuthSessionInfo } from '@/lib/questline/types';

interface Props {
  worlds: { id: string; name: string }[];
  cur: string;
  xp: number;
  streak: number;
  days: Record<string, number>;
  activityCount?: number;
  session?: AuthSessionInfo;
  onWorld: (id: string) => void;
  onOpenWorlds?: () => void;
  onOpenActivity?: () => void;
  onOpenAuth?: () => void;
}

export default function Hud({
  worlds,
  cur,
  xp,
  streak,
  days,
  activityCount = 0,
  session,
  onWorld,
  onOpenWorlds,
  onOpenActivity,
  onOpenAuth,
}: Props) {
  const L = charLevel(xp);
  const lo = threshold(L);
  const hi = threshold(L + 1);
  const pct = hi > lo ? Math.min(100, ((xp - lo) / (hi - lo)) * 100) : 100;

  const cells = [];
  for (let i = 13; i >= 0; i--) {
    const key = toDateKey(shiftDays(new Date(), -i));
    const c = days[key] || 0;
    const cls = c >= 5 ? 'h3' : c >= 3 ? 'h2' : c ? 'h1' : '';
    cells.push(<b key={key} className={cls} title={`${c} tasks`} />);
  }

  return (
    <div className="hud">
      <div className="pill ql-world-pill">
        <select aria-label="World" value={cur} onChange={(e) => onWorld(e.target.value)}>
          {worlds.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
        {onOpenWorlds && (
          <button
            type="button"
            className="ql-hud-icon"
            aria-label="Manage worlds"
            title="Manage worlds"
            onClick={onOpenWorlds}
          >
            ⚙
          </button>
        )}
      </div>
      <div className="pill lv">Lv {L}</div>
      <div className="pill xp">
        <div className="bar" id="ql-xpbar">
          <i style={{ width: pct + '%' }} />
        </div>
        <span>{xp} XP</span>
      </div>
      <div className="pill streak" tabIndex={0}>
        🔥 {streak} day streak
        <div className="pop" aria-hidden="true">
          {cells}
        </div>
      </div>
      {onOpenActivity && (
        <button
          type="button"
          className="pill ql-log-btn"
          aria-label="Open activity log"
          onClick={onOpenActivity}
        >
          📜 Log{activityCount > 0 ? <span className="ql-badge">{activityCount}</span> : null}
        </button>
      )}
      {onOpenAuth && (
        <button
          type="button"
          className={`pill ql-auth-pill${session?.authenticated ? ' signed' : ''}`}
          aria-label={session?.authenticated ? 'Account settings' : 'Sign in or guest mode'}
          onClick={onOpenAuth}
        >
          {session?.authenticated && session.user
            ? `☁️ ${session.user.name.split(' ')[0]}`
            : session?.mode === 'guest'
              ? '👤 Guest · Sign in'
              : '👤 Demo'}
        </button>
      )}
    </div>
  );
}
