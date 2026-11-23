import {
  Activity, Rocket, PhoneCall, Bot, BrainCircuit, Phone, Building2, ClipboardEdit,
  ShieldCheck, Home, PlaySquare, BarChart3, Mic,
} from 'lucide-react';

const CRM_READINESS_UI_ENABLED = process.env.NEXT_PUBLIC_CRM_READINESS_UI_ENABLED === 'true';
const SCRAPE_GENERATE_SCRIPT_ENABLED = process.env.NEXT_PUBLIC_SCRAPE_GENERATE_SCRIPT_ENABLED === 'true';

export const ADMIN_NAV = [
  {
    group: 'Operate',
    items: [
      { label: 'Live Monitor', path: '/monitor', icon: Activity, description: 'Real-time call oversight and readiness gates' },
      { label: 'Campaigns', path: '/campaigns', icon: Rocket, description: 'Launch and manage outbound dialing runs' },
      { label: 'Call Logs & QA', path: '/logs', icon: PhoneCall, description: 'Transcripts, recordings and outcomes' },
    ],
  },
  {
    group: 'Build',
    items: [
      { label: 'Voice Agents', path: '/agents', icon: Bot, description: 'Personas, voices, scripts and flows' },
      { label: 'Intelligence', path: '/intelligence', icon: BrainCircuit, description: 'Website scrapes and generated scripts', enabled: SCRAPE_GENERATE_SCRIPT_ENABLED },
      { label: 'Telephony', path: '/numbers', icon: Phone, description: 'Numbers, providers and routing' },
    ],
  },
  {
    group: 'Manage',
    items: [
      { label: 'Clients', path: '/clients', icon: Building2, description: 'Customer accounts and access' },
      { label: 'Demo Requests', path: '/demo-requests', icon: ClipboardEdit, description: 'Custom agent requests pipeline' },
      { label: 'CRM Readiness', path: '/crm-readiness', icon: ShieldCheck, description: 'Read-only CRM rollout gates', enabled: CRM_READINESS_UI_ENABLED },
    ],
  },
  {
    group: 'Playground',
    items: [
      { label: 'Demo Campaign', path: '/demo', icon: PlaySquare, description: 'Talk to any agent from the browser' },
    ],
  },
];

export const CLIENT_NAV = [
  {
    group: 'Workspace',
    items: [
      { label: 'Dashboard', path: '/client-dashboard', icon: Home, description: 'Your agents, demo agents and recent activity' },
      { label: 'My Agents', path: '/agents', icon: Bot, description: 'Create, edit, test and QA your agents' },
      { label: 'Demo Campaign', path: '/demo', icon: PlaySquare, description: 'Run a live demo call in your browser' },
      { label: 'Talk Live', path: '/talk-live', icon: Mic, description: 'Sandbox-test your assigned agent' },
      { label: 'Call Results', path: '/results', icon: BarChart3, description: 'Outcomes, hot leads and transcripts' },
    ],
  },
];

/** Every route rendered inside the dashboard shell. */
export const DASHBOARD_ROUTES = [
  '/monitor', '/campaigns', '/logs', '/agents', '/intelligence', '/numbers', '/clients',
  '/demo-requests', '/crm-readiness', '/demo', '/client-dashboard', '/talk-live', '/results',
];

/** Routes that expose cross-tenant data and are only for platform admins. */
export const ADMIN_ONLY_ROUTES = [
  '/monitor', '/campaigns', '/logs', '/intelligence', '/numbers', '/clients', '/demo-requests', '/crm-readiness',
];

export function isDashboardRoute(pathname) {
  return DASHBOARD_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`));
}

export function navForRole(role) {
  const nav = role === 'admin' ? ADMIN_NAV : CLIENT_NAV;
  return nav
    .map((group) => ({ ...group, items: group.items.filter((item) => item.enabled !== false) }))
    .filter((group) => group.items.length > 0);
}

export function homePathForRole(role) {
  return role === 'admin' ? '/monitor' : '/client-dashboard';
}

export function findNavItem(pathname) {
  for (const nav of [ADMIN_NAV, CLIENT_NAV]) {
    for (const group of nav) {
      const item = group.items.find((entry) => entry.path === pathname);
      if (item) return { item, group: group.group };
    }
  }
  return null;
}
