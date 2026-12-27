import {ArrowUpRight, type LucideIcon} from 'lucide-react';

type Destination = {href: string; onClick?: never} | {href?: never; onClick: () => void};

export function DashboardAction({title, description, icon: Icon, tone = 'green', ...destination}: Destination & {
  title: string;
  description?: string;
  icon: LucideIcon;
  tone?: 'green' | 'blue' | 'amber' | 'plum';
}) {
  const className = `dashboard-action dashboard-action-${tone}`;
  const content = <>
    <span className="dashboard-action-icon"><Icon size={21} aria-hidden="true"/></span>
    <span className="dashboard-action-label"><strong>{title}</strong>
      {description && <span>{description}</span>}
    </span>
    <ArrowUpRight className="dashboard-action-arrow" size={17} aria-hidden="true"/>
  </>;
  return destination.href ? <a className={className} href={destination.href}>{content}</a> :
    <button type="button" className={className} onClick={destination.onClick}>{content}</button>;
}
