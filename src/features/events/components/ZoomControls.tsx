import { ZoomIn, ZoomOut } from 'lucide-react';

/** Timeline zoom for the calendar header (desktop). */
export default function ZoomControls({
  zoomLevel,
  changeZoom,
  resetZoom,
}: {
  zoomLevel: number;
  changeZoom: (delta: number) => void;
  resetZoom: () => void;
}) {
  return (
    <div className="hidden md:flex items-center gap-1.5 bg-card border border-border rounded-lg p-0.5">
      <button
        onClick={() => changeZoom(-15)}
        className="p-1 rounded hover:bg-secondary text-foreground cursor-pointer"
        title="Zoom out (Cmd -)"
        aria-label="Zoom out"
      >
        <ZoomOut className="h-4 w-4" />
      </button>
      <button
        onClick={resetZoom}
        className="text-xs font-medium text-muted-foreground px-1 hover:text-foreground cursor-pointer"
        title="Reset zoom (Cmd 0)"
      >
        {Math.round((zoomLevel / 60) * 100)}%
      </button>
      <button
        onClick={() => changeZoom(15)}
        className="p-1 rounded hover:bg-secondary text-foreground cursor-pointer"
        title="Zoom in (Cmd +)"
        aria-label="Zoom in"
      >
        <ZoomIn className="h-4 w-4" />
      </button>
    </div>
  );
}
