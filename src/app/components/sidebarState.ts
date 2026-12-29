// Read on the server so the sidebar paints at its remembered width.
export const SIDEBAR_COOKIE = 'sidebar';

export const isSidebarCollapsed = (value: string | undefined) => value === 'collapsed';
