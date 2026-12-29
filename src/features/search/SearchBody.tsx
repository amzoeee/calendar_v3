import { UNTAGGED_COLOR } from '@/features/events/positionEvents';
import { eventTagColor, type SubtagDisplay } from '@/lib/tags';
import SearchResults from './SearchResults';
import type { SearchTag } from './types';
import type { SearchBox } from './useSearchBox';


/** What's under the search field: the results, or why there are none. */
export default function SearchBody({ box, tags, subtagDisplay }: { box: SearchBox; tags: SearchTag[]; subtagDisplay: SubtagDisplay }) {
  const { results, rows, loadingMore } = box;
  return (
    <>
      {rows.length > 0 ? (
        <SearchResults
          id={box.listId}
          sections={box.sections}
          text={box.text}
          at={box.at}
          onHover={box.setAt}
          onPick={box.pick}
          colorOf={(name) => eventTagColor(tags, name, subtagDisplay) ?? UNTAGGED_COLOR}
        />
      ) : (
        <p className="px-2.5 pt-4 pb-2 text-sm text-muted-foreground">
          {!results ? 'Searching…' : results.failed ? 'Search failed. Try again.' : 'No events found'}
        </p>
      )}
      {loadingMore && <p className="px-2.5 py-2 text-[13px] text-muted-foreground">Loading more…</p>}
    </>
  );
}
