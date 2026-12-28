import type { SubtagDisplay } from '@/lib/tags';
import EventSearch from './EventSearch';
import SearchButton from './SearchButton';
import type { SearchTag } from './types';

/** Search for PageHeader: a box, or just an icon where the header is narrow. */
export default function HeaderSearch(props: { tags: SearchTag[]; subtagDisplay: SubtagDisplay }) {
  return (
    <>
      <div className="@max-4xl/header:hidden">
        <EventSearch {...props} />
      </div>
      <div className="@4xl/header:hidden">
        <SearchButton {...props} />
      </div>
    </>
  );
}
