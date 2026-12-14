'use client';

import Link from 'next/link';
import { useId, useState } from 'react';
import type { Theme, World } from '@/lib/questline/engine';
import type { TemplateId } from '@/lib/questline/types';
import { WORLD_TEMPLATES } from '@/lib/world-templates';

interface WorldModalProps {
  open: boolean;
  worlds: World[];
  currentWorld: World;
  onClose: () => void;
  onCreateWorld: (input: {
    name: string;
    theme: Theme;
    templateId: TemplateId;
  }) => Promise<World | null>;
  onUpdateWorld: (worldId: string, patch: { name?: string; theme?: Theme }) => void;
  onDeleteWorld: (worldId: string) => Promise<{ deletedId: string; nextWorldId: string } | null>;
  onNotify?: (message: string) => void;
}

const THEMES: { id: Theme; label: string; icon: string }[] = [
  { id: 'forest', label: 'Forest', icon: '🌲' },
  { id: 'desert', label: 'Desert', icon: '🏜️' },
  { id: 'space', label: 'Space', icon: '🪐' },
];

export default function WorldModal({
  open,
  worlds,
  currentWorld,
  onClose,
  onCreateWorld,
  onUpdateWorld,
  onDeleteWorld,
  onNotify,
}: WorldModalProps) {
  const titleId = useId();
  const [trackedWorldId, setTrackedWorldId] = useState(currentWorld.id);
  const [trackedWorldName, setTrackedWorldName] = useState(currentWorld.name);
  const [trackedOpen, setTrackedOpen] = useState(open);
  const [renameValue, setRenameValue] = useState(currentWorld.name);

  const [newName, setNewName] = useState('');
  const [newTheme, setNewTheme] = useState<Theme>('forest');
  const [templateId, setTemplateId] = useState<TemplateId>('fullstack');
  const [busy, setBusy] = useState(false);

  if (
    currentWorld.id !== trackedWorldId ||
    currentWorld.name !== trackedWorldName ||
    open !== trackedOpen
  ) {
    setTrackedWorldId(currentWorld.id);
    setTrackedWorldName(currentWorld.name);
    setTrackedOpen(open);
    setRenameValue(currentWorld.name);
  }

  if (!open) return null;

  const worldPath = `/worlds/${currentWorld.id}`;
  const canDelete = worlds.length > 1;

  const handleRename = () => {
    const trimmed = renameValue.trim();
    if (!trimmed || trimmed.length > 40) {
      onNotify?.('World name must be 1–40 characters');
      return;
    }
    if (trimmed !== currentWorld.name) {
      onUpdateWorld(currentWorld.id, { name: trimmed });
      onNotify?.(`Renamed world to "${trimmed}"`);
    }
  };

  const handleCopyLink = async () => {
    const url =
      typeof window !== 'undefined' ? `${window.location.origin}${worldPath}` : worldPath;
    try {
      await navigator.clipboard.writeText(url);
      onNotify?.('World link copied!');
    } catch {
      onNotify?.(`Share URL: ${worldPath}`);
    }
  };

  const handleDelete = async () => {
    if (!canDelete || busy) return;
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Delete "${currentWorld.name}"? All its levels and tasks will be removed.`)
    ) {
      return;
    }
    setBusy(true);
    try {
      const res = await onDeleteWorld(currentWorld.id);
      if (res) {
        onNotify?.(`Deleted "${currentWorld.name}"`);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  const handleCreate = async () => {
    const trimmed = newName.trim();
    if (!trimmed || trimmed.length > 40) {
      onNotify?.('Enter a world name (1–40 characters)');
      return;
    }
    if (busy) return;
    setBusy(true);
    try {
      const created = await onCreateWorld({
        name: trimmed,
        theme: newTheme,
        templateId,
      });
      if (created) {
        setNewName('');
        onNotify?.(`Created "${created.name}"`);
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ql-modal-bg"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="ql-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="ql-modal-head">
          <h2 id={titleId}>🌍 Manage Worlds</h2>
          <button type="button" className="mini" onClick={onClose} aria-label="Close world modal">
            ✕
          </button>
        </div>

        <section className="ql-modal-sec">
          <h3>Current World</h3>
          <div className="ql-field-row">
            <input
              aria-label="Current world name"
              maxLength={40}
              value={renameValue}
              onChange={(e) => setRenameValue(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && handleRename()}
            />
            <button type="button" onClick={handleRename} disabled={busy}>
              Rename
            </button>
          </div>

          <div className="ql-theme-row" role="group" aria-label="Current world theme">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={currentWorld.theme === t.id ? 'on' : ''}
                aria-pressed={currentWorld.theme === t.id}
                onClick={() => onUpdateWorld(currentWorld.id, { theme: t.id })}
                disabled={busy}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>

          <div className="ql-share-row">
            <code className="ql-share-url">{worldPath}</code>
            <button type="button" className="mini" onClick={handleCopyLink}>
              Copy Link
            </button>
            <Link href={worldPath} className="ql-link-btn" onClick={onClose}>
              Open
            </Link>
            <button
              type="button"
              className="mini ql-danger"
              disabled={!canDelete || busy}
              title={canDelete ? 'Delete current world' : 'At least one world is required'}
              onClick={handleDelete}
            >
              Delete
            </button>
          </div>
        </section>

        <section className="ql-modal-sec">
          <h3>Create New World</h3>
          <div className="ql-field-row">
            <input
              aria-label="New world name"
              placeholder="e.g. TypeScript Mastery"
              maxLength={40}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && void handleCreate()}
            />
          </div>

          <div className="ql-tpl-grid" role="radiogroup" aria-label="World template">
            {WORLD_TEMPLATES.map((tpl) => {
              const selected = templateId === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`ql-tpl-card${selected ? ' on' : ''}`}
                  onClick={() => {
                    setTemplateId(tpl.id);
                    setNewTheme(tpl.defaultTheme);
                  }}
                >
                  <div className="ql-tpl-title">
                    <span>{tpl.name}</span>
                    <em>{tpl.levelCount} lvl{tpl.levelCount === 1 ? '' : 's'}</em>
                  </div>
                  <p>{tpl.description}</p>
                </button>
              );
            })}
          </div>

          <div className="ql-theme-row" role="group" aria-label="New world theme">
            {THEMES.map((t) => (
              <button
                key={t.id}
                type="button"
                className={newTheme === t.id ? 'on' : ''}
                aria-pressed={newTheme === t.id}
                onClick={() => setNewTheme(t.id)}
              >
                {t.icon} {t.label}
              </button>
            ))}
          </div>

          <div className="ql-modal-foot">
            <button type="button" className="on" onClick={() => void handleCreate()} disabled={busy}>
              {busy ? 'Creating...' : '+ Create World'}
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
