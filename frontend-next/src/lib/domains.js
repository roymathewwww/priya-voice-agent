import {
  Home, Briefcase, Stethoscope, TrendingUp, Shield, GraduationCap, Mic,
} from 'lucide-react';

/** Marketplace domain ids double as demo agent ids. */
export const DOMAIN_META = {
  real_estate_sales: { agent: 'Priya', name: 'Real Estate', Icon: Home },
  recruitment: { agent: 'Sarah', name: 'Recruitment', Icon: Briefcase },
  healthcare: { agent: 'Maya', name: 'Healthcare', Icon: Stethoscope },
  finance: { agent: 'Arjun', name: 'Finance', Icon: TrendingUp },
  insurance: { agent: 'Ananya', name: 'Insurance', Icon: Shield },
  education: { agent: 'Priya', name: 'Education', Icon: GraduationCap },
};

export function domainIcon(id, size = 20, strokeWidth = 1.6) {
  const Icon = DOMAIN_META[id]?.Icon || Mic;
  return <Icon size={size} strokeWidth={strokeWidth} aria-hidden="true" />;
}
