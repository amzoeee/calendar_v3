'use client';

import { iconButton } from '@/app/components/buttonStyles';
import { useState, type ReactNode } from 'react';
import { PanelLeft } from 'lucide-react';
import { SIDEBAR_COOKIE } from './sidebarState';

/**
 * The desktop sidebar's frame. It collapses to a strip of icons; what's inside
 * adapts with `group-data-[collapsed=true]/sidebar:` classes.
 */
export default function SidebarShell({ initialCollapsed, footer, children }: { initialCollapsed: boolean; footer: ReactNode; children: ReactNode }) {
  const [collapsed, setCollapsed] = useState(initialCollapsed);
  const toggle = () => {
    setCollapsed(!collapsed);
    document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? 'open' : 'collapsed'}; path=/; max-age=31536000; SameSite=Lax`;
  };
  const width = collapsed ? 'w-17' : 'w-66';
  const label = collapsed ? 'Expand sidebar' : 'Collapse sidebar';

  return (
    <aside
      data-collapsed={collapsed}
      className={`group/sidebar hidden md:flex flex-col shrink-0 bg-sidebar border-r border-border ${width}`}
    >
      {/* Full width inside too, so the scrollbar covers the margin instead of squeezing the content. */}
      <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden">
        <div className={`${width} pr-px`}>
          <div className={`h-16 flex items-center ${collapsed ? 'justify-center' : 'justify-between pl-6 pr-3.5'}`}>
            {!collapsed && <span className="text-lg font-semibold tracking-tight text-foreground">trackurtime</span>}
            <button
              type="button"
              onClick={toggle}
              aria-label={label}
              aria-expanded={!collapsed}
              title={label}
              className={iconButton()}
            >
              <PanelLeft className="h-[18px] w-[18px]" />
            </button>
          </div>
          {children}
        </div>
      </div>
      {footer}
    </aside>
  );
}
