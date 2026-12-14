import { snakeLayout } from '@/lib/graph-layout';
import {
  makeTask,
  uid,
  type Level,
  type Priority,
  type TaskType,
  type Theme,
  type World,
} from '@/lib/questline/engine';
import type { TemplateId } from '@/lib/questline/types';

export interface WorldTemplateMeta {
  id: TemplateId;
  name: string;
  description: string;
  defaultTheme: Theme;
  levelCount: number;
}

export const TEMPLATE_IDS: TemplateId[] = ['blank', 'fullstack', 'learning', 'fitness'];

export const WORLD_TEMPLATES: WorldTemplateMeta[] = [
  {
    id: 'blank',
    name: 'Blank Canvas',
    description: 'Start fresh with a single starter island and build your own path.',
    defaultTheme: 'forest',
    levelCount: 1,
  },
  {
    id: 'fullstack',
    name: 'Full-Stack Launch',
    description: 'Architecture, API, UI, testing, and deployment milestones.',
    defaultTheme: 'forest',
    levelCount: 6,
  },
  {
    id: 'learning',
    name: 'Skill Mastery',
    description: 'Structured foundations, drills, projects, and capstone review.',
    defaultTheme: 'desert',
    levelCount: 5,
  },
  {
    id: 'fitness',
    name: 'Training Block',
    description: 'Baseline, endurance, strength, peak week, and race day.',
    defaultTheme: 'space',
    levelCount: 5,
  },
];

export function isTemplateId(value: unknown): value is TemplateId {
  return typeof value === 'string' && TEMPLATE_IDS.includes(value as TemplateId);
}

interface TemplateTaskSpec {
  t: string;
  type: TaskType;
  p: Priority;
  est?: number | null;
}

interface TemplateLevelSpec {
  title: string;
  deps: number[];
  boss?: boolean;
  icon: string;
  tasks: TemplateTaskSpec[];
}

const TEMPLATE_SPECS: Record<TemplateId, TemplateLevelSpec[]> = {
  blank: [
    {
      title: 'Base Camp',
      deps: [],
      icon: '⚔️',
      tasks: [{ t: 'Define your first milestone', type: 'study', p: 'Medium', est: 20 }],
    },
  ],
  fullstack: [
    {
      title: 'Architecture',
      deps: [],
      icon: '📐',
      tasks: [
        { t: 'Write domain schema', type: 'code', p: 'High', est: 30 },
        { t: 'Sketch key user flows', type: 'design', p: 'Medium', est: 25 },
      ],
    },
    {
      title: 'Data & API',
      deps: [0],
      icon: '🗄️',
      tasks: [
        { t: 'Implement repository layer', type: 'code', p: 'High', est: 45 },
        { t: 'Build REST endpoints', type: 'code', p: 'High', est: 40 },
      ],
    },
    {
      title: 'Interactive UI',
      deps: [0],
      icon: '🎨',
      tasks: [
        { t: 'Design core views', type: 'design', p: 'Medium', est: 35 },
        { t: 'Wire optimistic mutations', type: 'code', p: 'High', est: 40 },
      ],
    },
    {
      title: 'Verification',
      deps: [1, 2],
      icon: '🧪',
      tasks: [
        { t: 'Write unit & API tests', type: 'code', p: 'High', est: 45 },
        { t: 'Audit edge cases & errors', type: 'study', p: 'Medium', est: 25 },
      ],
    },
    {
      title: 'Polish',
      deps: [3],
      icon: '✨',
      tasks: [
        { t: 'Responsive & keyboard check', type: 'design', p: 'Medium', est: 30 },
        { t: 'Daily smoke checklist', type: 'habit', p: 'Low', est: 15 },
      ],
    },
    {
      title: 'Launch Day',
      deps: [4],
      boss: true,
      icon: '🏆',
      tasks: [
        { t: 'Production build & deploy', type: 'code', p: 'Critical', est: 30 },
        { t: 'Share with first users', type: 'habit', p: 'High', est: 20 },
      ],
    },
  ],
  learning: [
    {
      title: 'Foundations',
      deps: [],
      icon: '📖',
      tasks: [
        { t: 'Survey core concepts', type: 'study', p: 'High', est: 30 },
        { t: 'Set up study notes', type: 'habit', p: 'Medium', est: 15 },
      ],
    },
    {
      title: 'Core Drills',
      deps: [0],
      icon: '🧠',
      tasks: [
        { t: 'Complete 3 practice sets', type: 'study', p: 'High', est: 45 },
        { t: 'Summarize tricky patterns', type: 'design', p: 'Medium', est: 25 },
      ],
    },
    {
      title: 'Mini Build',
      deps: [0],
      icon: '🛠️',
      tasks: [
        { t: 'Build a focused prototype', type: 'code', p: 'High', est: 60 },
        { t: 'Review mistakes & gaps', type: 'study', p: 'Medium', est: 20 },
      ],
    },
    {
      title: 'Deep Dive',
      deps: [1, 2],
      icon: '🔬',
      tasks: [
        { t: 'Read primary documentation', type: 'study', p: 'Medium', est: 40 },
        { t: 'Teach a concept out loud', type: 'habit', p: 'Low', est: 20 },
      ],
    },
    {
      title: 'Capstone',
      deps: [3],
      boss: true,
      icon: '🏆',
      tasks: [
        { t: 'Ship capstone deliverable', type: 'code', p: 'Critical', est: 90 },
        { t: 'Write retrospective note', type: 'study', p: 'Medium', est: 25 },
      ],
    },
  ],
  fitness: [
    {
      title: 'Baseline',
      deps: [],
      icon: '🫀',
      tasks: [
        { t: 'Record baseline metrics', type: 'habit', p: 'Medium', est: 15 },
        { t: 'Easy 20 min movement', type: 'habit', p: 'Medium', est: 20 },
      ],
    },
    {
      title: 'Aerobic Base',
      deps: [0],
      icon: '🏃',
      tasks: [
        { t: 'Complete 3 steady sessions', type: 'habit', p: 'High', est: 45 },
        { t: 'Mobility & cooldown drill', type: 'habit', p: 'Low', est: 15 },
      ],
    },
    {
      title: 'Strength Block',
      deps: [0],
      icon: '🏋️',
      tasks: [
        { t: 'Lower body & core circuit', type: 'habit', p: 'High', est: 40 },
        { t: 'Upper body push/pull', type: 'habit', p: 'Medium', est: 35 },
      ],
    },
    {
      title: 'Peak Week',
      deps: [1, 2],
      icon: '⚡',
      tasks: [
        { t: 'Interval quality session', type: 'habit', p: 'Critical', est: 45 },
        { t: 'Recovery sleep & hydration', type: 'habit', p: 'Medium', est: 15 },
      ],
    },
    {
      title: 'Goal Day',
      deps: [3],
      boss: true,
      icon: '🏆',
      tasks: [
        { t: 'Warm up & execute plan', type: 'habit', p: 'Critical', est: 60 },
        { t: 'Log post-event reflection', type: 'study', p: 'Low', est: 15 },
      ],
    },
  ],
};

export function buildWorldFromTemplate(
  templateId: TemplateId,
  name: string,
  theme: Theme,
): World {
  const specs = TEMPLATE_SPECS[templateId] ?? TEMPLATE_SPECS.blank;
  const levelIds = specs.map(() => uid());

  const levels: Level[] = specs.map((spec, index) => {
    const pos = snakeLayout(index);
    return {
      id: levelIds[index],
      title: spec.title,
      deps: spec.deps.map((depIdx) => levelIds[depIdx]),
      boss: Boolean(spec.boss),
      icon: spec.boss ? '🏆' : spec.icon,
      xp: null,
      x: pos.x,
      y: pos.y,
      tasks: spec.tasks.map((task) => makeTask(task.t, task.type, task.p, '', task.est ?? null)),
    };
  });

  return {
    id: uid(),
    name: name.trim(),
    theme,
    levels,
  };
}
