import { iconButton, segment, SEGMENTS } from '@/app/components/buttonStyles';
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
    <div className={`${SEGMENTS} max-md:hidden`}>
      <button
        onClick={() => changeZoom(-15)}
        className={iconButton('sm', 'strong')}
        title="Zoom out (Cmd -)"
        aria-label="Zoom out"
      >
        <ZoomOut className="h-4 w-4" />
      </button>
      <button
        onClick={resetZoom}
        className={`${segment(false)} px-1 text-xs`}
        title="Reset zoom (Cmd 0)"
      >
        {Math.round((zoomLevel / 60) * 100)}%
      </button>
      <button
        onClick={() => changeZoom(15)}
        className={iconButton('sm', 'strong')}
        title="Zoom in (Cmd +)"
        aria-label="Zoom in"
      >
        <ZoomIn className="h-4 w-4" />
      </button>
    </div>
  );
}
